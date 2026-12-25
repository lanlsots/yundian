import { describe, expect, it } from 'vitest';
import { extractOutlineHeadings, stripHeadingMarkdown } from './EditorOutline';
import { buildEditorDocCache } from './richBlocks';

describe('EditorOutline helpers', () => {
  it('strips inline Markdown formatting from heading labels cleanly', () => {
    expect(stripHeadingMarkdown('**加粗** `代码` [[路径|显示]] [官网](https://a.com) ==高亮==')).toBe(
      '加粗 代码 显示 官网 高亮',
    );
    expect(stripHeadingMarkdown('标题 ##')).toBe('标题');
  });

  it('skips frontmatter and fenced code headings including auto-tagged closing fences', () => {
    const md = [
      '---',
      'title: Demo',
      '---',
      '# Voice-clone',
      '## 技术栈',
      '```bash',
      '# 这不是标题',
      'ls -la',
      '```markdown',
      '## 仓库要点',
      '### **优先级**',
      '## 仓库要点',
    ].join('\n');
    const cache = buildEditorDocCache(md);
    const outline = extractOutlineHeadings(cache);
    expect(outline.map((h) => [h.level, h.text])).toEqual([
      [1, 'Voice-clone'],
      [2, '技术栈'],
      [2, '仓库要点'],
      [3, '优先级'],
      [2, '仓库要点'],
    ]);
    // Duplicate headings keep distinct byte offsets for exact jump targeting.
    expect(outline[2].from).not.toBe(outline[4].from);
    expect(outline[0].lineNumber).toBe(4);
  });
});
