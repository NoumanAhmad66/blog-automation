// Text generation for OpenAI and Anthropic using a stored API key.
//
// Like the other provider modules, this reads the stored key only through
// the internal credential accessor, never accepts a key from the
// frontend, and never returns, prints, or logs it. Full prompts and
// generated content are also never logged; only sanitized status/message
// values are ever surfaced on failure.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::connection::http_client;
use crate::credentials::get_provider_api_key;

const DEFAULT_MAX_OUTPUT_TOKENS: u32 = 4096;
const MIN_MAX_OUTPUT_TOKENS: u32 = 256;
const MAX_MAX_OUTPUT_TOKENS: u32 = 16384;

/// A generous but bounded ceiling on prompt size (in characters). Prompts
/// over this size are rejected outright rather than silently truncated.
const MAX_PROMPT_CHARS: usize = 100_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Provider {
    OpenAi,
    Anthropic,
}

impl Provider {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "openai" => Some(Provider::OpenAi),
            "anthropic" => Some(Provider::Anthropic),
            _ => None,
        }
    }

    fn id(self) -> &'static str {
        match self {
            Provider::OpenAi => "openai",
            Provider::Anthropic => "anthropic",
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct GenerateTextRequest {
    pub provider: String,
    pub model: String,
    pub system_prompt: String,
    pub user_prompt: String,
    pub max_output_tokens: Option<u32>,
}

/// A structured, frontend-safe result of a text generation request. This
/// never contains the API key, raw provider response bodies, request
/// headers, or internal error debug output.
#[derive(Debug, Clone, Serialize)]
pub struct GenerateTextResult {
    pub status: String,
    pub text: String,
    pub message: String,
    pub provider: String,
    pub model: String,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

fn error_result(provider: &str, model: &str, status: &str, message: &str) -> GenerateTextResult {
    GenerateTextResult {
        status: status.to_string(),
        text: String::new(),
        message: message.to_string(),
        provider: provider.to_string(),
        model: model.to_string(),
        input_tokens: None,
        output_tokens: None,
    }
}

/// Validates a generation request, returning the parsed provider, trimmed
/// model, and clamped max output tokens, or a ready-to-return error
/// result.
fn validate_request(
    request: &GenerateTextRequest,
) -> Result<(Provider, String, u32), GenerateTextResult> {
    let provider_input = request.provider.trim();
    let model = request.model.trim().to_string();

    let Some(provider) = Provider::parse(provider_input) else {
        return Err(error_result(
            provider_input,
            &model,
            "invalid_request",
            "Unsupported provider.",
        ));
    };

    if model.is_empty() {
        return Err(error_result(
            provider.id(),
            &model,
            "invalid_request",
            "A model must be specified.",
        ));
    }
    if request.system_prompt.trim().is_empty() {
        return Err(error_result(
            provider.id(),
            &model,
            "invalid_request",
            "The system prompt cannot be empty.",
        ));
    }
    if request.user_prompt.trim().is_empty() {
        return Err(error_result(
            provider.id(),
            &model,
            "invalid_request",
            "The user prompt cannot be empty.",
        ));
    }
    if request.system_prompt.chars().count() > MAX_PROMPT_CHARS
        || request.user_prompt.chars().count() > MAX_PROMPT_CHARS
    {
        return Err(error_result(
            provider.id(),
            &model,
            "invalid_request",
            "The prompt is too large.",
        ));
    }

    let max_output_tokens = request
        .max_output_tokens
        .unwrap_or(DEFAULT_MAX_OUTPUT_TOKENS)
        .clamp(MIN_MAX_OUTPUT_TOKENS, MAX_MAX_OUTPUT_TOKENS);

    Ok((provider, model, max_output_tokens))
}

/// Reads `usage.<input_key>`/`usage.<output_key>` as token counts, if
/// present and numeric.
fn parse_usage(
    usage: Option<&Value>,
    input_key: &str,
    output_key: &str,
) -> (Option<u64>, Option<u64>) {
    let Some(usage) = usage else {
        return (None, None);
    };
    (
        usage.get(input_key).and_then(Value::as_u64),
        usage.get(output_key).and_then(Value::as_u64),
    )
}

/// Inspects only the structured `error` object of a provider's error
/// response (never the full raw body) for a code/type/param/message that
/// mentions "model", to distinguish a model-related `400` from a generic
/// invalid request.
fn error_mentions_model(body_text: &str) -> bool {
    let Ok(value) = serde_json::from_str::<Value>(body_text) else {
        return false;
    };
    let error = value.get("error").unwrap_or(&value);
    for key in ["code", "type", "param", "message"] {
        if let Some(text) = error.get(key).and_then(Value::as_str) {
            if text.to_lowercase().contains("model") {
                return true;
            }
        }
    }
    false
}

fn classify_http_error(
    status: reqwest::StatusCode,
    body_text: &str,
) -> (&'static str, &'static str) {
    match status.as_u16() {
        401 => (
            "invalid_key",
            "The stored API key was rejected. Check that it is correct.",
        ),
        403 => (
            "permission_denied",
            "The stored API key does not have permission to access this API.",
        ),
        429 => (
            "rate_limited",
            "The provider is rate-limiting requests. Try again shortly.",
        ),
        404 => ("invalid_model", "The selected model was not found."),
        400 => {
            if error_mentions_model(body_text) {
                (
                    "invalid_model",
                    "The selected model is not valid for this request.",
                )
            } else {
                ("invalid_request", "The request was rejected as invalid.")
            }
        }
        500..=599 => (
            "service_unavailable",
            "The provider's service is currently unavailable.",
        ),
        _ => (
            "service_unavailable",
            "The provider returned an unexpected response.",
        ),
    }
}

#[derive(Debug, Serialize)]
struct OpenAiRequestBody<'a> {
    model: &'a str,
    instructions: &'a str,
    input: &'a str,
    max_output_tokens: u32,
}

/// Parses a successful OpenAI Responses API body: joins every non-blank
/// `output[].content[]` block of type `output_text` with newlines. If a
/// refusal block is present and no usable text was found, the result is
/// `content_blocked`; otherwise an empty result is `empty_response`.
fn parse_openai_success(body: &Value, provider: &str, model: &str) -> GenerateTextResult {
    let mut text_parts: Vec<String> = Vec::new();
    let mut saw_refusal = false;

    if let Some(output) = body.get("output").and_then(Value::as_array) {
        for item in output {
            let Some(content) = item.get("content").and_then(Value::as_array) else {
                continue;
            };
            for block in content {
                match block.get("type").and_then(Value::as_str).unwrap_or("") {
                    "output_text" => {
                        if let Some(text) = block.get("text").and_then(Value::as_str) {
                            let trimmed = text.trim();
                            if !trimmed.is_empty() {
                                text_parts.push(trimmed.to_string());
                            }
                        }
                    }
                    "refusal" => saw_refusal = true,
                    _ => {}
                }
            }
        }
    }

    let (input_tokens, output_tokens) =
        parse_usage(body.get("usage"), "input_tokens", "output_tokens");

    if text_parts.is_empty() {
        return if saw_refusal {
            error_result(
                provider,
                model,
                "content_blocked",
                "The provider declined to generate content for this request.",
            )
        } else {
            error_result(
                provider,
                model,
                "empty_response",
                "The provider returned no content.",
            )
        };
    }

    GenerateTextResult {
        status: "success".to_string(),
        text: text_parts.join("\n"),
        message: "Generated successfully.".to_string(),
        provider: provider.to_string(),
        model: model.to_string(),
        input_tokens,
        output_tokens,
    }
}

async fn generate_openai(
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    max_output_tokens: u32,
) -> GenerateTextResult {
    let body = OpenAiRequestBody {
        model,
        instructions: system_prompt,
        input: user_prompt,
        max_output_tokens,
    };

    let payload = match serde_json::to_vec(&body) {
        Ok(bytes) => bytes,
        Err(_) => {
            return error_result(
                "openai",
                model,
                "invalid_request",
                "Could not prepare the request.",
            );
        }
    };

    let response = match http_client()
        .post("https://api.openai.com/v1/responses")
        .bearer_auth(api_key)
        .header("Content-Type", "application/json")
        .body(payload)
        .send()
        .await
    {
        Ok(response) => response,
        Err(_) => {
            return error_result(
                "openai",
                model,
                "network_error",
                "Could not reach OpenAI. Check your internet connection.",
            );
        }
    };

    let status = response.status();
    let text = match response.text().await {
        Ok(text) => text,
        Err(_) => {
            return error_result(
                "openai",
                model,
                "network_error",
                "Could not read the response from OpenAI.",
            );
        }
    };

    if !status.is_success() {
        let (result_status, message) = classify_http_error(status, &text);
        return error_result("openai", model, result_status, message);
    }

    let body: Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(_) => {
            return error_result(
                "openai",
                model,
                "service_unavailable",
                "OpenAI returned a response that could not be understood.",
            );
        }
    };

    parse_openai_success(&body, "openai", model)
}

#[derive(Debug, Serialize)]
struct AnthropicMessage<'a> {
    role: &'a str,
    content: &'a str,
}

#[derive(Debug, Serialize)]
struct AnthropicRequestBody<'a> {
    model: &'a str,
    max_tokens: u32,
    system: &'a str,
    messages: Vec<AnthropicMessage<'a>>,
}

/// Parses a successful Anthropic Messages API body: joins every non-blank
/// `content[]` block of type `text` with newlines. An explicit refusal
/// (a `refusal`-type block, or `stop_reason: "refusal"`) with no usable
/// text is `content_blocked`; otherwise an empty result is
/// `empty_response`.
fn parse_anthropic_success(body: &Value, provider: &str, model: &str) -> GenerateTextResult {
    let mut text_parts: Vec<String> = Vec::new();
    let mut saw_refusal = false;

    if let Some(content) = body.get("content").and_then(Value::as_array) {
        for block in content {
            match block.get("type").and_then(Value::as_str).unwrap_or("") {
                "text" => {
                    if let Some(text) = block.get("text").and_then(Value::as_str) {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() {
                            text_parts.push(trimmed.to_string());
                        }
                    }
                }
                "refusal" => saw_refusal = true,
                _ => {}
            }
        }
    }

    if let Some(stop_reason) = body.get("stop_reason").and_then(Value::as_str) {
        if stop_reason.eq_ignore_ascii_case("refusal") {
            saw_refusal = true;
        }
    }

    let (input_tokens, output_tokens) =
        parse_usage(body.get("usage"), "input_tokens", "output_tokens");

    if text_parts.is_empty() {
        return if saw_refusal {
            error_result(
                provider,
                model,
                "content_blocked",
                "The provider declined to generate content for this request.",
            )
        } else {
            error_result(
                provider,
                model,
                "empty_response",
                "The provider returned no content.",
            )
        };
    }

    GenerateTextResult {
        status: "success".to_string(),
        text: text_parts.join("\n"),
        message: "Generated successfully.".to_string(),
        provider: provider.to_string(),
        model: model.to_string(),
        input_tokens,
        output_tokens,
    }
}

async fn generate_anthropic(
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    max_output_tokens: u32,
) -> GenerateTextResult {
    let body = AnthropicRequestBody {
        model,
        max_tokens: max_output_tokens,
        system: system_prompt,
        messages: vec![AnthropicMessage {
            role: "user",
            content: user_prompt,
        }],
    };

    let payload = match serde_json::to_vec(&body) {
        Ok(bytes) => bytes,
        Err(_) => {
            return error_result(
                "anthropic",
                model,
                "invalid_request",
                "Could not prepare the request.",
            );
        }
    };

    let response = match http_client()
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .header("Content-Type", "application/json")
        .body(payload)
        .send()
        .await
    {
        Ok(response) => response,
        Err(_) => {
            return error_result(
                "anthropic",
                model,
                "network_error",
                "Could not reach Anthropic. Check your internet connection.",
            );
        }
    };

    let status = response.status();
    let text = match response.text().await {
        Ok(text) => text,
        Err(_) => {
            return error_result(
                "anthropic",
                model,
                "network_error",
                "Could not read the response from Anthropic.",
            );
        }
    };

    if !status.is_success() {
        let (result_status, message) = classify_http_error(status, &text);
        return error_result("anthropic", model, result_status, message);
    }

    let body: Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(_) => {
            return error_result(
                "anthropic",
                model,
                "service_unavailable",
                "Anthropic returned a response that could not be understood.",
            );
        }
    };

    parse_anthropic_success(&body, "anthropic", model)
}

/// Generates text with the stored API key for a provider. Reads the key
/// only through the internal credential accessor; the key is never
/// accepted from the frontend and never returned, printed, or logged, and
/// neither are full prompts or generated content.
#[tauri::command]
pub async fn generate_text(request: GenerateTextRequest) -> GenerateTextResult {
    let (provider, model, max_output_tokens) = match validate_request(&request) {
        Ok(value) => value,
        Err(result) => return result,
    };

    let api_key = match get_provider_api_key(provider.id()) {
        Ok(Some(key)) => key,
        Ok(None) => {
            return error_result(
                provider.id(),
                &model,
                "missing_key",
                "No API key is saved for this provider yet.",
            );
        }
        Err(_) => {
            return error_result(
                provider.id(),
                &model,
                "network_error",
                "Could not access the secure credential store.",
            );
        }
    };

    let result = match provider {
        Provider::OpenAi => {
            generate_openai(
                &api_key,
                &model,
                &request.system_prompt,
                &request.user_prompt,
                max_output_tokens,
            )
            .await
        }
        Provider::Anthropic => {
            generate_anthropic(
                &api_key,
                &model,
                &request.system_prompt,
                &request.user_prompt,
                max_output_tokens,
            )
            .await
        }
    };
    // The key was only ever held long enough to prepare/send the request
    // above; drop our copy now rather than keeping it alive.
    drop(api_key);

    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_openai_single_text_block() {
        let body = json!({
            "output": [
                {"type": "message", "content": [{"type": "output_text", "text": "Hello world"}]}
            ],
            "usage": {"input_tokens": 12, "output_tokens": 34}
        });
        let result = parse_openai_success(&body, "openai", "gpt-test");
        assert_eq!(result.status, "success");
        assert_eq!(result.text, "Hello world");
        assert_eq!(result.input_tokens, Some(12));
        assert_eq!(result.output_tokens, Some(34));
    }

    #[test]
    fn joins_multiple_openai_text_blocks_with_newlines() {
        let body = json!({
            "output": [
                {"type": "message", "content": [
                    {"type": "output_text", "text": "Part one"},
                    {"type": "output_text", "text": "Part two"}
                ]}
            ]
        });
        let result = parse_openai_success(&body, "openai", "gpt-test");
        assert_eq!(result.text, "Part one\nPart two");
    }

    #[test]
    fn ignores_blank_openai_text_blocks() {
        let body = json!({
            "output": [
                {"type": "message", "content": [
                    {"type": "output_text", "text": "   "},
                    {"type": "output_text", "text": "Real content"}
                ]}
            ]
        });
        let result = parse_openai_success(&body, "openai", "gpt-test");
        assert_eq!(result.text, "Real content");
    }

    #[test]
    fn openai_empty_output_is_empty_response() {
        let body = json!({ "output": [] });
        let result = parse_openai_success(&body, "openai", "gpt-test");
        assert_eq!(result.status, "empty_response");
        assert!(result.text.is_empty());
    }

    #[test]
    fn openai_refusal_with_no_text_is_content_blocked() {
        let body = json!({
            "output": [
                {"type": "message", "content": [{"type": "refusal", "refusal": "cannot help"}]}
            ]
        });
        let result = parse_openai_success(&body, "openai", "gpt-test");
        assert_eq!(result.status, "content_blocked");
    }

    #[test]
    fn parses_anthropic_single_text_block() {
        let body = json!({
            "content": [{"type": "text", "text": "Hello from Claude"}],
            "usage": {"input_tokens": 5, "output_tokens": 7}
        });
        let result = parse_anthropic_success(&body, "anthropic", "claude-test");
        assert_eq!(result.status, "success");
        assert_eq!(result.text, "Hello from Claude");
        assert_eq!(result.input_tokens, Some(5));
        assert_eq!(result.output_tokens, Some(7));
    }

    #[test]
    fn joins_multiple_anthropic_text_blocks_with_newlines() {
        let body = json!({
            "content": [
                {"type": "text", "text": "First"},
                {"type": "text", "text": "Second"}
            ]
        });
        let result = parse_anthropic_success(&body, "anthropic", "claude-test");
        assert_eq!(result.text, "First\nSecond");
    }

    #[test]
    fn anthropic_empty_content_is_empty_response() {
        let body = json!({ "content": [] });
        let result = parse_anthropic_success(&body, "anthropic", "claude-test");
        assert_eq!(result.status, "empty_response");
    }

    #[test]
    fn anthropic_refusal_stop_reason_is_content_blocked() {
        let body = json!({
            "content": [],
            "stop_reason": "refusal"
        });
        let result = parse_anthropic_success(&body, "anthropic", "claude-test");
        assert_eq!(result.status, "content_blocked");
    }

    #[test]
    fn anthropic_refusal_block_type_is_content_blocked() {
        let body = json!({
            "content": [{"type": "refusal"}]
        });
        let result = parse_anthropic_success(&body, "anthropic", "claude-test");
        assert_eq!(result.status, "content_blocked");
    }

    #[test]
    fn error_mentions_model_detects_model_related_code() {
        let body = r#"{"error": {"code": "model_not_found", "message": "unknown model"}}"#;
        assert!(error_mentions_model(body));
    }

    #[test]
    fn error_mentions_model_false_for_unrelated_error() {
        let body = r#"{"error": {"code": "rate_limit_exceeded", "message": "slow down"}}"#;
        assert!(!error_mentions_model(body));
    }

    #[test]
    fn error_mentions_model_handles_malformed_body() {
        assert!(!error_mentions_model("not json"));
    }

    #[test]
    fn validate_request_rejects_unsupported_provider() {
        let request = GenerateTextRequest {
            provider: "not-a-provider".to_string(),
            model: "some-model".to_string(),
            system_prompt: "system".to_string(),
            user_prompt: "user".to_string(),
            max_output_tokens: None,
        };
        let result = validate_request(&request).unwrap_err();
        assert_eq!(result.status, "invalid_request");
    }

    #[test]
    fn validate_request_clamps_max_output_tokens() {
        let request = GenerateTextRequest {
            provider: "openai".to_string(),
            model: "gpt-test".to_string(),
            system_prompt: "system".to_string(),
            user_prompt: "user".to_string(),
            max_output_tokens: Some(999_999),
        };
        let (_, _, max_output_tokens) = validate_request(&request).unwrap();
        assert_eq!(max_output_tokens, MAX_MAX_OUTPUT_TOKENS);
    }

    #[test]
    fn validate_request_defaults_max_output_tokens() {
        let request = GenerateTextRequest {
            provider: "anthropic".to_string(),
            model: "claude-test".to_string(),
            system_prompt: "system".to_string(),
            user_prompt: "user".to_string(),
            max_output_tokens: None,
        };
        let (_, _, max_output_tokens) = validate_request(&request).unwrap();
        assert_eq!(max_output_tokens, DEFAULT_MAX_OUTPUT_TOKENS);
    }
}
