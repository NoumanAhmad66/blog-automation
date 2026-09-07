import { invoke } from "@tauri-apps/api/core";

export type ApiKeyProvider = "openai" | "anthropic";

export type ConnectionStatus =
  | "connected"
  | "missing_key"
  | "invalid_key"
  | "permission_denied"
  | "rate_limited"
  | "service_unavailable"
  | "network_error";

export interface ConnectionTestResult {
  provider: ApiKeyProvider;
  status: ConnectionStatus;
  message: string;
}

/**
 * Saves (or replaces) the stored API key for a provider. The key is never
 * echoed back; only a success flag is returned.
 */
export async function saveProviderApiKey(
  provider: ApiKeyProvider,
  apiKey: string,
): Promise<boolean> {
  return invoke<boolean>("save_provider_api_key", { provider, apiKey });
}

/**
 * Returns whether a provider currently has a stored API key. This never
 * returns the key itself — there is deliberately no frontend function that
 * retrieves a stored key.
 */
export async function hasProviderApiKey(
  provider: ApiKeyProvider,
): Promise<boolean> {
  return invoke<boolean>("has_provider_api_key", { provider });
}

/**
 * Deletes a provider's stored API key. Deleting a key that is already
 * missing is treated as a success by the backend.
 */
export async function deleteProviderApiKey(
  provider: ApiKeyProvider,
): Promise<boolean> {
  return invoke<boolean>("delete_provider_api_key", { provider });
}

/**
 * Tests whether the stored API key for a provider is accepted by that
 * provider's API. This never requests or exposes the key itself — only a
 * sanitized status and message are returned.
 */
export async function testProviderConnection(
  provider: ApiKeyProvider,
): Promise<ConnectionTestResult> {
  return invoke<ConnectionTestResult>("test_provider_connection", {
    provider,
  });
}
