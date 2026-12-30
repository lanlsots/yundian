pub mod commands;
pub mod service;

use std::sync::{Arc, Mutex};

use commands::AppState;
use service::AppService;
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let svc = Arc::new(AppService::new());
    // Capture any `.md`/`.markdown` path passed when Windows launches Yundian by double-click.
    let _ = svc.ingest_external_args(std::env::args());

    let state = AppState {
        service: Arc::clone(&svc),
        watcher: Mutex::new(None),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let st = app.state::<AppState>();
            let opened = st.service.ingest_external_args(args);
            for path in opened {
                let _ = app.emit("external-file://open", path);
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(drop_event) = event {
                match drop_event {
                    tauri::DragDropEvent::Enter { paths, .. } => {
                        if !paths.is_empty() {
                            let _ = window.emit("drag-drop://state", true);
                        }
                    }
                    tauri::DragDropEvent::Leave => {
                        let _ = window.emit("drag-drop://state", false);
                    }
                    tauri::DragDropEvent::Drop { paths, .. } => {
                        let _ = window.emit("drag-drop://state", false);
                        let st = window.state::<AppState>();
                        let res = st.service.ingest_dropped_paths(paths);
                        let had_images = !res.image_rel_paths.is_empty();
                        if had_images {
                            let _ = window.emit("external-image://insert", &res.image_rel_paths);
                        }
                        if !res.opened_files.is_empty() {
                            for file_path in res.opened_files {
                                let _ = window.emit("external-file://open", file_path);
                            }
                        } else if let Some(vault_dir) = res.vault_dir {
                            let _ = window.emit("external-folder://open", vault_dir);
                        } else if !had_images && res.ignored_count > 0 {
                            let _ = window.emit("drag-drop://unsupported", res.ignored_count);
                        }
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_open,
            commands::vault_create_sample,
            commands::vault_list_tree,
            commands::vault_rebuild_index,
            commands::vault_writing_stats,
            commands::note_read,
            commands::note_create,
            commands::folder_create,
            commands::folder_rename,
            commands::folder_delete,
            commands::note_save,
            commands::note_patch_frontmatter,
            commands::note_patch_columns,
            commands::note_rename,
            commands::note_delete,
            commands::trash_list,
            commands::trash_restore,
            commands::trash_purge,
            commands::take_pending_external_files,
            commands::standalone_read,
            commands::standalone_save,
            commands::dialog_pick_markdown_file,
            commands::dialog_save_html,
            commands::dialog_save_file,
            commands::file_assoc_status,
            commands::file_assoc_register,
            commands::import_preview,
            commands::import_execute,
            commands::plugins_list,
            commands::dialog_pick_import_file,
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
