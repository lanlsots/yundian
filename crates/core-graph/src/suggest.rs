use std::collections::{HashMap, HashSet};

use core_index::{RawGraphLink, RawGraphNote, RawGraphRelation};
use core_model::{
    GraphSuggestion, GraphSuggestionKind, GraphSuggestionsBundle, Span, UnlinkedMention,
};
use core_parser::parse_markdown;

use crate::semantic::SemanticIndex;

/// Generates deterministic, explainable link suggestions + UTF-8 safe unlinked mentions for `target_rel`.
pub(crate) fn compute_suggestions(
    notes: &[RawGraphNote],
    links: &[RawGraphLink],
    relations: &[RawGraphRelation],
    target_rel: &str,
    limit: usize,
) -> GraphSuggestionsBundle {
    let Some(target) = notes.iter().find(|n| n.rel_path == target_rel) else {
        return GraphSuggestionsBundle {
            similar: Vec::new(),
            unlinked_mentions: Vec::new(),
        };
    };

    let note_by_id: HashMap<i64, &RawGraphNote> = notes.iter().map(|n| (n.id, n)).collect();
    let n_total = notes.len().max(1) as f64;

    // Undirected adjacency sets + direct connection set.
    let mut nbrs: HashMap<i64, HashSet<i64>> = HashMap::new();
    let mut rel_targets: HashMap<i64, HashSet<(String, i64)>> = HashMap::new();
    for l in links {
        if let Some(dst) = l.dst_note_id
            && dst != l.src_note_id
        {
            nbrs.entry(l.src_note_id).or_default().insert(dst);
            nbrs.entry(dst).or_default().insert(l.src_note_id);
        }
    }
    for r in relations {
        if let Some(dst) = r.dst_note_id
            && dst != r.src_note_id
        {
            nbrs.entry(r.src_note_id).or_default().insert(dst);
            nbrs.entry(dst).or_default().insert(r.src_note_id);
            rel_targets
                .entry(r.src_note_id)
                .or_default()
                .insert((r.key.to_lowercase(), dst));
        }
    }

    // Tag IDF weights so rare domain tags outrank generic tags.
    let mut tag_df: HashMap<&str, usize> = HashMap::new();
    for note in notes {
        for tag in &note.tags {
            *tag_df.entry(tag.as_str()).or_insert(0) += 1;
        }
    }

    let target_nbrs = nbrs.get(&target.id);
    let target_tags: HashSet<&str> = target.tags.iter().map(String::as_str).collect();
    let target_rels = rel_targets.get(&target.id);

    // Local TF-IDF cosine similarity catches unlinked notes even with zero shared tags/neighbors.
    let semantic_map: HashMap<i64, (f64, Vec<String>)> = if notes.len() <= 600 {
        SemanticIndex::build(notes)
            .top_matches(target.id, target_nbrs, 0.14, (limit * 2).max(16))
            .into_iter()
            .map(|m| (m.note_id, (m.score, m.shared_terms)))
            .collect()
    } else {
        HashMap::new()
    };

    let mut similar: Vec<GraphSuggestion> = Vec::new();
    for cand in notes {
        if cand.id == target.id {
            continue;
        }
        // Skip notes already directly linked to/from target.
        if target_nbrs.is_some_and(|s| s.contains(&cand.id)) {
            continue;
        }

        let mut aa_score = 0.0_f64;
        let mut shared_neighbors: Vec<String> = Vec::new();
        if let (Some(tn), Some(cn)) = (target_nbrs, nbrs.get(&cand.id)) {
            for &common in tn.intersection(cn) {
                let deg = nbrs.get(&common).map_or(1, HashSet::len).max(1) as f64;
                aa_score += 1.0 / (1.0 + deg).ln();
                if let Some(cnote) = note_by_id.get(&common) {
                    shared_neighbors.push(cnote.title.clone());
                }
            }
        }
        shared_neighbors.sort();

        let mut tag_score = 0.0_f64;
        let mut shared_tags: Vec<String> = Vec::new();
        for t in &cand.tags {
            if target_tags.contains(t.as_str()) {
                let df = *tag_df.get(t.as_str()).unwrap_or(&1) as f64;
                let idf = ((n_total + 1.0) / (df + 0.5)).ln().max(0.1);
                tag_score += 0.6 * idf;
                shared_tags.push(t.clone());
            }
        }
        shared_tags.sort();

        let shared_rel_cnt = match (target_rels, rel_targets.get(&cand.id)) {
            (Some(tr), Some(cr)) => tr.intersection(cr).count(),
            _ => 0,
        };
        let rel_score = 0.8 * (shared_rel_cnt as f64);

        let (sem_sim, sem_terms) = semantic_map
            .get(&cand.id)
            .cloned()
            .unwrap_or((0.0, Vec::new()));
        let sem_score = if sem_sim >= 0.14 { sem_sim * 2.2 } else { 0.0 };

        let total = aa_score + tag_score + rel_score + sem_score;
        if total < 0.25 {
            continue;
        }

        let active_signals = usize::from(aa_score > 0.0)
            + usize::from(tag_score > 0.0)
            + usize::from(rel_score > 0.0)
            + usize::from(sem_score > 0.0);
        let kind = if active_signals >= 2 {
            GraphSuggestionKind::Hybrid
        } else if sem_score > 0.0 {
            GraphSuggestionKind::Semantic
        } else if aa_score > 0.0 {
            GraphSuggestionKind::CoCitation
        } else if rel_score > 0.0 {
            GraphSuggestionKind::SharedRelations
        } else {
            GraphSuggestionKind::SharedTags
        };

        let mut reasons: Vec<String> = Vec::new();
        if !shared_neighbors.is_empty() {
            let preview = shared_neighbors
                .iter()
                .take(2)
                .map(|s| format!("[[{s}]]"))
                .collect::<Vec<_>>()
                .join("、");
            reasons.push(format!(
                "共同关联 {preview}{}",
                if shared_neighbors.len() > 2 {
                    format!(" 等 {} 篇", shared_neighbors.len())
                } else {
                    String::new()
                }
            ));
        }
        if !shared_tags.is_empty() {
            let preview = shared_tags
                .iter()
                .take(2)
                .map(|s| format!("#{s}"))
                .collect::<Vec<_>>()
                .join(" ");
            reasons.push(format!("共享标签 {preview}"));
        }
        if shared_rel_cnt > 0 {
            reasons.push(format!("共享 {shared_rel_cnt} 个结构关系目标"));
        }
        if sem_score > 0.0 {
            let terms_txt = if sem_terms.is_empty() {
                String::new()
            } else {
                format!("（{}）", sem_terms.join("、"))
            };
            reasons.push(format!("语义相似 {:.0}%{}", sem_sim * 100.0, terms_txt));
        }

        similar.push(GraphSuggestion {
            rel_path: cand.rel_path.clone(),
            title: cand.title.clone(),
            stem: stem_from_rel(&cand.rel_path),
            score: (total * 100.0).round() / 100.0,
            kind,
            reason: reasons.join(" · "),
            shared_neighbors: shared_neighbors.into_iter().take(4).collect(),
            shared_tags: shared_tags.into_iter().take(4).collect(),
        });
    }

    similar.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });
    similar.truncate(limit.max(1));

    let unlinked_mentions = find_unlinked_mentions(notes, target, target_nbrs, limit.max(1) * 2);
    GraphSuggestionsBundle {
        similar,
        unlinked_mentions,
    }
}

/// Scans note bodies for literal mentions of `target`'s title or stem that are NOT already linked
/// and NOT inside frontmatter, code fences, inline code, math blocks, or Markdown URLs.
pub(crate) fn find_unlinked_mentions(
    notes: &[RawGraphNote],
    target: &RawGraphNote,
    already_linked_ids: Option<&HashSet<i64>>,
    limit: usize,
) -> Vec<UnlinkedMention> {
    let target_stem = stem_from_rel(&target.rel_path);
    let mut terms: Vec<String> = Vec::new();
    for cand in [target.title.trim(), target_stem.trim()] {
        if is_valid_mention_term(cand) {
            let lower = cand.to_lowercase();
            if !terms.contains(&lower) {
                terms.push(lower);
            }
        }
    }
    if terms.is_empty() {
        return Vec::new();
    }
    terms.sort_by_key(|t| std::cmp::Reverse(t.len()));

    let mut out = Vec::new();
    let any_non_ascii_term = terms.iter().any(|t| !t.is_ascii());
    let term_bytes: Vec<&[u8]> = terms.iter().map(|t| t.as_bytes()).collect();
    for note in notes {
        if note.id == target.id {
            continue;
        }
        // Only surface genuine unlinked sources.
        if already_linked_ids.is_some_and(|s| s.contains(&note.id)) {
            continue;
        }
        let body = &note.body;
        if body.is_empty() {
            continue;
        }
        // Fast zero-allocation prefilter: skips parse_markdown + UTF-8 folding on ~99% of notes.
        if !body_might_contain_any_term(body, &term_bytes, any_non_ascii_term) {
            continue;
        }
        let excluded = collect_excluded_body_ranges(body);
        let (folded, byte_starts, byte_ends) = fold_with_orig_offsets(body);

        let mut found_in_note = false;
        for term in &terms {
            let mut search_from = 0usize;
            while let Some(rel_pos) = folded[search_from..].find(term.as_str()) {
                let f_start = search_from + rel_pos;
                let f_end = f_start + term.len();
                search_from = f_end;
                if f_end > byte_ends.len() {
                    break;
                }
                let orig_start = byte_starts[f_start];
                let orig_end = byte_ends[f_end - 1];
                if !body.is_char_boundary(orig_start) || !body.is_char_boundary(orig_end) {
                    continue;
                }
                if excluded
                    .iter()
                    .any(|s| orig_start < s.end && orig_end > s.start)
                {
                    continue;
                }
                if !ascii_word_boundary_ok(body, orig_start, orig_end) {
                    continue;
                }
                let matched_text = body[orig_start..orig_end].to_string();
                let ctx = extract_line_snippet(body, orig_start, orig_end);
                out.push(UnlinkedMention {
                    src_rel_path: note.rel_path.clone(),
                    src_title: note.title.clone(),
                    target_rel_path: target.rel_path.clone(),
                    target_title: target.title.clone(),
                    target_stem: target_stem.clone(),
                    matched_text,
                    span: Span::new(orig_start, orig_end),
                    context: ctx,
                });
                found_in_note = true;
                break; // One best mention per source note keeps list high-signal.
            }
            if found_in_note {
                break;
            }
        }
        if out.len() >= limit {
            break;
        }
    }
    out
}

fn is_valid_mention_term(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    if chars.is_empty()
        || chars
            .iter()
            .all(|c| c.is_ascii_digit() || c.is_whitespace())
    {
        return false;
    }
    let has_cjk = chars.iter().any(|&c| is_cjk(c));
    if has_cjk {
        chars.len() >= 2
    } else {
        chars.len() >= 3
    }
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

fn ascii_word_boundary_ok(src: &str, start: usize, end: usize) -> bool {
    if let Some(prev) = src[..start].chars().next_back()
        && prev.is_ascii_alphanumeric()
        && src[start..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric())
    {
        return false;
    }
    if let Some(next) = src[end..].chars().next()
        && next.is_ascii_alphanumeric()
        && src[..end]
            .chars()
            .next_back()
            .is_some_and(|c| c.is_ascii_alphanumeric())
    {
        return false;
    }
    true
}

/// Fast zero-allocation prefilter: returns false ONLY when none of `terms` can possibly match.
/// Uses exact byte match for CJK/non-ASCII terms (safe for same-script exact lowercase needles;
/// falls back to `true` only if non-ASCII case folding could expand, e.g. ASCII-only check on Latin).
fn body_might_contain_any_term(body: &str, term_bytes: &[&[u8]], any_non_ascii: bool) -> bool {
    let hay = body.as_bytes();
    for &needle in term_bytes {
        if needle.is_empty() || needle.len() > hay.len() {
            continue;
        }
        if needle.is_ascii() {
            let first = needle[0];
            let first_up = first.to_ascii_uppercase();
            let mut pos = 0;
            let limit = hay.len() - needle.len();
            while pos <= limit {
                let b = hay[pos];
                if (b == first || b == first_up)
                    && hay[pos..pos + needle.len()].eq_ignore_ascii_case(needle)
                {
                    return true;
                }
                pos += 1;
            }
        } else if any_non_ascii {
            // CJK characters are caseless, so raw UTF-8 substring search is exact and zero-alloc;
            // for rare cased non-ASCII needles (e.g. accented Latin), check if body contains any non-ASCII.
            if needle.iter().all(|&b| b >= 0xE0) {
                let first = needle[0];
                let mut pos = 0;
                let limit = hay.len() - needle.len();
                while pos <= limit {
                    if hay[pos] == first && &hay[pos..pos + needle.len()] == needle {
                        return true;
                    }
                    pos += 1;
                }
            } else if hay.iter().any(|&b| b >= 0x80) {
                return true;
            }
        }
    }
    false
}

/// Collects spans inside a markdown body where raw unlinked-mention matching must NOT trigger:
/// frontmatter, fenced code, inline code, math (`$$...$$`, `$...$`), `[[...]]`, and `(...url...)`.
/// Stops inline spans at blank-line paragraph boundaries so one unclosed `` ` `` or `$$` never
/// swallows the rest of the document (counterexample fix).
fn collect_excluded_body_ranges(src: &str) -> Vec<Span> {
    let parsed = parse_markdown(src);
    let mut ranges: Vec<Span> = Vec::new();
    if let Some(fm) = parsed.frontmatter_span {
        ranges.push(fm);
    }
    for l in &parsed.links {
        ranges.push(l.span);
    }
    for b in &parsed.blocks {
        if b.kind == core_model::BlockKind::CodeFence {
            ranges.push(b.span);
        }
    }

    // Inline code backticks, math `$...$`/`$$...$$`, and Markdown link URL `](...)`.
    let bytes = src.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'`' {
            let mut ticks = 0;
            while i + ticks < bytes.len() && bytes[i + ticks] == b'`' {
                ticks += 1;
            }
            if ticks >= 3 {
                // Skip fenced markers already handled via BlockKind::CodeFence.
                i += ticks;
                continue;
            }
            let close_pat = &src[i..i + ticks];
            let para_end = find_paragraph_end(src, i + ticks);
            let slice = &src[i + ticks..para_end];
            if let Some(off) = find_exact_backtick_run(slice, close_pat.len()) {
                let end = i + ticks + off + ticks;
                ranges.push(Span::new(i, end));
                i = end;
                continue;
            }
            i += ticks;
            continue;
        }
        if bytes[i] == b'$' {
            if bytes.get(i + 1) == Some(&b'$') {
                let para_end = find_paragraph_end(src, i + 2);
                if let Some(off) = src[i + 2..para_end].find("$$") {
                    let end = i + 2 + off + 2;
                    ranges.push(Span::new(i, end));
                    i = end;
                    continue;
                }
            } else if let Some(off) = src[i + 1..].find(['$', '\n'])
                && bytes.get(i + 1 + off) == Some(&b'$')
            {
                let end = i + 1 + off + 1;
                ranges.push(Span::new(i, end));
                i = end;
                continue;
            }
        }
        if bytes[i] == b']'
            && bytes.get(i + 1) == Some(&b'(')
            && let Some(off) = src[i + 2..].find([')', '\n'])
            && bytes.get(i + 2 + off) == Some(&b')')
        {
            let end = i + 2 + off + 1;
            ranges.push(Span::new(i + 1, end));
            i = end;
            continue;
        }
        let step = src[i..].chars().next().map_or(1, char::len_utf8);
        i += step;
    }

    ranges
}

fn find_paragraph_end(src: &str, from: usize) -> usize {
    let bytes = src.as_bytes();
    let mut i = from;
    while i < bytes.len() {
        if bytes[i] == b'\n' {
            if bytes.get(i + 1) == Some(&b'\n') {
                return i;
            }
            if bytes.get(i + 1) == Some(&b'\r') && bytes.get(i + 2) == Some(&b'\n') {
                return i;
            }
        }
        i += 1;
    }
    src.len()
}

fn find_exact_backtick_run(slice: &str, expected_len: usize) -> Option<usize> {
    let bytes = slice.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'`' {
            let mut len = 0;
            while i + len < bytes.len() && bytes[i + len] == b'`' {
                len += 1;
            }
            if len == expected_len {
                return Some(i);
            }
            i += len;
        } else {
            i += 1;
        }
    }
    None
}

/// Lowercases UTF-8 text while recording exact original byte `[start, end)` per folded byte
/// so matching expanded Unicode characters (e.g. Turkish `İ`) never panics.
pub(crate) fn fold_with_orig_offsets(s: &str) -> (String, Vec<usize>, Vec<usize>) {
    let mut folded = String::with_capacity(s.len());
    let mut starts = Vec::with_capacity(s.len());
    let mut ends = Vec::with_capacity(s.len());
    for (orig_start, ch) in s.char_indices() {
        let orig_end = orig_start + ch.len_utf8();
        for lower in ch.to_lowercase() {
            let mut buf = [0u8; 4];
            let encoded = lower.encode_utf8(&mut buf);
            folded.push_str(encoded);
            for _ in 0..encoded.len() {
                starts.push(orig_start);
                ends.push(orig_end);
            }
        }
    }
    (folded, starts, ends)
}

fn extract_line_snippet(body: &str, start: usize, end: usize) -> String {
    let ls = body[..start].rfind('\n').map_or(0, |p| p + 1);
    let le = body[end..].find('\n').map_or(body.len(), |p| end + p);
    body[ls..le].trim_end_matches('\r').trim().to_string()
}

pub(crate) fn stem_from_rel(rel: &str) -> String {
    let file = rel.rsplit_once('/').map_or(rel, |(_, f)| f);
    if let Some((base, ext)) = file.rsplit_once('.')
        && (ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
    {
        return base.to_string();
    }
    file.to_string()
}
