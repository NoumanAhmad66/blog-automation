import { openUrl } from "@tauri-apps/plugin-opener";

// Only Google-owned hosts that actually serve a Drive/Docs document view.
// A returned link is validated against this list before it is ever
// stored, displayed, or opened — a Google Doc URL is never manually
// constructed from a file ID.
const ALLOWED_HOSTS = new Set(["docs.google.com", "drive.google.com"]);

/**
 * Parses and validates a Google Drive/Docs web-view link using the
 * browser URL API. Requires HTTPS, an allowed Google-owned host, and no
 * embedded username/password. Returns the normalized URL string when
 * safe, or `null` for anything malformed, non-HTTPS, or unexpected —
 * including a blank/missing value.
 */
export function getSafeGoogleDriveUrl(
  url: string | null | undefined,
): string | null {
  if (!url) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    return null;
  }

  return parsed.toString();
}

/**
 * Opens a Google Drive/Docs link in the system's default browser (never
 * an embedded webview), after re-validating it. Throws a safe, generic
 * error on an unsafe link or an opener failure — never the raw opener
 * error.
 */
export async function openGoogleDriveLink(
  url: string | null | undefined,
): Promise<void> {
  const safeUrl = getSafeGoogleDriveUrl(url);
  if (!safeUrl) {
    throw new Error("This link could not be verified as a safe Google Drive link.");
  }
  try {
    await openUrl(safeUrl);
  } catch {
    throw new Error("Could not open the link.");
  }
}
