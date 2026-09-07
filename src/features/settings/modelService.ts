import { invoke } from "@tauri-apps/api/core";

export type AiProvider = "openai" | "anthropic";

export interface ProviderModel {
  id: string;
  display_name: string;
}

export interface ProviderModelsResult {
  status: string;
  models: ProviderModel[];
  message: string;
}

/**
 * Lists the models available to the stored API key for a provider. This
 * never sends, receives, or logs the API key itself — only a sanitized
 * status, message, and model list are returned.
 */
export async function listProviderModels(
  provider: AiProvider,
): Promise<ProviderModelsResult> {
  return invoke<ProviderModelsResult>("list_provider_models", { provider });
}
