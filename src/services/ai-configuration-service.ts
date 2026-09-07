import { getDatabase } from "@/services/database";
import type { AiConfiguration, AiConfigurationInput } from "@/types/ai-config";
import type { AiProvider } from "@/features/settings/modelService";

const VALID_PROVIDERS = new Set<AiProvider>(["openai", "anthropic"]);

interface AiConfigurationRow {
  id: number;
  writer_provider: string | null;
  writer_model: string | null;
  reviewer_provider: string | null;
  reviewer_model: string | null;
  updated_at: string;
}

function mapRowToConfiguration(row: AiConfigurationRow): AiConfiguration {
  return {
    writerProvider: (row.writer_provider as AiProvider | null) ?? null,
    writerModel: row.writer_model ?? null,
    reviewerProvider: (row.reviewer_provider as AiProvider | null) ?? null,
    reviewerModel: row.reviewer_model ?? null,
    updatedAt: row.updated_at,
  };
}

function assertValidProvider(
  provider: AiProvider | null,
  field: string,
): void {
  if (provider !== null && !VALID_PROVIDERS.has(provider)) {
    throw new Error(`Invalid ${field}.`);
  }
}

/**
 * Loads the singleton AI configuration row, or `null` if it has never been
 * saved yet.
 */
export async function getAiConfiguration(): Promise<AiConfiguration | null> {
  const db = await getDatabase();

  const rows = await db.select<AiConfigurationRow[]>(
    "SELECT * FROM ai_configuration WHERE id = 1",
  );

  return rows[0] ? mapRowToConfiguration(rows[0]) : null;
}

/**
 * Saves (creating or replacing) the singleton AI configuration row. Never
 * stores API keys — only provider identifiers and model IDs.
 */
export async function saveAiConfiguration(
  input: AiConfigurationInput,
): Promise<AiConfiguration> {
  assertValidProvider(input.writerProvider, "writer provider");
  assertValidProvider(input.reviewerProvider, "reviewer provider");

  const db = await getDatabase();

  await db.execute(
    `INSERT INTO ai_configuration (id, writer_provider, writer_model, reviewer_provider, reviewer_model, updated_at)
     VALUES (1, $1, $2, $3, $4, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET
       writer_provider = excluded.writer_provider,
       writer_model = excluded.writer_model,
       reviewer_provider = excluded.reviewer_provider,
       reviewer_model = excluded.reviewer_model,
       updated_at = CURRENT_TIMESTAMP`,
    [
      input.writerProvider,
      input.writerModel?.trim() || null,
      input.reviewerProvider,
      input.reviewerModel?.trim() || null,
    ],
  );

  const saved = await getAiConfiguration();
  if (!saved) {
    throw new Error("Failed to load the AI configuration after saving.");
  }
  return saved;
}
