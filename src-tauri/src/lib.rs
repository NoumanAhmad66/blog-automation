// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
use tauri_plugin_sql::{Migration, MigrationKind};

mod connection;
mod credentials;
mod generation;
mod google_drive;
mod google_drive_export;
mod models;
use connection::test_provider_connection;
use credentials::{delete_provider_api_key, has_provider_api_key, save_provider_api_key};
use generation::generate_text;
use google_drive::{
    connect_google_drive, delete_google_oauth_client, disconnect_google_drive,
    get_google_drive_status, has_google_oauth_client, save_google_oauth_client,
};
use google_drive_export::export_blog_to_google_doc;
use models::list_provider_models;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![Migration {
        version: 1,
        description: "create_website_profiles",
        sql: "CREATE TABLE website_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            website_name TEXT NOT NULL,
            website_url TEXT NOT NULL,
            business_type TEXT NOT NULL,
            target_locations TEXT NOT NULL,
            monthly_blog_target INTEGER NOT NULL DEFAULT 6,
            brand_content_guide TEXT NOT NULL,
            verified_facts TEXT NOT NULL,
            required_blog_structure TEXT NOT NULL,
            default_word_count INTEGER NOT NULL DEFAULT 1000,
            brand_voice TEXT NOT NULL,
            special_instructions TEXT NOT NULL DEFAULT '',
            off_limits TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX idx_website_profiles_website_name ON website_profiles (website_name);",
        kind: MigrationKind::Up,
    }, Migration {
        version: 2,
        description: "create_blog_queue_items",
        sql: "CREATE TABLE blog_queue_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            website_profile_id INTEGER NOT NULL REFERENCES website_profiles(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            primary_keyword TEXT NOT NULL,
            target_location_override TEXT,
            word_count_override INTEGER,
            special_instructions TEXT,
            status TEXT NOT NULL DEFAULT 'queued',
            draft_content TEXT,
            final_content TEXT,
            qa_report TEXT,
            error_message TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX idx_blog_queue_items_website_profile_id ON blog_queue_items (website_profile_id);
        CREATE INDEX idx_blog_queue_items_status ON blog_queue_items (status);
        CREATE INDEX idx_blog_queue_items_created_at ON blog_queue_items (created_at);",
        kind: MigrationKind::Up,
    }, Migration {
        version: 3,
        description: "create_ai_configuration",
        sql: "CREATE TABLE ai_configuration (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            writer_provider TEXT,
            writer_model TEXT,
            reviewer_provider TEXT,
            reviewer_model TEXT,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );",
        kind: MigrationKind::Up,
    }, Migration {
        version: 4,
        description: "add_blog_queue_generation_metadata",
        sql: "ALTER TABLE blog_queue_items ADD COLUMN writer_provider TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN writer_model TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN reviewer_provider TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN reviewer_model TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN input_tokens INTEGER;
        ALTER TABLE blog_queue_items ADD COLUMN output_tokens INTEGER;
        ALTER TABLE blog_queue_items ADD COLUMN generation_started_at TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN generation_completed_at TEXT;",
        kind: MigrationKind::Up,
    }, Migration {
        version: 5,
        description: "add_blog_queue_qa_timestamps",
        sql: "ALTER TABLE blog_queue_items ADD COLUMN qa_edited_at TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN approved_at TEXT;",
        kind: MigrationKind::Up,
    }, Migration {
        version: 6,
        description: "add_blog_queue_google_drive_export",
        sql: "ALTER TABLE blog_queue_items ADD COLUMN google_drive_file_id TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN google_drive_web_view_link TEXT;
        ALTER TABLE blog_queue_items ADD COLUMN google_drive_exported_at TEXT;",
        kind: MigrationKind::Up,
    }];

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:blog-automation.db", migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            greet,
            save_provider_api_key,
            has_provider_api_key,
            delete_provider_api_key,
            test_provider_connection,
            list_provider_models,
            generate_text,
            save_google_oauth_client,
            has_google_oauth_client,
            delete_google_oauth_client,
            connect_google_drive,
            get_google_drive_status,
            disconnect_google_drive,
            export_blog_to_google_doc
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
