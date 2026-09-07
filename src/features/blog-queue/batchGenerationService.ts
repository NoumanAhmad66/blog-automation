import {
  checkGenerationPreflight,
  generateBlogQueueItem,
} from "@/features/blog-queue/blogGenerationService";

/** At most this many items are generated concurrently in a batch. */
const MAX_CONCURRENCY = 2;

export interface BatchGenerationProgress {
  total: number;
  started: number;
  finished: number;
  succeeded: number;
  failed: number;
  skipped: number;
  currentItemIds: number[];
  stopRequested: boolean;
}

export interface BatchGenerationSummary {
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
  stopped: boolean;
  /** Set only when the shared preflight check failed before anything ran. */
  preflightMessage?: string;
}

export interface RunBatchGenerationOptions {
  /** A stable snapshot of queue item IDs to process, oldest first. */
  itemIds: number[];
  /** Called after every state change (an item starting or finishing). */
  onProgress: (progress: BatchGenerationProgress) => void;
  /**
   * Polled before scheduling each new item. Once it returns `true`, no
   * further items are started, but items already in flight are always
   * allowed to finish.
   */
  shouldStop: () => boolean;
}

function emptySummary(
  total: number,
  preflightMessage?: string,
): BatchGenerationSummary {
  return {
    total,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    stopped: false,
    preflightMessage,
  };
}

/**
 * Runs the existing single-item generation pipeline over a stable set of
 * queue item IDs, at most `MAX_CONCURRENCY` at a time. Never starts the
 * same ID twice, never modifies a row if the shared preflight check
 * fails, continues past individual failures, and supports cooperative
 * stopping: once `shouldStop` reports true, no new items are scheduled,
 * but any items already in flight are left to finish safely (an in-flight
 * request is never treated as cancelled).
 */
export async function runBatchGeneration({
  itemIds,
  onProgress,
  shouldStop,
}: RunBatchGenerationOptions): Promise<BatchGenerationSummary> {
  const total = itemIds.length;
  if (total === 0) {
    return emptySummary(0);
  }

  const preflight = await checkGenerationPreflight();
  if (!preflight.ok) {
    return emptySummary(total, preflight.message);
  }

  const queue = [...itemIds];
  const startedIds = new Set<number>();
  const currentItemIds = new Set<number>();

  let started = 0;
  let finished = 0;
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  let stoppedEarly = false;

  function emitProgress() {
    onProgress({
      total,
      started,
      finished,
      succeeded,
      failed,
      skipped,
      currentItemIds: Array.from(currentItemIds),
      stopRequested: shouldStop(),
    });
  }

  async function worker(): Promise<void> {
    for (;;) {
      if (shouldStop()) {
        stoppedEarly = true;
        return;
      }

      const nextId = queue.shift();
      if (nextId === undefined) {
        return;
      }
      if (startedIds.has(nextId)) {
        // Defensive: this ID was already claimed by another worker.
        continue;
      }
      startedIds.add(nextId);

      started = Math.min(started + 1, total);
      currentItemIds.add(nextId);
      emitProgress();

      const outcome = await generateBlogQueueItem(nextId);

      currentItemIds.delete(nextId);
      finished = Math.min(finished + 1, total);
      if (outcome.finalStatus === "qa_review") {
        succeeded += 1;
      } else if (outcome.finalStatus === "failed") {
        failed += 1;
      } else {
        skipped += 1;
      }
      emitProgress();
    }
  }

  const workerCount = Math.min(MAX_CONCURRENCY, total);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    total,
    succeeded,
    failed,
    skipped,
    stopped: stoppedEarly,
  };
}
