use std::collections::BTreeMap;
use std::fs;

use core_model::{DatabaseSpec, FilterExpr, FilterOp, PropertyValue, SearchQuery};
use core_parser::parse_markdown;
use tempfile::tempdir;
use yundian_desktop_lib::service::{AppService, is_safe_external_url};

fn setup_service() -> (tempfile::TempDir, tempfile::TempDir, AppService) {
    let vault_dir = tempdir().unwrap();
    let cache_dir = tempdir().unwrap();
    let settings_path = cache_dir.path().join("settings.json");
    let svc = AppService::with_settings_path(settings_path);
    svc.open_vault(vault_dir.path().to_str().unwrap(), Some(cache_dir.path()))
        .unwrap();
    (vault_dir, cache_dir, svc)
}

#[test]
fn rejects_path_traversal_reserved_windows_names_and_bad_chars() {
    let (_v, _c, svc) = setup_service();
    let bad_paths = [
        "../escape.md",
        "folder/../../escape.md",
        "C:\\Windows\\win.ini",
        "/etc/passwd",
        "CON.md",
        "con",
        "PRN.md",
        "AUX.md",
        "NUL.md",
        "COM1.md",
        "LPT9.md",
        "bad<name>.md",
        "bad>name.md",
        "bad:name.md",
        "bad|name.md",
        "bad?name.md",
        "bad*name.md",
        "trailing. ",
        "trailing.",
        "null\0byte.md",
    ];
    for path in bad_paths {
        let res = svc.create_note(path, Some("nope"));
        assert!(res.is_err(), "expected rejection for path: {path:?}");
        let rd = svc.read_note(path);
        assert!(rd.is_err(), "expected read rejection for path: {path:?}");
    }
}

#[test]
fn blocks_unsafe_external_url_schemes() {
    assert!(!is_safe_external_url("javascript:alert(1)"));
    assert!(!is_safe_external_url("JAVASCRIPT:alert(1)"));
    assert!(!is_safe_external_url("file:///C:/Windows/System32/cmd.exe"));
    assert!(!is_safe_external_url(
        "data:text/html,<script>alert(1)</script>"
    ));
    assert!(!is_safe_external_url("cmd://calc"));
    assert!(!is_safe_external_url("vbscript:msgbox(1)"));
    assert!(is_safe_external_url("https://example.com"));
    assert!(is_safe_external_url("http://127.0.0.1:8080/ok"));
    assert!(is_safe_external_url("mailto:hello@example.com"));
}

#[test]
fn enforces_conflict_detection_on_note_save_and_db_cell_update() {
    let (vdir, _c, svc) = setup_service();
    let db = svc.create_database("Tasks", "任务").unwrap();
    let row = svc
        .create_database_row(
            &db,
            "冲突测试",
            BTreeMap::from([("status".into(), PropertyValue::Text("todo".into()))]),
        )
        .unwrap();

    // Simulate external tool editing the file on disk.
    let abs = vdir.path().join(row.rel_path.replace('/', "\\"));
    let external_text = "---\ntitle: 冲突测试\nstatus: doing\n---\n\n外部修改内容\n";
    fs::write(&abs, external_text).unwrap();

    // Saving with stale SHA must fail with Conflict and NOT overwrite disk.
    let save_err = svc
        .save_note(&row.rel_path, "stale overwrite", Some(&row.content_sha))
        .unwrap_err();
    assert_eq!(save_err.code, "conflict");
    assert!(save_err.conflict.is_some());
    assert_eq!(fs::read_to_string(&abs).unwrap(), external_text);

    // Updating a database cell with stale SHA must also fail with Conflict.
    let cell_err = svc
        .update_database_cell(
            &db,
            &row.rel_path,
            "status",
            PropertyValue::Text("done".into()),
            Some(&row.content_sha),
        )
        .unwrap_err();
    assert_eq!(cell_err.code, "conflict");
    assert_eq!(fs::read_to_string(&abs).unwrap(), external_text);
}

#[test]
fn lossless_roundtrip_across_bom_crlf_comments_columns_and_rename() {
    let (vdir, _c, svc) = setup_service();
    let db = svc.create_database("Work", "工作").unwrap();

    let raw_target = "\u{feff}---\r\n# 顶部注释\r\ntitle: '目标文档'\r\nstatus: todo  # 行内注释\r\ntags:\r\n  - rust\r\n---\r\n\r\n* 星号列表保留\r\n\r\n:::columns [50, 50]\r\n:::column\r\n左栏内容\r\n:::\r\n:::column\r\n右栏内容\r\n:::\r\n:::\r\n";
    svc.create_note("Work/目标文档.md", Some(raw_target))
        .unwrap();

    let ref_note =
        "引用 [[目标文档#小节|别名]] 与 `[[目标文档]]`\r\n```md\r\n[[目标文档]]\r\n```\r\n";
    svc.create_note("引用者.md", Some(ref_note)).unwrap();

    // 1. Database cell edit must preserve BOM, CRLF, top comment, inline comment, single quotes, `*` bullet.
    let doc_before = svc.read_note("Work/目标文档.md").unwrap();
    svc.update_database_cell(
        &db,
        "Work/目标文档.md",
        "status",
        PropertyValue::Text("done".into()),
        Some(&doc_before.content_sha),
    )
    .unwrap();
    let after_cell = fs::read_to_string(vdir.path().join("Work\\目标文档.md")).unwrap();
    assert!(after_cell.starts_with("\u{feff}---\r\n# 顶部注释\r\n"));
    assert!(after_cell.contains("title: '目标文档'\r\n"));
    assert!(after_cell.contains("status: done  # 行内注释\r\n"));
    assert!(after_cell.contains("* 星号列表保留\r\n"));

    // 2. Column resize must touch ONLY header widths.
    let parsed = parse_markdown(&after_cell);
    let doc2 = svc.read_note("Work/目标文档.md").unwrap();
    svc.patch_columns(
        "Work/目标文档.md",
        parsed.columns[0].span,
        &[35, 65],
        Some(&doc2.content_sha),
    )
    .unwrap();
    let after_col = fs::read_to_string(vdir.path().join("Work\\目标文档.md")).unwrap();
    assert!(after_col.contains(":::columns [35, 65]\r\n"));
    assert!(after_col.contains("status: done  # 行内注释\r\n"));

    // 3. Rename with backlink rewrite preserves heading/alias and skips code fences.
    let ren = svc
        .rename_note("Work/目标文档.md", "Work/新目标.md", true)
        .unwrap();
    assert_eq!(ren.updated_files, 1);
    assert_eq!(ren.updated_links, 1);
    let after_ref = fs::read_to_string(vdir.path().join("引用者.md")).unwrap();
    assert_eq!(
        after_ref,
        "引用 [[新目标#小节|别名]] 与 `[[目标文档]]`\r\n```md\r\n[[目标文档]]\r\n```\r\n"
    );
}

#[test]
fn resists_sql_injection_fts_operator_injection_and_corrupt_inputs() {
    let (_v, cdir, svc) = setup_service();
    let db = svc.create_database("DB", "测试库").unwrap();
    svc.create_note(
        "DB/正常笔记.md",
        Some("---\ntitle: 正常笔记\nstatus: todo\n---\n\n云点双链数据库 100%_test\\slash\n"),
    )
    .unwrap();
    svc.create_note(
        "DB/损坏笔记.md",
        Some("---\ntitle: [unclosed\n---\n\n:::columns [50, 50]\n:::column\n未闭合\n"),
    )
    .unwrap();

    // Adversarial FTS5 & LIKE queries must never error or panic.
    let evil_queries = [
        "\"",
        "\"\"",
        "NEAR(a b)",
        "a OR b NOT c",
        "'; DROP TABLE notes; --",
        "' OR '1'='1",
        "()[]{}",
        "foo*bar()",
        "100%_test",
        "\\slash",
        "云",
        "双链",
        "数据库",
        "C++",
    ];
    for q in evil_queries {
        let res = svc.search_notes(SearchQuery {
            text: q.into(),
            tag: None,
            path_prefix: None,
            limit: 20,
        });
        assert!(
            res.is_ok(),
            "search crashed on adversarial query {q:?}: {res:?}"
        );
    }

    // Exact LIKE wildcard escaping must match literal `100%_test`.
    let wild = svc
        .search_notes(SearchQuery {
            text: "100%_test".into(),
            tag: None,
            path_prefix: None,
            limit: 10,
        })
        .unwrap();
    assert_eq!(wild.len(), 1);
    assert_eq!(wild[0].rel_path, "DB/正常笔记.md");

    // Adversarial SQL injection inside .ydbase.yaml FilterExpr.
    let view_res = svc.read_database_view(&db, Some("main-table")).unwrap();
    let mut spec: DatabaseSpec = view_res.spec;
    spec.views[0].filters.push(FilterExpr::Condition {
        field: "title".into(),
        op: FilterOp::Contains,
        value: Some(serde_json::json!("'; DROP TABLE notes; --")),
    });
    svc.update_database_spec(&db, spec).unwrap();
    let injected_view = svc.read_database_view(&db, Some("main-table")).unwrap();
    assert_eq!(injected_view.total_rows, 0);

    // Table must still exist and hold both notes.
    let check_all = svc
        .search_notes(SearchQuery {
            text: "云点".into(),
            tag: None,
            path_prefix: None,
            limit: 10,
        })
        .unwrap();
    assert_eq!(check_all.len(), 1);

    // Cell validation rejects bad types & schemes.
    let row = svc.read_note("DB/正常笔记.md").unwrap();
    assert!(
        svc.update_database_cell(
            &db,
            &row.rel_path,
            "status",
            PropertyValue::Text("hacked".into()),
            None,
        )
        .is_err()
    );
    assert!(
        svc.update_database_cell(
            &db,
            &row.rel_path,
            "due",
            PropertyValue::Text("2026-99-99".into()),
            None,
        )
        .is_err()
    );
    assert!(
        svc.update_database_cell(
            &db,
            &row.rel_path,
            "link",
            PropertyValue::Text("javascript:alert(1)".into()),
            None,
        )
        .is_err()
    );

    // Clipboard upload rejects SVG/EXE/invalid base64.
    assert!(svc.save_clipboard_image("AAAA", "svg").is_err());
    assert!(svc.save_clipboard_image("AAAA", "exe").is_err());
    assert!(svc.save_clipboard_image("not!!!base64", "png").is_err());

    let _ = cdir;
}

#[test]
fn soft_delete_preserves_file_in_trash_and_updates_index() {
    let (vdir, _c, svc) = setup_service();
    svc.create_note("可恢复.md", Some("# 重要内容\n")).unwrap();
    let trash_path = svc.delete_note("可恢复.md").unwrap();
    assert!(std::path::Path::new(&trash_path).exists());
    assert!(!vdir.path().join("可恢复.md").exists());
    assert!(svc.read_note("可恢复.md").is_err());
    let hits = svc
        .search_notes(SearchQuery {
            text: "重要内容".into(),
            tag: None,
            path_prefix: None,
            limit: 10,
        })
        .unwrap();
    assert!(hits.is_empty());
}

#[test]
fn handles_empty_vault_and_duplicate_stems_during_rename() {
    let (vdir, _c, svc) = setup_service();
    assert!(svc.list_tree().unwrap().is_empty());
    assert!(svc.list_databases().unwrap().is_empty());
    assert!(svc.list_tags().unwrap().is_empty());

    // Duplicate stems in different folders: renaming Notes/Dup.md should rewrite
    // path-qualified `[[Notes/Dup]]` without hijacking `[[Projects/Dup]]`.
    svc.create_note("Notes/Dup.md", Some("# Notes Dup\n"))
        .unwrap();
    svc.create_note("Projects/Dup.md", Some("# Projects Dup\n"))
        .unwrap();
    svc.create_note(
        "Index.md",
        Some("Link1: [[Notes/Dup]]\nLink2: [[Projects/Dup]]\n"),
    )
    .unwrap();

    svc.rename_note("Notes/Dup.md", "Notes/DupNew.md", true)
        .unwrap();
    let idx = fs::read_to_string(vdir.path().join("Index.md")).unwrap();
    assert!(idx.contains("Link1: [[Notes/DupNew]]"), "got: {idx}");
    assert!(idx.contains("Link2: [[Projects/Dup]]"), "got: {idx}");
}

#[test]
fn graph_insert_wikilink_presets_and_db_scope_adversarial() {
    use core_model::{GraphLayoutMode, GraphScope, GraphViewPreset, GraphWeightMode};

    let (vdir, _c, svc) = setup_service();
    let db = svc.create_database("Research", "研究库").unwrap();
    let target = svc
        .create_note(
            "Research/核心概念.md",
            Some("---\ntitle: 核心概念\nmaturity: evergreen\n---\r\n# 核心概念\r\n\r\n定义。\r\n"),
        )
        .unwrap();
    let src = svc
        .create_note(
            "Research/草稿笔记.md",
            Some("\u{feff}---\r\ntitle: 草稿笔记\r\nstatus: todo # keep\r\n---\r\n\r\n这里提到了 核心概念 但还没加双链。\r\n"),
        )
        .unwrap();
    svc.create_note("Other/外部.md", Some("# 外部\n\n不在研究库内。\n"))
        .unwrap();

    // 1. Database-scoped graph matches only Research database rows.
    let scoped = svc
        .graph_query(GraphScope {
            db_rel_path: Some(db.clone()),
            ..GraphScope::default()
        })
        .unwrap();
    let scoped_paths: Vec<_> = scoped
        .nodes
        .iter()
        .filter_map(|n| n.rel_path.as_deref())
        .collect();
    assert!(scoped_paths.contains(&"Research/核心概念.md"));
    assert!(scoped_paths.contains(&"Research/草稿笔记.md"));
    assert!(!scoped_paths.contains(&"Other/外部.md"));

    // 2. Unlinked mention span shifts cleanly past BOM + CRLF frontmatter.
    let sug = svc.graph_suggestions(&target.rel_path, 10).unwrap();
    assert_eq!(sug.unlinked_mentions.len(), 1);
    let m = &sug.unlinked_mentions[0];
    assert_eq!(m.matched_text, "核心概念");

    // Stale SHA must be rejected with conflict.
    let err = svc
        .graph_insert_wikilink(
            &src.rel_path,
            &target.rel_path,
            Some(m.span),
            Some(&m.matched_text),
            Some("stale-sha"),
        )
        .unwrap_err();
    assert_eq!(err.code, "conflict");

    // Mismatched expected text must also be rejected cleanly.
    let err2 = svc
        .graph_insert_wikilink(
            &src.rel_path,
            &target.rel_path,
            Some(m.span),
            Some("错误词"),
            Some(&src.content_sha),
        )
        .unwrap_err();
    assert_eq!(err2.code, "conflict");

    // Valid insertion replaces only the body mention while preserving BOM, CRLF, and inline YAML comment.
    let updated = svc
        .graph_insert_wikilink(
            &src.rel_path,
            &target.rel_path,
            Some(m.span),
            Some(&m.matched_text),
            Some(&src.content_sha),
        )
        .unwrap();
    assert!(updated.content.starts_with("\u{feff}---\r\n"));
    assert!(updated.content.contains("status: todo # keep\r\n"));
    assert!(
        updated
            .content
            .contains("这里提到了 [[核心概念]] 但还没加双链。")
    );

    // Re-running suggestions now finds zero unlinked mentions (already linked!).
    let sug2 = svc.graph_suggestions(&target.rel_path, 10).unwrap();
    assert!(sug2.unlinked_mentions.is_empty());

    // 3. Vault-stored `.yundian/graph-views.yaml` presets stay hidden from tree and tolerate corruption.
    let presets = svc
        .graph_save_preset(GraphViewPreset {
            id: "".into(),
            name: "核心研究视角".into(),
            layout: GraphLayoutMode::ClusterForce,
            weight_mode: GraphWeightMode::Pagerank,
            scope: GraphScope {
                db_rel_path: Some(db),
                ..GraphScope::default()
            },
            show_labels: true,
        })
        .unwrap();
    assert_eq!(presets.len(), 1);
    assert!(
        vdir.path()
            .join(".yundian")
            .join("graph-views.yaml")
            .exists()
    );
    assert!(
        svc.list_tree()
            .unwrap()
            .iter()
            .all(|n| n.name != ".yundian")
    );

    let pid = presets[0].id.clone();
    assert_eq!(svc.graph_list_presets().unwrap().len(), 1);
    assert!(svc.graph_delete_preset(&pid).unwrap().is_empty());

    // Corrupt YAML must never panic or break listing.
    fs::write(
        vdir.path().join(".yundian").join("graph-views.yaml"),
        "presets: [broken yaml",
    )
    .unwrap();
    assert!(svc.graph_list_presets().unwrap().is_empty());
}

#[test]
fn trash_list_restore_conflict_and_traversal_guards() {
    let (vdir, _cdir, svc) = setup_service();
    svc.create_note("Projects/Doc.md", Some("# Original\n"))
        .unwrap();
    svc.delete_note("Projects/Doc.md").unwrap();
    assert!(!vdir.path().join("Projects/Doc.md").exists());

    let listed = svc.list_trash().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].original_rel_path, "Projects/Doc.md");
    let trash_name = listed[0].trash_name.clone();

    // Path traversal / manifest access must be rejected strictly.
    assert!(svc.restore_trash("../evil.md").is_err());
    assert!(svc.restore_trash("a/b.md").is_err());
    assert!(svc.restore_trash(".manifest.json").is_err());
    assert!(svc.purge_trash(Some("../evil.md")).is_err());

    // Recreate note at original location to force conflict-safe suffix on restore.
    svc.create_note("Projects/Doc.md", Some("# Recreated\n"))
        .unwrap();
    let restored = svc.restore_trash(&trash_name).unwrap();
    assert_eq!(restored, "Projects/Doc (recovered).md");
    assert_eq!(svc.read_note(&restored).unwrap().content, "# Original\n");
    assert_eq!(
        svc.read_note("Projects/Doc.md").unwrap().content,
        "# Recreated\n"
    );
    assert!(svc.list_trash().unwrap().is_empty());

    // Delete again and purge all.
    svc.delete_note(&restored).unwrap();
    assert_eq!(svc.list_trash().unwrap().len(), 1);
    assert_eq!(svc.purge_trash(None).unwrap(), 1);
    assert!(svc.list_trash().unwrap().is_empty());
}

#[test]
fn standalone_file_allowlist_conflict_and_vault_detection() {
    let (vdir, cdir, svc) = setup_service();
    let outside = cdir.path().join("external.md");
    fs::write(&outside, "# External\n").unwrap();
    let outside_str = outside.to_str().unwrap().to_string();

    // Unapproved external path must be rejected strictly.
    assert!(svc.standalone_read(&outside_str).is_err());

    // Non-markdown files must be rejected even if passed on CLI.
    let txt = cdir.path().join("secret.txt");
    fs::write(&txt, "nope").unwrap();
    assert!(svc.approve_standalone_file(txt.to_str().unwrap()).is_err());

    // Simulate OS launch args approval.
    let ingested = svc.ingest_external_args(vec![
        "yundian-desktop.exe".into(),
        "--some-flag".into(),
        outside_str.clone(),
    ]);
    assert_eq!(ingested.len(), 1);
    let pending = svc.take_pending_external_files();
    assert_eq!(pending.len(), 1);
    assert!(svc.take_pending_external_files().is_empty());

    let doc = svc.standalone_read(&pending[0]).unwrap();
    assert_eq!(doc.content, "# External\n");
    assert!(doc.vault_rel_path.is_none());

    // Save with matching SHA succeeds; stale SHA returns conflict.
    let saved = svc
        .standalone_save(&pending[0], "# Updated\n", Some(&doc.content_sha))
        .unwrap();
    assert!(
        svc.standalone_save(&pending[0], "# Stale\n", Some(&doc.content_sha))
            .is_err()
    );
    assert_eq!(fs::read_to_string(&outside).unwrap(), "# Updated\n");
    assert!(!saved.content_sha.is_empty());

    // File inside currently open Vault reports vault_rel_path cleanly.
    svc.create_note("Inbox/Inside.md", Some("# Inside\n"))
        .unwrap();
    let inside_abs = vdir.path().join("Inbox/Inside.md");
    svc.approve_standalone_file(inside_abs.to_str().unwrap())
        .unwrap();
    let inside_doc = svc.standalone_read(inside_abs.to_str().unwrap()).unwrap();
    assert_eq!(
        inside_doc.vault_rel_path.as_deref(),
        Some("Inbox/Inside.md")
    );
}

#[test]
fn dropped_paths_classifies_authorizes_and_filters() {
    let (vdir, cdir, svc) = setup_service();
    let dropped_md = cdir.path().join("dragged.md");
    let dropped_txt = cdir.path().join("ignore.txt");
    let dropped_folder = vdir.path().join("SubVault");
    fs::write(&dropped_md, "# Dragged\n").unwrap();
    fs::write(&dropped_txt, "skip me").unwrap();
    fs::create_dir_all(&dropped_folder).unwrap();

    // Unsupported file only -> ignored_count == 1, nothing authorized.
    let only_bad = svc.ingest_dropped_paths(std::slice::from_ref(&dropped_txt));
    assert!(only_bad.opened_files.is_empty());
    assert!(only_bad.vault_dir.is_none());
    assert_eq!(only_bad.ignored_count, 1);

    // Folder only -> classified as vault_dir.
    let folder_res = svc.ingest_dropped_paths(std::slice::from_ref(&dropped_folder));
    assert!(folder_res.opened_files.is_empty());
    assert!(folder_res.vault_dir.is_some());
    assert_eq!(folder_res.ignored_count, 0);

    // Mixed drop -> markdown authorized & readable, duplicate deduped, txt ignored.
    let mixed = svc.ingest_dropped_paths(&[
        dropped_md.clone(),
        dropped_md.clone(),
        dropped_txt,
        dropped_folder,
    ]);
    assert_eq!(mixed.opened_files.len(), 1);
    assert!(mixed.vault_dir.is_some());
    assert_eq!(mixed.ignored_count, 1);
    let doc = svc.standalone_read(&mixed.opened_files[0]).unwrap();
    assert_eq!(doc.content, "# Dragged\n");

    // Dropped image imports safely into Vault assets/.
    let img = cdir.path().join("shot.png");
    fs::write(&img, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).unwrap();
    let img_res = svc.ingest_dropped_paths(std::slice::from_ref(&img));
    assert_eq!(img_res.image_rel_paths.len(), 1);
    assert!(img_res.image_rel_paths[0].starts_with("assets/img-"));
    assert!(vdir.path().join(&img_res.image_rel_paths[0]).is_file());
    assert_eq!(img_res.ignored_count, 0);
}

#[test]
fn read_asset_data_url_resolves_note_relative_and_blocks_traversal() {
    let (vdir, cdir, svc) = setup_service();
    let png = [0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

    // 1. Vault note-relative asset: Clippings/article.md -> Clippings/assets/clip-01.png
    let clip_assets = vdir.path().join("Clippings/assets");
    fs::create_dir_all(&clip_assets).unwrap();
    fs::write(clip_assets.join("clip-01.png"), png).unwrap();
    svc.create_note(
        "Clippings/article.md",
        Some("![img](./assets/clip-01.png)\n"),
    )
    .unwrap();

    let found = svc
        .read_asset_data_url("./assets/clip-01.png", Some("Clippings/article.md"), false)
        .unwrap();
    assert!(
        found
            .as_deref()
            .is_some_and(|u| u.starts_with("data:image/png;base64,"))
    );

    // Traversal must be blocked cleanly.
    assert!(
        svc.read_asset_data_url("../secret.png", Some("Clippings/article.md"), false)
            .unwrap()
            .is_none()
    );

    // 2. Standalone note sibling asset & traversal block.
    let st_dir = cdir.path().join("standalone_clip");
    fs::create_dir_all(st_dir.join("assets")).unwrap();
    let st_note = st_dir.join("page.md");
    fs::write(&st_note, "# Page\n![p](./assets/s1.png)\n").unwrap();
    fs::write(st_dir.join("assets/s1.png"), png).unwrap();
    fs::write(cdir.path().join("outside.png"), png).unwrap();
    svc.approve_standalone_file(st_note.to_str().unwrap())
        .unwrap();

    let st_found = svc
        .read_asset_data_url("./assets/s1.png", st_note.to_str(), true)
        .unwrap();
    assert!(
        st_found
            .as_deref()
            .is_some_and(|u| u.starts_with("data:image/png;base64,"))
    );

    // Standalone cannot escape parent_dir.
    assert!(
        svc.read_asset_data_url("../outside.png", st_note.to_str(), true)
            .unwrap()
            .is_none()
    );
    // Unapproved standalone note returns None cleanly.
    assert!(
        svc.read_asset_data_url("./assets/s1.png", Some("C:/not-approved.md"), true)
            .unwrap()
            .is_none()
    );
}

#[test]
fn folder_rename_updates_backlinks_dbs_index_and_blocks_cycles() {
    let (vdir, _cdir, svc) = setup_service();
    svc.create_note("Docs/Guide.md", Some("# Guide\n")).unwrap();
    svc.create_note(
        "Docs/Sub/Deep.md",
        Some("# Deep\n\n## Intro\n\nSee [[Docs/Guide]].\n"),
    )
    .unwrap();
    svc.create_note("Docs2/Other.md", Some("# Other\n"))
        .unwrap();
    svc.create_database("Docs", "文档库").unwrap();
    svc.create_note(
        "Home.md",
        Some(
            "# Home\n\n[[Docs/Guide|G]]\n[[Docs/Sub/Deep#Intro]]\n![[Docs/_db.ydbase.yaml]]\n[[Docs2/Other]]\n`[[Docs/Guide]]`\n",
        ),
    )
    .unwrap();

    // Guard rails: cycle, protected folder, existing target, and file-only API rejection.
    assert!(svc.rename_folder("Docs", "Docs/Sub/Cycle", true).is_err());
    assert!(svc.rename_folder("Docs", ".yundian-trash", true).is_err());
    assert!(svc.rename_folder("Docs", "Docs2", true).is_err());
    assert!(svc.rename_note("Docs", "Library", true).is_err());

    let res = svc.rename_folder("Docs", "Library", true).unwrap();
    assert_eq!(res.new_rel_path, "Library");
    assert_eq!(res.updated_files, 2);
    assert_eq!(res.updated_links, 4);

    assert!(!vdir.path().join("Docs").exists());
    assert!(vdir.path().join("Docs2/Other.md").exists());
    let home = svc.read_note("Home.md").unwrap().content;
    assert!(home.contains("[[Library/Guide|G]]"));
    assert!(home.contains("[[Library/Sub/Deep#Intro]]"));
    assert!(home.contains("![[Library/_db.ydbase.yaml]]"));
    assert!(home.contains("[[Docs2/Other]]"));
    assert!(home.contains("`[[Docs/Guide]]`"));

    let deep = svc.read_note("Library/Sub/Deep.md").unwrap().content;
    assert!(deep.contains("[[Library/Guide]]"));

    // SQLite index & database source.folder must reflect the renamed folder.
    let backlinks = svc.backlinks("Library/Guide.md").unwrap();
    let srcs: Vec<&str> = backlinks.iter().map(|b| b.src_rel_path.as_str()).collect();
    assert!(srcs.contains(&"Home.md"));
    assert!(srcs.contains(&"Library/Sub/Deep.md"));
    assert!(svc.backlinks("Docs/Guide.md").unwrap().is_empty());

    let dbs = svc.list_databases().unwrap();
    assert_eq!(dbs.len(), 1);
    assert_eq!(dbs[0].rel_path, "Library/_db.ydbase.yaml");
    let view = svc
        .read_database_view("Library/_db.ydbase.yaml", Some("main-table"))
        .unwrap();
    assert_eq!(view.rows.len(), 2);

    // Same-path no-op & case-only rename succeed cleanly.
    let noop = svc.rename_folder("Library", "Library", true).unwrap();
    assert_eq!(noop.updated_files, 0);
    let case_res = svc.rename_folder("Library", "library", true).unwrap();
    assert_eq!(case_res.new_rel_path, "library");
    assert!(svc.read_note("library/Guide.md").is_ok());
    let dbs_after_case = svc.list_databases().unwrap();
    assert_eq!(dbs_after_case[0].rel_path, "library/_db.ydbase.yaml");
}

#[test]
fn folder_delete_trash_list_restore_dot_name_conflict_and_purge() {
    let (vdir, _cdir, svc) = setup_service();
    let assets = vdir.path().join("Clip.v1/assets");
    fs::create_dir_all(&assets).unwrap();
    fs::write(assets.join("pic.png"), b"png-bytes").unwrap();
    svc.create_note("Clip.v1/Article.md", Some("# Clipped Article\n"))
        .unwrap();

    // Guard rails: file-only API rejects folder; protected folder cannot be deleted.
    assert!(svc.delete_note("Clip.v1").is_err());
    assert!(svc.delete_folder(".yundian-trash").is_err());

    svc.delete_folder("Clip.v1").unwrap();
    assert!(!vdir.path().join("Clip.v1").exists());
    assert!(
        svc.search_notes(SearchQuery {
            text: "Clipped".into(),
            tag: None,
            path_prefix: None,
            limit: 10,
        })
        .unwrap()
        .is_empty()
    );

    let listed = svc.list_trash().unwrap();
    assert_eq!(listed.len(), 1);
    assert!(listed[0].is_dir);
    assert_eq!(listed[0].original_rel_path, "Clip.v1");
    assert!(listed[0].size_bytes >= 9);
    let trash_name = listed[0].trash_name.clone();

    // Force a conflict at original path and ensure dot-containing folder names don't split.
    svc.create_note("Clip.v1/New.md", Some("# New\n")).unwrap();
    let restored = svc.restore_trash(&trash_name).unwrap();
    assert_eq!(restored, "Clip.v1 (recovered)");
    assert!(
        vdir.path()
            .join("Clip.v1 (recovered)/assets/pic.png")
            .exists()
    );
    assert_eq!(
        svc.read_note("Clip.v1 (recovered)/Article.md")
            .unwrap()
            .content,
        "# Clipped Article\n"
    );
    assert!(
        !svc.search_notes(SearchQuery {
            text: "Clipped".into(),
            tag: None,
            path_prefix: None,
            limit: 10,
        })
        .unwrap()
        .is_empty()
    );

    // Single purge & purge-all handle directories cleanly.
    svc.delete_folder("Clip.v1 (recovered)").unwrap();
    let trashed = svc.list_trash().unwrap();
    assert_eq!(trashed.len(), 1);
    assert_eq!(svc.purge_trash(Some(&trashed[0].trash_name)).unwrap(), 1);
    assert!(svc.list_trash().unwrap().is_empty());

    svc.delete_folder("Clip.v1").unwrap();
    assert_eq!(svc.list_trash().unwrap().len(), 1);
    assert_eq!(svc.purge_trash(None).unwrap(), 1);
    assert!(svc.list_trash().unwrap().is_empty());
}
