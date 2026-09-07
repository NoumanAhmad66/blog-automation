// Exports an approved blog's Markdown content to a Google Doc, using the
// same `drive.file`-scoped connection established in `google_drive.rs`.
// See https://developers.google.com/workspace/drive/api/guides/manage-uploads.
//
// This module never requests broader scopes, never stores an access
// token (it is held only in memory for the duration of one export), and
// never returns a token, client secret, or raw Google response to the
// frontend. It manages a small app-owned folder structure in My Drive
// ("Blog Automation" / "{Website Name}") and resolves an existing
// document via Drive `appProperties` before ever creating a new one, so a
// retried export updates the same Google Doc instead of duplicating it.

use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::connection::http_client;
use crate::credentials;
use crate::google_drive::{refresh_access_token, GoogleDriveStatus};

const DRIVE_FILES_URL: &str = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL: &str = "https://www.googleapis.com/upload/drive/v3/files";
const DRIVE_ABOUT_URL: &str = "https://www.googleapis.com/drive/v3/about";
const MARKDOWN_MIME_TYPE: &str = "text/markdown; charset=UTF-8";
const GOOGLE_DOC_MIME_TYPE: &str = "application/vnd.google-apps.document";
const FOLDER_MIME_TYPE: &str = "application/vnd.google-apps.folder";
const ROOT_FOLDER_NAME: &str = "Blog Automation";
const APP_PROPERTY_VALUE: &str = "blog-automation";

const MAX_TEXT_FIELD_LENGTH: usize = 500;
const MAX_MARKDOWN_BYTES: usize = 4 * 1024 * 1024;
const MAX_FILE_ID_LENGTH: usize = 128;

// Bounded retry for idempotent, read-only calls only (status checks and
// searches). Create/update requests are never retried automatically: a
// retry after an indeterminate network/5xx failure could otherwise
// duplicate a document.
const READ_ATTEMPTS: u32 = 2;
const READ_RETRY_DELAY: Duration = Duration::from_millis(400);

// --- Public request/result types --------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct ExportGoogleDocRequest {
    pub queue_item_id: i64,
    pub website_id: i64,
    pub website_name: String,
    pub document_title: String,
    pub markdown: String,
    pub existing_file_id: Option<String>,
}

/// A structured, frontend-safe result of an export attempt. This never
/// contains an access token, refresh token, client credentials, raw
/// provider response, authorization header, or the exported Markdown.
#[derive(Debug, Clone, Serialize)]
pub struct ExportGoogleDocResult {
    pub status: String,
    pub message: String,
    pub file_id: Option<String>,
    pub file_name: Option<String>,
    pub web_view_link: Option<String>,
    pub created: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExportStatus {
    Success,
    NotConfigured,
    Disconnected,
    ReconnectRequired,
    InvalidRequest,
    PermissionDenied,
    RateLimited,
    ServiceUnavailable,
    NetworkError,
}

impl ExportStatus {
    fn as_str(self) -> &'static str {
        match self {
            ExportStatus::Success => "success",
            ExportStatus::NotConfigured => "not_configured",
            ExportStatus::Disconnected => "disconnected",
            ExportStatus::ReconnectRequired => "reconnect_required",
            ExportStatus::InvalidRequest => "invalid_request",
            ExportStatus::PermissionDenied => "permission_denied",
            ExportStatus::RateLimited => "rate_limited",
            ExportStatus::ServiceUnavailable => "service_unavailable",
            ExportStatus::NetworkError => "network_error",
        }
    }

    fn default_message(self) -> &'static str {
        match self {
            ExportStatus::Success => "Exported successfully.",
            ExportStatus::NotConfigured | ExportStatus::Disconnected => {
                "Connect Google Drive before exporting."
            }
            ExportStatus::ReconnectRequired => {
                "Your Google Drive connection needs to be reconnected."
            }
            ExportStatus::InvalidRequest => "Google Drive rejected this request.",
            ExportStatus::PermissionDenied => {
                "This app does not have permission to do that in Google Drive."
            }
            ExportStatus::RateLimited => {
                "Google Drive is rate-limiting requests. Try again shortly."
            }
            ExportStatus::ServiceUnavailable => {
                "Google Drive's service is currently unavailable. Try again shortly."
            }
            ExportStatus::NetworkError => {
                "Could not reach Google Drive. Check your internet connection."
            }
        }
    }
}

fn result_with_message(status: ExportStatus, message: &str) -> ExportGoogleDocResult {
    ExportGoogleDocResult {
        status: status.as_str().to_string(),
        message: message.to_string(),
        file_id: None,
        file_name: None,
        web_view_link: None,
        created: false,
    }
}

fn result_for(status: ExportStatus) -> ExportGoogleDocResult {
    result_with_message(status, status.default_message())
}

/// Maps a connection-level status (from refreshing the access token) onto
/// this module's own export status set.
fn map_connection_status(status: GoogleDriveStatus) -> ExportStatus {
    match status {
        GoogleDriveStatus::ReconnectRequired => ExportStatus::ReconnectRequired,
        GoogleDriveStatus::NetworkError => ExportStatus::NetworkError,
        _ => ExportStatus::ServiceUnavailable,
    }
}

// --- Validation --------------------------------------------------------------

#[derive(Debug)]
struct ValidatedRequest {
    queue_item_id: i64,
    website_id: i64,
    website_name: String,
    document_title: String,
    markdown: String,
    existing_file_id: Option<String>,
}

/// A strict, safe character/length check for a Drive file ID. Real Drive
/// file IDs are short alphanumeric (plus `-`/`_`) tokens; anything else is
/// never trusted as one.
fn is_valid_drive_file_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_FILE_ID_LENGTH
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Removes only characters that are unsafe in a single-line Drive display
/// name (control characters, including newlines), then collapses
/// whitespace. All other readable text, including non-ASCII characters,
/// is preserved as-is.
fn sanitize_display_name(input: &str) -> String {
    let cleaned: String = input
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn validate_request(
    request: &ExportGoogleDocRequest,
) -> Result<ValidatedRequest, ExportGoogleDocResult> {
    if request.queue_item_id <= 0 {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The blog queue item ID must be positive.",
        ));
    }
    if request.website_id <= 0 {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The website ID must be positive.",
        ));
    }

    let website_name = request.website_name.trim();
    if website_name.is_empty() {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The website name cannot be empty.",
        ));
    }
    if website_name.chars().count() > MAX_TEXT_FIELD_LENGTH {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The website name is too long.",
        ));
    }

    let document_title = request.document_title.trim();
    if document_title.is_empty() {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The document title cannot be empty.",
        ));
    }
    if document_title.chars().count() > MAX_TEXT_FIELD_LENGTH {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The document title is too long.",
        ));
    }

    let markdown = request.markdown.trim();
    if markdown.is_empty() {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The blog content cannot be empty.",
        ));
    }
    if markdown.len() > MAX_MARKDOWN_BYTES {
        return Err(result_with_message(
            ExportStatus::InvalidRequest,
            "The blog content is too large to export.",
        ));
    }

    // A malformed-looking existing file ID is treated the same as none
    // supplied at all (the property-based search below is the ultimate
    // source of truth), rather than rejecting the whole export.
    let existing_file_id = request
        .existing_file_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .filter(|value| is_valid_drive_file_id(value))
        .map(str::to_string);

    Ok(ValidatedRequest {
        queue_item_id: request.queue_item_id,
        website_id: request.website_id,
        website_name: sanitize_display_name(website_name),
        document_title: sanitize_display_name(document_title),
        markdown: markdown.to_string(),
        existing_file_id,
    })
}

// --- Drive query construction --------------------------------------------

/// Escapes a value for use inside a Drive search query string literal
/// (single-quoted), per
/// https://developers.google.com/workspace/drive/api/guides/search-files.
/// This is distinct from, and always applied before, URL percent-encoding
/// of the whole `q` parameter.
fn escape_drive_literal(value: &str) -> String {
    value.replace('\\', "\\\\").replace('\'', "\\'")
}

fn build_files_list_url(q: &str, fields: &str) -> Result<oauth2::url::Url, ()> {
    let mut url = oauth2::url::Url::parse(DRIVE_FILES_URL).map_err(|_| ())?;
    url.query_pairs_mut()
        .append_pair("q", q)
        .append_pair("fields", fields)
        .append_pair("spaces", "drive")
        .append_pair("pageSize", "10")
        .append_pair("orderBy", "createdTime");
    Ok(url)
}

fn build_about_url() -> Result<oauth2::url::Url, ()> {
    let mut url = oauth2::url::Url::parse(DRIVE_ABOUT_URL).map_err(|_| ())?;
    url.query_pairs_mut().append_pair("fields", "importFormats");
    Ok(url)
}

fn build_file_get_url(file_id: &str) -> Result<oauth2::url::Url, ()> {
    let mut url =
        oauth2::url::Url::parse(&format!("{DRIVE_FILES_URL}/{file_id}")).map_err(|_| ())?;
    url.query_pairs_mut().append_pair(
        "fields",
        "id,name,mimeType,trashed,appProperties,webViewLink",
    );
    Ok(url)
}

fn build_create_folder_url() -> Result<oauth2::url::Url, ()> {
    let mut url = oauth2::url::Url::parse(DRIVE_FILES_URL).map_err(|_| ())?;
    url.query_pairs_mut().append_pair("fields", "id,name");
    Ok(url)
}

fn build_upload_url(file_id: Option<&str>) -> Result<oauth2::url::Url, ()> {
    let base = match file_id {
        Some(id) => format!("{DRIVE_UPLOAD_URL}/{id}"),
        None => DRIVE_UPLOAD_URL.to_string(),
    };
    let mut url = oauth2::url::Url::parse(&base).map_err(|_| ())?;
    url.query_pairs_mut()
        .append_pair("uploadType", "multipart")
        .append_pair("fields", "id,name,webViewLink,mimeType");
    Ok(url)
}

// --- Multipart body construction --------------------------------------------

/// Generates a boundary that is vanishingly unlikely to collide with
/// arbitrary content, without needing a cryptographic RNG dependency: a
/// nanosecond timestamp combined with a process-wide monotonic counter is
/// unique per call. [`build_multipart_body`] independently verifies the
/// chosen boundary does not actually occur in the content before use.
fn generate_boundary_candidate() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);

    let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("blogauto-boundary-{nanos:x}-{counter:x}")
}

fn choose_boundary(markdown: &str) -> String {
    for _ in 0..8 {
        let candidate = generate_boundary_candidate();
        if !markdown.contains(candidate.as_str()) {
            return candidate;
        }
    }
    // Astronomically unlikely fallback; still verified by the caller.
    format!("blogauto-boundary-fallback-{}", markdown.len())
}

/// Builds a `multipart/related` body of exactly two parts: the JSON
/// metadata, then the Markdown content. Returns `Err(())` if the boundary
/// occurs anywhere in the Markdown, so a colliding boundary is always
/// rejected rather than silently producing a corrupt body.
fn build_multipart_body(boundary: &str, metadata: &Value, markdown: &str) -> Result<Vec<u8>, ()> {
    if markdown.contains(boundary) {
        return Err(());
    }
    let metadata_json = serde_json::to_string(metadata).map_err(|_| ())?;

    let mut body = Vec::with_capacity(metadata_json.len() + markdown.len() + 256);
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(b"Content-Type: application/json; charset=UTF-8\r\n\r\n");
    body.extend_from_slice(metadata_json.as_bytes());
    body.extend_from_slice(format!("\r\n--{boundary}\r\n").as_bytes());
    body.extend_from_slice(format!("Content-Type: {MARKDOWN_MIME_TYPE}\r\n\r\n").as_bytes());
    body.extend_from_slice(markdown.as_bytes());
    body.extend_from_slice(format!("\r\n--{boundary}--").as_bytes());
    Ok(body)
}

// --- Response types ------------------------------------------------------

#[derive(Debug, Deserialize, Default, Clone)]
struct DriveFile {
    id: Option<String>,
    name: Option<String>,
    #[serde(rename = "mimeType")]
    mime_type: Option<String>,
    trashed: Option<bool>,
    #[serde(rename = "webViewLink")]
    web_view_link: Option<String>,
    #[serde(rename = "appProperties", default)]
    app_properties: HashMap<String, String>,
}

#[derive(Debug, Deserialize, Default)]
struct DriveFileList {
    #[serde(default)]
    files: Vec<DriveFile>,
}

#[derive(Debug, Deserialize, Default)]
struct DriveAboutImportFormats {
    #[serde(rename = "importFormats", default)]
    import_formats: HashMap<String, Vec<String>>,
}

/// Classifies an HTTP status code from Drive into a safe export status.
/// Only the numeric status code is used; response bodies are never
/// parsed for classification.
fn classify_status(status: reqwest::StatusCode) -> ExportStatus {
    match status.as_u16() {
        401 => ExportStatus::ReconnectRequired,
        403 => ExportStatus::PermissionDenied,
        429 => ExportStatus::RateLimited,
        500..=599 => ExportStatus::ServiceUnavailable,
        _ => ExportStatus::InvalidRequest,
    }
}

/// Performs a GET request with a small bounded retry on transport errors
/// or a 5xx response. Only ever used for read-only status/search calls,
/// never for a create or update request. The shared `http_client()` has
/// its own request timeout, so every attempt here is already bounded.
async fn get_with_retry(
    url: &oauth2::url::Url,
    token: &str,
) -> Result<reqwest::Response, ExportStatus> {
    for attempt in 0..READ_ATTEMPTS {
        let is_last_attempt = attempt + 1 == READ_ATTEMPTS;
        match http_client()
            .get(url.as_str())
            .bearer_auth(token)
            .send()
            .await
        {
            Ok(response) => {
                if response.status().is_server_error() && !is_last_attempt {
                    tokio::time::sleep(READ_RETRY_DELAY).await;
                    continue;
                }
                return Ok(response);
            }
            Err(_) => {
                if !is_last_attempt {
                    tokio::time::sleep(READ_RETRY_DELAY).await;
                    continue;
                }
                return Err(ExportStatus::NetworkError);
            }
        }
    }
    Err(ExportStatus::NetworkError)
}

async fn markdown_import_supported(token: &str) -> Result<bool, ExportStatus> {
    let url = build_about_url().map_err(|_| ExportStatus::ServiceUnavailable)?;
    let response = get_with_retry(&url, token).await?;
    if !response.status().is_success() {
        return Err(classify_status(response.status()));
    }
    let text = response
        .text()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;
    let body: DriveAboutImportFormats = serde_json::from_str(&text).unwrap_or_default();
    Ok(body
        .import_formats
        .get("text/markdown")
        .map(|targets| targets.iter().any(|target| target == GOOGLE_DOC_MIME_TYPE))
        .unwrap_or(false))
}

// --- Managed folder structure ----------------------------------------------

fn app_properties_query_fragment(kind: &str, extra: Option<(&str, &str)>) -> String {
    let mut fragment = format!(
        "appProperties has {{ key='app' and value='{}' }} and appProperties has {{ key='kind' and value='{}' }}",
        escape_drive_literal(APP_PROPERTY_VALUE),
        escape_drive_literal(kind),
    );
    if let Some((key, value)) = extra {
        fragment.push_str(&format!(
            " and appProperties has {{ key='{}' and value='{}' }}",
            escape_drive_literal(key),
            escape_drive_literal(value),
        ));
    }
    fragment
}

async fn find_app_folder(
    token: &str,
    parent_id: Option<&str>,
    kind: &str,
    extra: Option<(&str, &str)>,
) -> Result<Option<DriveFile>, ExportStatus> {
    let mut q = format!(
        "mimeType = '{}' and trashed = false and {}",
        escape_drive_literal(FOLDER_MIME_TYPE),
        app_properties_query_fragment(kind, extra),
    );
    if let Some(parent) = parent_id {
        q.push_str(&format!(
            " and '{}' in parents",
            escape_drive_literal(parent)
        ));
    }

    let url =
        build_files_list_url(&q, "files(id,name)").map_err(|_| ExportStatus::ServiceUnavailable)?;
    let response = get_with_retry(&url, token).await?;
    if !response.status().is_success() {
        return Err(classify_status(response.status()));
    }
    let text = response
        .text()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;
    let list: DriveFileList =
        serde_json::from_str(&text).map_err(|_| ExportStatus::ServiceUnavailable)?;
    // If more than one match somehow exists, `orderBy=createdTime` makes
    // this a deterministic, stable choice; no extras are ever deleted.
    Ok(list.files.into_iter().next())
}

async fn create_app_folder(
    token: &str,
    name: &str,
    parent_id: Option<&str>,
    kind: &str,
    extra: Option<(&str, &str)>,
) -> Result<DriveFile, ExportStatus> {
    let mut app_properties = serde_json::Map::new();
    app_properties.insert("app".to_string(), json!(APP_PROPERTY_VALUE));
    app_properties.insert("kind".to_string(), json!(kind));
    if let Some((key, value)) = extra {
        app_properties.insert(key.to_string(), json!(value));
    }

    let mut metadata = serde_json::Map::new();
    metadata.insert("name".to_string(), json!(name));
    metadata.insert("mimeType".to_string(), json!(FOLDER_MIME_TYPE));
    if let Some(parent) = parent_id {
        metadata.insert("parents".to_string(), json!([parent]));
    }
    metadata.insert("appProperties".to_string(), Value::Object(app_properties));

    let url = build_create_folder_url().map_err(|_| ExportStatus::ServiceUnavailable)?;
    let payload = serde_json::to_vec(&Value::Object(metadata))
        .map_err(|_| ExportStatus::ServiceUnavailable)?;

    // Never retried: see the comment on `get_with_retry`. A later call
    // into this function always searches by app properties first.
    let response = http_client()
        .post(url.as_str())
        .bearer_auth(token)
        .header("Content-Type", "application/json")
        .body(payload)
        .send()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;

    if !response.status().is_success() {
        return Err(classify_status(response.status()));
    }
    let text = response
        .text()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;
    serde_json::from_str(&text).map_err(|_| ExportStatus::ServiceUnavailable)
}

async fn ensure_root_folder(token: &str) -> Result<String, ExportStatus> {
    if let Some(folder) = find_app_folder(token, None, "root", None).await? {
        if let Some(id) = folder.id {
            return Ok(id);
        }
    }
    let created = create_app_folder(token, ROOT_FOLDER_NAME, None, "root", None).await?;
    created.id.ok_or(ExportStatus::ServiceUnavailable)
}

async fn ensure_website_folder(
    token: &str,
    root_id: &str,
    website_id: i64,
    website_name: &str,
) -> Result<String, ExportStatus> {
    let website_id_str = website_id.to_string();
    if let Some(folder) = find_app_folder(
        token,
        Some(root_id),
        "website",
        Some(("website_id", &website_id_str)),
    )
    .await?
    {
        if let Some(id) = folder.id {
            return Ok(id);
        }
    }
    let created = create_app_folder(
        token,
        website_name,
        Some(root_id),
        "website",
        Some(("website_id", &website_id_str)),
    )
    .await?;
    created.id.ok_or(ExportStatus::ServiceUnavailable)
}

// --- Idempotent document resolution -----------------------------------------

fn is_owned_blog_document(file: &DriveFile, queue_item_id_str: &str) -> bool {
    file.mime_type.as_deref() == Some(GOOGLE_DOC_MIME_TYPE)
        && file.trashed != Some(true)
        && file.app_properties.get("app").map(String::as_str) == Some(APP_PROPERTY_VALUE)
        && file.app_properties.get("kind").map(String::as_str) == Some("blog")
        && file.app_properties.get("queue_item_id").map(String::as_str) == Some(queue_item_id_str)
}

async fn verify_existing_document(
    token: &str,
    file_id: &str,
    queue_item_id: i64,
) -> Result<Option<DriveFile>, ExportStatus> {
    if !is_valid_drive_file_id(file_id) {
        return Ok(None);
    }

    let url = build_file_get_url(file_id).map_err(|_| ExportStatus::ServiceUnavailable)?;
    let response = get_with_retry(&url, token).await?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(classify_status(response.status()));
    }
    let text = response
        .text()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;
    let file: DriveFile = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(_) => return Ok(None),
    };

    let queue_item_id_str = queue_item_id.to_string();
    if is_owned_blog_document(&file, &queue_item_id_str) {
        Ok(Some(file))
    } else {
        // An unrelated file (or one Drive can no longer confirm as ours)
        // must never be treated as the target of this export.
        Ok(None)
    }
}

async fn search_document_by_properties(
    token: &str,
    parent_id: &str,
    queue_item_id: i64,
    website_id: i64,
) -> Result<Option<DriveFile>, ExportStatus> {
    let queue_item_id_str = queue_item_id.to_string();
    let website_id_str = website_id.to_string();
    let q = format!(
        "'{}' in parents and mimeType = '{}' and trashed = false and {}",
        escape_drive_literal(parent_id),
        escape_drive_literal(GOOGLE_DOC_MIME_TYPE),
        app_properties_query_fragment("blog", Some(("queue_item_id", &queue_item_id_str)),),
    );
    // `appProperties has` only supports one key/value pair per clause, so
    // the website ID is appended as a second matching clause.
    let q = format!(
        "{q} and appProperties has {{ key='website_id' and value='{}' }}",
        escape_drive_literal(&website_id_str)
    );

    let url = build_files_list_url(
        &q,
        "files(id,name,webViewLink,mimeType,appProperties,trashed)",
    )
    .map_err(|_| ExportStatus::ServiceUnavailable)?;
    let response = get_with_retry(&url, token).await?;
    if !response.status().is_success() {
        return Err(classify_status(response.status()));
    }
    let text = response
        .text()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;
    let list: DriveFileList =
        serde_json::from_str(&text).map_err(|_| ExportStatus::ServiceUnavailable)?;
    Ok(list.files.into_iter().next())
}

async fn resolve_existing_document(
    token: &str,
    parent_id: &str,
    queue_item_id: i64,
    website_id: i64,
    existing_file_id: Option<&str>,
) -> Result<Option<DriveFile>, ExportStatus> {
    if let Some(file_id) = existing_file_id {
        if let Some(file) = verify_existing_document(token, file_id, queue_item_id).await? {
            return Ok(Some(file));
        }
    }
    search_document_by_properties(token, parent_id, queue_item_id, website_id).await
}

// --- Create / update ---------------------------------------------------------

fn blog_app_properties(queue_item_id: i64, website_id: i64) -> Value {
    json!({
        "app": APP_PROPERTY_VALUE,
        "kind": "blog",
        "queue_item_id": queue_item_id.to_string(),
        "website_id": website_id.to_string(),
    })
}

async fn create_document(
    token: &str,
    parent_id: &str,
    request: &ValidatedRequest,
) -> Result<DriveFile, ExportStatus> {
    let metadata = json!({
        "name": request.document_title,
        "mimeType": GOOGLE_DOC_MIME_TYPE,
        "parents": [parent_id],
        "appProperties": blog_app_properties(request.queue_item_id, request.website_id),
    });

    let boundary = choose_boundary(&request.markdown);
    let body = build_multipart_body(&boundary, &metadata, &request.markdown)
        .map_err(|_| ExportStatus::ServiceUnavailable)?;
    let url = build_upload_url(None).map_err(|_| ExportStatus::ServiceUnavailable)?;

    // Never retried: a retry after an indeterminate network/5xx failure
    // here could create a duplicate document. A later retry from the
    // caller always resolves the existing document by app properties
    // first (see `resolve_existing_document`).
    let response = http_client()
        .post(url.as_str())
        .bearer_auth(token)
        .header(
            "Content-Type",
            format!("multipart/related; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;

    if !response.status().is_success() {
        return Err(classify_status(response.status()));
    }
    let text = response
        .text()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;
    serde_json::from_str(&text).map_err(|_| ExportStatus::ServiceUnavailable)
}

async fn update_document(
    token: &str,
    file_id: &str,
    request: &ValidatedRequest,
) -> Result<DriveFile, ExportStatus> {
    // Deliberately omits `mimeType`/`parents`: an update must never move
    // the document or change its type, only its name, properties, and
    // content.
    let metadata = json!({
        "name": request.document_title,
        "appProperties": blog_app_properties(request.queue_item_id, request.website_id),
    });

    let boundary = choose_boundary(&request.markdown);
    let body = build_multipart_body(&boundary, &metadata, &request.markdown)
        .map_err(|_| ExportStatus::ServiceUnavailable)?;
    let url = build_upload_url(Some(file_id)).map_err(|_| ExportStatus::ServiceUnavailable)?;

    // Also never retried, for the same reason as `create_document`.
    let response = http_client()
        .patch(url.as_str())
        .bearer_auth(token)
        .header(
            "Content-Type",
            format!("multipart/related; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;

    if !response.status().is_success() {
        return Err(classify_status(response.status()));
    }
    let text = response
        .text()
        .await
        .map_err(|_| ExportStatus::NetworkError)?;
    serde_json::from_str(&text).map_err(|_| ExportStatus::ServiceUnavailable)
}

// --- Public command ------------------------------------------------------

/// Exports a blog's Markdown content to a Google Doc inside the app's
/// managed "Blog Automation/{Website Name}" folder in My Drive, updating
/// the existing document for this queue item if one is found rather than
/// creating a duplicate.
#[tauri::command]
pub async fn export_blog_to_google_doc(request: ExportGoogleDocRequest) -> ExportGoogleDocResult {
    let validated = match validate_request(&request) {
        Ok(value) => value,
        Err(result) => return result,
    };

    let config = match credentials::get_google_oauth_client() {
        Ok(Some(config)) => config,
        Ok(None) => return result_for(ExportStatus::NotConfigured),
        Err(_) => {
            return result_with_message(
                ExportStatus::ServiceUnavailable,
                "Could not access the secure credential store.",
            );
        }
    };
    let refresh_token = match credentials::get_google_refresh_token() {
        Ok(Some(token)) => token,
        Ok(None) => return result_for(ExportStatus::Disconnected),
        Err(_) => {
            return result_with_message(
                ExportStatus::ServiceUnavailable,
                "Could not access the secure credential store.",
            );
        }
    };

    let access_token = match refresh_access_token(&config, &refresh_token).await {
        Ok(token) => token,
        Err(status) => return result_for(map_connection_status(status)),
    };

    match markdown_import_supported(&access_token).await {
        Ok(true) => {}
        Ok(false) => {
            return result_with_message(
                ExportStatus::ServiceUnavailable,
                "Google Drive cannot currently convert Markdown into a Google Doc.",
            );
        }
        Err(status) => return result_for(status),
    }

    let root_folder_id = match ensure_root_folder(&access_token).await {
        Ok(id) => id,
        Err(status) => return result_for(status),
    };
    let website_folder_id = match ensure_website_folder(
        &access_token,
        &root_folder_id,
        validated.website_id,
        &validated.website_name,
    )
    .await
    {
        Ok(id) => id,
        Err(status) => return result_for(status),
    };

    let existing = match resolve_existing_document(
        &access_token,
        &website_folder_id,
        validated.queue_item_id,
        validated.website_id,
        validated.existing_file_id.as_deref(),
    )
    .await
    {
        Ok(value) => value,
        Err(status) => return result_for(status),
    };

    let (file, created) = match existing {
        Some(file) => {
            let file_id = match file.id {
                Some(id) => id,
                None => {
                    return result_with_message(
                        ExportStatus::ServiceUnavailable,
                        "Google Drive returned an incomplete file reference.",
                    );
                }
            };
            match update_document(&access_token, &file_id, &validated).await {
                Ok(updated) => (updated, false),
                Err(status) => return result_for(status),
            }
        }
        None => match create_document(&access_token, &website_folder_id, &validated).await {
            Ok(created) => (created, true),
            Err(status) => return result_for(status),
        },
    };

    ExportGoogleDocResult {
        status: ExportStatus::Success.as_str().to_string(),
        message: if created {
            "Blog exported to a new Google Doc.".to_string()
        } else {
            "Blog exported to the existing Google Doc.".to_string()
        },
        file_id: file.id,
        file_name: file.name,
        web_view_link: file.web_view_link,
        created,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_request() -> ExportGoogleDocRequest {
        ExportGoogleDocRequest {
            queue_item_id: 42,
            website_id: 7,
            website_name: "  Example Co  ".to_string(),
            document_title: "  My Blog Title  ".to_string(),
            markdown: "  # Hello\n\nBody text.  ".to_string(),
            existing_file_id: None,
        }
    }

    // --- Input validation ---

    #[test]
    fn validate_request_accepts_valid_input() {
        let validated = validate_request(&sample_request()).unwrap();
        assert_eq!(validated.website_name, "Example Co");
        assert_eq!(validated.document_title, "My Blog Title");
        assert_eq!(validated.markdown, "# Hello\n\nBody text.");
        assert_eq!(validated.existing_file_id, None);
    }

    #[test]
    fn validate_request_rejects_non_positive_queue_item_id() {
        let mut request = sample_request();
        request.queue_item_id = 0;
        let result = validate_request(&request).unwrap_err();
        assert_eq!(result.status, "invalid_request");
    }

    #[test]
    fn validate_request_rejects_non_positive_website_id() {
        let mut request = sample_request();
        request.website_id = -1;
        let result = validate_request(&request).unwrap_err();
        assert_eq!(result.status, "invalid_request");
    }

    #[test]
    fn validate_request_rejects_blank_fields() {
        let mut request = sample_request();
        request.website_name = "   ".to_string();
        assert!(validate_request(&request).is_err());

        let mut request = sample_request();
        request.document_title = "".to_string();
        assert!(validate_request(&request).is_err());

        let mut request = sample_request();
        request.markdown = "   ".to_string();
        assert!(validate_request(&request).is_err());
    }

    #[test]
    fn validate_request_rejects_oversized_markdown() {
        let mut request = sample_request();
        request.markdown = "a".repeat(MAX_MARKDOWN_BYTES + 1);
        let result = validate_request(&request).unwrap_err();
        assert_eq!(result.status, "invalid_request");
    }

    #[test]
    fn validate_request_drops_malformed_existing_file_id_instead_of_rejecting() {
        let mut request = sample_request();
        request.existing_file_id = Some("not a valid id!".to_string());
        let validated = validate_request(&request).unwrap();
        assert_eq!(validated.existing_file_id, None);
    }

    #[test]
    fn validate_request_keeps_valid_existing_file_id() {
        let mut request = sample_request();
        request.existing_file_id = Some(" 1abcXYZ_-9 ".to_string());
        let validated = validate_request(&request).unwrap();
        assert_eq!(validated.existing_file_id.as_deref(), Some("1abcXYZ_-9"));
    }

    // --- Safe file-ID validation ---

    #[test]
    fn file_id_validation_accepts_typical_drive_ids() {
        assert!(is_valid_drive_file_id("1A2b3C-_xyz"));
    }

    #[test]
    fn file_id_validation_rejects_unsafe_characters() {
        assert!(!is_valid_drive_file_id("../etc/passwd"));
        assert!(!is_valid_drive_file_id("abc def"));
        assert!(!is_valid_drive_file_id("abc'or'1'='1"));
        assert!(!is_valid_drive_file_id(""));
    }

    #[test]
    fn file_id_validation_rejects_overly_long_ids() {
        let long_id = "a".repeat(MAX_FILE_ID_LENGTH + 1);
        assert!(!is_valid_drive_file_id(&long_id));
    }

    // --- Safe Drive query construction ---

    #[test]
    fn escape_drive_literal_escapes_quotes_and_backslashes() {
        assert_eq!(escape_drive_literal("O'Brien"), "O\\'Brien");
        assert_eq!(escape_drive_literal("back\\slash"), "back\\\\slash");
    }

    #[test]
    fn files_list_url_percent_encodes_the_query_value() {
        let q = "name = 'Has Spaces & Quotes\\'' and trashed = false";
        let url = build_files_list_url(q, "files(id,name)").unwrap();
        // The raw URL must never contain a literal space or ampersand
        // that isn't part of query-parameter separation.
        assert!(!url.as_str().contains(' '));
        // Re-parsing the URL's own query pairs must round-trip back to
        // the exact original value, proving it was encoded through the
        // builder rather than concatenated in by hand.
        let decoded_q = url
            .query_pairs()
            .find(|(key, _)| key == "q")
            .map(|(_, value)| value.into_owned());
        assert_eq!(decoded_q.as_deref(), Some(q));
    }

    #[test]
    fn app_properties_query_fragment_includes_extra_pair() {
        let fragment = app_properties_query_fragment("website", Some(("website_id", "7")));
        assert!(fragment.contains("key='app' and value='blog-automation'"));
        assert!(fragment.contains("key='kind' and value='website'"));
        assert!(fragment.contains("key='website_id' and value='7'"));
    }

    // --- Multipart body structure ---

    #[test]
    fn multipart_body_contains_two_correctly_ordered_parts() {
        let metadata = json!({"name": "Doc"});
        let body = build_multipart_body("BOUNDARY123", &metadata, "# Content").unwrap();
        let text = String::from_utf8(body).unwrap();

        let metadata_index = text.find("application/json").unwrap();
        let markdown_index = text.find("text/markdown").unwrap();
        assert!(metadata_index < markdown_index);
        assert!(text.contains("\"name\":\"Doc\""));
        assert!(text.contains("# Content"));
        assert!(text.starts_with("--BOUNDARY123\r\n"));
        assert!(text.ends_with("--BOUNDARY123--"));
    }

    // --- Unique boundary collision rejection ---

    #[test]
    fn multipart_body_rejects_a_boundary_that_occurs_in_the_markdown() {
        let metadata = json!({"name": "Doc"});
        let markdown = "some text with BOUNDARY123 inside it";
        let result = build_multipart_body("BOUNDARY123", &metadata, markdown);
        assert!(result.is_err());
    }

    #[test]
    fn choose_boundary_never_collides_with_its_input() {
        let markdown = "arbitrary markdown content".repeat(50);
        let boundary = choose_boundary(&markdown);
        assert!(!markdown.contains(&boundary));
    }

    // --- Successful response parsing ---

    #[test]
    fn parses_a_successful_file_response() {
        let text = json!({
            "id": "file123",
            "name": "My Doc",
            "mimeType": GOOGLE_DOC_MIME_TYPE,
            "trashed": false,
            "webViewLink": "https://docs.google.com/document/d/file123",
            "appProperties": {"app": "blog-automation", "kind": "blog", "queue_item_id": "42", "website_id": "7"}
        })
        .to_string();
        let file: DriveFile = serde_json::from_str(&text).unwrap();
        assert_eq!(file.id.as_deref(), Some("file123"));
        assert!(is_owned_blog_document(&file, "42"));
        assert!(!is_owned_blog_document(&file, "99"));
    }

    #[test]
    fn parses_a_successful_import_formats_response() {
        let text = json!({
            "importFormats": {
                "text/markdown": ["application/vnd.google-apps.document"],
                "text/csv": ["application/vnd.google-apps.spreadsheet"]
            }
        })
        .to_string();
        let body: DriveAboutImportFormats = serde_json::from_str(&text).unwrap();
        assert!(body
            .import_formats
            .get("text/markdown")
            .unwrap()
            .iter()
            .any(|target| target == GOOGLE_DOC_MIME_TYPE));
    }

    // --- Malformed response handling ---

    #[test]
    fn malformed_file_json_does_not_panic_and_fails_to_parse() {
        let result = serde_json::from_str::<DriveFile>("not json at all");
        assert!(result.is_err());
    }

    #[test]
    fn empty_file_list_json_defaults_to_no_files() {
        let list: DriveFileList = serde_json::from_str("{}").unwrap();
        assert!(list.files.is_empty());
    }

    #[test]
    fn missing_import_formats_defaults_to_empty_map() {
        let body: DriveAboutImportFormats = serde_json::from_str("{}").unwrap();
        assert!(body.import_formats.is_empty());
    }

    #[test]
    fn classify_status_maps_documented_codes() {
        assert_eq!(
            classify_status(reqwest::StatusCode::UNAUTHORIZED),
            ExportStatus::ReconnectRequired
        );
        assert_eq!(
            classify_status(reqwest::StatusCode::FORBIDDEN),
            ExportStatus::PermissionDenied
        );
        assert_eq!(
            classify_status(reqwest::StatusCode::TOO_MANY_REQUESTS),
            ExportStatus::RateLimited
        );
        assert_eq!(
            classify_status(reqwest::StatusCode::INTERNAL_SERVER_ERROR),
            ExportStatus::ServiceUnavailable
        );
        assert_eq!(
            classify_status(reqwest::StatusCode::BAD_REQUEST),
            ExportStatus::InvalidRequest
        );
    }

    #[test]
    fn sanitize_display_name_strips_control_characters_and_collapses_whitespace() {
        assert_eq!(
            sanitize_display_name("  Line one\nLine\ttwo  "),
            "Line one Line two"
        );
        assert_eq!(sanitize_display_name("Café — Ünïcödé"), "Café — Ünïcödé");
    }
}
