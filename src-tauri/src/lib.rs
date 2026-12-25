pub mod commands;
pub mod service;

use std::sync::{Arc, Mutex};

use commands::AppState;
use service::AppService;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState {
        service: Arc::new(AppService::new()),
        watcher: Mutex::new(None),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::vault_open,
            commands::vault_create_sample,
            commands::vault_list_tree,
            commands::vault_rebuild_index,
            commands::vault_writing_stats,
            commands::note_read,
            commands::note_create,
            commands::folder_create,
            commands::note_save,
            commands::note_patch_frontmatter,
            commands::note_patch_columns,
            commands::note_rename,
            commands::note_delete,
            commands::asset_save_clipboard,
            commands::asset_read_data_url,
            commands::search_notes,
            commands::note_backlinks,
            commands::note_outline,
            commands::wikilink_suggest,
            commands::tag_list,
            commands::graph_query,
            commands::graph_local,
            commands::graph_find_paths,
            commands::graph_suggestions,
            commands::graph_health,
            commands::graph_insert_wikilink,
            commands::graph_list_presets,
            commands::graph_save_preset,
            commands::graph_delete_preset,
            commands::db_list,
            commands::db_create,
            commands::db_read_view,
            commands::db_update_spec,
            commands::db_update_cell,
            commands::db_create_row,
            commands::app_get_settings,
            commands::app_set_settings,
            commands::dialog_pick_folder,
            commands::shell_reveal_in_explorer,
            commands::shell_open_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Yundian desktop application");
}
