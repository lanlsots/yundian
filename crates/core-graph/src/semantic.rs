use std::collections::{HashMap, HashSet};

use core_index::RawGraphNote;

const MAX_SCAN_CHARS: usize = 6000;
const TOP_TERMS_PER_DOC: usize = 48;

#[derive(Debug, Clone)]
pub(crate) struct SemanticMatch {
    pub note_id: i64,
    pub score: f64,
    pub shared_terms: Vec<String>,
}

pub(crate) struct SemanticIndex {
    vectors: HashMap<i64, Vec<(u32, f32)>>,
    vocab_rev: Vec<String>,
}

fn is_stop_ascii(w: &str) -> bool {
    matches!(
        w,
        "the"
            | "and"
            | "for"
            | "with"
            | "this"
            | "that"
            | "from"
            | "are"
            | "was"
            | "were"
            | "have"
            | "has"
            | "had"
            | "not"
            | "but"
            | "you"
            | "your"
            | "can"
            | "will"
            | "into"
            | "over"
            | "under"
            | "http"
            | "https"
            | "www"
            | "com"
            | "true"
            | "false"
            | "null"
            | "md"
            | "title"
            | "tags"
    )
}

fn is_cjk(c: char) -> bool {
    ('\u{4E00}'..='\u{9FFF}').contains(&c) || ('\u{3400}'..='\u{4DBF}').contains(&c)
}

/// Zero-dependency CJK bigram + ASCII word tokenizer for local semantic similarity.
fn extract_tokens(title: &str, tags: &[String], body: &str) -> HashMap<String, f32> {
    let mut tf: HashMap<String, f32> = HashMap::new();
    let mut add_weighted = |tok: String, weight: f32| {
        if !tok.is_empty() {
            *tf.entry(tok).or_insert(0.0) += weight;
        }
    };

    let push_text = |text: &str, weight: f32, add: &mut dyn FnMut(String, f32)| {
        let mut ascii_buf = String::new();
        let mut cjk_prev: Option<char> = None;
        let mut chars_seen = 0usize;
        for ch in text.chars() {
            chars_seen += 1;
            if chars_seen > MAX_SCAN_CHARS {
                break;
            }
            if ch.is_ascii_alphanumeric() || ch == '_' {
                if let Some(p) = cjk_prev.take() {
                    let _ = p;
                }
                ascii_buf.push(ch.to_ascii_lowercase());
            } else {
                if ascii_buf.len() >= 2 && !is_stop_ascii(&ascii_buf) {
                    add(std::mem::take(&mut ascii_buf), weight);
                } else {
                    ascii_buf.clear();
                }
                if is_cjk(ch) {
                    if let Some(prev) = cjk_prev {
                        let mut bigram = String::with_capacity(8);
                        bigram.push(prev);
                        bigram.push(ch);
                        add(bigram, weight);
                    }
                    cjk_prev = Some(ch);
                } else {
                    cjk_prev = None;
                }
            }
        }
        if ascii_buf.len() >= 2 && !is_stop_ascii(&ascii_buf) {
            add(ascii_buf, weight);
        }
    };

    // Weight title and tags higher so topical identity dominates boilerplate.
    push_text(title, 3.0, &mut add_weighted);
    for t in tags {
        push_text(t, 2.0, &mut add_weighted);
    }
    push_text(body, 1.0, &mut add_weighted);
    tf
}

impl SemanticIndex {
    pub(crate) fn build(notes: &[RawGraphNote]) -> Self {
        let n_docs = notes.len();
        if n_docs < 2 {
            return Self {
                vectors: HashMap::new(),
                vocab_rev: Vec::new(),
            };
        }

        let mut vocab: HashMap<String, u32> = HashMap::new();
        let mut vocab_rev: Vec<String> = Vec::new();
        let mut df: Vec<usize> = Vec::new();
        let mut doc_terms: Vec<(i64, Vec<(u32, f32)>)> = Vec::with_capacity(n_docs);

        for note in notes {
            let tf_map = extract_tokens(&note.title, &note.tags, &note.body);
            let mut entries = Vec::with_capacity(tf_map.len());
            for (tok, tf) in tf_map {
                let id = if let Some(&existing) = vocab.get(&tok) {
                    existing
                } else {
                    let next = vocab_rev.len() as u32;
                    vocab_rev.push(tok.clone());
                    vocab.insert(tok, next);
                    df.push(0);
                    next
                };
                df[id as usize] += 1;
                entries.push((id, 1.0 + tf.ln()));
            }
            doc_terms.push((note.id, entries));
        }

        let n_f = n_docs as f32;
        let mut vectors: HashMap<i64, Vec<(u32, f32)>> = HashMap::with_capacity(n_docs);
        for (note_id, entries) in doc_terms {
            let mut weighted: Vec<(u32, f32)> = entries
                .into_iter()
                .filter_map(|(id, tf_w)| {
                    let d = df[id as usize] as f32;
                    // Ignore ultra-common terms present in >80% of notes when corpus is meaningful.
                    if n_docs >= 10 && d / n_f > 0.8 {
                        return None;
                    }
                    let idf = ((n_f + 1.0) / (d + 1.0)).ln() + 1.0;
                    Some((id, tf_w * idf))
                })
                .collect();
            weighted.sort_by(|a, b| b.1.total_cmp(&a.1));
            weighted.truncate(TOP_TERMS_PER_DOC);
            let norm = weighted.iter().map(|(_, w)| w * w).sum::<f32>().sqrt();
            if norm > 0.0 {
                for (_, w) in &mut weighted {
                    *w /= norm;
                }
                weighted.sort_by_key(|(id, _)| *id);
                vectors.insert(note_id, weighted);
            }
        }

        Self { vectors, vocab_rev }
    }

    pub(crate) fn top_matches(
        &self,
        target_id: i64,
        excluded: Option<&HashSet<i64>>,
        min_sim: f64,
        limit: usize,
    ) -> Vec<SemanticMatch> {
        let Some(t_vec) = self.vectors.get(&target_id) else {
            return Vec::new();
        };
        let mut out: Vec<SemanticMatch> = Vec::new();
        for (&cand_id, c_vec) in &self.vectors {
            if cand_id == target_id || excluded.is_some_and(|s| s.contains(&cand_id)) {
                continue;
            }
            let (sim, shared) = cosine_with_terms(t_vec, c_vec, &self.vocab_rev);
            if sim >= min_sim {
                out.push(SemanticMatch {
                    note_id: cand_id,
                    score: sim,
                    shared_terms: shared,
                });
            }
        }
        out.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then_with(|| a.note_id.cmp(&b.note_id))
        });
        out.truncate(limit);
        out
    }

    /// Computes implicit semantic pairs across a capped subset of unlinked notes for the graph view.
    pub(crate) fn implicit_edges(
        &self,
        allowed_ids: &HashSet<i64>,
        existing_pairs: &HashSet<(i64, i64)>,
        min_sim: f64,
        max_per_node: usize,
    ) -> Vec<(i64, i64, f64, Vec<String>)> {
        // Guard O(N^2) on gigantic vaults while staying instant for <= 500 visible notes.
        let mut ids: Vec<i64> = allowed_ids.iter().copied().collect();
        ids.sort();
        if ids.len() > 500 {
            return Vec::new();
        }
        let mut seen_pair: HashSet<(i64, i64)> = HashSet::new();
        let mut edges = Vec::new();
        for &src in &ids {
            let Some(s_vec) = self.vectors.get(&src) else {
                continue;
            };
            let mut local: Vec<(i64, f64, Vec<String>)> = Vec::new();
            for &dst in &ids {
                if dst == src {
                    continue;
                }
                let pair = if src < dst { (src, dst) } else { (dst, src) };
                if existing_pairs.contains(&pair) {
                    continue;
                }
                let Some(d_vec) = self.vectors.get(&dst) else {
                    continue;
                };
                let (sim, shared) = cosine_with_terms(s_vec, d_vec, &self.vocab_rev);
                if sim >= min_sim {
                    local.push((dst, sim, shared));
                }
            }
            local.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            for (dst, sim, shared) in local.into_iter().take(max_per_node) {
                let pair = if src < dst { (src, dst) } else { (dst, src) };
                if seen_pair.insert(pair) {
                    edges.push((pair.0, pair.1, sim, shared));
                }
            }
        }
        edges
    }
}

fn cosine_with_terms(
    a: &[(u32, f32)],
    b: &[(u32, f32)],
    vocab_rev: &[String],
) -> (f64, Vec<String>) {
    let mut i = 0usize;
    let mut j = 0usize;
    let mut dot = 0.0_f64;
    let mut contrib: Vec<(f32, u32)> = Vec::new();
    while i < a.len() && j < b.len() {
        match a[i].0.cmp(&b[j].0) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                let prod = a[i].1 * b[j].1;
                dot += prod as f64;
                contrib.push((prod, a[i].0));
                i += 1;
                j += 1;
            }
        }
    }
    contrib.sort_by(|x, y| y.0.total_cmp(&x.0));
    let terms = contrib
        .into_iter()
        .take(3)
        .filter_map(|(_, id)| vocab_rev.get(id as usize).cloned())
        .collect();
    (dot, terms)
}
