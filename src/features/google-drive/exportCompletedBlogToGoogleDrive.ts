import {
  exportBlogToGoogleDoc,
  getGoogleDriveStatus,
  type ExportGoogleDocResult,
} from "@/features/google-drive/googleDriveService";
import { getSafeGoogleDriveUrl } from "@/features/google-drive/googleDriveUrlSafety";
import {
  getBlogQueueItemWithWebsiteById,
  saveGoogleDriveExportResult,
} from "@/services/blog-queue-service";
import type { BlogQueueItemWithWebsite } from "@/types/blog-queue";

export type GoogleDriveExportStatus =
  | "success"
  | "not_found"
  | "invalid_status"
  | "empty_content"
  | "not_connected"
  | "export_failed"
  | "tracking_failed";

export interface GoogleDriveExportOutcome {
  status: GoogleDriveExportStatus;
  message: string;
  /** The current (reloaded) queue item, when one could be loaded. */
  item: BlogQueueItemWithWebsite | null;
  /** A pre-validated safe link to the Google Doc, when one is known. */
  webViewLink: string | null;
}

function outcome(
  status: GoogleDriveExportStatus,
  message: string,
  item: BlogQueueItemWithWebsite | null = null,
  webViewLink: string | null = null,
): GoogleDriveExportOutcome {
  return { status, message, item, webViewLink };
}

const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";

function safeCatchMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : GENERIC_ERROR_MESSAGE;
}

/**
 * Exports an approved (`completed`) blog's reviewed content to a Google
 * Doc. This is a deliberate, explicit action taken from the QA review
 * detail page — approving a blog never triggers an export automatically,
 * and this function never changes the blog's queue status or its
 * reviewed content.
 *
 * Never throws: every failure mode, including a SQL or invoke failure,
 * is reported through the returned outcome's safe `message`, never a raw
 * error.
 */
export async function exportCompletedBlogToGoogleDrive(
  itemId: number,
): Promise<GoogleDriveExportOutcome> {
  let item: BlogQueueItemWithWebsite | null;
  try {
    item = await getBlogQueueItemWithWebsiteById(itemId);
  } catch (error) {
    return outcome("not_found", safeCatchMessage(error));
  }
  if (!item) {
    return outcome("not_found", "This blog could not be found.");
  }

  if (item.status !== "completed") {
    return outcome(
      "invalid_status",
      "Only approved blogs can be exported to Google Drive.",
    );
  }

  const markdown = (item.finalContent ?? "").trim();
  if (!markdown) {
    return outcome(
      "empty_content",
      "This blog has no reviewed content to export.",
    );
  }

  let connectionStatus;
  try {
    connectionStatus = await getGoogleDriveStatus();
  } catch (error) {
    return outcome("not_connected", safeCatchMessage(error));
  }
  if (connectionStatus.status !== "connected") {
    // Stop here without touching SQLite at all.
    return outcome("not_connected", connectionStatus.message);
  }

  let result: ExportGoogleDocResult;
  try {
    result = await exportBlogToGoogleDoc({
      queue_item_id: item.id,
      website_id: item.websiteProfileId,
      website_name: item.websiteName,
      document_title: item.title,
      markdown,
      existing_file_id: item.googleDriveFileId ?? null,
    });
  } catch (error) {
    return outcome("export_failed", safeCatchMessage(error));
  }

  if (result.status !== "success" || !result.file_id) {
    return outcome("export_failed", result.message);
  }

  const safeWebViewLink = getSafeGoogleDriveUrl(result.web_view_link);

  let saved: boolean;
  try {
    saved = await saveGoogleDriveExportResult(item.id, {
      fileId: result.file_id,
      webViewLink: safeWebViewLink,
    });
  } catch {
    saved = false;
  }

  if (!saved) {
    // The Google Doc itself is created/updated and safe; only the local
    // record could not be saved. A later retry stays idempotent, since
    // the backend resolves the same document by its app properties.
    return outcome(
      "tracking_failed",
      "The Google Doc was created or updated, but this app could not save that locally. Your content is safe in Google Drive — a retry will update the same document.",
      item,
      safeWebViewLink,
    );
  }

  let reloaded: BlogQueueItemWithWebsite | null;
  try {
    reloaded = await getBlogQueueItemWithWebsiteById(item.id);
  } catch {
    reloaded = null;
  }

  return outcome(
    "success",
    result.created
      ? "Exported to a new Google Doc."
      : "The Google Doc was updated.",
    reloaded,
    safeWebViewLink,
  );
}
