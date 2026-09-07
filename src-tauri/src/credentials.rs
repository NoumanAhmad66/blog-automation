// Secure storage for third-party API keys using the Windows Credential
// Manager. API keys are never persisted in SQLite, source files, or any
// frontend-accessible storage, and are never logged or returned to the
// frontend.

use std::sync::OnceLock;

use keyring_core::{Entry, Error as KeyringError};

/// Fixed, non-empty service identifier under which every credential for
/// this app is stored in the Windows Credential Manager.
const SERVICE_ID: &str = "com.blogautomation.app";

static STORE_READY: OnceLock<bool> = OnceLock::new();

/// The set of providers this app is allowed to store API keys for.
/// Any other identifier is rejected.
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

    /// A distinct account name per provider so OpenAI and Anthropic keys
    /// are stored as separate credential entries.
    fn account_name(self) -> &'static str {
        match self {
            Provider::OpenAi => "openai",
            Provider::Anthropic => "anthropic",
        }
    }
}

/// Ensures the Windows Credential Manager backend is registered as the
/// default credential store. Safe to call repeatedly; only initializes
/// once. If initialization fails, credential operations will surface a
/// sanitized error instead of panicking.
fn ensure_store_ready() -> bool {
    *STORE_READY.get_or_init(|| match windows_native_keyring_store::Store::new() {
        Ok(store) => {
            keyring_core::set_default_store(store);
            true
        }
        Err(_) => false,
    })
}

/// Fixed account names under which each piece of the Google OAuth
/// configuration is stored, separately from one another and from every
/// other provider's credentials.
const GOOGLE_CLIENT_ID_ACCOUNT: &str = "google_oauth_client_id";
const GOOGLE_CLIENT_SECRET_ACCOUNT: &str = "google_oauth_client_secret";
const GOOGLE_REFRESH_TOKEN_ACCOUNT: &str = "google_oauth_refresh_token";

fn entry_for_account(account: &str) -> Result<Entry, String> {
    if !ensure_store_ready() {
        return Err("The secure credential store is unavailable.".to_string());
    }
    Entry::new(SERVICE_ID, account)
        .map_err(|_| "Could not access the secure credential store.".to_string())
}

fn entry_for(provider: Provider) -> Result<Entry, String> {
    entry_for_account(provider.account_name())
}

fn delete_entry_ignore_missing(account: &str) -> Result<(), String> {
    let entry = entry_for_account(account)?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(KeyringError::NoEntry) => Ok(()),
        Err(_) => Err("Could not delete the stored credential.".to_string()),
    }
}

/// A saved Google OAuth client configuration. The client secret is optional
/// because Google's desktop (installed app) OAuth clients do not always
/// require one.
pub(crate) struct GoogleOAuthClientConfig {
    pub client_id: String,
    pub client_secret: Option<String>,
}

/// Internal-only accessor for the stored Google OAuth client. Never
/// exposed as a Tauri command; only for trusted backend code building the
/// OAuth flow.
pub(crate) fn get_google_oauth_client() -> Result<Option<GoogleOAuthClientConfig>, String> {
    let id_entry = entry_for_account(GOOGLE_CLIENT_ID_ACCOUNT)?;
    let client_id = match id_entry.get_password() {
        Ok(value) => value,
        Err(KeyringError::NoEntry) => return Ok(None),
        Err(_) => return Err("Could not read the stored Google OAuth client.".to_string()),
    };

    let secret_entry = entry_for_account(GOOGLE_CLIENT_SECRET_ACCOUNT)?;
    let client_secret = match secret_entry.get_password() {
        Ok(value) => Some(value),
        Err(KeyringError::NoEntry) => None,
        Err(_) => return Err("Could not read the stored Google OAuth client.".to_string()),
    };

    Ok(Some(GoogleOAuthClientConfig {
        client_id,
        client_secret,
    }))
}

/// Saves (or replaces) the Google OAuth client ID and optional client
/// secret. A missing or blank secret clears any previously stored secret,
/// since Google's desktop OAuth clients may not have one.
pub(crate) fn save_google_oauth_client(
    client_id: &str,
    client_secret: Option<&str>,
) -> Result<(), String> {
    let trimmed_id = client_id.trim();
    if trimmed_id.is_empty() {
        return Err("Client ID cannot be empty.".to_string());
    }

    let id_entry = entry_for_account(GOOGLE_CLIENT_ID_ACCOUNT)?;
    id_entry
        .set_password(trimmed_id)
        .map_err(|_| "Could not save the Google OAuth client.".to_string())?;

    match client_secret
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(secret) => {
            let secret_entry = entry_for_account(GOOGLE_CLIENT_SECRET_ACCOUNT)?;
            secret_entry
                .set_password(secret)
                .map_err(|_| "Could not save the Google OAuth client.".to_string())?;
        }
        None => {
            delete_entry_ignore_missing(GOOGLE_CLIENT_SECRET_ACCOUNT)?;
        }
    }

    Ok(())
}

/// Returns whether a Google OAuth client is currently saved, without ever
/// returning the client ID or secret themselves.
pub(crate) fn has_google_oauth_client() -> Result<bool, String> {
    let entry = entry_for_account(GOOGLE_CLIENT_ID_ACCOUNT)?;
    match entry.get_password() {
        Ok(_) => Ok(true),
        Err(KeyringError::NoEntry) => Ok(false),
        Err(_) => Err("Could not check the stored Google OAuth client.".to_string()),
    }
}

/// Deletes the saved Google OAuth client (ID and secret) and, since a
/// refresh token is meaningless without the client that requested it, the
/// saved refresh token as well.
pub(crate) fn delete_google_oauth_client() -> Result<(), String> {
    delete_entry_ignore_missing(GOOGLE_CLIENT_ID_ACCOUNT)?;
    delete_entry_ignore_missing(GOOGLE_CLIENT_SECRET_ACCOUNT)?;
    delete_entry_ignore_missing(GOOGLE_REFRESH_TOKEN_ACCOUNT)?;
    Ok(())
}

/// Internal-only accessor for the stored Google Drive refresh token. Never
/// exposed as a Tauri command and never returned to the frontend.
pub(crate) fn get_google_refresh_token() -> Result<Option<String>, String> {
    let entry = entry_for_account(GOOGLE_REFRESH_TOKEN_ACCOUNT)?;
    match entry.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(_) => Err("Could not read the stored Google Drive connection.".to_string()),
    }
}

/// Saves the Google Drive refresh token. Refuses to save a blank value so
/// a valid stored refresh token is never overwritten with an empty one.
pub(crate) fn save_google_refresh_token(refresh_token: &str) -> Result<(), String> {
    let trimmed = refresh_token.trim();
    if trimmed.is_empty() {
        return Err("Refusing to save an empty refresh token.".to_string());
    }
    let entry = entry_for_account(GOOGLE_REFRESH_TOKEN_ACCOUNT)?;
    entry
        .set_password(trimmed)
        .map_err(|_| "Could not save the Google Drive connection.".to_string())
}

/// Deletes the saved Google Drive refresh token, without touching the
/// saved OAuth client configuration.
pub(crate) fn delete_google_refresh_token() -> Result<(), String> {
    delete_entry_ignore_missing(GOOGLE_REFRESH_TOKEN_ACCOUNT)
}

/// Internal-only accessor for a provider's stored API key. This is never
/// exposed as a Tauri command and must only be called from trusted Rust
/// backend code (e.g. when making an actual API request).
pub fn get_provider_api_key(provider: &str) -> Result<Option<String>, String> {
    let provider = Provider::parse(provider)?;
    let entry = entry_for(provider)?;
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(_) => Err("Could not read the stored API key.".to_string()),
    }
}

/// Saves (or replaces) the API key for a provider. The key is trimmed and
/// rejected if empty. Only a success flag is returned; the key itself is
/// never echoed back.
#[tauri::command]
pub fn save_provider_api_key(provider: String, api_key: String) -> Result<bool, String> {
    let provider = Provider::parse(&provider)?;
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return Err("API key cannot be empty.".to_string());
    }

    let entry = entry_for(provider)?;
    entry
        .set_password(trimmed)
        .map_err(|_| "Could not save the API key.".to_string())?;
    Ok(true)
}

/// Returns whether a provider currently has a stored API key, without ever
/// returning the key itself.
#[tauri::command]
pub fn has_provider_api_key(provider: String) -> Result<bool, String> {
    let provider = Provider::parse(&provider)?;
    let entry = entry_for(provider)?;
    match entry.get_password() {
        Ok(_) => Ok(true),
        Err(KeyringError::NoEntry) => Ok(false),
        Err(_) => Err("Could not check the stored API key.".to_string()),
    }
}

/// Deletes a provider's stored API key. Deleting a credential that does
/// not exist is treated as a successful no-op.
#[tauri::command]
pub fn delete_provider_api_key(provider: String) -> Result<bool, String> {
    let provider = Provider::parse(&provider)?;
    let entry = entry_for(provider)?;
    match entry.delete_credential() {
        Ok(()) => Ok(true),
        Err(KeyringError::NoEntry) => Ok(true),
        Err(_) => Err("Could not delete the stored API key.".to_string()),
    }
}
