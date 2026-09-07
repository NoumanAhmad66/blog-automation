// Connection testing for stored OpenAI and Anthropic API keys.
//
// This module only verifies that a stored key is accepted by the
// provider's API; it never generates content. The stored key is read only
// through the internal credential accessor, is never logged, is never
// included in any response sent back to the frontend, and is dropped as
// soon as the outgoing request has been built.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use serde::Serialize;

use crate::credentials::get_provider_api_key;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

/// Returns the single, shared HTTP client used for all connection tests
/// and provider requests (e.g. listing models).
pub(crate) fn http_client() -> &'static reqwest::Client {
    HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()
            .expect("failed to build HTTP client")
    })
}

/// Guards against running more than one connection test for the same
/// provider at the same time.
static OPENAI_TEST_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static ANTHROPIC_TEST_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Provider {
    OpenAi,
    Anthropic,
}

impl Provider {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "openai" => Ok(Provider::OpenAi),
            "anthropic" => Ok(Provider::Anthropic),
            _ => Err("Unsupported provider.".to_string()),
        }
    }

    fn id(self) -> &'static str {
        match self {
            Provider::OpenAi => "openai",
            Provider::Anthropic => "anthropic",
        }
    }

    fn in_flight_flag(self) -> &'static AtomicBool {
        match self {
            Provider::OpenAi => &OPENAI_TEST_IN_FLIGHT,
            Provider::Anthropic => &ANTHROPIC_TEST_IN_FLIGHT,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionStatus {
    Connected,
    MissingKey,
    InvalidKey,
    PermissionDenied,
    RateLimited,
    ServiceUnavailable,
    NetworkError,
}

/// A structured, frontend-safe result of a provider connection test. This
/// never contains the API key or any raw response body.
#[derive(Debug, Clone, Serialize)]
pub struct ConnectionTestResult {
    pub provider: String,
    pub status: ConnectionStatus,
    pub message: String,
}

fn result_for(provider: Provider, status: ConnectionStatus, message: &str) -> ConnectionTestResult {
    ConnectionTestResult {
        provider: provider.id().to_string(),
        status,
        message: message.to_string(),
    }
}

/// Maps an HTTP status code from a provider to a sanitized connection
/// status and message, without including any response body.
fn status_from_http(status: reqwest::StatusCode) -> (ConnectionStatus, &'static str) {
    if status.is_success() {
        (ConnectionStatus::Connected, "Connected successfully.")
    } else {
        match status.as_u16() {
            401 => (
                ConnectionStatus::InvalidKey,
                "The stored API key was rejected. Check that it is correct.",
            ),
            403 => (
                ConnectionStatus::PermissionDenied,
                "The stored API key does not have permission to access this API.",
            ),
            429 => (
                ConnectionStatus::RateLimited,
                "The provider is rate-limiting requests. Try again shortly.",
            ),
            500..=599 => (
                ConnectionStatus::ServiceUnavailable,
                "The provider's service is currently unavailable.",
            ),
            _ => (
                ConnectionStatus::ServiceUnavailable,
                "The provider returned an unexpected response.",
            ),
        }
    }
}

async fn run_test(provider: Provider) -> ConnectionTestResult {
    let api_key = match get_provider_api_key(provider.id()) {
        Ok(Some(key)) => key,
        Ok(None) => {
            return result_for(
                provider,
                ConnectionStatus::MissingKey,
                "No API key is saved for this provider yet.",
            );
        }
        Err(_) => {
            return result_for(
                provider,
                ConnectionStatus::NetworkError,
                "Could not access the secure credential store.",
            );
        }
    };

    let request = match provider {
        Provider::OpenAi => http_client()
            .get("https://api.openai.com/v1/models")
            .bearer_auth(&api_key),
        Provider::Anthropic => http_client()
            .get("https://api.anthropic.com/v1/models")
            .header("x-api-key", &api_key)
            .header("anthropic-version", "2023-06-01"),
    };
    // The key has been moved into the request's headers; drop our copy now
    // rather than keeping it alive for the duration of the network call.
    drop(api_key);

    match request.send().await {
        Ok(response) => {
            let (status, message) = status_from_http(response.status());
            result_for(provider, status, message)
        }
        // Covers connection failures, TLS errors, and the 15-second timeout.
        Err(_) => result_for(
            provider,
            ConnectionStatus::NetworkError,
            "Could not reach the provider. Check your internet connection.",
        ),
    }
}

/// Tests whether the stored API key for a provider is accepted by that
/// provider's API. Performs a lightweight, read-only request and never
/// generates content. At most one test per provider runs at a time; a
/// concurrent request for the same provider is rejected rather than
/// queued.
#[tauri::command]
pub async fn test_provider_connection(provider: String) -> Result<ConnectionTestResult, String> {
    let provider = Provider::parse(&provider)?;
    let flag = provider.in_flight_flag();

    if flag
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(result_for(
            provider,
            ConnectionStatus::ServiceUnavailable,
            "A connection test for this provider is already running.",
        ));
    }

    let result = run_test(provider).await;
    flag.store(false, Ordering::SeqCst);
    Ok(result)
}
