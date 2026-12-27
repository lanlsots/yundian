pub mod vector;

use std::collections::HashMap;

use core_index::{IndexStore, db_err};
use core_model::{CoreResult, SearchHit, SearchQuery, Span};
use rusqlite::params_from_iter;
use rusqlite::types::Value as SqlValue;
pub use vector::{
    DEFAULT_VEC_DIM, Embedder, HashEmbedder, ensure_vector_table, rebuild_note_vectors,
    semantic_search,
};

/// Pluggable search interface so `tantivy-jieba` + `sqlite-vec` can replace or complement
/// the default SQLite FTS5 engine without changing callers.
pub trait SearchEngine {
    fn search(&self, query: &SearchQuery) -> CoreResult<Vec<SearchHit>>;
}

pub struct SqliteFts5Search<'a> {
    store: &'a IndexStore,
}

impl<'a> SqliteFts5Search<'a> {
    pub fn new(store: &'a IndexStore) -> Self {
        Self { store }
    }
}

struct ParsedQuery {
    terms: Vec<String>,
    tag: Option<String>,
    path_prefix: Option<String>,
}

impl SearchEngine for SqliteFts5Search<'_> {
    fn search(&self, query: &SearchQuery) -> CoreResult<Vec<SearchHit>> {
        let pq = parse_search_query(query);
        let limit = query.limit.clamp(1, 200);

        if pq.terms.is_empty() && pq.tag.is_none() && pq.path_prefix.is_none() {
            return Ok(Vec::new());
        }

        // Split terms: >=3 chars leverage FTS5 trigram index; 1-2 chars (common in CJK!)
        // fall back to parameterized LIKE so short Chinese words always recall.
        let (fts_terms, short_terms): (Vec<&String>, Vec<&String>) =
            pq.terms.iter().partition(|t| t.chars().count() >= 3);

        let mut merged: HashMap<i64, SearchHit> = HashMap::new();

        if !fts_terms.is_empty() {
            let mut sql = String::from(
                "SELECT n.id, n.rel_path, nt.title, nt.body, bm25(notes_fts, 2.0, 4.0, 1.0) AS rank
                 FROM notes_fts
                 JOIN notes n ON n.id = notes_fts.rowid
                 JOIN notes_text nt ON nt.note_id = n.id
                 WHERE notes_fts MATCH ?",
            );
            let fts_match = fts_terms
                .iter()
                .map(|t| format!("\"{}\"", t.replace('"', "\"\"")))
                .collect::<Vec<_>>()
                .join(" ");
            let mut binds: Vec<SqlValue> = vec![SqlValue::Text(fts_match)];

            for st in &short_terms {
                sql.push_str(" AND (n.rel_path LIKE ? ESCAPE '\\' OR nt.title LIKE ? ESCAPE '\\' OR nt.body LIKE ? ESCAPE '\\')");
                let pat = format!("%{}%", escape_like(st));
                binds.push(SqlValue::Text(pat.clone()));
                binds.push(SqlValue::Text(pat.clone()));
                binds.push(SqlValue::Text(pat));
            }
            append_qualifiers(&pq, &mut sql, &mut binds);
            sql.push_str(" ORDER BY rank ASC LIMIT ?");
            binds.push(SqlValue::Integer(limit as i64));

            let mut stmt = self.store.conn().prepare(&sql).map_err(db_err)?;
            let rows = stmt
                .query_map(params_from_iter(binds), |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, f64>(4)?,
                    ))
                })
                .map_err(db_err)?;

            for row in rows {
                let (id, rel_path, title, body, bm25_rank) = row.map_err(db_err)?;
                let (snippet, match_ranges) = build_snippet(&body, &title, &pq.terms);
                let title_boost = compute_title_boost(&title, &pq.terms);
                let bigram_boost = compute_cjk_bigram_boost(&title, &body, &pq.terms);
                let path_boost = compute_path_boost(&rel_path, &pq.terms);
                // SQLite bm25 returns negative values (more negative = better match).
                let score = (-bm25_rank) + title_boost + bigram_boost + path_boost;
                merged.insert(
                    id,
                    SearchHit {
                        note_id: id,
                        rel_path,
                        title,
                        score,
                        snippet,
                        match_ranges,
                        matched_heading: None,
                    },
                );
            }
        } else {
            let mut sql = String::from(
                "SELECT n.id, n.rel_path, nt.title, nt.body
                 FROM notes n
                 JOIN notes_text nt ON nt.note_id = n.id
                 WHERE 1=1",
            );
            let mut binds: Vec<SqlValue> = Vec::new();
            for st in &short_terms {
                sql.push_str(" AND (n.rel_path LIKE ? ESCAPE '\\' OR nt.title LIKE ? ESCAPE '\\' OR nt.body LIKE ? ESCAPE '\\')");
                let pat = format!("%{}%", escape_like(st));
                binds.push(SqlValue::Text(pat.clone()));
                binds.push(SqlValue::Text(pat.clone()));
                binds.push(SqlValue::Text(pat));
            }
            append_qualifiers(&pq, &mut sql, &mut binds);
            sql.push_str(" ORDER BY n.mtime_ms DESC LIMIT ?");
            binds.push(SqlValue::Integer((limit * 2) as i64));

            let mut stmt = self.store.conn().prepare(&sql).map_err(db_err)?;
            let rows = stmt
                .query_map(params_from_iter(binds), |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                })
                .map_err(db_err)?;

            for row in rows {
                let (id, rel_path, title, body) = row.map_err(db_err)?;
                let (snippet, match_ranges) = build_snippet(&body, &title, &pq.terms);
                let score = compute_title_boost(&title, &pq.terms)
                    + compute_cjk_bigram_boost(&title, &body, &pq.terms)
                    + compute_path_boost(&rel_path, &pq.terms)
                    + count_hits(&body, &pq.terms);
                merged.insert(
                    id,
                    SearchHit {
                        note_id: id,
                        rel_path,
                        title,
                        score,
                        snippet,
                        match_ranges,
                        matched_heading: None,
                    },
                );
            }
        }

        let mut hits: Vec<SearchHit> = merged.into_values().collect();
        hits.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.rel_path.cmp(&b.rel_path))
        });
        hits.truncate(limit);
        if !pq.terms.is_empty() && !hits.is_empty() {
            attach_matched_headings(self.store, &mut hits, &pq.terms);
        }
        Ok(hits)
    }
}

fn compute_path_boost(rel_path: &str, terms: &[String]) -> f64 {
    let lower = rel_path.to_lowercase();
    terms
        .iter()
        .filter(|t| !t.is_empty() && lower.contains(&t.to_lowercase()))
        .count() as f64
        * 1.5
}

/// Pure-Rust CJK bigram & exact-phrase reranker (improves multi-word Chinese ranking with zero model bloat).
fn compute_cjk_bigram_boost(title: &str, body: &str, terms: &[String]) -> f64 {
    let tl = title.to_lowercase();
    let bl = body.to_lowercase();
    let mut bonus = 0.0;
    for t in terms {
        let chars: Vec<char> = t.to_lowercase().chars().collect();
        if chars.len() < 2 {
            continue;
        }
        let is_cjk = chars.iter().any(|c| ('\u{4e00}'..='\u{9fff}').contains(c));
        if !is_cjk {
            continue;
        }
        if tl.contains(&t.to_lowercase()) {
            bonus += 3.0;
        } else if bl.contains(&t.to_lowercase()) {
            bonus += 1.2;
        }
        if chars.len() >= 3 {
            let mut matched = 0usize;
            let total = chars.len() - 1;
            for w in chars.windows(2) {
                let bg: String = w.iter().collect();
                if bl.contains(&bg) || tl.contains(&bg) {
                    matched += 1;
                }
            }
            bonus += (matched as f64 / total as f64) * 1.5;
        }
    }
    bonus
}

fn attach_matched_headings(store: &IndexStore, hits: &mut [SearchHit], terms: &[String]) {
    let lower_terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
    let Ok(mut stmt) = store
        .conn()
        .prepare("SELECT text FROM headings WHERE note_id = ?1 ORDER BY byte_start ASC LIMIT 64")
    else {
        return;
    };
    for hit in hits {
        let Ok(rows) = stmt.query_map([hit.note_id], |r| r.get::<_, String>(0)) else {
            continue;
        };
        for h in rows.flatten() {
            let hl = h.to_lowercase();
            if lower_terms.iter().any(|t| hl.contains(t)) {
                hit.matched_heading = Some(h);
                break;
            }
        }
    }
}

fn parse_search_query(query: &SearchQuery) -> ParsedQuery {
    let mut terms = Vec::new();
    let mut tag = query
        .tag
        .as_deref()
        .map(|s| s.trim_start_matches('#').to_lowercase())
        .filter(|s| !s.is_empty());
    let mut path_prefix = query
        .path_prefix
        .as_deref()
        .map(|s| s.replace('\\', "/").trim_matches('/').to_string())
        .filter(|s| !s.is_empty());

    for raw in query.text.split_whitespace() {
        if let Some(t) = raw.strip_prefix("tag:") {
            let norm = t.trim_start_matches('#').to_lowercase();
            if !norm.is_empty() {
                tag = Some(norm);
            }
        } else if let Some(p) = raw.strip_prefix("path:") {
            let norm = p.replace('\\', "/").trim_matches('/').to_string();
            if !norm.is_empty() {
                path_prefix = Some(norm);
            }
        } else if !raw.is_empty() {
            terms.push(raw.to_string());
        }
    }

    ParsedQuery {
        terms,
        tag,
        path_prefix,
    }
}

fn append_qualifiers(pq: &ParsedQuery, sql: &mut String, binds: &mut Vec<SqlValue>) {
    if let Some(ref tag) = pq.tag {
        sql.push_str(
            " AND EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id AND (t.tag = ? OR t.tag LIKE ? ESCAPE '\\'))",
        );
        binds.push(SqlValue::Text(tag.clone()));
        binds.push(SqlValue::Text(format!("{}/%", escape_like(tag))));
    }
    if let Some(ref prefix) = pq.path_prefix {
        sql.push_str(" AND n.rel_path LIKE ? ESCAPE '\\'");
        binds.push(SqlValue::Text(format!("{}%", escape_like(prefix))));
    }
}

fn compute_title_boost(title: &str, terms: &[String]) -> f64 {
    let lower = title.to_lowercase();
    terms
        .iter()
        .filter(|t| lower.contains(&t.to_lowercase()))
        .count() as f64
        * 10.0
}

fn count_hits(body: &str, terms: &[String]) -> f64 {
    let lower = body.to_lowercase();
    terms
        .iter()
        .map(|t| lower.matches(&t.to_lowercase()).count().min(20) as f64)
        .sum()
}

fn build_snippet(body: &str, title: &str, terms: &[String]) -> (String, Vec<Span>) {
    let collapsed = body
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let source = if collapsed.is_empty() {
        title
    } else {
        &collapsed
    };
    let (lower, lower_to_orig) = fold_with_orig_offsets(source);

    let first_match = terms
        .iter()
        .filter_map(|t| {
            let tl = t.to_lowercase();
            lower.find(&tl).map(|pos| lower_to_orig[pos])
        })
        .min();

    let (win_start, win_end) = match first_match {
        Some(orig_pos) => {
            let chars_before = source[..orig_pos].chars().count();
            let start_char = chars_before.saturating_sub(36);
            let start = char_to_byte(source, start_char);
            let end = char_to_byte(source, start_char + 120);
            (start, end)
        }
        None => (0, char_to_byte(source, 120)),
    };

    let mut snippet = String::new();
    let prefix_ellipsis = if win_start > 0 { "…" } else { "" };
    snippet.push_str(prefix_ellipsis);
    let body_slice = &source[win_start..win_end];
    snippet.push_str(body_slice);
    if win_end < source.len() {
        snippet.push('…');
    }

    let offset_shift = prefix_ellipsis.len();
    let (slice_lower, slice_to_orig) = fold_with_orig_offsets(body_slice);
    let mut ranges = Vec::new();
    for term in terms {
        let tl = term.to_lowercase();
        if tl.is_empty() {
            continue;
        }
        let mut cursor = 0;
        while let Some(rel) = slice_lower[cursor..].find(&tl) {
            let l_start = cursor + rel;
            let l_end = l_start + tl.len();
            let orig_start = slice_to_orig[l_start];
            let orig_end = slice_to_orig[l_end];
            if orig_start < orig_end
                && orig_end <= body_slice.len()
                && body_slice.is_char_boundary(orig_start)
                && body_slice.is_char_boundary(orig_end)
            {
                ranges.push(Span::new(
                    offset_shift + orig_start,
                    offset_shift + orig_end,
                ));
            }
            cursor = l_end;
        }
    }
    ranges.sort_by_key(|r| r.start);
    (snippet, ranges)
}

/// Lowercases `s` while tracking a byte-offset map back into `s` so Unicode
/// case-folding expansions (e.g., Turkish `İ` -> `i\u{307}`) never panic or drift spans.
fn fold_with_orig_offsets(s: &str) -> (String, Vec<usize>) {
    let mut folded = String::with_capacity(s.len());
    let mut byte_map = Vec::with_capacity(s.len() + 1);
    for (orig_byte, ch) in s.char_indices() {
        for lc in ch.to_lowercase() {
            let mut buf = [0u8; 4];
            let encoded = lc.encode_utf8(&mut buf);
            for _ in 0..encoded.len() {
                byte_map.push(orig_byte);
            }
            folded.push(lc);
        }
    }
    byte_map.push(s.len());
    (folded, byte_map)
}

fn char_to_byte(s: &str, char_idx: usize) -> usize {
    s.char_indices().nth(char_idx).map_or(s.len(), |(b, _)| b)
}

fn escape_like(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

#[cfg(test)]
mod tests {
    use super::*;
    use core_model::RelPath;
    use core_vault::VaultManager;
    use std::time::Instant;
    use tempfile::tempdir;

    #[test]
    fn recalls_chinese_2char_3char_english_and_qualifiers() {
        let dir = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dir.path(), cache.path()).unwrap();

        vault
            .write_text_atomic(
                &RelPath::parse("Guides/云点架构.md").unwrap(),
                "---\ntags:\n  - rust/core\n---\n\n# 云点架构\n采用本地优先 Markdown-First 与双链检索设计，支持中文全文检索。\n",
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(
                &RelPath::parse("Notes/随手记.md").unwrap(),
                "# 随手记\n今天体验了 C++ 与 Rust 的编译差异。\n",
                None,
            )
            .unwrap();

        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();
        let engine = SqliteFts5Search::new(&store);

        // 2-char Chinese fallback
        let h2 = engine
            .search(&SearchQuery {
                text: "双链".into(),
                tag: None,
                path_prefix: None,
                limit: 10,
            })
            .unwrap();
        assert_eq!(h2.len(), 1);
        assert_eq!(h2[0].rel_path, "Guides/云点架构.md");

        // >=3-char Chinese trigram FTS5
        let h3 = engine
            .search(&SearchQuery {
                text: "全文检索".into(),
                tag: None,
                path_prefix: None,
                limit: 10,
            })
            .unwrap();
        assert_eq!(h3.len(), 1);

        // Punctuation-safe English query (`C++`)
        let hp = engine
            .search(&SearchQuery {
                text: "C++".into(),
                tag: None,
                path_prefix: None,
                limit: 10,
            })
            .unwrap();
        assert_eq!(hp.len(), 1);
        assert_eq!(hp[0].rel_path, "Notes/随手记.md");

        // tag + path qualifier
        let hq = engine
            .search(&SearchQuery {
                text: "tag:rust path:Guides 本地优先".into(),
                tag: None,
                path_prefix: None,
                limit: 10,
            })
            .unwrap();
        assert_eq!(hq.len(), 1);
    }

    #[test]
    fn build_snippet_never_panics_on_expanding_unicode_lowercase() {
        let dir = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dir.path(), cache.path()).unwrap();
        // Turkish capital `İ` (2 bytes UTF-8) lowercases to `i\u{307}` (3 bytes UTF-8).
        let body = format!("{} targetword 末尾中文测试", "İ".repeat(40));
        vault
            .write_text_atomic(&RelPath::parse("unicode.md").unwrap(), &body, None)
            .unwrap();
        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();
        let engine = SqliteFts5Search::new(&store);
        let hits = engine
            .search(&SearchQuery {
                text: "targetword".into(),
                tag: None,
                path_prefix: None,
                limit: 10,
            })
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].match_ranges.len(), 1);
        let span = hits[0].match_ranges[0];
        assert_eq!(&hits[0].snippet[span.start..span.end], "targetword");
    }

    #[test]
    fn handles_1000_note_index_and_search_latency() {
        let dir = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dir.path(), cache.path()).unwrap();

        for i in 0..1000 {
            let rel = RelPath::parse(&format!("Bulk/note_{i:04}.md")).unwrap();
            let content = format!(
                "---\nstatus: {}\npriority: {}\n---\n\n# 笔记 {i}\n这是第 {i} 篇测试文档，包含云点知识库与 Rust 索引关键字。\n",
                if i % 2 == 0 { "doing" } else { "todo" },
                i % 5
            );
            vault.write_text_atomic(&rel, &content, None).unwrap();
        }

        let t0 = Instant::now();
        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();
        let index_elapsed = t0.elapsed();

        let engine = SqliteFts5Search::new(&store);
        let t1 = Instant::now();
        let hits = engine
            .search(&SearchQuery {
                text: "知识库 0420".into(),
                tag: None,
                path_prefix: None,
                limit: 20,
            })
            .unwrap();
        let search_elapsed = t1.elapsed();

        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].rel_path, "Bulk/note_0420.md");
        eprintln!("1k index: {index_elapsed:?}, query: {search_elapsed:?}");
    }
}
