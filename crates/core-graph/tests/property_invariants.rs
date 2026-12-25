//! Deterministic property-based regression tests for historically fixed bugs and
//! implicit invariants across `core-parser`, `core-vault`, and `core-graph`.

use std::collections::BTreeMap;

use core_graph::build_graph;
use core_index::IndexStore;
use core_model::{GraphScope, PropertyValue, RelPath, Span};
use core_parser::columns::{
    equal_widths, find_containing_range, merge_spans, scan_code_fence_ranges,
};
use core_parser::parse_markdown;
use core_vault::VaultManager;
use core_vault::patcher::{move_top_level_block, patch_frontmatter_field, patch_rename_wikilink};
use tempfile::tempdir;

struct Rng(u64);

impl Rng {
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn usize(&mut self, max_excl: usize) -> usize {
        if max_excl == 0 {
            0
        } else {
            (self.next_u64() as usize) % max_excl
        }
    }
    fn bool(&mut self) -> bool {
        (self.next_u64() & 1) == 1
    }
}

fn gen_tricky_text(rng: &mut Rng) -> String {
    const TOKENS: &[&str] = &[
        "云点",
        "alpha",
        "a: b",
        "x #comment",
        "\"quoted\"",
        "back\\slash",
        "line1\nline2",
        "tab\there",
        "true",
        "null",
        "123.45",
        "[arr]",
        "- dash",
        "  padded  ",
        "İstanbül",
    ];
    let n = 1 + rng.usize(4);
    let mut s = String::new();
    for i in 0..n {
        if i > 0 && rng.bool() {
            s.push(' ');
        }
        s.push_str(TOKENS[rng.usize(TOKENS.len())]);
    }
    s
}

#[test]
fn prop_frontmatter_patch_preserves_bom_eol_comments_and_roundtrips_multiline() {
    let mut rng = Rng(0xC0DE_CAFE_1234_5678);
    for _ in 0..300 {
        let bom = if rng.bool() { "\u{feff}" } else { "" };
        let eol = if rng.bool() { "\r\n" } else { "\n" };
        let body = format!("{eol}# 正文标题{eol}保留 * 星号列表 {eol}");
        let src = format!(
            "{bom}---{eol}# 顶部注释{eol}title: 原标题{eol}keep: 42  # 行内注释{eol}---{eol}{body}"
        );
        let new_val = gen_tricky_text(&mut rng);
        let patched =
            patch_frontmatter_field(&src, "title", Some(&PropertyValue::Text(new_val.clone())))
                .expect("patch must succeed");

        assert_eq!(patched.starts_with('\u{feff}'), !bom.is_empty());
        assert!(patched.contains("# 顶部注释"));
        assert!(patched.contains("keep: 42  # 行内注释"));
        assert!(patched.ends_with(&body));

        let reparsed = parse_markdown(&patched);
        assert_eq!(
            reparsed.properties.get("title"),
            Some(&PropertyValue::Text(new_val)),
            "round-trip mismatch for patched={patched:?}"
        );
    }
}

#[test]
fn prop_rename_wikilink_guards_empty_target_preserves_code_and_is_idempotent() {
    let mut rng = Rng(0xBADC_0FFE_EE11_2233);
    for _ in 0..200 {
        let old = format!("Note{}", rng.usize(50));
        let new_name = format!("Renamed{}", rng.usize(50));
        if old == new_name {
            continue;
        }
        let src = format!(
            "锚点 [[#小节]] 双链 [[{old}#小节|别名]] 嵌入 ![[{old}#^b1]] 行内 `{old}` [[{old}]]\n```md\n[[{old}]]\n```\n"
        );
        // Empty target must NEVER rewrite `[[#小节]]`
        let (unchanged, zero_cnt) = patch_rename_wikilink(&src, "", "HACKED");
        assert_eq!(zero_cnt, 0);
        assert_eq!(unchanged, src);

        let (once, cnt1) = patch_rename_wikilink(&src, &old, &new_name);
        assert_eq!(cnt1, 3);
        assert!(once.contains("[[#小节]]"));
        assert!(once.contains(&format!("[[{new_name}#小节|别名]]")));
        assert!(once.contains(&format!("![[{new_name}#^b1]]")));
        assert!(once.contains(&format!("```md\n[[{old}]]\n```")));

        // Idempotence: running again finds 0 remaining old links
        let (twice, cnt2) = patch_rename_wikilink(&once, &old, &new_name);
        assert_eq!(cnt2, 0);
        assert_eq!(twice, once);
    }
}

#[test]
fn prop_move_top_level_block_conserves_block_multiset_and_frontmatter() {
    let mut rng = Rng(0x9876_5432_10AB_CDEF);
    for _ in 0..200 {
        let bom = if rng.bool() { "\u{feff}" } else { "" };
        let eol = if rng.bool() { "\r\n" } else { "\n" };
        let n = 2 + rng.usize(5);
        let items: Vec<String> = (0..n)
            .map(|i| format!("段落{i}_{}", rng.usize(99)))
            .collect();
        let fm = format!("{bom}---{eol}title: keep{eol}---{eol}{eol}");
        let src = format!("{fm}{}{eol}", items.join(&format!("{eol}{eol}")));
        let from = rng.usize(n);
        let to = rng.usize(n);

        let moved = move_top_level_block(&src, from, to).expect("valid indices");
        assert!(moved.starts_with(&fm), "frontmatter/BOM mutated");
        let before_set: BTreeMap<String, usize> = {
            let mut m = BTreeMap::new();
            for b in parse_markdown(&src).blocks {
                *m.entry(b.span.slice(&src).to_string()).or_insert(0) += 1;
            }
            m
        };
        let after_set: BTreeMap<String, usize> = {
            let mut m = BTreeMap::new();
            for b in parse_markdown(&moved).blocks {
                *m.entry(b.span.slice(&moved).to_string()).or_insert(0) += 1;
            }
            m
        };
        assert_eq!(before_set, after_set, "block multiset violated");
    }
}

#[test]
fn prop_merge_spans_binary_search_equiv_and_tagged_close_fence_recovery() {
    let mut rng = Rng(0x1357_9BDF_2468_ACE0);
    // 1. merge_spans + find_containing_range equivalence against brute-force
    for _ in 0..300 {
        let max_len = 80;
        let k = rng.usize(25);
        let raw: Vec<Span> = (0..k)
            .map(|_| {
                let a = rng.usize(max_len);
                let b = rng.usize(max_len);
                Span::new(a.min(b), a.max(b))
            })
            .collect();
        let merged = merge_spans(raw.clone());
        // Strictly sorted and non-overlapping
        for w in merged.windows(2) {
            assert!(
                w[0].end < w[1].start,
                "merged not disjoint/sorted: {merged:?}"
            );
        }
        // Idempotent
        assert_eq!(merge_spans(merged.clone()), merged);
        // Pointwise equivalence with brute-force over non-empty spans
        for pos in 0..max_len {
            let brute = raw
                .iter()
                .any(|r| r.end > r.start && pos >= r.start && pos < r.end);
            let fast = find_containing_range(pos, &merged).is_some();
            assert_eq!(brute, fast, "mismatch at pos={pos}");
        }
    }

    // 2. Tagged 3-backtick closing fences never swallow following headings
    let langs = ["bash", "python", "dataview", "yaml", "json"];
    let bad_closes = ["markdown", "text", "sql", "bash"];
    for _ in 0..200 {
        let cnt = 1 + rng.usize(5);
        let mut doc = String::new();
        for i in 0..cnt {
            doc.push_str(&format!("### 步骤{i}\n"));
            doc.push_str(&format!("```{}\nline_{i}\n", langs[rng.usize(langs.len())]));
            doc.push_str(&format!("```{}\n", bad_closes[rng.usize(bad_closes.len())]));
        }
        doc.push_str("### 结尾\n");
        let ranges = scan_code_fence_ranges(&doc, 0);
        assert_eq!(
            ranges.len(),
            cnt,
            "expected {cnt} separate fences for doc:\n{doc}"
        );
        let parsed = parse_markdown(&doc);
        for r in &ranges {
            assert!(r.start <= r.end && r.end <= doc.len());
            assert!(doc.is_char_boundary(r.start) && doc.is_char_boundary(r.end));
        }
        assert!(parsed.plain_body.contains("### 结尾"));
        // None of the headings lie inside code fences
        for i in 0..cnt {
            let hpos = doc.find(&format!("### 步骤{i}")).unwrap();
            assert!(find_containing_range(hpos, &ranges).is_none());
        }
    }

    // 3. equal_widths invariant
    assert!(equal_widths(0).is_empty());
    for count in 1..=20 {
        let ws = equal_widths(count);
        assert_eq!(ws.len(), count);
        assert_eq!(ws.iter().map(|&w| u32::from(w)).sum::<u32>(), 100);
        let mn = *ws.iter().min().unwrap();
        let mx = *ws.iter().max().unwrap();
        assert!(mx - mn <= 1);
    }
}

#[test]
fn prop_graph_invariants_pagerank_betweenness_clusters_and_unclosed_backtick() {
    let mut rng = Rng(0xFEED_FACE_DEAD_BEEF);
    for trial in 0..40 {
        let root = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(root.path(), cache.path()).unwrap();
        let n = 3 + rng.usize(10);
        for i in 0..n {
            let mut body = format!("# Note{i}\n\n");
            let edges = rng.usize(4);
            for _ in 0..edges {
                let target = rng.usize(n + 2); // intentionally includes ghosts!
                if target < n {
                    body.push_str(&format!("关联:: [[Note{target}]] "));
                } else {
                    body.push_str(&format!("[[Ghost{target}]] "));
                }
            }
            let rp = RelPath::parse(&format!("Note{i}.md")).unwrap();
            vault.write_text_atomic(&rp, &body, None).unwrap();
        }
        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();

        let scope = GraphScope {
            include_ghosts: true,
            include_tags: true,
            ..GraphScope::default()
        };
        let g = build_graph(&store, &scope).unwrap();

        // Cluster partition conservation
        let sum_members: usize = g.clusters.iter().map(|c| c.node_count).sum();
        assert_eq!(
            sum_members,
            g.nodes.len(),
            "trial {trial}: cluster count drift"
        );

        // PageRank mean over Note nodes == 1.0 (tolerance covers 3-decimal rounding)
        let notes: Vec<_> = g
            .nodes
            .iter()
            .filter(|x| x.kind == core_model::GraphNodeKind::Note)
            .collect();
        let pr_sum: f64 = notes.iter().map(|x| x.pagerank).sum();
        assert!(
            (pr_sum - notes.len() as f64).abs() <= 0.05,
            "trial {trial}: pr_sum={pr_sum} vs note_count={}",
            notes.len()
        );
        for node in &g.nodes {
            assert!(node.pagerank.is_finite() && node.pagerank >= 0.0);
            assert!(
                node.betweenness.is_finite() && node.betweenness >= 0.0 && node.betweenness <= 1.0
            );
            assert!(g.clusters.iter().any(|c| c.id == node.cluster_id));
        }
    }

    // Counterexample regression: unclosed backtick / $$ in paragraph 1 must NOT hide mention in paragraph 2
    let root = tempdir().unwrap();
    let cache = tempdir().unwrap();
    let vault = VaultManager::open_with_cache_dir(root.path(), cache.path()).unwrap();
    vault
        .write_text_atomic(
            &RelPath::parse("量子拓扑协议.md").unwrap(),
            "# 量子拓扑协议\n",
            None,
        )
        .unwrap();
    vault
        .write_text_atomic(
            &RelPath::parse("来源笔记.md").unwrap(),
            "第一段有个未闭合反引号 `oops 和未闭合公式 $$x+1\n\n第二段正常提到 量子拓扑协议 应该被识别。\n",
            None,
        )
        .unwrap();
    let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
    store.sync_vault(&vault).unwrap();
    let sug = core_graph::suggest_for_note(&store, "量子拓扑协议.md", 10).unwrap();
    assert_eq!(
        sug.unlinked_mentions.len(),
        1,
        "unclosed inline span swallowed paragraph 2!"
    );
    assert_eq!(sug.unlinked_mentions[0].matched_text, "量子拓扑协议");
}
