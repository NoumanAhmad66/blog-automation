import { invoke } from "@tauri-apps/api/core";

export type GenerationProvider = "openai" | "anthropic";

export type GenerationStatus =
  | "success"
  | "missing_key"
  | "invalid_key"
  | "permission_denied"
  | "rate_limited"
  | "invalid_model"
  | "invalid_request"
  | "content_blocked"
  | "service_unavailable"
  | "network_error"
  | "empty_response";

/**
 * Matches the Rust `GenerateTextRequest` struct exactly. Its fields are
 * snake_case with no serde rename, so these keys must stay snake_case —
 * they are not renamed to camelCase.
 */
export interface GenerateTextRequest {
  provider: GenerationProvider;
  model: string;
  system_prompt: string;
  user_prompt: string;
  max_output_tokens?: number;
}

export interface GenerateTextResult {
  status: GenerationStatus;
  text: string;
  message: string;
  provider: string;
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
}

/**
 * Generates text with a provider's stored API key. This never handles or
 * exposes the API key itself — only the sanitized status/message/text the
 * backend returns. Any invoke-level failure (as opposed to an in-band
 * generation failure) is converted into the same safe, structured result
 * shape rather than a raw thrown error.
 */
export async function generateText(
  request: GenerateTextRequest,
): Promise<GenerateTextResult> {
  try {
    return await invoke<GenerateTextResult>("generate_text", { request });
  } catch {
    return {
      status: "network_error",
      text: "",
      message: "Something went wrong while generating text.",
      provider: request.provider,
      model: request.model,
      input_tokens: null,
      output_tokens: null,
    };
  }
}
