import { describe, expect, it } from 'vitest';
import {
  addColumnToBlock,
  clampWidthsAfterDrag,
  moveBlockIntoColumn,
  parseCodeFences,
  parseColumnsBlocks,
  removeColumnFromBlock,
  reorderBlockText,
  splitTopLevelBlocks,
  toggleCheckboxAtLine,
  unwrapColumnsBlock,
} from './markdownBlocks';

describe('markdownBlocks lossless helpers', () => {
  it('parses single-level columns and skips fenced code blocks', () => {
    const src = '---\ntitle: T\n---\n\n```md\n:::columns [50, 50]\n:::\n```\n\n:::columns [40, 60]\n:::column\n左\n:::\n:::column\n右\n:::\n:::\n';
    const cols = parseColumnsBlocks(src);
    expect(cols).toHaveLength(1);
    expect(cols[0].widths).toEqual([40, 60]);
    expect(src.slice(cols[0].columns[0].bodyFrom, cols[0].columns[0].bodyTo)).toBe('左\n');
    expect(src.slice(cols[0].columns[1].bodyFrom, cols[0].columns[1].bodyTo)).toBe('右\n');
  });

  it('reorders top-level blocks preserving CRLF and frontmatter', () => {
    const src = '---\r\ntitle: keep\r\n---\r\n\r\nA\r\n\r\nB\r\n\r\nC\r\n';
    const blocks = splitTopLevelBlocks(src);
    expect(blocks.map((b) => src.slice(b.from, b.to))).toEqual(['A', 'B', 'C']);
    const moved = reorderBlockText(src, 0, 2);
    expect(moved).toBe('---\r\ntitle: keep\r\n---\r\n\r\nB\r\n\r\nC\r\n\r\nA\r\n');
  });

  it('moves a paragraph directly into a column', () => {
    const src = '前言\n\n:::columns [50, 50]\n:::column\n左\n:::\n:::column\n右\n:::\n:::\n';
    const out = moveBlockIntoColumn(src, 0, 0, 1);
    expect(out).not.toBeNull();
    expect(out).toContain('右\n\n前言\n');
  });

  it('splits contiguous plain lines individually and reorders LF/CRLF cleanly', () => {
    const lf = '宇宙战争\n穿越\n智斗\n';
    const blocks = splitTopLevelBlocks(lf);
    expect(blocks.map((b) => lf.slice(b.from, b.to))).toEqual(['宇宙战争', '穿越', '智斗']);
    expect(reorderBlockText(lf, 0, 2)).toBe('穿越\n智斗\n宇宙战争\n');
    expect(reorderBlockText(lf, 2, 0)).toBe('智斗\n宇宙战争\n穿越\n');
    expect(reorderBlockText(lf, 1, 1)).toBeNull();

    const crlf = '宇宙战争\r\n穿越\r\n智斗\r\n';
    expect(reorderBlockText(crlf, 0, 2)).toBe('穿越\r\n智斗\r\n宇宙战争\r\n');
  });

  it('moves the last contiguous line into a column without gluing blocks together', () => {
    const src = '宇宙战争\n穿越\n智斗\n\n:::columns [50, 50]\n:::column\n左\n:::\n:::column\n右\n:::\n:::\n';
    const out = moveBlockIntoColumn(src, 2, 0, 0);
    expect(out).toBe('宇宙战争\n穿越\n\n:::columns [50, 50]\n:::column\n左\n\n智斗\n:::\n:::column\n右\n:::\n:::\n');

    const tail = ':::columns [50, 50]\n:::column\n左\n:::\n:::column\n右\n:::\n:::\n\n甲\n乙';
    const outTail = moveBlockIntoColumn(tail, 2, 0, 1);
    expect(outTail).toBe(':::columns [50, 50]\n:::column\n左\n:::\n:::column\n右\n\n乙\n:::\n:::\n\n甲');
  });

  it('keeps multi-line math blocks and mixed block separators intact when reordering', () => {
    const src = '宇宙战争\n穿越\n\n$$\na^2 + b^2 = c^2\n$$\n\n## 结尾\n';
    const blocks = splitTopLevelBlocks(src);
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'paragraph', 'math', 'heading']);
    expect(reorderBlockText(src, 3, 0)).toBe('## 结尾\n\n宇宙战争\n穿越\n\n$$\na^2 + b^2 = c^2\n$$\n');
  });

  it('supports adding, removing, resizing, and unwrapping columns without losing text', () => {
    const src = ':::columns [50, 50]\n:::column\nL\n:::\n:::column\nR\n:::\n:::\n';
    const [block] = parseColumnsBlocks(src);
    expect(clampWidthsAfterDrag([50, 50], 0, -40)).toEqual([15, 85]);

    const added = addColumnToBlock(src, block)!;
    const [b3] = parseColumnsBlocks(added);
    expect(b3.columns).toHaveLength(3);

    const removed = removeColumnFromBlock(added, b3)!;
    const [b2] = parseColumnsBlocks(removed);
    expect(b2.columns).toHaveLength(2);

    const unwrapped = unwrapColumnsBlock(removed, b2);
    expect(unwrapped).toContain('L');
    expect(unwrapped).toContain('R');
    expect(unwrapped).not.toContain(':::columns');
  });

  it('toggles task list checkboxes cleanly', () => {
    expect(toggleCheckboxAtLine('- [ ] 待办')).toBe('- [x] 待办');
    expect(toggleCheckboxAtLine('  * [x] 完成')).toBe('  * [ ] 完成');
    expect(toggleCheckboxAtLine('- 普通列表')).toBeNull();
  });

  it('recovers auto-tagged 3-backtick closing fences while keeping valid nested fences', () => {
    const broken = [
      '### 第一步：分析现状',
      '```bash',
      'ls -la',
      '```markdown',
      '### 第二步：创建分类文件夹',
      '```bash',
      'mkdir -p demo',
      '```text',
      '### 第三步：整理',
      '```markdown',
      '## 摘要',
      '内容',
      '```sql',
      '- 列表项',
    ].join('\n');
    const fences = parseCodeFences(broken);
    expect(fences.map((f) => f.lang)).toEqual(['bash', 'bash', 'markdown']);
    expect(broken.slice(fences[0].bodyFrom, fences[0].bodyTo)).toBe('ls -la\n');
    expect(broken.slice(fences[1].bodyFrom, fences[1].bodyTo)).toBe('mkdir -p demo\n');
    expect(broken.slice(fences[2].bodyFrom, fences[2].bodyTo)).toContain('## 摘要');

    // 4-backtick outer fence containing 3-backtick inner fence stays intact
    const fourTick = '````markdown\n# 外层\n```ts\nconst a = 1;\n```\n````\n';
    expect(parseCodeFences(fourTick)).toHaveLength(1);

    // Casual 3-backtick markdown containing paired inner 3-backtick code snippet stays intact
    const casual = '```markdown\n标题\n```ts\nconst a = 1;\n```\n```\n';
    expect(parseCodeFences(casual)).toHaveLength(1);
  });
});
