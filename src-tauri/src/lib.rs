mod commands;
mod config;
mod error;
mod fsutil;
mod project;

use std::sync::Mutex;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            project: Mutex::new(None),
            config_path: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_config,
            commands::save_config,
            commands::default_projects_root,
            commands::list_recent_projects,
            commands::create_project,
            commands::open_project,
            commands::save_manifest,
            commands::load_sheet,
            commands::save_sheet,
            commands::save_history,
            commands::list_history,
            commands::localize_attachment,
            commands::download_attachment,
            commands::read_attachment_bytes,
            commands::save_image_asset,
            commands::read_text_file_preview,
            commands::reveal_in_file_manager,
            commands::open_path_external,
            commands::path_exists,
            commands::store_secret,
            commands::get_secret,
            commands::delete_secret,
        ])
        .plugin(tauri_plugin_dialog::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
