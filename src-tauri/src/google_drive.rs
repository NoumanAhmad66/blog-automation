// Google Drive OAuth connection: implements Google's OAuth 2.0 flow for
// installed (desktop) applications using a loopback redirect, as described
// at https://developers.google.com/identity/protocols/oauth2/native-app
// and https://developers.google.com/workspace/drive/api/guides/api-specific-auth.
//
// This module only establishes and reports the connection. It never
// creates, uploads, or lists any Drive file. Like the other provider
// modules, secrets are read only through the internal credential
// accessors, are never logged, and are never included in any value
// returned to the frontend: only a structured status, a safe message, and
// (on success) a non-secret display name/email are ever returned.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use oauth2::basic::{BasicClient, BasicErrorResponseType};
use oauth2::{
    AuthType, AuthUrl, AuthorizationCode, ClientId, ClientSecret, CsrfToken, EndpointNotSet,
    EndpointSet, PkceCodeChallenge, RedirectUrl, RefreshToken, RequestTokenError, Scope,
    TokenResponse, TokenUrl,
};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::connection::http_client;
use crate::credentials;

const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const DRIVE_FILE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const DRIVE_ABOUT_URL: &str =
    "https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)";
const CALLBACK_PATH: &str = "/callback";
const AUTH_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_REQUEST_LINE_BYTES: usize = 8 * 1024;

/// Only one Google Drive connection attempt may run at a time. Reset via
/// RAII (see [`ConnectGuard`]) so it is released on every return path,
/// including early returns and errors.
static CONNECT_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

struct ConnectGuard;

impl Drop for ConnectGuard {
    fn drop(&mut self) {
        CONNECT_IN_FLIGHT.store(false, Ordering::SeqCst);
    }
}

fn acquire_connect_guard() -> Option<ConnectGuard> {
    match CONNECT_IN_FLIGHT.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst) {
        Ok(_) => Some(ConnectGuard),
        Err(_) => None,
    }
}

/// The concrete OAuth client type used for both the authorization-code and
/// refresh-token flows: the authorization and token endpoints are always
/// set; the device authorization, introspection, and revocation endpoints
/// are never used.
type GoogleOAuthClient =
    BasicClient<EndpointSet, EndpointNotSet, EndpointNotSet, EndpointNotSet, EndpointSet>;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GoogleDriveStatus {
    Connected,
    Disconnected,
    NotConfigured,
    AuthorizationCancelled,
    AuthorizationTimeout,
    ReconnectRequired,
    NetworkError,
    ServiceUnavailable,
    InvalidConfiguration,
}

/// Non-secret Google account information shown to the user once connected.
#[derive(Debug, Clone, Serialize)]
pub struct GoogleDriveAccount {
    pub display_name: Option<String>,
    pub email_address: Option<String>,
}

/// A structured, frontend-safe result of a Google Drive connection
/// operation. This never contains an access token, refresh token,
/// authorization code, PKCE verifier, CSRF state, client secret, or any
/// raw provider response.
#[derive(Debug, Clone, Serialize)]
pub struct GoogleDriveConnectionResult {
    pub status: GoogleDriveStatus,
    pub message: String,
    pub account: Option<GoogleDriveAccount>,
}

fn status_message(status: GoogleDriveStatus) -> &'static str {
    match status {
        GoogleDriveStatus::Connected => "Connected to Google Drive.",
        GoogleDriveStatus::Disconnected => "Google Drive is not connected.",
        GoogleDriveStatus::NotConfigured => {
            "Save a Google OAuth client in Settings before connecting."
        }
        GoogleDriveStatus::AuthorizationCancelled => "Sign-in with Google was cancelled.",
        GoogleDriveStatus::AuthorizationTimeout => "Sign-in with Google timed out. Try again.",
        GoogleDriveStatus::ReconnectRequired => {
            "Your Google Drive connection needs to be reconnected."
        }
        GoogleDriveStatus::NetworkError => {
            "Could not reach Google. Check your internet connection."
        }
        GoogleDriveStatus::ServiceUnavailable => {
            "Google's service is currently unavailable. Try again shortly."
        }
        GoogleDriveStatus::InvalidConfiguration => {
            "The saved Google OAuth client is invalid or incomplete."
        }
    }
}

fn result_for(
    status: GoogleDriveStatus,
    account: Option<GoogleDriveAccount>,
) -> GoogleDriveConnectionResult {
    GoogleDriveConnectionResult {
        status,
        message: status_message(status).to_string(),
        account,
    }
}

fn result_with_message(status: GoogleDriveStatus, message: &str) -> GoogleDriveConnectionResult {
    GoogleDriveConnectionResult {
        status,
        message: message.to_string(),
        account: None,
    }
}

// --- Credential-only commands ---------------------------------------------

/// Saves (or replaces) the Google OAuth client used to connect Google
/// Drive. Only a success flag is returned; the client ID and secret are
/// never echoed back.
#[tauri::command]
pub fn save_google_oauth_client(
    client_id: String,
    client_secret: Option<String>,
) -> Result<bool, String> {
    credentials::save_google_oauth_client(&client_id, client_secret.as_deref())?;
    Ok(true)
}

/// Returns whether a Google OAuth client is currently saved, without ever
/// returning the client ID or secret.
#[tauri::command]
pub fn has_google_oauth_client() -> Result<bool, String> {
    credentials::has_google_oauth_client()
}

/// Deletes the saved Google OAuth client. This also deletes any saved
/// refresh token, since it is meaningless without the client that
/// requested it.
#[tauri::command]
pub fn delete_google_oauth_client() -> Result<bool, String> {
    credentials::delete_google_oauth_client()?;
    Ok(true)
}

/// Disconnects Google Drive by removing the stored refresh token. The
/// saved OAuth client configuration is preserved so reconnecting does not
/// require re-entering it.
#[tauri::command]
pub fn disconnect_google_drive() -> Result<bool, String> {
    credentials::delete_google_refresh_token()
        .map_err(|_| "Could not disconnect Google Drive.".to_string())?;
    Ok(true)
}

// --- OAuth client construction ---------------------------------------------

/// Builds the Google OAuth client. `redirect_uri` is required for the
/// authorization-code flow (it must match the loopback listener's actual
/// address) and is unused for a refresh-token exchange, so callers doing
/// only a refresh may pass `None`.
fn build_oauth_client(
    config: &credentials::GoogleOAuthClientConfig,
    redirect_uri: Option<&str>,
) -> Result<GoogleOAuthClient, ()> {
    let auth_url = AuthUrl::new(GOOGLE_AUTH_URL.to_string()).map_err(|_| ())?;
    let token_url = TokenUrl::new(GOOGLE_TOKEN_URL.to_string()).map_err(|_| ())?;

    let mut client = BasicClient::new(ClientId::new(config.client_id.clone()))
        .set_auth_uri(auth_url)
        .set_token_uri(token_url)
        // Google's own OAuth documentation and samples send the client
        // ID/secret in the token request body rather than as HTTP Basic
        // auth; this also naturally supports clients with no secret.
        .set_auth_type(AuthType::RequestBody);

    if let Some(secret) = &config.client_secret {
        client = client.set_client_secret(ClientSecret::new(secret.clone()));
    }

    if let Some(redirect_uri) = redirect_uri {
        let redirect_url = RedirectUrl::new(redirect_uri.to_string()).map_err(|_| ())?;
        client = client.set_redirect_uri(redirect_url);
    }

    Ok(client)
}

/// The error type returned by [`oauth_http_client`]. Deliberately carries
/// no inner error data: it is never displayed to the user or logged with
/// detail, only matched on to select a safe status.
#[derive(Debug)]
enum OAuthTransportError {
    Reqwest,
    Http,
}

impl std::fmt::Display for OAuthTransportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OAuthTransportError::Reqwest => write!(f, "network error"),
            OAuthTransportError::Http => write!(f, "malformed HTTP message"),
        }
    }
}

impl std::error::Error for OAuthTransportError {}

impl From<reqwest::Error> for OAuthTransportError {
    fn from(_error: reqwest::Error) -> Self {
        OAuthTransportError::Reqwest
    }
}

impl From<oauth2::http::Error> for OAuthTransportError {
    fn from(_error: oauth2::http::Error) -> Self {
        OAuthTransportError::Http
    }
}

/// Adapts the shared, rustls-only `reqwest` client (see
/// `crate::connection::http_client`) to the `oauth2` crate's transport
/// trait, so the OAuth library never pulls in its own HTTP client or TLS
/// backend.
async fn oauth_http_client(
    request: oauth2::HttpRequest,
) -> Result<oauth2::HttpResponse, OAuthTransportError> {
    let method = request.method().clone();
    let uri = request.uri().to_string();

    let mut builder = http_client().request(method, uri);
    for (name, value) in request.headers().iter() {
        builder = builder.header(name.clone(), value.clone());
    }

    let response = builder.body(request.into_body()).send().await?;
    let status = response.status();
    let headers = response.headers().clone();
    let body = response.bytes().await?.to_vec();

    let mut response_builder = oauth2::http::Response::builder().status(status);
    for (name, value) in headers.iter() {
        response_builder = response_builder.header(name.clone(), value.clone());
    }
    Ok(response_builder.body(body)?)
}

// --- Loopback listener for the authorization-code redirect -----------------

#[derive(Debug, Default)]
struct CallbackOutcome {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

/// Reads a single HTTP request line (e.g. `GET /callback?... HTTP/1.1`)
/// from the stream, byte by byte and bounded in size, so a malformed or
/// oversized request can never hang or exhaust memory. Returns `None` for
/// anything that cannot be read as a request line.
async fn read_request_line(stream: &mut TcpStream) -> Option<String> {
    let mut buf: Vec<u8> = Vec::with_capacity(256);
    let mut byte = [0u8; 1];
    loop {
        if buf.len() >= MAX_REQUEST_LINE_BYTES {
            return None;
        }
        match stream.read(&mut byte).await {
            Ok(0) => return None,
            Ok(_) => {
                if byte[0] == b'\n' {
                    break;
                }
                buf.push(byte[0]);
            }
            Err(_) => return None,
        }
    }
    if buf.last() == Some(&b'\r') {
        buf.pop();
    }
    String::from_utf8(buf).ok()
}

/// Parses `"GET <target> HTTP/1.1"` into just the request target. Returns
/// `None` for anything else (including non-GET methods), rather than
/// indexing into an untrusted string.
fn parse_get_target(request_line: &str) -> Option<&str> {
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?;
    if method != "GET" {
        return None;
    }
    parts.next()
}

/// Safely parses the query string of a loopback callback request using
/// the `url` crate (re-exported by `oauth2`) rather than any manual
/// percent-decoding.
fn parse_callback_query(target: &str) -> CallbackOutcome {
    let mut outcome = CallbackOutcome::default();
    let Ok(url) = oauth2::url::Url::parse(&format!("http://127.0.0.1{target}")) else {
        return outcome;
    };
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "code" => outcome.code = Some(value.into_owned()),
            "state" => outcome.state = Some(value.into_owned()),
            "error" => outcome.error = Some(value.into_owned()),
            _ => {}
        }
    }
    outcome
}

async fn write_plain_response(stream: &mut TcpStream, status: u16, reason: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    // Best-effort: if the browser (or whatever connected) has already
    // disconnected, there is nothing further to do.
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.flush().await;
}

/// Accepts connections on the loopback listener until the real Google
/// redirect (a GET request to [`CALLBACK_PATH`]) arrives. Any other
/// request reaching the listener (e.g. a stray browser preflight) is
/// answered minimally and ignored. The caller is expected to wrap this in
/// an overall timeout; this function alone never returns until it
/// succeeds or the listener itself fails.
async fn wait_for_callback(listener: TcpListener) -> std::io::Result<CallbackOutcome> {
    loop {
        let (mut stream, _addr) = listener.accept().await?;

        let Some(request_line) = read_request_line(&mut stream).await else {
            continue;
        };
        let Some(target) = parse_get_target(&request_line) else {
            write_plain_response(&mut stream, 400, "Bad Request", "Bad request.").await;
            continue;
        };
        if !(target == CALLBACK_PATH || target.starts_with(&format!("{CALLBACK_PATH}?"))) {
            write_plain_response(&mut stream, 404, "Not Found", "Not found.").await;
            continue;
        }

        let outcome = parse_callback_query(target);
        write_plain_response(
            &mut stream,
            200,
            "OK",
            "Authorization complete. You can close this window and return to the app.",
        )
        .await;
        return Ok(outcome);
    }
}

// --- Token exchange and refresh --------------------------------------------

/// Exchanges the stored refresh token for a short-lived access token. The
/// access token is returned only in memory for the caller's current
/// operation and is never stored. A revoked or invalid refresh token is
/// classified as `ReconnectRequired` rather than a generic error.
pub(crate) async fn refresh_access_token(
    config: &credentials::GoogleOAuthClientConfig,
    refresh_token: &str,
) -> Result<String, GoogleDriveStatus> {
    let client =
        build_oauth_client(config, None).map_err(|_| GoogleDriveStatus::InvalidConfiguration)?;

    let token_result = client
        .exchange_refresh_token(&RefreshToken::new(refresh_token.to_string()))
        .request_async(&oauth_http_client)
        .await;

    match token_result {
        Ok(token) => {
            // Google does not always issue a new refresh token on a plain
            // refresh; only overwrite the stored one if a new, non-empty
            // value was actually returned.
            if let Some(new_refresh_token) = token.refresh_token() {
                let _ = credentials::save_google_refresh_token(new_refresh_token.secret());
            }
            Ok(token.access_token().secret().clone())
        }
        Err(RequestTokenError::ServerResponse(err)) => {
            if matches!(err.error(), BasicErrorResponseType::InvalidGrant) {
                Err(GoogleDriveStatus::ReconnectRequired)
            } else {
                Err(GoogleDriveStatus::ServiceUnavailable)
            }
        }
        Err(RequestTokenError::Request(_)) => Err(GoogleDriveStatus::NetworkError),
        Err(_) => Err(GoogleDriveStatus::ServiceUnavailable),
    }
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct DriveAboutUser {
    display_name: Option<String>,
    email_address: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct DriveAboutResponse {
    user: Option<DriveAboutUser>,
}

/// Calls the Drive `about` endpoint for the account's non-secret display
/// name and email. Never returns the raw response.
async fn fetch_drive_account(access_token: &str) -> Result<GoogleDriveAccount, GoogleDriveStatus> {
    let response = http_client()
        .get(DRIVE_ABOUT_URL)
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|_| GoogleDriveStatus::NetworkError)?;

    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return Err(GoogleDriveStatus::ReconnectRequired);
    }
    if !status.is_success() {
        return Err(GoogleDriveStatus::ServiceUnavailable);
    }

    let text = response
        .text()
        .await
        .map_err(|_| GoogleDriveStatus::NetworkError)?;
    let body: DriveAboutResponse =
        serde_json::from_str(&text).map_err(|_| GoogleDriveStatus::ServiceUnavailable)?;
    let user = body.user.unwrap_or_default();

    Ok(GoogleDriveAccount {
        display_name: user.display_name,
        email_address: user.email_address,
    })
}

// --- Public commands ---------------------------------------------------------

/// Runs Google's OAuth 2.0 flow for installed applications: opens the
/// user's system browser to Google's consent screen and waits for the
/// loopback redirect, then exchanges the resulting code for tokens and
/// stores only the refresh token. Never runs more than one such flow at a
/// time.
#[tauri::command]
pub async fn connect_google_drive() -> GoogleDriveConnectionResult {
    let Some(_guard) = acquire_connect_guard() else {
        return result_with_message(
            GoogleDriveStatus::ServiceUnavailable,
            "A Google Drive connection attempt is already in progress.",
        );
    };

    let client_config = match credentials::get_google_oauth_client() {
        Ok(Some(config)) => config,
        Ok(None) => return result_for(GoogleDriveStatus::NotConfigured, None),
        Err(_) => {
            return result_with_message(
                GoogleDriveStatus::NetworkError,
                "Could not access the secure credential store.",
            );
        }
    };

    let listener = match TcpListener::bind(("127.0.0.1", 0)).await {
        Ok(listener) => listener,
        Err(_) => {
            return result_with_message(
                GoogleDriveStatus::ServiceUnavailable,
                "Could not start the local sign-in listener.",
            );
        }
    };
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(_) => {
            return result_with_message(
                GoogleDriveStatus::ServiceUnavailable,
                "Could not start the local sign-in listener.",
            );
        }
    };
    let redirect_uri = format!("http://127.0.0.1:{port}{CALLBACK_PATH}");

    let oauth_client = match build_oauth_client(&client_config, Some(&redirect_uri)) {
        Ok(client) => client,
        Err(_) => return result_for(GoogleDriveStatus::InvalidConfiguration, None),
    };

    let (pkce_challenge, pkce_verifier) = PkceCodeChallenge::new_random_sha256();

    let (auth_url, csrf_state) = oauth_client
        .authorize_url(CsrfToken::new_random)
        .add_scope(Scope::new(DRIVE_FILE_SCOPE.to_string()))
        .add_extra_param("access_type", "offline")
        .add_extra_param("prompt", "consent")
        .set_pkce_challenge(pkce_challenge)
        .url();

    // Not logged: the URL carries this transaction's CSRF state and PKCE
    // challenge.
    if tauri_plugin_opener::open_url(auth_url.as_str(), None::<&str>).is_err() {
        return result_with_message(
            GoogleDriveStatus::ServiceUnavailable,
            "Could not open the browser to sign in with Google.",
        );
    }

    let callback = match tokio::time::timeout(AUTH_TIMEOUT, wait_for_callback(listener)).await {
        Ok(Ok(callback)) => callback,
        Ok(Err(_)) => {
            return result_with_message(
                GoogleDriveStatus::ServiceUnavailable,
                "The local sign-in listener failed.",
            );
        }
        Err(_) => return result_for(GoogleDriveStatus::AuthorizationTimeout, None),
    };

    if let Some(error) = callback.error.as_deref() {
        return if error == "access_denied" {
            result_for(GoogleDriveStatus::AuthorizationCancelled, None)
        } else {
            result_with_message(
                GoogleDriveStatus::ServiceUnavailable,
                "Google returned an authorization error.",
            )
        };
    }

    let (Some(code), Some(returned_state)) = (callback.code, callback.state) else {
        return result_with_message(
            GoogleDriveStatus::ServiceUnavailable,
            "The sign-in response from Google was incomplete.",
        );
    };

    if returned_state != *csrf_state.secret() {
        return result_with_message(
            GoogleDriveStatus::ServiceUnavailable,
            "The sign-in response could not be verified.",
        );
    }
    drop(csrf_state);

    let token_result = oauth_client
        .exchange_code(AuthorizationCode::new(code))
        .set_pkce_verifier(pkce_verifier)
        .request_async(&oauth_http_client)
        .await;

    let token = match token_result {
        Ok(token) => token,
        Err(_) => {
            return result_with_message(
                GoogleDriveStatus::ServiceUnavailable,
                "Could not complete sign-in with Google.",
            );
        }
    };

    let Some(refresh_token) = token.refresh_token() else {
        return result_with_message(
            GoogleDriveStatus::InvalidConfiguration,
            "Google did not grant offline access. Try again and make sure to approve the consent prompt.",
        );
    };

    if credentials::save_google_refresh_token(refresh_token.secret()).is_err() {
        return result_with_message(
            GoogleDriveStatus::NetworkError,
            "Could not save the Google Drive connection.",
        );
    }

    match fetch_drive_account(token.access_token().secret()).await {
        Ok(account) => result_for(GoogleDriveStatus::Connected, Some(account)),
        Err(status) => result_for(status, None),
    }
}

/// Reports the current Google Drive connection status. When a client and
/// refresh token are both saved, this refreshes the access token and
/// calls Drive's `about` endpoint to confirm the connection and return a
/// non-secret account display name/email.
#[tauri::command]
pub async fn get_google_drive_status() -> GoogleDriveConnectionResult {
    let client_config = match credentials::get_google_oauth_client() {
        Ok(Some(config)) => config,
        Ok(None) => return result_for(GoogleDriveStatus::NotConfigured, None),
        Err(_) => {
            return result_with_message(
                GoogleDriveStatus::NetworkError,
                "Could not access the secure credential store.",
            );
        }
    };

    let refresh_token = match credentials::get_google_refresh_token() {
        Ok(Some(token)) => token,
        Ok(None) => return result_for(GoogleDriveStatus::Disconnected, None),
        Err(_) => {
            return result_with_message(
                GoogleDriveStatus::NetworkError,
                "Could not access the secure credential store.",
            );
        }
    };

    match refresh_access_token(&client_config, &refresh_token).await {
        Ok(access_token) => match fetch_drive_account(&access_token).await {
            Ok(account) => result_for(GoogleDriveStatus::Connected, Some(account)),
            Err(status) => result_for(status, None),
        },
        Err(status) => result_for(status, None),
    }
}
