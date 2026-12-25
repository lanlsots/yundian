use std::collections::BTreeMap;

use core_model::{Diagnostic, DiagnosticSeverity, FrontmatterFieldSpan, PropertyValue, Span};

pub struct FrontmatterExtraction {
    /// Whole frontmatter block from opening `---` through closing `---` and its trailing newline.
    pub whole_span: Option<Span>,
    /// Bytes strictly inside the opening and closing fence lines.
    pub body_span: Option<Span>,
    pub fields: Vec<FrontmatterFieldSpan>,
    pub properties: BTreeMap<String, PropertyValue>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Extracts YAML frontmatter starting immediately after an optional UTF-8 BOM.
pub fn extract_frontmatter(src: &str, bom_len: usize) -> FrontmatterExtraction {
    let mut diagnostics = Vec::new();
    let rest = &src[bom_len..];
    let Some((first_line, first_end)) = next_line_range(rest, 0) else {
        return empty_extraction();
    };
    let first_trimmed = trim_line_ending(&rest[first_line..first_end]);
    if first_trimmed != "---" {
        return empty_extraction();
    }

    let body_start = bom_len + first_end;
    let mut cursor = first_end;
    let mut closing_start = None;
    let mut closing_end = None;

    while let Some((ls, le)) = next_line_range(rest, cursor) {
        let content = trim_line_ending(&rest[ls..le]);
        if content == "---" || content == "..." {
            closing_start = Some(bom_len + ls);
            closing_end = Some(bom_len + le);
            break;
        }
        cursor = le;
    }

    let (Some(body_end), Some(whole_end)) = (closing_start, closing_end) else {
        diagnostics.push(Diagnostic {
            severity: DiagnosticSeverity::Warning,
            code: "frontmatter.unclosed".into(),
            message: "frontmatter opening `---` is not closed; treated as body text".into(),
            span: Some(Span::new(bom_len, bom_len + first_end)),
        });
        return FrontmatterExtraction {
            whole_span: None,
            body_span: None,
            fields: Vec::new(),
            properties: BTreeMap::new(),
            diagnostics,
        };
    };

    let body_span = Span::new(body_start, body_end);
    let body_str = body_span.slice(src);
    let fields = scan_top_level_field_spans(body_str, body_start);

    let mut properties = BTreeMap::new();
    if !body_str.trim().is_empty() {
        match serde_yaml_ng::from_str::<serde_yaml_ng::Value>(body_str) {
            Ok(serde_yaml_ng::Value::Mapping(map)) => {
                for (k, v) in map {
                    let Some(key) = yaml_key_to_string(&k) else {
                        continue;
                    };
                    properties.insert(key, yaml_value_to_property(v));
                }
            }
            Ok(serde_yaml_ng::Value::Null) => {}
            Ok(_) => {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    code: "frontmatter.not_mapping".into(),
                    message: "frontmatter must be a YAML mapping".into(),
                    span: Some(body_span),
                });
            }
            Err(err) => {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    code: "frontmatter.invalid_yaml".into(),
                    message: err.to_string(),
                    span: Some(body_span),
                });
            }
        }
    }

    FrontmatterExtraction {
        whole_span: Some(Span::new(bom_len, whole_end)),
        body_span: Some(body_span),
        fields,
        properties,
        diagnostics,
    }
}

fn empty_extraction() -> FrontmatterExtraction {
    FrontmatterExtraction {
        whole_span: None,
        body_span: None,
        fields: Vec::new(),
        properties: BTreeMap::new(),
        diagnostics: Vec::new(),
    }
}

fn yaml_key_to_string(k: &serde_yaml_ng::Value) -> Option<String> {
    match k {
        serde_yaml_ng::Value::String(s) => Some(s.clone()),
        serde_yaml_ng::Value::Number(n) => Some(n.to_string()),
        serde_yaml_ng::Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn yaml_value_to_property(v: serde_yaml_ng::Value) -> PropertyValue {
    match v {
        serde_yaml_ng::Value::Null => PropertyValue::Null,
        serde_yaml_ng::Value::Bool(b) => PropertyValue::Bool(b),
        serde_yaml_ng::Value::Number(n) => PropertyValue::Number(n.as_f64().unwrap_or(0.0)),
        serde_yaml_ng::Value::String(s) => PropertyValue::Text(s),
        serde_yaml_ng::Value::Sequence(seq) => {
            let items = seq
                .into_iter()
                .filter_map(|item| match item {
                    serde_yaml_ng::Value::String(s) => Some(s),
                    serde_yaml_ng::Value::Number(n) => Some(n.to_string()),
                    serde_yaml_ng::Value::Bool(b) => Some(b.to_string()),
                    serde_yaml_ng::Value::Null => None,
                    other => serde_yaml_ng::to_string(&other)
                        .ok()
                        .map(|s| s.trim().to_string()),
                })
                .collect();
            PropertyValue::List(items)
        }
        other => PropertyValue::Text(
            serde_yaml_ng::to_string(&other)
                .map(|s| s.trim().to_string())
                .unwrap_or_default(),
        ),
    }
}

/// Scans top-level YAML keys inside frontmatter so single-field patching can preserve
/// surrounding comments, indentation, quoting, and unrelated keys byte-for-byte.
fn scan_top_level_field_spans(body: &str, base_offset: usize) -> Vec<FrontmatterFieldSpan> {
    let mut lines: Vec<(usize, usize, &str)> = Vec::new();
    let mut cursor = 0;
    while let Some((ls, le)) = next_line_range(body, cursor) {
        lines.push((ls, le, trim_line_ending(&body[ls..le])));
        cursor = le;
    }

    let mut entries: Vec<(usize, String, usize, usize)> = Vec::new();
    for (idx, (ls, _le, text)) in lines.iter().enumerate() {
        if text.is_empty()
            || text.starts_with(' ')
            || text.starts_with('\t')
            || text.starts_with('#')
            || text.starts_with('-')
        {
            continue;
        }
        if let Some((key, colon_pos)) = split_yaml_top_level_key(text) {
            entries.push((idx, key, *ls, colon_pos));
        }
    }

    let mut fields = Vec::with_capacity(entries.len());
    for (i, (line_idx, key, ls, colon_pos)) in entries.iter().enumerate() {
        let next_line_idx = entries.get(i + 1).map(|e| e.0).unwrap_or(lines.len());

        // Exclude trailing blank lines and full-line comments belonging to the next section.
        let mut end_idx = next_line_idx;
        while end_idx > line_idx + 1 {
            let trimmed = lines[end_idx - 1].2.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                end_idx -= 1;
            } else {
                break;
            }
        }

        let last_line = &lines[end_idx - 1];
        let last_content_end = last_line.0 + last_line.2.len();
        let is_multiline = end_idx > line_idx + 1;

        let first_text = lines[*line_idx].2;
        let inline_comment = if !is_multiline {
            find_unquoted_yaml_comment(&first_text[*colon_pos + 1..])
                .map(|idx| first_text[*colon_pos + 1 + idx..].to_string())
        } else {
            None
        };

        fields.push(FrontmatterFieldSpan {
            key: key.clone(),
            key_span: Span::new(base_offset + *ls, base_offset + *ls + *colon_pos),
            colon_end: base_offset + *ls + *colon_pos + 1,
            line_span: Span::new(base_offset + *ls, base_offset + last_content_end),
            is_multiline,
            inline_comment,
        });
    }
    fields
}

fn split_yaml_top_level_key(line: &str) -> Option<(String, usize)> {
    let bytes = line.as_bytes();
    let first = *bytes.first()?;
    if first == b'"' || first == b'\'' {
        let quote = first;
        let mut i = 1;
        while i < bytes.len() {
            if quote == b'"' && bytes[i] == b'\\' {
                i += 2;
                continue;
            }
            if bytes[i] == quote {
                let after = &line[i + 1..];
                let ws_len = after.len() - after.trim_start_matches([' ', '\t']).len();
                let colon_pos = i + 1 + ws_len;
                let rest = &line[colon_pos..];
                if rest == ":" || rest.starts_with(": ") || rest.starts_with(":\t") {
                    let raw_key = &line[1..i];
                    let key = if quote == b'"' {
                        serde_json::from_str::<String>(&line[..=i])
                            .unwrap_or_else(|_| raw_key.to_string())
                    } else {
                        raw_key.replace("''", "'")
                    };
                    return Some((key, colon_pos));
                }
                return None;
            }
            i += 1;
        }
        return None;
    }

    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b':' {
            let next = bytes.get(i + 1).copied();
            if next.is_none() || matches!(next, Some(b' ' | b'\t')) {
                let key = line[..i].trim_end();
                if key.is_empty() {
                    return None;
                }
                return Some((key.to_string(), i));
            }
        }
        i += 1;
    }
    None
}

/// Finds the start index of an inline YAML `# comment` (preceded by whitespace) outside quotes.
fn find_unquoted_yaml_comment(value: &str) -> Option<usize> {
    let bytes = value.as_bytes();
    let mut in_single = false;
    let mut in_double = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if in_double && b == b'\\' {
            i += 2;
            continue;
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        } else if b == b'#'
            && !in_single
            && !in_double
            && i > 0
            && matches!(bytes[i - 1], b' ' | b'\t')
        {
            return Some(i);
        }
        i += 1;
    }
    None
}

pub(crate) fn next_line_range(s: &str, start: usize) -> Option<(usize, usize)> {
    if start >= s.len() {
        return None;
    }
    match s[start..].find('\n') {
        Some(rel) => Some((start, start + rel + 1)),
        None => Some((start, s.len())),
    }
}

pub(crate) fn trim_line_ending(line: &str) -> &str {
    let line = line.strip_suffix('\n').unwrap_or(line);
    line.strip_suffix('\r').unwrap_or(line)
}
