//! Rebuildable local semantic vector index (256-dim deterministic CJK+ASCII feature hashing).
//! Behind an `Embedder` trait so `sqlite-vec` or external embedding models can drop in later.

use core_index::{IndexStore, db_err};
use core_model::{CoreResult, SearchHit};
use rusqlite::params;

pub const DEFAULT_VEC_DIM: usize = 256;

/// Pluggable text embedding provider.
pub trait Embedder {
    fn dim(&self) -> usize;
    fn embed(&self, text: &str) -> Vec<f32>;
}

/// Deterministic, zero-dependency 256-dim L2-normalized feature-hashing embedder
/// supporting ASCII word tokens and CJK unigrams + bigrams.
pub struct HashEmbedder;

impl HashEmbedder {
    pub fn new() -> Self {
        Self
    }
}

impl Default for HashEmbedder {
    fn default() -> Self {
        Self::new()
    }
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

fn hash_feature(vec: &mut [f32], feature: &str, weight: f32) {
    let h = fnv1a_64(feature.as_bytes());
    let idx = (h as usize) % vec.len();
    let sign = if (h >> 63) == 0 { 1.0 } else { -1.0 };
    vec[idx] += sign * weight;
}

impl Embedder for HashEmbedder {
    fn dim(&self) -> usize {
        DEFAULT_VEC_DIM
    }

    fn embed(&self, text: &str) -> Vec<f32> {
        let mut vec = vec![0.0_f32; DEFAULT_VEC_DIM];
        let mut ascii_buf = String::new();
        let mut prev_cjk: Option<char> = None;

        for ch in text.chars() {
            if ch.is_ascii_alphanumeric() {
                ascii_buf.push(ch.to_ascii_lowercase());
                prev_cjk = None;
            } else {
                if ascii_buf.len() >= 2 {
                    hash_feature(&mut vec, &format!("w:{ascii_buf}"), 1.2);
                }
                ascii_buf.clear();

                if is_cjk(ch) {
                    let mut uni = String::with_capacity(6);
                    uni.push('u');
                    uni.push(':');
                    uni.push(ch);
                    hash_feature(&mut vec, &uni, 0.8);
                    if let Some(prev) = prev_cjk {
                        let mut bi = String::with_capacity(10);
                        bi.push('b');
                        bi.push(':');
                        bi.push(prev);
                        bi.push(ch);
                        hash_feature(&mut vec, &bi, 1.5);
                    }
                    prev_cjk = Some(ch);
                } else {
                    prev_cjk = None;
                }
            }
        }
        if ascii_buf.len() >= 2 {
            hash_feature(&mut vec, &format!("w:{ascii_buf}"), 1.2);
        }

        let norm = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
        if norm > 0.0 {
            for v in &mut vec {
                *v /= norm;
            }
        }
        vec
    }
}

pub fn ensure_vector_table(store: &IndexStore) -> CoreResult<()> {
    store
        .conn()
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS note_vectors (
                note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
                dim     INTEGER NOT NULL,
                vec     BLOB NOT NULL
            );",
        )
        .map_err(db_err)
}

fn encode_f32_le(vec: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(vec.len() * 4);
    for &v in vec {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

fn decode_f32_le(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .copied()
        .map(f32::from_le_bytes)
        .collect()
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

/// Rebuilds the derived `note_vectors` table from `notes` + `notes_text`.
pub fn rebuild_note_vectors(store: &IndexStore, embedder: &dyn Embedder) -> CoreResult<usize> {
    ensure_vector_table(store)?;
    let conn = store.conn();
    conn.execute("DELETE FROM note_vectors", [])
        .map_err(db_err)?;

    let mut read_stmt = conn
        .prepare(
            "SELECT n.id, n.rel_path, nt.title, nt.body
             FROM notes n
             JOIN notes_text nt ON nt.note_id = n.id",
        )
        .map_err(db_err)?;
    let rows: Vec<(i64, String, String, String)> = read_stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .map_err(db_err)?
        .filter_map(Result::ok)
        .collect();
    drop(read_stmt);

    let mut ins = conn
        .prepare("INSERT OR REPLACE INTO note_vectors (note_id, dim, vec) VALUES (?1, ?2, ?3)")
        .map_err(db_err)?;
    let dim = embedder.dim() as i64;
    let mut count = 0usize;
    for (note_id, rel_path, title, body) in rows {
        // Weight title higher by repeating it twice.
        let combined = format!("{title}\n{title}\n{rel_path}\n{body}");
        let v = embedder.embed(&combined);
        let blob = encode_f32_le(&v);
        ins.execute(params![note_id, dim, blob]).map_err(db_err)?;
        count += 1;
    }
    Ok(count)
}

/// Queries notes ranked by cosine similarity against `note_vectors`.
/// Lazily populates `note_vectors` if the derived table is empty while notes exist.
pub fn semantic_search(
    store: &IndexStore,
    embedder: &dyn Embedder,
    query: &str,
    limit: usize,
) -> CoreResult<Vec<SearchHit>> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    ensure_vector_table(store)?;
    let vec_count: i64 = store
        .conn()
        .query_row("SELECT COUNT(*) FROM note_vectors", [], |r| r.get(0))
        .map_err(db_err)?;
    let note_count: i64 = store
        .conn()
        .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0))
        .map_err(db_err)?;
    if vec_count < note_count {
        rebuild_note_vectors(store, embedder)?;
    }

    let qvec = embedder.embed(trimmed);
    let qnorm = qvec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if qnorm == 0.0 {
        return Ok(Vec::new());
    }

    let mut stmt = store
        .conn()
        .prepare(
            "SELECT n.id, n.rel_path, nt.title, nt.body, nv.dim, nv.vec
             FROM note_vectors nv
             JOIN notes n ON n.id = nv.note_id
             JOIN notes_text nt ON nt.note_id = n.id",
        )
        .map_err(db_err)?;

    let expected_dim = embedder.dim() as i64;
    let mut hits: Vec<SearchHit> = Vec::new();
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, Vec<u8>>(5)?,
            ))
        })
        .map_err(db_err)?;

    for row in rows {
        let (note_id, rel_path, title, body, dim, blob) = row.map_err(db_err)?;
        if dim != expected_dim {
            continue;
        }
        let dvec = decode_f32_le(&blob);
        if dvec.len() != qvec.len() {
            continue;
        }
        let score = dot(&qvec, &dvec) as f64;
        if score <= 0.01 {
            continue;
        }
        let snippet: String = body
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .take(3)
            .collect::<Vec<_>>()
            .join(" ");
        let snippet_clipped: String = snippet.chars().take(160).collect();
        hits.push(SearchHit {
            note_id,
            rel_path,
            title,
            score,
            snippet: snippet_clipped,
            match_ranges: Vec::new(),
            matched_heading: None,
        });
    }

    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });
    hits.truncate(limit.clamp(1, 200));
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use core_vault::VaultManager;
    use tempfile::tempdir;

    #[test]
    fn hash_embedder_is_deterministic_unit_norm_and_ranks_cjk_english() {
        let emb = HashEmbedder::new();
        let v1 = emb.embed("知识图谱 semantic graph engine");
        let v2 = emb.embed("知识图谱 semantic graph engine");
        assert_eq!(v1, v2);
        let norm: f32 = v1.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-4, "expected unit norm, got {norm}");

        let dir = tempdir().unwrap();
        std::fs::write(
            dir.path().join("Graph.md"),
            "# 知识图谱架构\n使用 Rust 构建语义双链图谱与向量检索。\n",
        )
        .unwrap();
        std::fs::write(
            dir.path().join("Cooking.md"),
            "# 番茄炒蛋\n先打蛋，热锅凉油翻炒番茄加少许盐。\n",
        )
        .unwrap();

        let vm = VaultManager::open_with_cache_dir(dir.path(), dir.path().join(".cache")).unwrap();
        let mut store = IndexStore::open_in_memory().unwrap();
        store.rebuild_all(&vm).unwrap();

        let built = rebuild_note_vectors(&store, &emb).unwrap();
        assert_eq!(built, 2);

        let hits = semantic_search(&store, &emb, "双链知识图谱向量", 10).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].rel_path, "Graph.md");
    }
}
