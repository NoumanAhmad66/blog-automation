import { invoke } from "@tauri-apps/api/core";

// Mirrors the exact JSON shape Rust serializes in `src-tauri/src/google_drive.rs`.
// `GoogleDriveStatus` is `#[serde(rename_all = "snake_case")]`, and
// `GoogleDriveAccount`'s fields have no rename attribute, so they stay
// snake_case on the wire even though the invoke *arguments* below use the
// camelCase Tauri expects for its Rust parameter names.
export type GoogleDriveStatus =
  | "connected"
  | "disconnected"
  | "not_configured"
  | "authorization_cancelled"
  | "authorization_timeout"
  | "reconnect_required"
  | "network_error"
  | "service_unavailable"
  | "invalid_configuration";

export interface GoogleDriveAccount {
  display_name: string | null;
  email_address: string | null;
}

export interface GoogleDriveConnectionResult {
  status: GoogleDriveStatus;
  message: string;
  account: GoogleDriveAccount | null;
}

const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";
// The backend always returns short, already-sanitized messages; anything
// longer than this is treated as an unexpected/raw error and replaced.
const MAX_SAFE_MESSAGE_LENGTH = 300;

function toSafeErrorMessage(error: unknown): string {
  const raw = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  const trimmed = raw.trim();
  if (trimmed && trimmed.length <= MAX_SAFE_MESSAGE_LENGTH) {
    return trimmed;
  }
  return GENERIC_ERROR_MESSAGE;
}

async function invokeSafely<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new Error(toSafeErrorMessage(error));
  }
}

/**
 * Saves (or replaces) the Google OAuth client used to connect Google
 * Drive. Neither the client ID nor secret is ever echoed back; only a
 * success flag is returned.
 */
export async function saveGoogleOAuthClient(
  clientId: string,
  clientSecret: string | null,
): Promise<boolean> {
  return invokeSafely<boolean>("save_google_oauth_client", {
    clientId,
    clientSecret,
  });
}

/**
 * Returns whether a Google OAuth client is currently saved, without ever
 * returning the client ID or secret themselves.
 */
export async function hasGoogleOAuthClient(): Promise<boolean> {
  return invokeSafely<boolean>("has_google_oauth_client");
}

/**
 * Deletes the saved Google OAuth client. The backend also deletes any
 * saved refresh token, since it is meaningless without the client that
 * requested it.
 */
export async function deleteGoogleOAuthClient(): Promise<boolean> {
  return invokeSafely<boolean>("delete_google_oauth_client");
}

/**
 * Runs Google's OAuth flow for installed applications: opens the user's
 * system browser and waits (up to three minutes) for the loopback
 * redirect. This command never rejects on a failed/cancelled/timed-out
 * sign-in; every outcome is reported through the returned status.
 */
export async function connectGoogleDrive(): Promise<GoogleDriveConnectionResult> {
  return invokeSafely<GoogleDriveConnectionResult>("connect_google_drive");
}

/**
 * Reports the current Google Drive connection status. When a client and
 * refresh token are both saved, this refreshes the access token and
 * confirms the connection against Google Drive, returning only a
 * non-secret account display name/email on success.
 */
export async function getGoogleDriveStatus(): Promise<GoogleDriveConnectionResult> {
  return invokeSafely<GoogleDriveConnectionResult>("get_google_drive_status");
}

/**
 * Disconnects Google Drive by removing the stored refresh token. The
 * saved OAuth client configuration is preserved so reconnecting does not
 * require re-entering it.
 */
export async function disconnectGoogleDrive(): Promise<boolean> {
  return invokeSafely<boolean>("disconnect_google_drive");
}

export type ExportGoogleDocStatus =
  | "success"
  | "not_configured"
  | "disconnected"
  | "reconnect_required"
  | "invalid_request"
  | "permission_denied"
  | "rate_limited"
  | "service_unavailable"
  | "network_error";

/**
 * Matches the Rust `ExportGoogleDocRequest` struct exactly (see
 * `src-tauri/src/google_drive_export.rs`). Its fields are snake_case with
 * no serde rename, so these keys must stay snake_case — they are not
 * renamed to camelCase, the same way `GenerateTextRequest` is not.
 */
export interface ExportGoogleDocRequest {
  queue_item_id: number;
  website_id: number;
  website_name: string;
  document_title: string;
  markdown: string;
  existing_file_id: string | null;
}

/**
 * A structured, frontend-safe result of an export attempt. This never
 * contains an access token, refresh token, client credentials, raw
 * provider response, authorization header, or the exported Markdown.
 */
export interface ExportGoogleDocResult {
  status: ExportGoogleDocStatus;
  message: string;
  file_id: string | null;
  file_name: string | null;
  web_view_link: string | null;
  created: boolean;
}

/**
 * Exports a blog's Markdown content to a Google Doc inside the app's
 * managed Drive folder structure, updating the existing document for
 * this queue item if one is found rather than creating a duplicate. This
 * command never rejects on a failed export; every outcome is reported
 * through the returned status.
 */
export async function exportBlogToGoogleDoc(
  request: ExportGoogleDocRequest,
): Promise<ExportGoogleDocResult> {
  return invokeSafely<ExportGoogleDocResult>("export_blog_to_google_doc", {
    request,
  });
}
