use core_model::{CoreError, CoreResult, LineEnding, PropertyValue, Span, format_number};
use core_parser::{normalize_link_target, parse_markdown};

/// Patches a single top-level YAML frontmatter key without modifying any unrelated bytes
/// (comments, indentation, quoting, blank lines, body content, BOM, and line endings stay intact).
pub fn patch_frontmatter_field(
    src: &str,
    key: &str,
    new_value: Option<&PropertyValue>,
) -> CoreResult<String> {
    if key.trim().is_empty() {
        return Err(CoreError::Validation(
            "frontmatter key cannot be empty".into(),
        ));
    }
    let parsed = parse_markdown(src);
    let eol = parsed.line_ending.as_str();
    let effective_value = new_value.filter(|v| !v.is_null());

    // Case 1: document already has frontmatter.
    if parsed.frontmatter_span.is_some() {
        if let Some(field) = parsed.frontmatter_fields.iter().find(|f| f.key == key) {
            if let Some(val) = effective_value {
                let single_line = format_single_line_yaml_value(val);
                if !field.is_multiline
                    && let Some(scalar) = single_line
                {
                    let mut out = String::with_capacity(src.len() + 32);
                    out.push_str(&src[..field.colon_end]);
                    // Preserve original whitespace before inline comment if present.
                    let existing_tail = &src[field.colon_end..field.line_span.end];
                    let comment_suffix = if let Some(ref comment) = field.inline_comment {
                        let comment_pos = existing_tail
                            .rfind(comment.as_str())
                            .unwrap_or(existing_tail.len());
                        let before_comment = &existing_tail[..comment_pos];
                        let ws_len = before_comment.len()
                            - before_comment.trim_end_matches([' ', '\t']).len();
                        let ws = if ws_len > 0 {
                            &before_comment[before_comment.len() - ws_len..]
                        } else {
                            " "
                        };
                        format!("{ws}{comment}")
                    } else {
                        String::new()
                    };
                    out.push(' ');
                    out.push_str(&scalar);
                    out.push_str(&comment_suffix);
                    out.push_str(&src[field.line_span.end..]);
                    return Ok(out);
                }

                // Multi-line or list replacement: preserve original key spelling verbatim.
                let raw_key = field.key_span.slice(src);
                let replacement = format_key_value_entry(raw_key, val, eol);
                let mut out = String::with_capacity(src.len() + replacement.len());
                out.push_str(&src[..field.line_span.start]);
                out.push_str(&replacement);
                out.push_str(&src[field.line_span.end..]);
                return Ok(out);
            } else {
                // Remove field line span plus its single trailing newline.
                let mut del_end = field.line_span.end;
                if src[del_end..].starts_with("\r\n") {
                    del_end += 2;
                } else if src[del_end..].starts_with('\n') {
                    del_end += 1;
                }
                let mut out = String::with_capacity(src.len());
                out.push_str(&src[..field.line_span.start]);
                out.push_str(&src[del_end..]);
                return Ok(out);
            }
        }

        // Field does not exist yet: insert immediately before closing `---`.
        let Some(val) = effective_value else {
            return Ok(src.to_string());
        };
        let Some(body_span) = parsed.frontmatter_body_span else {
            return Ok(src.to_string());
        };
        let raw_key = escape_yaml_key(key);
        let entry = format_key_value_entry(&raw_key, val, eol);

        let mut out = String::with_capacity(src.len() + entry.len() + eol.len() + 2);
        out.push_str(&src[..body_span.end]);
        if body_span.end > body_span.start && !src[..body_span.end].ends_with('\n') {
            out.push_str(eol);
        }
        out.push_str(&entry);
        out.push_str(eol);
        out.push_str(&src[body_span.end..]);
        return Ok(out);
    }

    // Case 2: document has no frontmatter yet.
    let Some(val) = effective_value else {
        return Ok(src.to_string());
    };
    let raw_key = escape_yaml_key(key);
    let entry = format_key_value_entry(&raw_key, val, eol);
    let mut out = String::with_capacity(src.len() + entry.len() + 16);
    out.push_str(&src[..parsed.bom_len]);
    out.push_str("---");
    out.push_str(eol);
    out.push_str(&entry);
    out.push_str(eol);
    out.push_str("---");
    out.push_str(eol);
    out.push_str(&src[parsed.bom_len..]);
    Ok(out)
}

/// Patches only the `:::columns [w1, w2, ...]` header line of a parsed column block.
pub fn patch_columns_widths(src: &str, block_span: Span, widths: &[u16]) -> CoreResult<String> {
    if widths.is_empty() || widths.contains(&0) {
        return Err(CoreError::Validation(
            "column widths must be positive integers".into(),
        ));
    }
    let sum: u32 = widths.iter().map(|w| u32::from(*w)).sum();
    if sum != 100 {
        return Err(CoreError::Validation(format!(
            "column widths must sum to 100, got {sum}"
        )));
    }
    let parsed = parse_markdown(src);
    let col = parsed
        .columns
        .iter()
        .find(|c| c.span == block_span)
        .ok_or_else(|| CoreError::NotFound("column block span not found".into()))?;
    if col.columns.len() != widths.len() {
        return Err(CoreError::Validation(format!(
            "width count ({}) does not match column count ({})",
            widths.len(),
            col.columns.len()
        )));
    }

    let formatted = widths
        .iter()
        .map(u16::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    let new_header = format!(":::columns [{formatted}]");

    let mut out = String::with_capacity(src.len() + 16);
    out.push_str(&src[..col.header_span.start]);
    out.push_str(&new_header);
    out.push_str(&src[col.header_span.end..]);
    Ok(out)
}

/// Renames matching Obsidian wikilink/embed targets while preserving `#heading`,
/// `#^block-id`, `|alias`, and skipping fenced/inline code. Returns `(patched, count)`.
pub fn patch_rename_wikilink(src: &str, old_target: &str, new_target: &str) -> (String, usize) {
    let old_key = normalize_link_target(old_target);
    // Counterexample guard: empty target must never match same-note `[[#heading]]` links.
    if old_key.is_empty() {
        return (src.to_string(), 0);
    }
    let parsed = parse_markdown(src);
    let mut matches: Vec<Span> = parsed
        .links
        .iter()
        .filter(|l| l.target_key == old_key)
        .map(|l| l.target_span)
        .collect();
    if matches.is_empty() {
        return (src.to_string(), 0);
    }

    // Apply from back to front so earlier byte offsets remain valid.
    matches.sort_by_key(|a| std::cmp::Reverse(a.start));
    let count = matches.len();
    let mut out = src.to_string();
    for span in matches {
        out.replace_range(span.start..span.end, new_target);
    }
    (out, count)
}

/// Moves a top-level Markdown block from `from_idx` to `to_idx` inside the body region
/// without altering BOM, frontmatter, or unrelated block bytes.
pub fn move_top_level_block(src: &str, from_idx: usize, to_idx: usize) -> CoreResult<String> {
    if from_idx == to_idx {
        return Ok(src.to_string());
    }
    let parsed = parse_markdown(src);
    let len = parsed.blocks.len();
    if from_idx >= len || to_idx >= len {
        return Err(CoreError::Validation(format!(
            "block index out of range (from={from_idx}, to={to_idx}, len={len})"
        )));
    }
    let eol = parsed.line_ending.as_str();
    let first_start = parsed.blocks[0].span.start;
    let last_end = parsed.blocks[len - 1].span.end;

    let prefix = &src[..first_start];
    let suffix = &src[last_end..];

    let mut slices: Vec<&str> = parsed.blocks.iter().map(|b| b.span.slice(src)).collect();
    let mut seps: Vec<&str> = Vec::with_capacity(len.saturating_sub(1));
    for i in 0..len.saturating_sub(1) {
        seps.push(&src[parsed.blocks[i].span.end..parsed.blocks[i + 1].span.start]);
    }

    let moved = slices.remove(from_idx);
    slices.insert(to_idx, moved);

    let default_sep = if parsed.line_ending == LineEnding::Crlf {
        "\r\n\r\n"
    } else {
        "\n\n"
    };
    let mut out = String::with_capacity(src.len() + 8);
    out.push_str(prefix);
    for (i, block_text) in slices.iter().enumerate() {
        out.push_str(block_text);
        if i + 1 < slices.len() {
            let sep = seps.get(i).copied().unwrap_or(default_sep);
            if sep.is_empty() {
                out.push_str(eol);
            } else {
                out.push_str(sep);
            }
        }
    }
    out.push_str(suffix);
    Ok(out)
}

fn format_key_value_entry(raw_key: &str, value: &PropertyValue, eol: &str) -> String {
    match value {
        PropertyValue::List(items) | PropertyValue::Relation(items) => {
            if items.is_empty() {
                format!("{raw_key}: []")
            } else {
                let mut s = format!("{raw_key}:");
                for item in items {
                    s.push_str(eol);
                    s.push_str("  - ");
                    s.push_str(&format_yaml_scalar(item));
                }
                s
            }
        }
        other => {
            let scalar = format_single_line_yaml_value(other).unwrap_or_else(|| "null".into());
            format!("{raw_key}: {scalar}")
        }
    }
}

fn format_single_line_yaml_value(value: &PropertyValue) -> Option<String> {
    match value {
        PropertyValue::Null => Some("null".into()),
        PropertyValue::Bool(b) => Some(b.to_string()),
        PropertyValue::Number(n) => Some(format_number(*n)),
        PropertyValue::Text(s) | PropertyValue::Date(s) | PropertyValue::Url(s) => {
            Some(format_yaml_scalar(s))
        }
        PropertyValue::List(items) | PropertyValue::Relation(items) if items.is_empty() => {
            Some("[]".into())
        }
        PropertyValue::List(_) | PropertyValue::Relation(_) => None,
    }
}

fn format_yaml_scalar(s: &str) -> String {
    if needs_yaml_quotes(s) {
        let mut escaped = String::with_capacity(s.len() + 2);
        for ch in s.chars() {
            match ch {
                '\\' => escaped.push_str("\\\\"),
                '"' => escaped.push_str("\\\""),
                '\n' => escaped.push_str("\\n"),
                '\r' => escaped.push_str("\\r"),
                '\t' => escaped.push_str("\\t"),
                other => escaped.push(other),
            }
        }
        format!("\"{escaped}\"")
    } else {
        s.to_string()
    }
}

fn escape_yaml_key(key: &str) -> String {
    if key.is_empty()
        || key.contains(':')
        || key.contains('#')
        || key.contains('"')
        || key.contains('\'')
        || key.starts_with([
            ' ', '\t', '-', '[', '{', '*', '&', '!', '|', '>', '%', '@', '`',
        ])
        || key.ends_with([' ', '\t'])
    {
        format_yaml_scalar(key)
    } else {
        key.to_string()
    }
}

fn needs_yaml_quotes(s: &str) -> bool {
    if s.is_empty() {
        return true;
    }
    let lower = s.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "true" | "false" | "null" | "yes" | "no" | "on" | "off" | "~"
    ) {
        return true;
    }
    if s.parse::<f64>().is_ok() {
        return true;
    }
    if s.starts_with([
        ' ', '\t', '[', '{', '*', '&', '!', '|', '>', '\'', '"', '%', '@', '`', '#', '-', '?',
    ]) || s.ends_with([' ', '\t'])
        || s.contains(": ")
        || s.contains(" #")
        || s.ends_with(':')
        || s.contains('\n')
        || s.contains('\r')
        || s.contains('"')
    {
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patches_single_field_preserving_unrelated_bytes_and_crlf() {
        let src = "\u{feff}---\r\n# 顶部注释\r\ntitle: \"云点\"\r\nstatus: doing  # 保留行内注释\r\ntags:\r\n  - a\r\n  - b\r\n---\r\n\r\n* 保留星号列表\r\n";
        let updated =
            patch_frontmatter_field(src, "status", Some(&PropertyValue::Text("done".into())))
                .unwrap();
        let expected = "\u{feff}---\r\n# 顶部注释\r\ntitle: \"云点\"\r\nstatus: done  # 保留行内注释\r\ntags:\r\n  - a\r\n  - b\r\n---\r\n\r\n* 保留星号列表\r\n";
        assert_eq!(updated, expected);
    }

    #[test]
    fn inserts_new_frontmatter_field_and_creates_block_when_missing() {
        let no_fm = "# 标题\r\n正文\r\n";
        let out =
            patch_frontmatter_field(no_fm, "priority", Some(&PropertyValue::Number(3.0))).unwrap();
        assert_eq!(out, "---\r\npriority: 3\r\n---\r\n# 标题\r\n正文\r\n");

        let out2 =
            patch_frontmatter_field(&out, "status", Some(&PropertyValue::Text("todo".into())))
                .unwrap();
        assert_eq!(
            out2,
            "---\r\npriority: 3\r\nstatus: todo\r\n---\r\n# 标题\r\n正文\r\n"
        );
    }

    #[test]
    fn removes_frontmatter_field_cleanly() {
        let src = "---\ntitle: A\nstatus: todo\npriority: 1\n---\n\nbody\n";
        let out = patch_frontmatter_field(src, "status", None).unwrap();
        assert_eq!(out, "---\ntitle: A\npriority: 1\n---\n\nbody\n");
    }

    #[test]
    fn patches_column_widths_only_touching_header() {
        let src =
            "# T\n\n:::columns [50, 50]\n:::column\n左 * 原样\n:::\n:::column\n右\n:::\n:::\n";
        let parsed = parse_markdown(src);
        let out = patch_columns_widths(src, parsed.columns[0].span, &[30, 70]).unwrap();
        assert_eq!(
            out,
            "# T\n\n:::columns [30, 70]\n:::column\n左 * 原样\n:::\n:::column\n右\n:::\n:::\n"
        );
    }

    #[test]
    fn renames_wikilinks_preserving_heading_anchor_alias_and_code() {
        let src = "[[旧名#小节|显示]] ![[旧名#^b1]] `[[旧名]]`\n```md\n[[旧名]]\n```\n";
        let (out, count) = patch_rename_wikilink(src, "旧名", "新名");
        assert_eq!(count, 2);
        assert_eq!(
            out,
            "[[新名#小节|显示]] ![[新名#^b1]] `[[旧名]]`\n```md\n[[旧名]]\n```\n"
        );
    }

    #[test]
    fn moves_top_level_block_preserving_frontmatter() {
        let src = "---\ntitle: keep\n---\n\n第一段\n\n第二段\n\n第三段\n";
        let out = move_top_level_block(src, 0, 2).unwrap();
        assert_eq!(out, "---\ntitle: keep\n---\n\n第二段\n\n第三段\n\n第一段\n");
    }
}
