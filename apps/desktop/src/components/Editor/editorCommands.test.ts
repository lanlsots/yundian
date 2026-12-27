import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  buildBlockInsertSpec,
  buildHorizontalRuleSpec,
  buildImageSpec,
  buildInlineWrapSpec,
  buildLinePrefixSpec,
  buildLinkSpec,
  buildSmartEnterSpec,
  detectActiveFormats,
} from './editorCommands';

function applySpec(doc: string, anchor: number, head: number, specFn: (state: EditorState) => ReturnType<typeof buildInlineWrapSpec>) {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.range(anchor, head),
  });
  const next = state.update(specFn(state)).state;
  const sel = next.selection.main;
  return {
    doc: next.doc.toString(),
    selected: next.doc.sliceString(sel.from, sel.to),
    from: sel.from,
    to: sel.to,
  };
}

describe('editorCommands', () => {
  it('inserts bold placeholder and selects it when selection is empty', () => {
    const res = applySpec('', 0, 0, (s) => buildInlineWrapSpec(s, 'bold', 'zh-CN'));
    expect(res.doc).toBe('**加粗文字**');
    expect(res.selected).toBe('加粗文字');
  });

  it('wraps and unwraps inline bold and italic without confusing * vs **', () => {
    const bolded = applySpec('hello world', 0, 5, (s) => buildInlineWrapSpec(s, 'bold', 'en-US'));
    expect(bolded.doc).toBe('**hello** world');
    expect(bolded.selected).toBe('hello');

    // Clicking bold again unwraps cleanly
    const unbolded = applySpec(bolded.doc, bolded.from, bolded.to, (s) =>
      buildInlineWrapSpec(s, 'bold', 'en-US'),
    );
    expect(unbolded.doc).toBe('hello world');
    expect(unbolded.selected).toBe('hello');

    // Clicking italic inside **hello** wraps into ***hello*** rather than stripping **
    const boldItalic = applySpec(bolded.doc, bolded.from, bolded.to, (s) =>
      buildInlineWrapSpec(s, 'italic', 'en-US'),
    );
    expect(boldItalic.doc).toBe('***hello*** world');
    expect(boldItalic.selected).toBe('hello');

    // Clicking italic again unwraps back to **hello**
    const backToBold = applySpec(boldItalic.doc, boldItalic.from, boldItalic.to, (s) =>
      buildInlineWrapSpec(s, 'italic', 'en-US'),
    );
    expect(backToBold.doc).toBe('**hello** world');
    expect(backToBold.selected).toBe('hello');
  });

  it('unwraps when markers are inside the selection', () => {
    const res = applySpec('==高亮==', 0, 6, (s) => buildInlineWrapSpec(s, 'highlight', 'zh-CN'));
    expect(res.doc).toBe('高亮');
    expect(res.selected).toBe('高亮');
  });

  it('replaces heading levels and toggles matching heading off', () => {
    const h1 = applySpec('标题', 2, 2, (s) => buildLinePrefixSpec(s, 'h1'));
    expect(h1.doc).toBe('# 标题');
    expect(h1.from).toBe(4);

    const h2 = applySpec(h1.doc, h1.from, h1.to, (s) => buildLinePrefixSpec(s, 'h2'));
    expect(h2.doc).toBe('## 标题');
    expect(h2.from).toBe(5);

    const plain = applySpec(h2.doc, h2.from, h2.to, (s) => buildLinePrefixSpec(s, 'h2'));
    expect(plain.doc).toBe('标题');
    expect(plain.from).toBe(2);
  });

  it('switches between list markers and auto-numbers multi-line ordered lists', () => {
    const todo = applySpec('- item', 6, 6, (s) => buildLinePrefixSpec(s, 'todo'));
    expect(todo.doc).toBe('- [ ] item');

    const numbered = applySpec('alpha\nbeta\ngamma', 0, 16, (s) =>
      buildLinePrefixSpec(s, 'ordered'),
    );
    expect(numbered.doc).toBe('1. alpha\n2. beta\n3. gamma');

    const bullet = applySpec(numbered.doc, 0, numbered.doc.length, (s) =>
      buildLinePrefixSpec(s, 'bullet'),
    );
    expect(bullet.doc).toBe('- alpha\n- beta\n- gamma');
  });

  it('inserts block templates cleanly on empty line and selects editable placeholder', () => {
    const table = applySpec('', 0, 0, (s) => buildBlockInsertSpec(s, 'table', 'zh-CN'));
    expect(table.doc).toContain('| 列 1 | 列 2 | 列 3 |');
    expect(table.selected).toBe('列 1');

    const mid = applySpec('前言', 2, 2, (s) => buildBlockInsertSpec(s, 'mermaid-flowchart', 'zh-CN'));
    expect(mid.doc.startsWith('前言\n\n```mermaid\nflowchart LR')).toBe(true);
    expect(mid.selected).toBe('开始');

    const callout = applySpec('正文内容', 0, 4, (s) =>
      buildBlockInsertSpec(s, 'callout-tip', 'zh-CN'),
    );
    expect(callout.doc).toBe('> [!tip] 技巧\n> 正文内容\n');
    expect(callout.selected).toBe('技巧');

    const bareSrc = '- [ ] 写文档\n- [ ] ';
    const bareTaskTable = applySpec(bareSrc, bareSrc.length, bareSrc.length, (s) =>
      buildBlockInsertSpec(s, 'table', 'zh-CN'),
    );
    expect(bareTaskTable.doc).toBe('- [ ] 写文档\n| 列 1 | 列 2 | 列 3 |\n| :--- | :---: | ---: |\n| 内容 | 内容 | 内容 |\n');
  });

  it('inserts horizontal rule, links with URL detection, and image template', () => {
    const hr = applySpec('上文', 2, 2, buildHorizontalRuleSpec);
    expect(hr.doc).toBe('上文\n\n---\n\n');

    const linkUrl = applySpec('https://example.com', 0, 19, (s) => buildLinkSpec(s, 'zh-CN'));
    expect(linkUrl.doc).toBe('[链接文字](https://example.com)');
    expect(linkUrl.selected).toBe('链接文字');

    const linkText = applySpec('官网', 0, 2, (s) => buildLinkSpec(s, 'zh-CN'));
    expect(linkText.doc).toBe('[官网](https://)');
    expect(linkText.selected).toBe('https://');

    const img = applySpec('', 0, 0, (s) => buildImageSpec(s, 'en-US'));
    expect(img.doc).toBe('![image caption](https://)');
    expect(img.selected).toBe('image caption');
  });

  it('detects active line and inline formats at cursor', () => {
    const s1 = EditorState.create({
      doc: '## **重要** *斜体*',
      selection: EditorSelection.cursor(6),
    });
    const f1 = detectActiveFormats(s1);
    expect(f1.h2).toBe(true);
    expect(f1.h1).toBe(false);
    expect(f1.bold).toBe(true);
    expect(f1.italic).toBe(false);

    const s2 = EditorState.create({
      doc: '- [ ] 写文档',
      selection: EditorSelection.cursor(8),
    });
    const f2 = detectActiveFormats(s2);
    expect(f2.todo).toBe(true);
    expect(f2.bullet).toBe(false);
  });

  it('handles smart Enter on callout headers, quote bodies, and lists cleanly', () => {
    // 1. Freshly inserted callout has title selected -> Enter preserves title and selects body placeholder.
    const insState = EditorState.create({ doc: '', selection: EditorSelection.cursor(0) });
    const afterIns = insState.update(buildBlockInsertSpec(insState, 'callout-warning', 'zh-CN')).state;
    expect(afterIns.doc.sliceString(afterIns.selection.main.from, afterIns.selection.main.to)).toBe('注意');
    const enterSpec1 = buildSmartEnterSpec(afterIns);
    expect(enterSpec1).not.toBeNull();
    const afterEnter1 = afterIns.update(enterSpec1!).state;
    expect(afterEnter1.doc.toString()).toBe('> [!warning] 注意\n> 在这里输入内容\n');
    expect(afterEnter1.doc.sliceString(afterEnter1.selection.main.from, afterEnter1.selection.main.to)).toBe('在这里输入内容');

    // 2. Callout header with custom title + custom body -> Enter inserts a new `> ` line below header.
    const headerLine = '> [!danger] 严重风险';
    const custom = EditorState.create({
      doc: `${headerLine}\n> 已有正文`,
      selection: EditorSelection.cursor(headerLine.length),
    });
    const afterEnter2 = custom.update(buildSmartEnterSpec(custom)!).state;
    expect(afterEnter2.doc.toString()).toBe('> [!danger] 严重风险\n> \n> 已有正文');

    // 3. Callout body continuation & empty quote exit.
    const body = EditorState.create({ doc: '> 第一行', selection: EditorSelection.cursor(5) });
    expect(body.update(buildSmartEnterSpec(body)!).state.doc.toString()).toBe('> 第一行\n> ');
    const emptyQuote = EditorState.create({ doc: '> ', selection: EditorSelection.cursor(2) });
    expect(emptyQuote.update(buildSmartEnterSpec(emptyQuote)!).state.doc.toString()).toBe('');

    // 4. Task, bullet, and ordered list continuation & exit.
    const task = EditorState.create({ doc: '- [x] 完成项', selection: EditorSelection.cursor(9) });
    expect(task.update(buildSmartEnterSpec(task)!).state.doc.toString()).toBe('- [x] 完成项\n- [ ] ');
    const emptyTask = EditorState.create({ doc: '- [ ] ', selection: EditorSelection.cursor(6) });
    expect(emptyTask.update(buildSmartEnterSpec(emptyTask)!).state.doc.toString()).toBe('');

    const bullet = EditorState.create({ doc: '- 条目', selection: EditorSelection.cursor(4) });
    expect(bullet.update(buildSmartEnterSpec(bullet)!).state.doc.toString()).toBe('- 条目\n- ');
    const ordered = EditorState.create({ doc: '3. 第三步', selection: EditorSelection.cursor(6) });
    expect(ordered.update(buildSmartEnterSpec(ordered)!).state.doc.toString()).toBe('3. 第三步\n4. ');
  });
});
