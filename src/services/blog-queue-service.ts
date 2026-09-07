import { getDatabase } from "@/services/database";
import type {
  BlogQueueItem,
  BlogQueueItemWithWebsite,
  BlogStatus,
  CreateBlogQueueInput,
} from "@/types/blog-queue";

interface BlogQueueItemRow {
  id: number;
  website_profile_id: number;
  title: string;
  primary_keyword: string;
  target_location_override: string | null;
  word_count_override: number | null;
  special_instructions: string | null;
  status: string;
  draft_content: string | null;
  final_content: string | null;
  qa_report: string | null;
  error_message: string | null;
  writer_provider?: string | null;
  writer_model?: string | null;
  reviewer_provider?: string | null;
  reviewer_model?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  generation_started_at?: string | null;
  generation_completed_at?: string | null;
  qa_edited_at?: string | null;
  approved_at?: string | null;
  google_drive_file_id?: string | null;
  google_drive_web_view_link?: string | null;
  google_drive_exported_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface BlogQueueItemWithWebsiteRow extends BlogQueueItemRow {
  website_name: string;
}

function mapRowToBlogQueueItem(row: BlogQueueItemRow): BlogQueueItem {
  return {
    id: row.id,
    websiteProfileId: row.website_profile_id,
    title: row.title,
    primaryKeyword: row.primary_keyword,
    targetLocationOverride: row.target_location_override ?? undefined,
    wordCountOverride: row.word_count_override ?? undefined,
    specialInstructions: row.special_instructions ?? undefined,
    status: row.status as BlogStatus,
    draftContent: row.draft_content ?? undefined,
    finalContent: row.final_content ?? undefined,
    qaReport: row.qa_report ?? undefined,
    errorMessage: row.error_message ?? undefined,
    writerProvider: row.writer_provider ?? undefined,
    writerModel: row.writer_model ?? undefined,
    reviewerProvider: row.reviewer_provider ?? undefined,
    reviewerModel: row.reviewer_model ?? undefined,
    inputTokens: row.input_tokens ?? undefined,
    outputTokens: row.output_tokens ?? undefined,
    generationStartedAt: row.generation_started_at ?? undefined,
    generationCompletedAt: row.generation_completed_at ?? undefined,
    qaEditedAt: row.qa_edited_at ?? undefined,
    approvedAt: row.approved_at ?? undefined,
    googleDriveFileId: row.google_drive_file_id ?? undefined,
    googleDriveWebViewLink: row.google_drive_web_view_link ?? undefined,
    googleDriveExportedAt: row.google_drive_exported_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRowToBlogQueueItemWithWebsite(
  row: BlogQueueItemWithWebsiteRow,
): BlogQueueItemWithWebsite {
  return {
    ...mapRowToBlogQueueItem(row),
    websiteName: row.website_name,
  };
}

/**
 * Inserts a single blog queue item and returns the created record.
 */
export async function createBlogQueueItem(
  input: CreateBlogQueueInput,
): Promise<BlogQueueItem> {
  const db = await getDatabase();

  const result = await db.execute(
    `INSERT INTO blog_queue_items (
      website_profile_id, title, primary_keyword, target_location_override,
      word_count_override, special_instructions
    ) VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      input.websiteProfileId,
      input.title,
      input.primaryKeyword,
      input.targetLocationOverride ?? null,
      input.wordCountOverride ?? null,
      input.specialInstructions ?? null,
    ],
  );

  const created = await getBlogQueueItemById(result.lastInsertId as number);
  if (!created) {
    throw new Error("Failed to load the blog queue item after creation.");
  }
  return created;
}

/**
 * Inserts multiple blog queue items in a single statement and returns the
 * created records in insertion order.
 */
export async function createBlogQueueItems(
  inputs: CreateBlogQueueInput[],
): Promise<BlogQueueItem[]> {
  if (inputs.length === 0) {
    return [];
  }

  const db = await getDatabase();
  const columnsPerRow = 6;

  const valuesSql = inputs
    .map((_, index) => {
      const base = index * columnsPerRow;
      const placeholders = Array.from(
        { length: columnsPerRow },
        (_, offset) => `$${base + offset + 1}`,
      ).join(", ");
      return `(${placeholders})`;
    })
    .join(", ");

  const bindValues = inputs.flatMap((input) => [
    input.websiteProfileId,
    input.title,
    input.primaryKeyword,
    input.targetLocationOverride ?? null,
    input.wordCountOverride ?? null,
    input.specialInstructions ?? null,
  ]);

  const result = await db.execute(
    `INSERT INTO blog_queue_items (
      website_profile_id, title, primary_keyword, target_location_override,
      word_count_override, special_instructions
    ) VALUES ${valuesSql}`,
    bindValues,
  );

  const lastId = result.lastInsertId as number;
  const firstId = lastId - inputs.length + 1;

  const rows = await db.select<BlogQueueItemRow[]>(
    "SELECT * FROM blog_queue_items WHERE id BETWEEN $1 AND $2 ORDER BY id ASC",
    [firstId, lastId],
  );

  return rows.map(mapRowToBlogQueueItem);
}

/**
 * Returns every blog queue item, newest first, with the related website
 * name joined in. Items are included regardless of whether their website
 * profile is active or archived.
 */
export async function listBlogQueueItems(): Promise<
  BlogQueueItemWithWebsite[]
> {
  const db = await getDatabase();

  const rows = await db.select<BlogQueueItemWithWebsiteRow[]>(
    `SELECT blog_queue_items.*, website_profiles.website_name as website_name
     FROM blog_queue_items
     JOIN website_profiles ON website_profiles.id = blog_queue_items.website_profile_id
     ORDER BY blog_queue_items.created_at DESC`,
  );

  return rows.map(mapRowToBlogQueueItemWithWebsite);
}

/**
 * Returns a single blog queue item by id, or `null` if it does not exist.
 */
export async function getBlogQueueItemById(
  id: number,
): Promise<BlogQueueItem | null> {
  const db = await getDatabase();

  const rows = await db.select<BlogQueueItemRow[]>(
    "SELECT * FROM blog_queue_items WHERE id = $1",
    [id],
  );

  return rows[0] ? mapRowToBlogQueueItem(rows[0]) : null;
}

/**
 * Updates a blog queue item's status and refreshes `updated_at`.
 */
export async function updateBlogQueueItemStatus(
  id: number,
  status: BlogStatus,
): Promise<BlogQueueItem> {
  const db = await getDatabase();

  await db.execute(
    "UPDATE blog_queue_items SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
    [status, id],
  );

  const updated = await getBlogQueueItemById(id);
  if (!updated) {
    throw new Error(`Blog queue item ${id} was not found after update.`);
  }
  return updated;
}

/**
 * Permanently deletes a blog queue item.
 */
export async function deleteBlogQueueItem(id: number): Promise<void> {
  const db = await getDatabase();

  await db.execute("DELETE FROM blog_queue_items WHERE id = $1", [id]);
}

/**
 * Atomically claims a queue item for generation: moves it from `queued` or
 * `failed` to `generating`, clears any previous error, and stamps the
 * generation start time. Returns `false` (without changing anything) if
 * the item was not in a claimable state, e.g. because another generation
 * run already claimed it.
 */
export async function claimBlogQueueItemForGeneration(
  id: number,
): Promise<boolean> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET status = 'generating',
         error_message = NULL,
         generation_started_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status IN ('queued', 'failed')`,
    [id],
  );

  return result.rowsAffected > 0;
}

export interface SaveWriterDraftInput {
  draftContent: string;
  writerProvider: string;
  writerModel: string;
}

/**
 * Saves the writer's draft and which provider/model produced it. Does not
 * change status; the item remains `generating` until the reviewer step
 * completes. Only takes effect while the item is still `generating`, so a
 * stale request that finishes after its row was recovered as interrupted
 * (or otherwise changed) can never overwrite newer state. Returns `false`
 * (without changing anything) if that guard fails.
 */
export async function saveWriterDraft(
  id: number,
  input: SaveWriterDraftInput,
): Promise<boolean> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET draft_content = $1,
         writer_provider = $2,
         writer_model = $3,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $4 AND status = 'generating'`,
    [input.draftContent, input.writerProvider, input.writerModel, id],
  );

  return result.rowsAffected > 0;
}

export interface SaveReviewedResultInput {
  finalContent: string;
  reviewerProvider: string;
  reviewerModel: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

/**
 * Saves the reviewer's final content, moves the item to `qa_review`, and
 * stamps completion. Any previous error is cleared. Only takes effect
 * while the item is still `generating`, so a stale request that finishes
 * after its row was recovered as interrupted (or otherwise changed) can
 * never move a row into QA out from under whatever it became. Returns
 * `false` (without changing anything) if that guard fails.
 */
export async function saveReviewedResult(
  id: number,
  input: SaveReviewedResultInput,
): Promise<boolean> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET final_content = $1,
         reviewer_provider = $2,
         reviewer_model = $3,
         input_tokens = $4,
         output_tokens = $5,
         status = 'qa_review',
         error_message = NULL,
         generation_completed_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $6 AND status = 'generating'`,
    [
      input.finalContent,
      input.reviewerProvider,
      input.reviewerModel,
      input.inputTokens,
      input.outputTokens,
      id,
    ],
  );

  return result.rowsAffected > 0;
}

/**
 * Marks a queue item as failed with a sanitized, safe-to-display error
 * message. Never touches `draft_content`/`final_content`, so any
 * previously generated content is preserved. Only takes effect while the
 * item is still `generating`, so a stale request that finishes after its
 * row was recovered as interrupted (or otherwise changed) can never mark
 * it failed again out from under whatever it became. Returns `false`
 * (without changing anything) if that guard fails.
 */
export async function markBlogQueueItemFailed(
  id: number,
  errorMessage: string,
): Promise<boolean> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET status = 'failed',
         error_message = $1,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND status = 'generating'`,
    [errorMessage, id],
  );

  return result.rowsAffected > 0;
}

/**
 * Returns every queue item in a given QA-facing status ("qa_review" or
 * "completed"), with the related website name joined in, newest activity
 * first.
 */
export async function listBlogQueueItemsByStatus(
  status: "qa_review" | "completed",
): Promise<BlogQueueItemWithWebsite[]> {
  const db = await getDatabase();

  const rows = await db.select<BlogQueueItemWithWebsiteRow[]>(
    `SELECT blog_queue_items.*, website_profiles.website_name as website_name
     FROM blog_queue_items
     JOIN website_profiles ON website_profiles.id = blog_queue_items.website_profile_id
     WHERE blog_queue_items.status = $1
     ORDER BY blog_queue_items.updated_at DESC`,
    [status],
  );

  return rows.map(mapRowToBlogQueueItemWithWebsite);
}

/**
 * Loads a single queue item by id, with the related website name joined
 * in, for the QA review detail page.
 */
export async function getBlogQueueItemWithWebsiteById(
  id: number,
): Promise<BlogQueueItemWithWebsite | null> {
  const db = await getDatabase();

  const rows = await db.select<BlogQueueItemWithWebsiteRow[]>(
    `SELECT blog_queue_items.*, website_profiles.website_name as website_name
     FROM blog_queue_items
     JOIN website_profiles ON website_profiles.id = blog_queue_items.website_profile_id
     WHERE blog_queue_items.id = $1`,
    [id],
  );

  return rows[0] ? mapRowToBlogQueueItemWithWebsite(rows[0]) : null;
}

/**
 * Saves human-edited reviewed content while the item is still in QA
 * review. Content is trimmed and rejected if blank. Returns `false`
 * (without changing anything) if the item is no longer in `qa_review`,
 * e.g. because it was approved or returned to the queue from another
 * screen.
 */
export async function saveQaEditedContent(
  id: number,
  finalContent: string,
): Promise<boolean> {
  const trimmed = finalContent.trim();
  if (!trimmed) {
    throw new Error("Reviewed content cannot be empty.");
  }

  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET final_content = $1,
         qa_edited_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND status = 'qa_review'`,
    [trimmed, id],
  );

  return result.rowsAffected > 0;
}

/**
 * Approves a QA-review item, marking it `completed`. Returns `false`
 * (without changing anything) if the item is no longer in `qa_review`.
 */
export async function approveBlogQueueItem(id: number): Promise<boolean> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET status = 'completed',
         error_message = NULL,
         approved_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'qa_review'`,
    [id],
  );

  return result.rowsAffected > 0;
}

/**
 * Returns the IDs of every `queued` item, oldest first (then by ID), as a
 * stable snapshot for batch processing. Never includes `generating`,
 * `qa_review`, or `completed` rows.
 */
export async function listQueuedItemIds(): Promise<number[]> {
  const db = await getDatabase();

  const rows = await db.select<{ id: number }[]>(
    "SELECT id FROM blog_queue_items WHERE status = 'queued' ORDER BY created_at ASC, id ASC",
  );

  return rows.map((row) => row.id);
}

/**
 * Returns the IDs of every `failed` item, oldest first (then by ID), as a
 * stable snapshot for batch processing. Never includes `generating`,
 * `qa_review`, or `completed` rows.
 */
export async function listFailedItemIds(): Promise<number[]> {
  const db = await getDatabase();

  const rows = await db.select<{ id: number }[]>(
    "SELECT id FROM blog_queue_items WHERE status = 'failed' ORDER BY created_at ASC, id ASC",
  );

  return rows.map((row) => row.id);
}

/**
 * Sends a QA-review item back to the queue for regeneration. Clears the
 * generation error and generation timing fields, but preserves the writer
 * draft and reviewed content as history until a new generation succeeds.
 * Returns `false` (without changing anything) if the item is no longer in
 * `qa_review`.
 */
export async function returnBlogQueueItemToQueue(
  id: number,
): Promise<boolean> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET status = 'queued',
         error_message = NULL,
         generation_started_at = NULL,
         generation_completed_at = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'qa_review'`,
    [id],
  );

  return result.rowsAffected > 0;
}

const RECOVERY_THRESHOLD_SQLITE_MODIFIER = "-30 minutes";
const RECOVERY_ERROR_MESSAGE =
  "Generation was interrupted before it finished. Retry this blog.";

/**
 * Recovers queue rows stuck in `generating` because the app was closed,
 * crashed, or otherwise interrupted mid-generation: any such row whose
 * most recent generation/update/creation timestamp is at least 30
 * minutes old is atomically moved to `failed` with a safe, retryable
 * error message, and its active generation start timestamp is cleared.
 *
 * Only ever touches `generating` rows — `queued`, `qa_review`,
 * `completed`, and `failed` rows are never affected — and only those
 * whose timestamp is at least 30 minutes old, so a currently active
 * batch is never mistaken for interrupted merely because the queue
 * table refreshes.
 *
 * Every column not listed above (writer draft, reviewed content,
 * provider/model metadata, token counts, Google Drive export tracking,
 * and all original queue information) is left untouched.
 *
 * Malformed timestamps are handled defensively: SQLite's `datetime()`
 * returns NULL for input it cannot parse, and a WHERE clause comparison
 * against NULL is never true, so such a row is simply left alone rather
 * than crashing the query or being recovered incorrectly.
 */
export async function recoverInterruptedGenerations(): Promise<number> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET status = 'failed',
         error_message = $1,
         generation_started_at = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE status = 'generating'
       AND datetime(COALESCE(generation_started_at, updated_at, created_at))
           <= datetime('now', $2)`,
    [RECOVERY_ERROR_MESSAGE, RECOVERY_THRESHOLD_SQLITE_MODIFIER],
  );

  return result.rowsAffected;
}

export interface SaveGoogleDriveExportResultInput {
  fileId: string;
  webViewLink: string | null;
}

/**
 * Atomically records a successful Google Drive export: the Drive file
 * ID, a pre-validated safe web-view link (or `null`), and the current
 * timestamp. Only takes effect while the item is still `completed`, so a
 * status change elsewhere (e.g. deletion) is never silently overwritten.
 * Returns `false` (without changing anything) if that guard fails.
 */
export async function saveGoogleDriveExportResult(
  id: number,
  input: SaveGoogleDriveExportResultInput,
): Promise<boolean> {
  const db = await getDatabase();

  const result = await db.execute(
    `UPDATE blog_queue_items
     SET google_drive_file_id = $1,
         google_drive_web_view_link = $2,
         google_drive_exported_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $3 AND status = 'completed'`,
    [input.fileId, input.webViewLink, id],
  );

  return result.rowsAffected > 0;
}

/**
 * Returns every completed queue item that has a tracked Google Drive
 * file, with the related website name joined in, most recently exported
 * first. Used by the Google Drive page's local export history, which
 * reads only from SQLite and needs no live Drive connection.
 */
export async function listExportedBlogQueueItems(): Promise<
  BlogQueueItemWithWebsite[]
> {
  const db = await getDatabase();

  const rows = await db.select<BlogQueueItemWithWebsiteRow[]>(
    `SELECT blog_queue_items.*, website_profiles.website_name as website_name
     FROM blog_queue_items
     JOIN website_profiles ON website_profiles.id = blog_queue_items.website_profile_id
     WHERE blog_queue_items.status = 'completed'
       AND blog_queue_items.google_drive_file_id IS NOT NULL
       AND TRIM(blog_queue_items.google_drive_file_id) != ''
     ORDER BY blog_queue_items.google_drive_exported_at DESC`,
  );

  return rows.map(mapRowToBlogQueueItemWithWebsite);
}
