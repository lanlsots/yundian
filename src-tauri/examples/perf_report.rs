use std::hint::black_box;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use core_graph::{
    GraphSnapshot, build_graph, build_graph_from_snapshot, compute_health_report,
    compute_health_report_from_snapshot, find_paths, find_paths_from_snapshot, suggest_for_note,
    suggest_for_note_from_snapshot,
};
use core_index::IndexStore;
use core_model::{GraphScope, PropertyValue, RelPath, SearchQuery};
use core_parser::parse_markdown;
use core_query::{execute_database_view, parse_database_spec};
use core_search::{SearchEngine, SqliteFts5Search};
use core_vault::VaultManager;
use core_vault::patcher::{patch_frontmatter_field, patch_rename_wikilink};
use walkdir::WalkDir;

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(label: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "yundian_perf_{label}_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn percentile(sorted: &[Duration], p: f64) -> Duration {
    let idx = ((sorted.len().saturating_sub(1)) as f64 * p).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

fn fmt_dur(d: Duration) -> String {
    let us = d.as_secs_f64() * 1_000_000.0;
    if us < 1000.0 {
        format!("{us:.1} us")
    } else {
        format!("{:.2} ms", us / 1000.0)
    }
}

fn bench<F: FnMut()>(name: &str, warmup: usize, iters: usize, mut f: F) {
    for _ in 0..warmup {
        f();
    }
    let mut samples = Vec::with_capacity(iters);
    for _ in 0..iters {
        let t0 = Instant::now();
        f();
        samples.push(t0.elapsed());
    }
    samples.sort();
    let p50 = percentile(&samples, 0.50);
    let p95 = percentile(&samples, 0.95);
    let min = samples[0];
    println!(
        "{name:<42} p50={:<10} p95={:<10} min={}",
        fmt_dur(p50),
        fmt_dur(p95),
        fmt_dur(min)
    );
}

fn build_realistic_note(i: usize) -> String {
    let next1 = (i + 1) % 1000;
    let next2 = (i * 7 + 13) % 1000;
    let cluster = i / 100;
    let status = if i.is_multiple_of(3) {
        "done"
    } else if i.is_multiple_of(2) {
        "doing"
    } else {
        "todo"
    };
    format!(
        "---\ntitle: 知识笔记 {i:04}\nstatus: {status}\npriority: {}\ncreated: 2026-03-{:02}\nowner_doc:\n  - \"[[Note{next1:04}]]\"\ntags:\n  - cluster/c{cluster}\n  - topic/rust\n---\n\n# Note{i:04}\n\n这是第 {i} 篇云点知识库测试文档，探讨 Rust 本地优先架构与 Markdown 索引。\n\n依赖:: [[Note{next1:04}]]\n参考:: [[Note{next2:04}|关联概念]]\n\n:::columns [50, 50]\n:::column\n左侧要点：#rust/perf 与 [[Note{next1:04}#小节]]。\n:::\n:::column\n右侧代码：\n```rust\nlet x = {i};\n```\n:::\n:::\n",
        i % 5,
        (i % 28) + 1
    )
}

fn build_large_doc() -> String {
    let mut s = String::with_capacity(200_000);
    s.push_str("---\ntitle: Large Stress Document\ntags:\n  - bench\n---\n\n");
    for i in 0..450 {
        s.push_str(&format!(
            "## Section {i}\n\n段落包含 [[Target_{i}]]、#tag/g{} 以及 `inline_{i}` 与中文云点知识库检索文本，确保足够字节与 span 覆盖。\n\n```markdown\n### Nested {i}\n- item [[Nested_{i}]]\n```\n\n",
            i % 10
        ));
    }
    s
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let custom_vault = args
        .windows(2)
        .find(|w| w[0] == "--vault")
        .map(|w| PathBuf::from(&w[1]));

    println!("=== Yundian Release Performance Report ===");
    println!("profile=release, synthetic_vault=1000 notes (~2000+ edges)");

    // 1. Parser benchmarks
    let docs: Vec<String> = (0..1000).map(build_realistic_note).collect();
    let total_bytes: usize = docs.iter().map(String::len).sum();
    let large_doc = build_large_doc();
    let parsed_large = parse_markdown(&large_doc);
    let large_spans =
        parsed_large.links.len() + parsed_large.tags.len() + parsed_large.headings.len();
    println!(
        "dataset: 1000 notes = {:.2} KB; large_doc = {:.2} KB ({} spans)",
        total_bytes as f64 / 1024.0,
        large_doc.len() as f64 / 1024.0,
        large_spans
    );
    println!("-----------------------------------------------------------------------------");

    bench("parser: 1,000 realistic notes (total)", 2, 15, || {
        let mut total_links = 0usize;
        for doc in &docs {
            let p = parse_markdown(doc);
            total_links += p.links.len();
        }
        black_box(total_links);
    });
    let t_p = Instant::now();
    for _ in 0..10 {
        for doc in &docs {
            black_box(parse_markdown(doc));
        }
    }
    let parse_mb_s = (total_bytes as f64 * 10.0) / (1024.0 * 1024.0) / t_p.elapsed().as_secs_f64();
    println!("  -> parser throughput: {parse_mb_s:.2} MB/s");

    bench("parser: large stress doc (single)", 3, 30, || {
        black_box(parse_markdown(&large_doc));
    });

    // 2. Patcher benchmarks
    let sample_doc = &docs[42];
    let new_status = PropertyValue::Text("archived".into());
    bench("patcher: frontmatter single field", 20, 1000, || {
        black_box(patch_frontmatter_field(sample_doc, "status", Some(&new_status)).unwrap());
    });
    bench("patcher: rename wikilink", 20, 1000, || {
        black_box(patch_rename_wikilink(
            sample_doc,
            "Note0043",
            "RenamedConcept",
        ));
    });

    // 3. Vault + SQLite WAL Index benchmarks (1,000 real files on disk)
    let root = TempDirGuard::new("vault");
    let cache = TempDirGuard::new("cache");
    let vault = VaultManager::open_with_cache_dir(root.path(), cache.path()).unwrap();
    let db_yaml = r#"schema_version: 1
id: bench-db
name: Benchmark DB
source:
  include_subfolders: true
properties:
  status:
    type: select
    options:
      - { value: todo, label: Todo }
      - { value: doing, label: Doing }
      - { value: done, label: Done }
  priority:
    type: number
  owner_doc:
    type: relation
views:
  - id: tbl
    name: Table
    type: table
    sorts: [{ field: priority, dir: desc }]
  - id: brd
    name: Kanban
    type: kanban
    group_by: status
"#;
    vault
        .write_text_atomic(&RelPath::parse("_db.ydbase.yaml").unwrap(), db_yaml, None)
        .unwrap();
    for (i, content) in docs.iter().enumerate() {
        let cluster = i / 100;
        let rp = RelPath::parse(&format!("c{cluster}/Note{i:04}.md")).unwrap();
        vault.write_text_atomic(&rp, content, None).unwrap();
    }

    let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
    let t_rebuild = Instant::now();
    let stats = store.rebuild_all(&vault).unwrap();
    let rebuild_ms = t_rebuild.elapsed().as_secs_f64() * 1000.0;
    println!(
        "{:<42} {:.2} ms ({:.0} notes/s, {} links)",
        "index: full rebuild 1,000 notes (WAL)",
        rebuild_ms,
        stats.notes_indexed as f64 / (rebuild_ms / 1000.0),
        stats.links_resolved
    );

    // Incremental sync with 1 changed note
    let mut toggle = false;
    bench("index: incremental sync (1/1000 changed)", 2, 15, || {
        toggle = !toggle;
        let mut updated = docs[100].clone();
        if toggle {
            updated.push_str("\n新增增量行\n");
        }
        vault
            .write_text_atomic(&RelPath::parse("c1/Note0100.md").unwrap(), &updated, None)
            .unwrap();
        black_box(store.sync_vault(&vault).unwrap());
    });

    bench("index: load_writing_stats (1,000 notes)", 3, 25, || {
        black_box(store.load_writing_stats().unwrap());
    });

    // 4. Search benchmarks
    let search_engine = SqliteFts5Search::new(&store);
    bench("search: FTS5 trigram 3-char CJK (知识库)", 5, 50, || {
        let q = SearchQuery {
            text: "知识库".into(),
            tag: None,
            path_prefix: None,
            limit: 20,
        };
        black_box(search_engine.search(&q).unwrap());
    });
    bench("search: LIKE fallback 2-char CJK (云点)", 5, 50, || {
        let q = SearchQuery {
            text: "云点".into(),
            tag: None,
            path_prefix: None,
            limit: 20,
        };
        black_box(search_engine.search(&q).unwrap());
    });
    bench("search: FTS5 keyword (Note0420)", 5, 50, || {
        let q = SearchQuery {
            text: "Note0420".into(),
            tag: None,
            path_prefix: None,
            limit: 20,
        };
        black_box(search_engine.search(&q).unwrap());
    });

    // 5. Database query benchmarks
    let spec = parse_database_spec(db_yaml).unwrap();
    bench("query: table view 1,000 notes + sort+rel", 3, 30, || {
        black_box(execute_database_view(&store, "_db.ydbase.yaml", &spec, Some("tbl")).unwrap());
    });
    bench("query: kanban view 1,000 notes (group_by)", 3, 30, || {
        black_box(execute_database_view(&store, "_db.ydbase.yaml", &spec, Some("brd")).unwrap());
    });

    // 6. Graph engine benchmarks (uncached SQLite load vs in-memory GraphSnapshot)
    let scope = GraphScope::default();
    bench("graph: build_graph 1k (uncached)", 2, 10, || {
        black_box(build_graph(&store, &scope).unwrap());
    });
    bench("graph: find_paths (uncached)", 5, 30, || {
        black_box(find_paths(&store, "c0/Note0000.md", "c0/Note0005.md", true, 6, 3).unwrap());
    });
    bench("graph: compute_health_report (uncached)", 2, 15, || {
        black_box(compute_health_report(&store).unwrap());
    });
    bench("graph: suggest_for_note (uncached)", 2, 10, || {
        black_box(suggest_for_note(&store, "c0/Note0000.md", 10).unwrap());
    });

    let snap = GraphSnapshot::load(&store).unwrap();
    bench("graph [cached]: build_graph 1k", 2, 15, || {
        black_box(build_graph_from_snapshot(&store, &snap, &scope).unwrap());
    });
    bench("graph [cached]: find_paths", 5, 50, || {
        black_box(find_paths_from_snapshot(
            &snap,
            "c0/Note0000.md",
            "c0/Note0005.md",
            true,
            6,
            3,
        ));
    });
    bench("graph [cached]: compute_health_report", 5, 50, || {
        black_box(compute_health_report_from_snapshot(&snap));
    });
    bench("graph [cached]: suggest_for_note", 5, 30, || {
        black_box(suggest_for_note_from_snapshot(&snap, "c0/Note0000.md", 10));
    });

    // 7. Optional read-only real vault parse benchmark (prints aggregates only)
    if let Some(vault_path) = custom_vault
        && vault_path.is_dir()
    {
        let mut real_docs = Vec::new();
        for entry in WalkDir::new(&vault_path)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_file())
        {
            if entry
                .path()
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
                && let Ok(text) = std::fs::read_to_string(entry.path())
            {
                real_docs.push(text);
            }
        }
        let real_bytes: usize = real_docs.iter().map(String::len).sum();
        println!("-----------------------------------------------------------------------------");
        println!(
            "real_vault (read-only aggregate): {} md files, {:.2} MB",
            real_docs.len(),
            real_bytes as f64 / (1024.0 * 1024.0)
        );
        bench("real_vault: parse all .md files", 2, 15, || {
            let mut n = 0usize;
            for d in &real_docs {
                n += parse_markdown(d).headings.len();
            }
            black_box(n);
        });
    }
}
