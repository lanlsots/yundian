pub mod columns;
pub mod frontmatter;
pub mod obsidian;

use core_model::{
    BlockKind, BlockNode, HeadingRef, LineEnding, ParsedDocument, PropertyValue, Span,
};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};

pub use obsidian::normalize_link_target;

/// Parses a Markdown document into lossless byte-offset spans plus structured metadata.
pub fn parse_markdown(src: &str) -> ParsedDocument {
    let bom_len = if src.starts_with('\u{feff}') { 3 } else { 0 };
    let line_ending = detect_line_ending(src);

    let fm = frontmatter::extract_frontmatter(src, bom_len);
    let body_offset = fm.whole_span.map_or(bom_len, |s| s.end);
    let body_src = &src[body_offset..];

    let fence_ranges = columns::scan_code_fence_ranges(src, body_offset);
    let col_out = columns::extract_columns(src, body_offset, &fence_ranges);

    let (headings, mut blocks, inline_code_ranges) =
        parse_markdown_structure(src, body_offset, &col_out.blocks);

    let mut excluded_ranges = fence_ranges;
    excluded_ranges.extend(inline_code_ranges);
    let excluded_ranges = columns::merge_spans(excluded_ranges);

    let obs = obsidian::extract_obsidian_constructs(src, body_offset, &excluded_ranges);

    // Inject column blocks into top-level block list and sort cleanly by byte offset.
    for col in &col_out.blocks {
        blocks.push(BlockNode {
            id: None,
            kind: BlockKind::Columns,
            span: col.span,
            text_preview: format!(":::columns {:?}", col.widths),
        });
    }
    blocks.sort_by_key(|b| b.span.start);

    // Attach trailing block anchors to the block containing them.
    for anchor in &obs.anchors {
        if let Some(block) = blocks
            .iter_mut()
            .find(|b| anchor.span.start >= b.span.start && anchor.span.end <= b.span.end)
        {
            block.id = Some(anchor.id.clone());
        }
    }

    let title = fm
        .properties
        .get("title")
        .and_then(|v| match v {
            PropertyValue::Text(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            _ => None,
        })
        .or_else(|| {
            headings
                .iter()
                .find(|h| h.level == 1)
                .map(|h| h.text.clone())
        });

    let mut diagnostics = fm.diagnostics;
    diagnostics.extend(col_out.diagnostics);

    ParsedDocument {
        bom_len,
        line_ending,
        frontmatter_span: fm.whole_span,
        frontmatter_body_span: fm.body_span,
        frontmatter_fields: fm.fields,
        properties: fm.properties,
        title,
        headings,
        blocks,
        columns: col_out.blocks,
        links: obs.links,
        tags: obs.tags,
        anchors: obs.anchors,
        diagnostics,
        plain_body: body_src.to_string(),
    }
}

fn detect_line_ending(src: &str) -> LineEnding {
    if src.contains("\r\n") {
        LineEnding::Crlf
    } else {
        LineEnding::Lf
    }
}

fn parse_markdown_structure(
    src: &str,
    body_offset: usize,
    column_blocks: &[core_model::ColumnBlock],
) -> (Vec<HeadingRef>, Vec<BlockNode>, Vec<Span>) {
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS | Options::ENABLE_STRIKETHROUGH;
    let body = &src[body_offset..];
    let parser = Parser::new_ext(body, options).into_offset_iter();

    let mut headings = Vec::new();
    let mut blocks = Vec::new();
    let mut inline_code_ranges = Vec::new();

    let mut depth: usize = 0;
    let mut active_heading: Option<(u8, usize, String)> = None;
    let mut active_top_kind: Option<(BlockKind, usize)> = None;
    let mut saw_task_in_list = false;
    let mut active_blockquote_callout = false;

    for (event, rel_range) in parser {
        let abs_start = body_offset + rel_range.start;
        let abs_end = body_offset + rel_range.end;

        match event {
            Event::Code(_) => {
                inline_code_ranges.push(Span::new(abs_start, abs_end));
                if let Some((_, _, ref mut text)) = active_heading {
                    let s = &src[abs_start..abs_end];
                    text.push_str(s.trim_matches('`'));
                }
            }
            Event::TaskListMarker(_) => {
                saw_task_in_list = true;
            }
            Event::Text(ref t) => {
                if let Some((_, _, ref mut text)) = active_heading {
                    text.push_str(t);
                }
                if matches!(active_top_kind, Some((BlockKind::Blockquote, _)))
                    && t.trim_start().starts_with("[!")
                {
                    active_blockquote_callout = true;
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if let Some((_, _, ref mut text)) = active_heading {
                    text.push(' ');
                }
            }
            Event::Start(tag) => {
                if let Tag::Heading { level, .. } = tag {
                    active_heading = Some((level as u8, abs_start, String::new()));
                }
                if depth == 0 {
                    let kind = match tag {
                        Tag::Heading { level, .. } => Some(BlockKind::Heading(level as u8)),
                        Tag::Paragraph => Some(BlockKind::Paragraph),
                        Tag::List(_) => {
                            saw_task_in_list = false;
                            Some(BlockKind::List)
                        }
                        Tag::BlockQuote(_) => {
                            active_blockquote_callout = false;
                            Some(BlockKind::Blockquote)
                        }
                        Tag::CodeBlock(_) => Some(BlockKind::CodeFence),
                        Tag::Table(_) => Some(BlockKind::Table),
                        _ => None,
                    };
                    if let Some(k) = kind {
                        active_top_kind = Some((k, abs_start));
                    }
                }
                if is_container_tag(&tag) {
                    depth += 1;
                }
            }
            Event::End(tag_end) => {
                if let TagEnd::Heading(_) = tag_end
                    && let Some((level, start, text)) = active_heading.take()
                {
                    let trimmed = text.trim().to_string();
                    if !trimmed.is_empty() {
                        headings.push(HeadingRef {
                            level,
                            text: trimmed,
                            span: Span::new(start, abs_end),
                        });
                    }
                }
                if is_container_tag_end(&tag_end) {
                    depth = depth.saturating_sub(1);
                }
                if depth == 0
                    && let Some((mut kind, start)) = active_top_kind.take()
                {
                    if kind == BlockKind::List && saw_task_in_list {
                        kind = BlockKind::TaskList;
                    } else if kind == BlockKind::Blockquote {
                        let first_line = src[start..abs_end].lines().next().unwrap_or("");
                        let stripped = first_line.trim_start().trim_start_matches('>').trim_start();
                        if active_blockquote_callout
                            || (stripped.starts_with("[!") && stripped.contains(']'))
                        {
                            kind = BlockKind::Callout;
                        }
                    }
                    // Skip blocks fully inside parsed `:::columns` containers.
                    let inside_column = column_blocks
                        .iter()
                        .any(|c| start >= c.span.start && abs_end <= c.span.end);
                    if !inside_column {
                        let span = expand_to_line_bounds(src, start, abs_end);
                        let raw = span.slice(src);
                        if kind == BlockKind::Paragraph
                            && raw.trim().starts_with("![[")
                            && raw.trim().ends_with("]]")
                        {
                            kind = BlockKind::Embed;
                        }
                        let preview = make_preview(raw);
                        blocks.push(BlockNode {
                            id: None,
                            kind,
                            span,
                            text_preview: preview,
                        });
                    }
                }
            }
            Event::Rule if depth == 0 => {
                let inside_column = column_blocks
                    .iter()
                    .any(|c| abs_start >= c.span.start && abs_end <= c.span.end);
                if !inside_column {
                    let span = expand_to_line_bounds(src, abs_start, abs_end);
                    blocks.push(BlockNode {
                        id: None,
                        kind: BlockKind::ThematicBreak,
                        span,
                        text_preview: "---".into(),
                    });
                }
            }
            _ => {}
        }
    }

    (headings, blocks, inline_code_ranges)
}

fn is_container_tag(tag: &Tag<'_>) -> bool {
    matches!(
        tag,
        Tag::Heading { .. }
            | Tag::Paragraph
            | Tag::List(_)
            | Tag::Item
            | Tag::BlockQuote(_)
            | Tag::CodeBlock(_)
            | Tag::Table(_)
            | Tag::TableHead
            | Tag::TableRow
            | Tag::TableCell
            | Tag::FootnoteDefinition(_)
            | Tag::HtmlBlock
    )
}

fn is_container_tag_end(tag: &TagEnd) -> bool {
    matches!(
        tag,
        TagEnd::Heading(_)
            | TagEnd::Paragraph
            | TagEnd::List(_)
            | TagEnd::Item
            | TagEnd::BlockQuote(_)
            | TagEnd::CodeBlock
            | TagEnd::Table
            | TagEnd::TableHead
            | TagEnd::TableRow
            | TagEnd::TableCell
            | TagEnd::FootnoteDefinition
            | TagEnd::HtmlBlock
    )
}

fn expand_to_line_bounds(src: &str, start: usize, end: usize) -> Span {
    let line_start = src[..start].rfind('\n').map_or(0, |i| i + 1);
    let end_clamped = end.min(src.len());
    // If `end` already sits right after `\n`, exclude that trailing line break so
    // block ranges match cleanly without double newlines.
    let mut line_end = if end_clamped > line_start && src.as_bytes()[end_clamped - 1] == b'\n' {
        end_clamped - 1
    } else {
        src[end_clamped..]
            .find('\n')
            .map_or(src.len(), |i| end_clamped + i)
    };
    if line_end > line_start && src.as_bytes()[line_end - 1] == b'\r' {
        line_end -= 1;
    }
    Span::new(line_start, line_end)
}

fn make_preview(raw: &str) -> String {
    let first = raw.lines().next().unwrap_or("").trim();
    let mut chars = first.chars();
    let preview: String = chars.by_ref().take(60).collect();
    if chars.next().is_some() {
        format!("{preview}...")
    } else {
        preview
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use core_model::DiagnosticSeverity;

    #[test]
    fn parses_crlf_bom_frontmatter_links_tags_anchors_and_ignores_code() {
        let doc = "\u{feff}---\r\ntitle: 云点测试笔记\r\nstatus: doing # keep comment\r\ntags:\r\n  - project/rust\r\npriority: 2\r\n---\r\n\r\n# 一级标题\r\n\r\n你好 [[目标笔记#小节|别名]] 与 `[[假链接]]` #工作/架构 ^blk-1\r\n\r\n```markdown\r\n[[围栏假链接]] #假标签\r\n:::columns [50, 50]\r\n:::\r\n```\r\n\r\n:::columns [40, 60]\r\n:::column\r\n左栏 [[左链接]]\r\n:::\r\n:::column\r\n![[Projects/_db.ydbase.yaml]]\r\n:::\r\n:::\r\n\r\n> [!note] 提示\r\n> 内容\r\n";
        let parsed = parse_markdown(doc);
        assert_eq!(parsed.bom_len, 3);
        assert_eq!(parsed.line_ending, LineEnding::Crlf);
        assert!(parsed.diagnostics.is_empty(), "{:?}", parsed.diagnostics);
        assert_eq!(parsed.title.as_deref(), Some("云点测试笔记"));
        assert_eq!(
            parsed.properties.get("priority"),
            Some(&PropertyValue::Number(2.0))
        );
        assert_eq!(parsed.frontmatter_fields.len(), 4);
        assert_eq!(
            parsed.frontmatter_fields[1].inline_comment.as_deref(),
            Some("# keep comment")
        );

        let link_targets: Vec<&str> = parsed.links.iter().map(|l| l.target_key.as_str()).collect();
        assert_eq!(
            link_targets,
            vec!["目标笔记", "左链接", "projects/_db.ydbase.yaml"]
        );
        assert_eq!(parsed.links[0].heading.as_deref(), Some("小节"));
        assert_eq!(parsed.links[0].alias.as_deref(), Some("别名"));
        assert!(parsed.links[2].is_embed);

        let tags: Vec<&str> = parsed.tags.iter().map(|t| t.normalized.as_str()).collect();
        assert_eq!(tags, vec!["工作/架构"]);

        assert_eq!(parsed.anchors.len(), 1);
        assert_eq!(parsed.anchors[0].id, "blk-1");
        assert_eq!(parsed.columns.len(), 1);
        assert!(parsed.blocks.iter().any(|b| b.kind == BlockKind::Columns));
        assert!(parsed.blocks.iter().any(|b| b.kind == BlockKind::Callout));
    }

    #[test]
    fn downgrades_nested_and_unclosed_columns_without_losing_text() {
        let nested = ":::columns [50, 50]\n:::column\n:::columns [50, 50]\n:::column\nA\n:::\n:::column\nB\n:::\n:::\n:::\n:::column\nC\n:::\n:::\n";
        let p = parse_markdown(nested);
        assert!(p.columns.is_empty());
        assert!(
            p.diagnostics
                .iter()
                .any(|d| d.severity == DiagnosticSeverity::Warning
                    && d.code == "columns.nested_unsupported")
        );
        assert!(p.plain_body.contains('C'));

        let unclosed = ":::columns [50, 50]\n:::column\n保留内容\n";
        let p2 = parse_markdown(unclosed);
        assert!(p2.columns.is_empty());
        assert!(p2.diagnostics.iter().any(|d| d.code == "columns.unclosed"));
        assert!(p2.plain_body.contains("保留内容"));
    }

    #[test]
    fn handles_corrupt_yaml_gracefully() {
        let bad = "---\ntitle: [unclosed\n---\n\n正文仍在\n";
        let p = parse_markdown(bad);
        assert!(
            p.diagnostics
                .iter()
                .any(|d| d.code == "frontmatter.invalid_yaml")
        );
        assert!(p.plain_body.contains("正文仍在"));
    }

    #[test]
    fn parses_inline_semantic_links_and_rejects_false_positives() {
        let doc = "\
- 前提:: [[量子力学]]、[[线性代数]]
- **depends_on**:: [[架构设计]]
支持:: [[证据A]]。另外普通引用 [[普通笔记]]
> 反驳:: [[旧假设]]
http:: [[假协议]]
:::columns [50, 50]
`代码内:: [[忽略我]]`
```md
前提:: [[围栏内忽略]]
```
![[嵌入不继承]]
";
        let p = parse_markdown(doc);
        let pairs: Vec<(&str, Option<&str>)> = p
            .links
            .iter()
            .map(|l| (l.target_key.as_str(), l.relation_key.as_deref()))
            .collect();
        assert_eq!(
            pairs,
            vec![
                ("量子力学", Some("前提")),
                ("线性代数", Some("前提")),
                ("架构设计", Some("depends_on")),
                ("证据a", Some("支持")),
                ("普通笔记", None),
                ("旧假设", Some("反驳")),
                ("假协议", None),
                ("嵌入不继承", None),
            ]
        );
    }
}
