use core_model::{ColumnBlock, ColumnSlice, Diagnostic, DiagnosticSeverity, Span};

use crate::frontmatter::{next_line_range, trim_line_ending};

pub struct ColumnsExtraction {
    pub blocks: Vec<ColumnBlock>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Parses single-level `:::columns [w1, w2]` / `:::column` / `:::` containers while
/// ignoring lines inside fenced code blocks. Invalid or nested containers degrade
/// safely to plain Markdown with warnings so no user text is ever lost.
pub fn extract_columns(src: &str, body_offset: usize, fence_ranges: &[Span]) -> ColumnsExtraction {
    let mut blocks = Vec::new();
    let mut diagnostics = Vec::new();

    let body = &src[body_offset..];
    let mut cursor = 0;

    while let Some((ls, le)) = next_line_range(body, cursor) {
        let abs_start = body_offset + ls;
        let abs_end = body_offset + le;
        let line_text = trim_line_ending(&body[ls..le]);
        let trimmed = line_text.trim_end();

        if !is_in_ranges(abs_start, fence_ranges) && is_columns_open(trimmed) {
            let header_span = Span::new(abs_start, abs_start + line_text.len());
            let mut widths = parse_widths(trimmed, header_span, &mut diagnostics);

            let mut scan = le;
            let mut col_slices: Vec<ColumnSlice> = Vec::new();
            let mut active_col_header: Option<Span> = None;
            let mut active_col_body_start: Option<usize> = None;
            let mut nested_detected = false;
            let mut closed_end: Option<usize> = None;

            while let Some((nls, nle)) = next_line_range(body, scan) {
                let n_abs_start = body_offset + nls;
                let n_abs_end = body_offset + nle;
                let n_text = trim_line_ending(&body[nls..nle]);
                let n_trimmed = n_text.trim_end();

                if is_in_ranges(n_abs_start, fence_ranges) {
                    scan = nle;
                    continue;
                }

                if is_columns_open(n_trimmed) {
                    nested_detected = true;
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Warning,
                        code: "columns.nested_unsupported".into(),
                        message:
                            "nested `:::columns` is not supported in v1; downgraded to plain text"
                                .into(),
                        span: Some(Span::new(n_abs_start, n_abs_start + n_text.len())),
                    });
                    scan = nle;
                    continue;
                }

                if n_trimmed == ":::column" {
                    if let (Some(ch), Some(cb)) =
                        (active_col_header.take(), active_col_body_start.take())
                    {
                        col_slices.push(ColumnSlice {
                            index: col_slices.len(),
                            header_span: ch,
                            body_span: Span::new(cb, n_abs_start),
                        });
                    }
                    active_col_header = Some(Span::new(n_abs_start, n_abs_start + n_text.len()));
                    active_col_body_start = Some(n_abs_end);
                    scan = nle;
                    continue;
                }

                if n_trimmed == ":::" {
                    if let (Some(ch), Some(cb)) =
                        (active_col_header.take(), active_col_body_start.take())
                    {
                        col_slices.push(ColumnSlice {
                            index: col_slices.len(),
                            header_span: ch,
                            body_span: Span::new(cb, n_abs_start),
                        });
                        // Container closing fence follows.
                        scan = nle;
                        continue;
                    }
                    closed_end = Some(n_abs_start + n_text.len());
                    cursor = nle;
                    break;
                }

                scan = nle;
            }

            if let Some(end_pos) = closed_end {
                if nested_detected {
                    continue;
                }
                if !(2..=4).contains(&col_slices.len()) {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Warning,
                        code: "columns.invalid_count".into(),
                        message: format!(
                            "columns block has {} columns (expected 2-4); downgraded to plain text",
                            col_slices.len()
                        ),
                        span: Some(Span::new(abs_start, end_pos)),
                    });
                    continue;
                }
                if widths.is_empty() || widths.len() != col_slices.len() {
                    if !widths.is_empty() {
                        diagnostics.push(Diagnostic {
                            severity: DiagnosticSeverity::Warning,
                            code: "columns.width_mismatch".into(),
                            message: format!(
                                "width count ({}) does not match column count ({}); using equal widths",
                                widths.len(),
                                col_slices.len()
                            ),
                            span: Some(header_span),
                        });
                    }
                    widths = equal_widths(col_slices.len());
                } else {
                    let sum: u32 = widths.iter().map(|w| u32::from(*w)).sum();
                    if sum != 100 || widths.contains(&0) {
                        diagnostics.push(Diagnostic {
                            severity: DiagnosticSeverity::Warning,
                            code: "columns.invalid_widths".into(),
                            message:
                                "column widths must be positive and sum to 100; using equal widths"
                                    .into(),
                            span: Some(header_span),
                        });
                        widths = equal_widths(col_slices.len());
                    }
                }
                blocks.push(ColumnBlock {
                    widths,
                    header_span,
                    columns: col_slices,
                    span: Span::new(abs_start, end_pos),
                });
                continue;
            } else {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    code: "columns.unclosed".into(),
                    message: "unclosed `:::columns` block; downgraded to plain text".into(),
                    span: Some(header_span),
                });
                cursor = abs_end - body_offset;
                continue;
            }
        }

        cursor = le;
    }

    ColumnsExtraction {
        blocks,
        diagnostics,
    }
}

fn is_columns_open(trimmed: &str) -> bool {
    trimmed == ":::columns" || trimmed.starts_with(":::columns ")
}

fn parse_widths(trimmed: &str, header_span: Span, diagnostics: &mut Vec<Diagnostic>) -> Vec<u16> {
    let rest = trimmed.strip_prefix(":::columns").unwrap_or("").trim();
    if rest.is_empty() {
        return Vec::new();
    }
    let Some(inner) = rest.strip_prefix('[').and_then(|s| s.strip_suffix(']')) else {
        diagnostics.push(Diagnostic {
            severity: DiagnosticSeverity::Warning,
            code: "columns.bad_header".into(),
            message: format!("invalid `:::columns` width header: {rest}"),
            span: Some(header_span),
        });
        return Vec::new();
    };
    let mut widths = Vec::new();
    for part in inner.split(',') {
        match part.trim().parse::<u16>() {
            Ok(w) => widths.push(w),
            Err(_) => {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    code: "columns.bad_width".into(),
                    message: format!("invalid column width token: {}", part.trim()),
                    span: Some(header_span),
                });
                return Vec::new();
            }
        }
    }
    widths
}

pub fn equal_widths(count: usize) -> Vec<u16> {
    if count == 0 {
        return Vec::new();
    }
    let base = (100 / count) as u16;
    let rem = 100 % count;
    // Balanced Euclidean remainder distribution: sum == 100 and max - min <= 1.
    (0..count)
        .map(|i| if i >= count - rem { base + 1 } else { base })
        .collect()
}

/// Computes byte spans of fenced code blocks (`` ``` `` / `~~~`) in the document body,
/// tolerating auto-tagged 3-backtick closing fences (e.g. ```` ```markdown ```` / ```` ```text ````).
pub fn scan_code_fence_ranges(src: &str, body_offset: usize) -> Vec<Span> {
    let body = &src[body_offset..];
    let mut lines: Vec<(usize, usize)> = Vec::new();
    let mut cursor = 0;
    while let Some((ls, le)) = next_line_range(body, cursor) {
        lines.push((ls, le));
        cursor = le;
    }

    let mut ranges = Vec::new();
    let mut open: Option<(u8, usize, usize, String, usize)> = None;

    for (idx, &(ls, le)) in lines.iter().enumerate() {
        let line = trim_line_ending(&body[ls..le]);
        let indent = line.bytes().take_while(|&b| b == b' ').count();
        if indent <= 3 {
            let after = &line[indent..];
            if let Some(&first) = after.as_bytes().first()
                && (first == b'`' || first == b'~')
            {
                let count = after.bytes().take_while(|&b| b == first).count();
                if count >= 3 {
                    let info = after[count..].trim();
                    match open {
                        None => {
                            let lang = info.split_whitespace().next().unwrap_or("").to_lowercase();
                            open = Some((first, count, body_offset + ls, lang, 0));
                        }
                        Some((ch, open_len, start, ref open_lang, ref mut skip_inner))
                            if ch == first && count >= open_len =>
                        {
                            if info.is_empty() {
                                if *skip_inner > 0 {
                                    *skip_inner -= 1;
                                    continue;
                                }
                                ranges.push(Span::new(start, body_offset + le));
                                open = None;
                            } else if open_len == 3
                                && count == 3
                                && info
                                    .bytes()
                                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'+' | b'-'))
                            {
                                let is_md_wrap = matches!(
                                    open_lang.as_str(),
                                    "markdown" | "md" | "gfm" | "mdx"
                                );
                                if is_md_wrap
                                    && has_paired_inner_bare_fence(body, &lines, idx, ch, count)
                                {
                                    *skip_inner += 1;
                                    continue;
                                }
                                ranges.push(Span::new(start, body_offset + le));
                                open = None;
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    if let Some((_, _, start, _, _)) = open {
        ranges.push(Span::new(start, src.len()));
    }

    ranges
}

fn has_paired_inner_bare_fence(
    body: &str,
    lines: &[(usize, usize)],
    from_idx: usize,
    ch: u8,
    len: usize,
) -> bool {
    if let Some(&(nls, nle)) = lines.get(from_idx + 1) {
        let next = trim_line_ending(&body[nls..nle]).trim_start();
        if next.starts_with('#')
            || next.starts_with("![")
            || next.starts_with("*(")
            || next.starts_with("- ")
            || next.starts_with("* ")
            || next.starts_with("> ")
            || next.starts_with('|')
        {
            return false;
        }
    }
    for &(nls, nle) in &lines[from_idx + 1..] {
        let line = trim_line_ending(&body[nls..nle]);
        let indent = line.bytes().take_while(|&b| b == b' ').count();
        if indent > 3 {
            continue;
        }
        let after = &line[indent..];
        if after.as_bytes().first() == Some(&ch) {
            let count = after.bytes().take_while(|&b| b == ch).count();
            if count >= len {
                return after[count..].trim().is_empty();
            }
        }
    }
    false
}

/// Sorts and merges overlapping or adjacent byte spans so membership queries run in O(log K).
pub fn merge_spans(mut ranges: Vec<Span>) -> Vec<Span> {
    if ranges.len() <= 1 {
        return ranges;
    }
    ranges.sort_unstable_by_key(|s| (s.start, s.end));
    let mut merged: Vec<Span> = Vec::with_capacity(ranges.len());
    for span in ranges {
        if span.end <= span.start {
            continue;
        }
        if let Some(last) = merged.last_mut()
            && span.start <= last.end
        {
            if span.end > last.end {
                last.end = span.end;
            }
        } else {
            merged.push(span);
        }
    }
    merged
}

/// Binary-search containment over sorted, non-overlapping spans.
pub fn find_containing_range(offset: usize, sorted_ranges: &[Span]) -> Option<Span> {
    let idx = sorted_ranges.partition_point(|r| r.end <= offset);
    sorted_ranges
        .get(idx)
        .copied()
        .filter(|r| offset >= r.start && offset < r.end)
}

pub fn is_in_ranges(offset: usize, ranges: &[Span]) -> bool {
    find_containing_range(offset, ranges).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_two_columns_and_ignores_code_fences() {
        let doc = "```md\n:::columns [50, 50]\n:::\n```\n:::columns [40, 60]\n:::column\n左栏\n:::\n:::column\n右栏\n:::\n:::\n";
        let fences = scan_code_fence_ranges(doc, 0);
        let out = extract_columns(doc, 0, &fences);
        assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
        assert_eq!(out.blocks.len(), 1);
        assert_eq!(out.blocks[0].widths, vec![40, 60]);
        assert_eq!(out.blocks[0].columns[0].body_span.slice(doc), "左栏\n");
        assert_eq!(out.blocks[0].columns[1].body_span.slice(doc), "右栏\n");
    }
}
