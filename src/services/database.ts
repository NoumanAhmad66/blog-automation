import Database from "@tauri-apps/plugin-sql";

const DATABASE_URL = "sqlite:blog-automation.db";

let databasePromise: Promise<Database> | null = null;

/**
 * Returns the shared database connection, loading it once and reusing the
 * same in-flight/resolved promise for every caller to avoid duplicate
 * connections.
 */
export function getDatabase(): Promise<Database> {
  if (!databasePromise) {
    databasePromise = Database.load(DATABASE_URL);
  }
  return databasePromise;
}
