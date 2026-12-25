use std::path::PathBuf;

use core_index::IndexStore;
use core_model::{RelPath, SearchQuery};
use core_query::{execute_database_view, parse_database_spec};
use core_search::{SearchEngine, SqliteFts5Search};
use core_vault::VaultManager;
use tempfile::tempdir;

#[test]
fn sample_vault_end_to_end() {
    let fixture_root =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/vault_sample");
    let cache = tempdir().unwrap();
    let vault = VaultManager::open_with_cache_dir(&fixture_root, cache.path()).unwrap();

    let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
    let stats = store.sync_vault(&vault).unwrap();
    assert_eq!(stats.notes_indexed, 4);
    assert_eq!(stats.dbs_indexed, 1);
    assert!(stats.links_resolved >= 4);

    // Backlinks to 架构设计.md from 欢迎.md
    let backlinks = store.backlinks_for("架构设计.md").unwrap();
    assert!(backlinks.iter().any(|b| b.src_rel_path == "欢迎.md"));

    // Database query & kanban
    let (db_yaml, _) = vault
        .read_text(&RelPath::parse("Projects/_db.ydbase.yaml").unwrap())
        .unwrap();
    let spec = parse_database_spec(&db_yaml).unwrap();
    let table = execute_database_view(
        &store,
        "Projects/_db.ydbase.yaml",
        &spec,
        Some("main-table"),
    )
    .unwrap();
    assert_eq!(table.total_rows, 2);
    assert_eq!(table.rows[0].title, "M0 内核实现");
    assert_eq!(
        table.rows[0].relations["owner_doc"][0].rel_path.as_deref(),
        Some("架构设计.md")
    );

    let board = execute_database_view(
        &store,
        "Projects/_db.ydbase.yaml",
        &spec,
        Some("main-board"),
    )
    .unwrap();
    assert_eq!(board.kanban_columns.len(), 3); // todo, doing, done

    // Search ignores fake links/tags in code fences
    let engine = SqliteFts5Search::new(&store);
    let hits = engine
        .search(&SearchQuery {
            text: "无损写回".into(),
            tag: None,
            path_prefix: None,
            limit: 10,
        })
        .unwrap();
    assert!(!hits.is_empty());
    assert!(hits.iter().any(|h| h.rel_path == "架构设计.md"));
}
