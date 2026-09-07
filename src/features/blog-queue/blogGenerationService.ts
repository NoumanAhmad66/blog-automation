import { generateText } from "@/features/blog-queue/generationService";
import {
  composeReviewerPrompt,
  composeWriterPrompt,
  type BlogGenerationContext,
} from "@/features/blog-queue/promptComposer";
import { hasProviderApiKey } from "@/features/settings/credentialService";
import { getAiConfiguration } from "@/services/ai-configuration-service";
import {
  claimBlogQueueItemForGeneration,
  getBlogQueueItemById,
  markBlogQueueItemFailed,
  saveReviewedResult,
  saveWriterDraft,
} from "@/services/blog-queue-service";
import { getWebsiteProfileById } from "@/services/website-profile-service";
import type { BlogQueueItem } from "@/types/blog-queue";
import type { WebsiteProfileRecord } from "@/types/website";

/**
 * The safe, uniform result of running the generation pipeline for one
 * queue item. Never thrown; always returned, so a single-item call and a
 * batch runner can consume the exact same shape.
 */
export interface BlogGenerationOutcome {
  itemId: number;
  success: boolean;
  finalStatus: "qa_review" | "failed" | "skipped";
  message: string;
}

function outcomeFor(
  itemId: number,
  success: boolean,
  finalStatus: BlogGenerationOutcome["finalStatus"],
  message: string,
): BlogGenerationOutcome {
  return { itemId, success, finalStatus, message };
}

function sumTokens(
  a: number | null | undefined,
  b: number | null | undefined,
): number | null {
  if (a == null && b == null) {
    return null;
  }
  return (a ?? 0) + (b ?? 0);
}

function buildContext(
  profile: WebsiteProfileRecord,
  item: BlogQueueItem,
): BlogGenerationContext {
  const specialInstructions = [profile.specialInstructions, item.specialInstructions]
    .map((value) => value?.trim())
    .filter((value): value is string => !!value)
    .join("\n");

  return {
    websiteName: profile.websiteName,
    websiteUrl: profile.websiteUrl,
    businessType: profile.businessType,
    targetLocation: item.targetLocationOverride?.trim() || profile.targetLocation,
    brandContentGuide: profile.brandContentGuide,
    verifiedFacts: profile.verifiedFacts,
    requiredBlogStructure: profile.requiredBlogStructure,
    defaultWordCount: item.wordCountOverride ?? profile.defaultWordCount,
    brandVoice: profile.brandVoice,
    specialInstructions: specialInstructions || undefined,
    offLimits: profile.offLimits,
    blogTitle: item.title,
    primaryKeyword: item.primaryKeyword,
  };
}

function providerLabel(provider: string): string {
  return provider === "openai" ? "OpenAI" : "Anthropic";
}

export interface PreflightResult {
  ok: boolean;
  message: string;
}

/**
 * A single shared check for whether generation can run at all right now:
 * the Writer and Reviewer are fully configured, and both configured
 * providers have a saved API key. Intended to be checked once up front by
 * the batch runner so a missing configuration never causes any queue row
 * to be touched.
 */
export async function checkGenerationPreflight(): Promise<PreflightResult> {
  const config = await getAiConfiguration();
  if (
    !config?.writerProvider ||
    !config.writerModel ||
    !config.reviewerProvider ||
    !config.reviewerModel
  ) {
    return {
      ok: false,
      message:
        "Set up the Writer and Reviewer in Settings before generating blogs.",
    };
  }

  const providersToCheck = new Set([
    config.writerProvider,
    config.reviewerProvider,
  ]);
  for (const provider of providersToCheck) {
    const configured = await hasProviderApiKey(provider);
    if (!configured) {
      return {
        ok: false,
        message: `Save an API key for ${providerLabel(provider)} in Settings before generating blogs.`,
      };
    }
  }

  return { ok: true, message: "" };
}

/**
 * Runs the full Writer -> Reviewer pipeline for a single queue item,
 * moving it from `queued`/`failed` to `generating`, then to `qa_review`
 * on success (or back to `failed` with a safe error message otherwise).
 *
 * Never throws: every failure mode, including a stale/blocked row, is
 * returned as a `BlogGenerationOutcome`. Concurrent calls for the same
 * item are prevented by the atomic claim step, which reports as
 * `skipped` rather than `failed` since the row is never touched.
 */
export async function generateBlogQueueItem(
  id: number,
): Promise<BlogGenerationOutcome> {
  const item = await getBlogQueueItemById(id);
  if (!item) {
    return outcomeFor(id, false, "skipped", "This blog could not be found.");
  }
  if (item.status !== "queued" && item.status !== "failed") {
    return outcomeFor(
      id,
      false,
      "skipped",
      "This blog is not ready to be generated.",
    );
  }

  const profile = await getWebsiteProfileById(item.websiteProfileId);
  if (!profile || !profile.isActive) {
    return outcomeFor(
      id,
      false,
      "skipped",
      "The website profile for this blog is missing or archived.",
    );
  }

  const config = await getAiConfiguration();
  if (
    !config?.writerProvider ||
    !config.writerModel ||
    !config.reviewerProvider ||
    !config.reviewerModel
  ) {
    return outcomeFor(
      id,
      false,
      "skipped",
      "Set up the Writer and Reviewer in Settings before generating blogs.",
    );
  }

  const providersToCheck = new Set([
    config.writerProvider,
    config.reviewerProvider,
  ]);
  for (const provider of providersToCheck) {
    const configured = await hasProviderApiKey(provider);
    if (!configured) {
      return outcomeFor(
        id,
        false,
        "skipped",
        `Save an API key for ${providerLabel(provider)} in Settings before generating blogs.`,
      );
    }
  }

  const claimed = await claimBlogQueueItemForGeneration(id);
  if (!claimed) {
    return outcomeFor(
      id,
      false,
      "skipped",
      "This blog is already being generated.",
    );
  }

  const staleOutcome = () =>
    outcomeFor(
      id,
      false,
      "skipped",
      "This blog's generation was already resolved elsewhere.",
    );

  try {
    const context = buildContext(profile, item);

    const writerPrompt = composeWriterPrompt(context);
    const writerResult = await generateText({
      provider: config.writerProvider,
      model: config.writerModel,
      system_prompt: writerPrompt.systemPrompt,
      user_prompt: writerPrompt.userPrompt,
    });

    if (writerResult.status !== "success") {
      const marked = await markBlogQueueItemFailed(id, writerResult.message);
      if (!marked) {
        return staleOutcome();
      }
      return outcomeFor(id, false, "failed", writerResult.message);
    }

    const draftSaved = await saveWriterDraft(id, {
      draftContent: writerResult.text,
      writerProvider: config.writerProvider,
      writerModel: config.writerModel,
    });
    if (!draftSaved) {
      // The row is no longer ours (e.g. recovered as interrupted while
      // this request was still in flight). Stop here rather than
      // running — and then discarding — the reviewer step too.
      return staleOutcome();
    }

    const reviewerPrompt = composeReviewerPrompt(context, writerResult.text);
    const reviewerResult = await generateText({
      provider: config.reviewerProvider,
      model: config.reviewerModel,
      system_prompt: reviewerPrompt.systemPrompt,
      user_prompt: reviewerPrompt.userPrompt,
    });

    if (reviewerResult.status !== "success") {
      const marked = await markBlogQueueItemFailed(id, reviewerResult.message);
      if (!marked) {
        return staleOutcome();
      }
      return outcomeFor(id, false, "failed", reviewerResult.message);
    }

    const reviewedSaved = await saveReviewedResult(id, {
      finalContent: reviewerResult.text,
      reviewerProvider: config.reviewerProvider,
      reviewerModel: config.reviewerModel,
      inputTokens: sumTokens(
        writerResult.input_tokens,
        reviewerResult.input_tokens,
      ),
      outputTokens: sumTokens(
        writerResult.output_tokens,
        reviewerResult.output_tokens,
      ),
    });
    if (!reviewedSaved) {
      return staleOutcome();
    }

    return outcomeFor(id, true, "qa_review", "Blog generated and sent to QA.");
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Something went wrong while generating this blog.";
    try {
      const marked = await markBlogQueueItemFailed(id, message);
      if (!marked) {
        return staleOutcome();
      }
    } catch {
      // If we cannot even record the failure, there is nothing further we
      // can safely do here; the row is left as `generating` for manual
      // investigation rather than risking another inconsistent write.
    }
    return outcomeFor(id, false, "failed", message);
  }
}
