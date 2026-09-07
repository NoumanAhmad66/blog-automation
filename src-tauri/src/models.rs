// Lists the models available to a configured OpenAI or Anthropic API key.
//
// Like connection testing, this reads the stored key only through the
// internal credential accessor, never accepts a key from the frontend,
// never returns/prints/logs it, and never generates content — it only
// lists what models the stored key can access.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;

use crate::connection::http_client;
use crate::credentials::get_provider_api_key;

/// Safety limit on Anthropic pagination so a misbehaving API can never
/// cause an unbounded loop.
const MAX_ANTHROPIC_PAGES: u8 = 20;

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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ProviderModel {
    pub id: String,
    pub display_name: String,
}

/// A structured, frontend-safe result of listing a provider's models. This
/// never contains the API key or any raw response body.
#[derive(Debug, Clone, Serialize)]
pub struct ProviderModelsResult {
    pub status: String,
    pub models: Vec<ProviderModel>,
    pub message: String,
}

fn empty_result(status: &str, message: &str) -> ProviderModelsResult {
    ProviderModelsResult {
        status: status.to_string(),
        models: Vec::new(),
        message: message.to_string(),
    }
}

fn success_result(models: Vec<ProviderModel>) -> ProviderModelsResult {
    ProviderModelsResult {
        status: "success".to_string(),
        models,
        message: "Loaded successfully.".to_string(),
    }
}

/// Maps a non-2xx HTTP status code to a sanitized status/message, without
/// including any response body.
fn status_for_http(status: reqwest::StatusCode) -> (&'static str, &'static str) {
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

/// Removes blank/duplicate model IDs and sorts case-insensitively by
/// display name, then by ID.
fn dedupe_and_sort(mut models: Vec<ProviderModel>) -> Vec<ProviderModel> {
    let mut seen = HashSet::new();
    models.retain(|model| !model.id.is_empty() && seen.insert(model.id.clone()));
    models.sort_by(|a, b| {
        a.display_name
            .to_lowercase()
            .cmp(&b.display_name.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    models
}

fn parse_openai_models(body: &Value) -> Option<Vec<ProviderModel>> {
    let items = body.get("data")?.as_array()?;
    let mut models = Vec::with_capacity(items.len());
    for item in items {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        let id = id.trim();
        if id.is_empty() {
            continue;
        }
        // The OpenAI Models endpoint does not provide a display name or
        // reliable capability metadata, so the model ID is used as-is.
        models.push(ProviderModel {
            id: id.to_string(),
            display_name: id.to_string(),
        });
    }
    Some(models)
}

/// Parses one page of the Anthropic models response, appending to
/// `models`. Returns `(has_more, last_id)` for pagination, or `None` if
/// the page is not shaped as expected.
fn parse_anthropic_page(
    body: &Value,
    models: &mut Vec<ProviderModel>,
) -> Option<(bool, Option<String>)> {
    let items = body.get("data")?.as_array()?;
    for item in items {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        let id = id.trim();
        if id.is_empty() {
            continue;
        }
        let display_name = item
            .get("display_name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(id)
            .to_string();
        models.push(ProviderModel {
            id: id.to_string(),
            display_name,
        });
    }

    let has_more = body
        .get("has_more")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let last_id = body
        .get("last_id")
        .and_then(Value::as_str)
        .map(str::to_string);
    Some((has_more, last_id))
}

async fn fetch_openai_models(api_key: &str) -> ProviderModelsResult {
    let response = match http_client()
        .get("https://api.openai.com/v1/models")
        .bearer_auth(api_key)
        .send()
        .await
    {
        Ok(response) => response,
        Err(_) => {
            return empty_result(
                "network_error",
                "Could not reach OpenAI. Check your internet connection.",
            );
        }
    };

    if !response.status().is_success() {
        let (status, message) = status_for_http(response.status());
        return empty_result(status, message);
    }

    let text = match response.text().await {
        Ok(text) => text,
        Err(_) => {
            return empty_result("network_error", "Could not read the response from OpenAI.");
        }
    };

    let body: Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(_) => {
            return empty_result(
                "service_unavailable",
                "OpenAI returned a response that could not be understood.",
            );
        }
    };

    match parse_openai_models(&body) {
        Some(models) => success_result(dedupe_and_sort(models)),
        None => empty_result(
            "service_unavailable",
            "OpenAI returned a response that could not be understood.",
        ),
    }
}

async fn fetch_anthropic_models(api_key: &str) -> ProviderModelsResult {
    let mut models = Vec::new();
    let mut after_id: Option<String> = None;

    for _ in 0..MAX_ANTHROPIC_PAGES {
        let url = match &after_id {
            // `after_id` is an opaque, URL-safe identifier returned by
            // Anthropic itself (never user input), so it is safe to
            // interpolate directly into the query string.
            Some(id) => format!("https://api.anthropic.com/v1/models?limit=1000&after_id={id}"),
            None => "https://api.anthropic.com/v1/models?limit=1000".to_string(),
        };

        let response = match http_client()
            .get(&url)
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01")
            .send()
            .await
        {
            Ok(response) => response,
            Err(_) => {
                return empty_result(
                    "network_error",
                    "Could not reach Anthropic. Check your internet connection.",
                );
            }
        };

        if !response.status().is_success() {
            let (status, message) = status_for_http(response.status());
            return empty_result(status, message);
        }

        let text = match response.text().await {
            Ok(text) => text,
            Err(_) => {
                return empty_result(
                    "network_error",
                    "Could not read the response from Anthropic.",
                );
            }
        };

        let body: Value = match serde_json::from_str(&text) {
            Ok(value) => value,
            Err(_) => {
                return empty_result(
                    "service_unavailable",
                    "Anthropic returned a response that could not be understood.",
                );
            }
        };

        let Some((has_more, last_id)) = parse_anthropic_page(&body, &mut models) else {
            return empty_result(
                "service_unavailable",
                "Anthropic returned a response that could not be understood.",
            );
        };

        if !has_more {
            break;
        }
        match last_id {
            Some(id) if !id.is_empty() => after_id = Some(id),
            _ => break,
        }
    }

    success_result(dedupe_and_sort(models))
}

/// Lists the models available to the stored API key for a provider. Reads
/// the key only through the internal credential accessor; the key is
/// never accepted from the frontend and never returned, printed, or
/// logged.
#[tauri::command]
pub async fn list_provider_models(provider: String) -> ProviderModelsResult {
    let Some(provider) = Provider::parse(&provider) else {
        return empty_result("invalid_provider", "Unsupported provider.");
    };

    let api_key = match get_provider_api_key(provider.id()) {
        Ok(Some(key)) => key,
        Ok(None) => {
            return empty_result("missing_key", "No API key is saved for this provider yet.");
        }
        Err(_) => {
            return empty_result(
                "network_error",
                "Could not access the secure credential store.",
            );
        }
    };

    let result = match provider {
        Provider::OpenAi => fetch_openai_models(&api_key).await,
        Provider::Anthropic => fetch_anthropic_models(&api_key).await,
    };
    // The key was only ever held long enough to prepare/send the
    // request(s) above; drop our copy now rather than keeping it alive.
    drop(api_key);

    result
}
