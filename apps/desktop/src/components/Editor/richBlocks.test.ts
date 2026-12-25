import { describe, expect, it } from 'vitest';
import { decodeDisplayEntities, parseFrontmatterBlock } from './frontmatterCard';
import { parseCodeFences } from './markdownBlocks';
import { isMarkdownCodeBlock } from './nestedMarkdown';
import { parseBlockMathRanges, parseGfmTables, splitTableCells } from './richBlocks';

describe('richBlocks parsers', () => {
  it('parses single-line and multi-line block math while ignoring code fences', () => {
    const md = [
      '$$E = mc^2$$',
      '',
      '```md',
      '$$ignored$$',
      '```',
      '',
      '$$',
      '\\sum_{i=1}^n i = \\frac{n(n+1)}{2}',
      '$$',
    ].join('\n');
    const blocks = parseBlockMathRanges(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].latex).toBe('E = mc^2');
    expect(blocks[1].latex).toContain('\\frac{n(n+1)}{2}');
  });

  it('parses GFM tables with alignment and escaped pipes', () => {
    const md = [
      '| 名称 | 数值 | 备注 |',
      '| :--- | :---: | ---: |',
      '| A\\|B | 10 | ok |',
      '| C | 20 | **bold** |',
    ].join('\n');
    expect(splitTableCells('| A\\|B | 10 | ok |')).toEqual(['A|B', '10', 'ok']);
    const tables = parseGfmTables(md);
    expect(tables).toHaveLength(1);
    expect(tables[0].headers).toEqual(['名称', '数值', '备注']);
    expect(tables[0].alignments).toEqual(['left', 'center', 'right']);
    expect(tables[0].rows).toEqual([
      ['A|B', '10', 'ok'],
      ['C', '20', '**bold**'],
    ]);
  });

  it('parses WeChat clipping frontmatter and decodes \\x26quot; entities for display only', () => {
    const doc = [
      '\uFEFF---',
      'title: "AI编程的致命陷阱"',
      'source: "https://mp.weixin.qq.com/s/FTnmPU6huEujDqENijv5jA"',
      'author:',
      '  - "[[geeknewtalk]]"',
      'created: 2026-03-13',
      'description: "方式是\\x26quot;调研-规划-执行\\x26quot;"',
      'tags:',
      '  - "clippings"',
      '---',
      '# 正文',
    ].join('\r\n');
    const fm = parseFrontmatterBlock(doc);
    expect(fm).not.toBeNull();
    expect(fm?.error).toBeUndefined();
    expect(fm?.data.title).toBe('AI编程的致命陷阱');
    expect(fm?.data.author).toEqual(['[[geeknewtalk]]']);
    expect(fm?.data.tags).toEqual(['clippings']);
    expect(decodeDisplayEntities(String(fm?.data.description))).toBe('方式是"调研-规划-执行"');
    expect(doc.slice(fm!.from, fm!.to)).toContain('---');
  });

  it('detects explicit and Markdown-rich prompt code blocks without hijacking real code or logs', () => {
    expect(isMarkdownCodeBlock('markdown', '# Hello')).toBe(true);
    expect(isMarkdownCodeBlock('md', '- item')).toBe(true);
    expect(
      isMarkdownCodeBlock(
        'text',
        '请生成完整 PRD 大纲：\n1. 版本历史\n2. 背景与目标\n- 要点 A\n**加粗说明**',
      ),
    ).toBe(true);
    expect(isMarkdownCodeBlock('text', 'ERROR 2026-12-25 connection refused\nretry 1')).toBe(false);
    expect(isMarkdownCodeBlock('typescript', 'const a = 1;\n# comment\n- not list')).toBe(false);

    const nested = '````markdown\n# 外层\n\n```ts\nconst x = 1;\n```\n````\n';
    const fences = parseCodeFences(nested);
    expect(fences).toHaveLength(1);
    expect(fences[0].lang).toBe('markdown');
    expect(nested.slice(fences[0].bodyFrom, fences[0].bodyTo)).toContain('```ts');
  });
});
