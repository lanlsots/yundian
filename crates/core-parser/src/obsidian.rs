use core_model::{BlockAnchor, LinkRef, Span, TagRef};

use crate::columns::{find_containing_range, is_in_ranges};
use crate::frontmatter::{next_line_range, trim_line_ending};

pub struct ObsidianExtraction {
    pub links: Vec<LinkRef>,
    pub tags: Vec<TagRef>,
    pub anchors: Vec<BlockAnchor>,
}

/// Scans Obsidian wikilinks (`[[...]]`), embeds (`![[...]]`), nested `#tags`,
/// and trailing line `^block-id` anchors while skipping code ranges.
pub fn extract_obsidian_constructs(
    src: &str,
    body_offset: usize,
    excluded_ranges: &[Span],
) -> ObsidianExtraction {
    let mut links = Vec::new();
    let mut tags = Vec::new();
    let mut anchors = Vec::new();

    let body = &src[body_offset..];
    let bytes = body.as_bytes();
    let mut i = 0;
    let mut active_inline_rel: Option<(usize, String)> = None;

    while i < bytes.len() {
        let abs = body_offset + i;
        if let Some(skip) = find_containing_range(abs, excluded_ranges) {
            i = (skip.end.saturating_sub(body_offset)).max(i + 1);
            continue;
        }

        // Wikilink or embed: [[...]] / ![[...]]
        let is_embed =
            bytes[i] == b'!' && bytes.get(i + 1) == Some(&b'[') && bytes.get(i + 2) == Some(&b'[');
        let is_link = bytes[i] == b'[' && bytes.get(i + 1) == Some(&b'[');

        if is_embed || is_link {
            let start_rel = i;
            let open_len = if is_embed { 3 } else { 2 };
            let inner_start_rel = i + open_len;
            if let Some(close_off) = find_wikilink_close(&body[inner_start_rel..]) {
                let inner_end_rel = inner_start_rel + close_off;
                let end_rel = inner_end_rel + 2;
                let inner = &body[inner_start_rel..inner_end_rel];
                if !inner.is_empty() && !inner.contains('\n') && !inner.contains('\r') {
                    let line_start_rel = body[..start_rel].rfind('\n').map_or(0, |p| p + 1);
                    let relation_key = if is_embed {
                        None
                    } else if let Some(k) =
                        detect_inline_relation_before(&body[line_start_rel..start_rel])
                    {
                        active_inline_rel = Some((line_start_rel, k.clone()));
                        Some(k)
                    } else if let Some((prev_line, ref prev_key)) = active_inline_rel
                        && prev_line == line_start_rel
                        && is_relation_list_separator(&body[..start_rel])
                    {
                        Some(prev_key.clone())
                    } else {
                        active_inline_rel = None;
                        None
                    };
                    let parsed = parse_wikilink_inner(
                        &body[start_rel..end_rel],
                        inner,
                        body_offset + inner_start_rel,
                        Span::new(body_offset + start_rel, body_offset + end_rel),
                        is_embed,
                        relation_key,
                    );
                    links.push(parsed);
                    i = end_rel;
                    continue;
                }
            }
        }

        if bytes[i] == b'\n' || bytes[i] == b'\r' {
            active_inline_rel = None;
        } else if let Some((_, _)) = active_inline_rel
            && matches!(bytes[i], b'.' | b'!' | b'?' | b':' | b'(' | b')')
        {
            active_inline_rel = None;
        } else if active_inline_rel.is_some()
            && let Some(ch) = body[i..].chars().next()
            && matches!(ch, '。' | '！' | '？' | '：')
        {
            active_inline_rel = None;
        }

        // Inline tag: `#tag` or `#project/rust`
        if bytes[i] == b'#' {
            let prev_ok = i == 0 || is_tag_boundary_before(body[..i].chars().next_back());
            if prev_ok && let Some(tag_len) = scan_tag_len(&body[i + 1..]) {
                let raw = &body[i..i + 1 + tag_len];
                let name = &raw[1..];
                // Ignore pure numeric fragments like `#123`.
                if !name.bytes().all(|b| b.is_ascii_digit()) {
                    tags.push(TagRef {
                        raw: raw.to_string(),
                        normalized: name.to_lowercase(),
                        span: Span::new(abs, abs + raw.len()),
                    });
                    i += raw.len();
                    continue;
                }
            }
        }

        // Advance cleanly on UTF-8 char boundary.
        let ch_len = body[i..].chars().next().map_or(1, char::len_utf8);
        i += ch_len;
    }

    // Trailing block anchors (` ... ^block-id`) per line outside code ranges.
    let mut cursor = 0;
    while let Some((ls, le)) = next_line_range(body, cursor) {
        let abs_line_start = body_offset + ls;
        if !is_in_ranges(abs_line_start, excluded_ranges) {
            let line = trim_line_ending(&body[ls..le]);
            let line_no_ws = line.trim_end();
            if let Some((before, id)) = line_no_ws.rsplit_once('^')
                && !id.is_empty()
                && (before.is_empty() || before.ends_with([' ', '\t']))
                && is_valid_block_id(id)
            {
                let anchor_rel_start = line_no_ws.len() - id.len() - 1;
                let anchor_abs_start = abs_line_start + anchor_rel_start;
                if !is_in_ranges(anchor_abs_start, excluded_ranges) {
                    anchors.push(BlockAnchor {
                        id: id.to_string(),
                        span: Span::new(anchor_abs_start, abs_line_start + line_no_ws.len()),
                        line_span: Span::new(abs_line_start, abs_line_start + line.len()),
                    });
                }
            }
        }
        cursor = le;
    }

    ObsidianExtraction {
        links,
        tags,
        anchors,
    }
}

fn find_wikilink_close(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    for i in 0..bytes.len().saturating_sub(1) {
        if bytes[i] == b'\n' || bytes[i] == b'\r' {
            return None;
        }
        if bytes[i] == b']' && bytes[i + 1] == b']' {
            return Some(i);
        }
    }
    None
}

fn parse_wikilink_inner(
    raw: &str,
    inner: &str,
    inner_abs_start: usize,
    full_span: Span,
    is_embed: bool,
    relation_key: Option<String>,
) -> LinkRef {
    let (before_alias, alias) = match inner.split_once('|') {
        Some((t, a)) => (t, Some(a.trim().to_string())),
        None => (inner, None),
    };

    let (target_part, heading, block_anchor) = match before_alias.split_once('#') {
        Some((t, frag)) => {
            if let Some(id) = frag.strip_prefix('^') {
                (t, None, (!id.is_empty()).then(|| id.trim().to_string()))
            } else {
                (t, (!frag.is_empty()).then(|| frag.trim().to_string()), None)
            }
        }
        None => (before_alias, None, None),
    };

    let leading_ws = target_part.len() - target_part.trim_start().len();
    let trimmed_target = target_part.trim();
    let target_start = inner_abs_start + leading_ws;
    let target_end = target_start + trimmed_target.len();

    LinkRef {
        raw: raw.to_string(),
        raw_target: before_alias.trim().to_string(),
        target_key: normalize_link_target(trimmed_target),
        heading,
        block_anchor,
        alias,
        is_embed,
        relation_key,
        target_span: Span::new(target_start, target_end),
        span: full_span,
    }
}

/// Detects inline semantic links like `前提:: [[A]]`, `- **supports**:: [[B]]`, `depends_on:: [[C]]`.
/// Rejects URL schemes, `:::` container markers, and keys with whitespace or punctuation.
fn detect_inline_relation_before(line_prefix: &str) -> Option<String> {
    let trimmed = line_prefix.trim_end_matches([' ', '\t']);
    let before_colons = trimmed.strip_suffix("::")?;
    // Reject `:::` container syntax.
    if before_colons.ends_with(':') {
        return None;
    }
    let mut candidate = before_colons.trim_end_matches([' ', '\t']);
    // Unwrap optional bold/italic marker around the relation key (`**前提**:: [[A]]`).
    if let Some(inner) = candidate.strip_suffix("**") {
        let open = inner.rfind("**")?;
        candidate = &inner[open + 2..];
        let before_open = inner[..open].trim_start();
        if !is_valid_relation_line_lead(before_open) {
            return None;
        }
    } else {
        // Take the final token after whitespace / list markers / blockquote markers.
        let tok_start = candidate
            .rfind(|c: char| {
                c.is_whitespace() || matches!(c, '>' | ';' | '；' | ',' | '，' | '。' | '(' | '（')
            })
            .map_or(0, |p| {
                p + candidate[p..].chars().next().map_or(1, char::len_utf8)
            });
        let lead = candidate[..tok_start].trim_start();
        if !is_valid_relation_line_lead(lead) {
            return None;
        }
        candidate = &candidate[tok_start..];
    }

    let key = candidate.trim();
    let char_count = key.chars().count();
    if char_count == 0 || char_count > 32 {
        return None;
    }
    let lower = key.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "http" | "https" | "ftp" | "mailto" | "file" | "javascript" | "data"
    ) {
        return None;
    }
    if !key
        .chars()
        .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-'))
    {
        return None;
    }
    Some(key.to_string())
}

fn is_valid_relation_line_lead(lead: &str) -> bool {
    let mut rest = lead.trim();
    while let Some(after) = rest.strip_prefix('>') {
        rest = after.trim_start();
    }
    if rest.is_empty() {
        return true;
    }
    if matches!(rest, "-" | "*" | "+") {
        return true;
    }
    if let Some(num) = rest.strip_suffix('.')
        && !num.is_empty()
        && num.bytes().all(|b| b.is_ascii_digit())
    {
        return true;
    }
    // Also allow trailing `[[prev]], ` style chained fields on one line.
    rest.ends_with(',') || rest.ends_with('，') || rest.ends_with(';') || rest.ends_with('；')
}

/// Checks if text immediately before a subsequent `[[...]]` on the same line is only list separators
/// after a previous `]]`, so `支持:: [[A]], [[B]]` inherits `relation_key = "支持"`.
fn is_relation_list_separator(before: &str) -> bool {
    let line_start = before.rfind('\n').map_or(0, |p| p + 1);
    let seg = &before[line_start..];
    let Some(close_pos) = seg.rfind("]]") else {
        return false;
    };
    let between = &seg[close_pos + 2..];
    between
        .chars()
        .all(|c| c.is_whitespace() || matches!(c, ',' | '，' | '、' | ';' | '；' | '/'))
}

pub fn normalize_link_target(target: &str) -> String {
    let norm = target.trim().replace('\\', "/");
    let stripped = if let Some((base, ext)) = norm.rsplit_once('.')
        && (ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
    {
        base
    } else {
        norm.as_str()
    };
    stripped.trim_start_matches("./").to_lowercase()
}

fn is_tag_boundary_before(prev: Option<char>) -> bool {
    match prev {
        None => true,
        Some(ch) => {
            ch.is_whitespace()
                || matches!(
                    ch,
                    '(' | '[' | '{' | ',' | ';' | '，' | '；' | '（' | '【' | '、'
                )
        }
    }
}

fn scan_tag_len(after_hash: &str) -> Option<usize> {
    let mut len = 0;
    let mut has_non_slash = false;
    for ch in after_hash.chars() {
        let valid = ch.is_alphanumeric() || matches!(ch, '_' | '-' | '/');
        if !valid {
            break;
        }
        if ch != '/' {
            has_non_slash = true;
        }
        len += ch.len_utf8();
    }
    if len == 0 || !has_non_slash {
        return None;
    }
    // Trim trailing slashes.
    let trimmed = after_hash[..len].trim_end_matches('/');
    if trimmed.is_empty() || trimmed.starts_with('/') {
        return None;
    }
    Some(trimmed.len())
}

fn is_valid_block_id(id: &str) -> bool {
    id.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
