use std::time::Instant;

use core_graph::{build_graph, suggest_for_note};
use core_index::IndexStore;
use core_model::{GraphScope, RelPath};
use core_parser::parse_markdown;
use core_vault::VaultManager;
use tempfile::tempdir;

fn main() {
    let root = tempdir().unwrap();
    let cache = tempdir().unwrap();
    let vault = VaultManager::open_with_cache_dir(root.path(), cache.path()).unwrap();

    // 1,000 realistic notes (~1.6 KB each) with code fences, links, tags, and rare mentions.
    let filler = "这是用于基准测试的常规技术笔记段落，讨论本地优先知识库、SQLite 索引、增量同步以及产品设计方法论。\n";
    let body_block = filler.repeat(12);
    for i in 0..1000 {
        let next1 = (i + 1) % 1000;
        let next2 = (i * 7 + 13) % 1000;
        let cluster = i / 100;
        let extra = if i % 250 == 42 {
            "顺便提到了 量子拓扑协议 的核心思想。\n"
        } else {
            ""
        };
        let title = if i == 0 {
            "量子拓扑协议".to_string()
        } else {
            format!("Note{i:04}")
        };
        let content = format!(
            "---\ntitle: {title}\ntags:\n  - cluster/c{cluster}\n---\n# {title}\n\n{body_block}{extra}依赖:: [[Note{next1:04}]] 和 [[Note{next2:04}]]\n\n```rust\nfn demo_{i}() {{ let x = {i}; }}\n```\n"
        );
        let rp = RelPath::parse(&format!("c{cluster}/Note{i:04}.md")).unwrap();
        vault.write_text_atomic(&rp, &content, None).unwrap();
    }

    let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
    let t_sync = Instant::now();
    store.sync_vault(&vault).unwrap();
    let sync_ms = t_sync.elapsed().as_secs_f64() * 1000.0;

    // Warm once, then average 5 runs for graph & suggest.
    let _ = build_graph(&store, &GraphScope::default()).unwrap();
    let t_graph = Instant::now();
    for _ in 0..5 {
        let g = build_graph(&store, &GraphScope::default()).unwrap();
        assert_eq!(g.stats.note_count, 1000);
    }
    let graph_ms = t_graph.elapsed().as_secs_f64() * 1000.0 / 5.0;

    let _ = suggest_for_note(&store, "c0/Note0000.md", 10).unwrap();
    let t_sug = Instant::now();
    let mut mention_count = 0;
    for _ in 0..5 {
        let s = suggest_for_note(&store, "c0/Note0000.md", 10).unwrap();
        mention_count = s.unlinked_mentions.len();
    }
    let suggest_ms = t_sug.elapsed().as_secs_f64() * 1000.0 / 5.0;

    // Parser stress doc: 2,000 inline code spans + wikilinks.
    let mut big_md = String::with_capacity(120_000);
    for i in 0..2000 {
        big_md.push_str(&format!(
            "段落 {i} 包含 `inline_code_{i}` 与 [[Note{:04}]]。\n",
            i % 1000
        ));
    }
    let t_parse = Instant::now();
    for _ in 0..20 {
        let p = parse_markdown(&big_md);
        assert_eq!(p.links.len(), 2000);
    }
    let parse_ms = t_parse.elapsed().as_secs_f64() * 1000.0 / 20.0;

    println!(
        "BENCH: sync={sync_ms:.2}ms graph_1k={graph_ms:.2}ms suggest_1k={suggest_ms:.2}ms (mentions={mention_count}) parse_2k_spans={parse_ms:.2}ms"
    );
}
