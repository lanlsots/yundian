import { completionStatus, startCompletion } from '@codemirror/autocomplete';
import { redo, undo } from '@codemirror/commands';
import type { EditorState, TransactionSpec } from '@codemirror/state';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Lang } from '../../i18n';

export type InlineWrapKind =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'highlight'
  | 'code'
  | 'inlineMath';

export type LinePrefixKind = 'h1' | 'h2' | 'h3' | 'bullet' | 'ordered' | 'todo' | 'quote';

export type BlockTemplateId =
  | 'callout-note'
  | 'callout-tip'
  | 'callout-warning'
  | 'callout-danger'
  | 'code'
  | 'table'
  | 'math'
  | 'mermaid-flowchart'
  | 'mermaid-sequence'
  | 'mermaid-mindmap'
  | 'mermaid-gantt'
  | 'mermaid-pie'
  | 'mermaid-state'
  | 'mermaid-er'
  | 'columns-2'
  | 'columns-3';

export interface ActiveFormats {
  h1: boolean;
  h2: boolean;
  h3: boolean;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  highlight: boolean;
  code: boolean;
  inlineMath: boolean;
  bullet: boolean;
  ordered: boolean;
  todo: boolean;
  quote: boolean;
}

export const EMPTY_ACTIVE_FORMATS: ActiveFormats = {
  h1: false,
  h2: false,
  h3: false,
  bold: false,
  italic: false,
  strike: false,
  highlight: false,
  code: false,
  inlineMath: false,
  bullet: false,
  ordered: false,
  todo: false,
  quote: false,
};

export function activeFormatsEqual(a: ActiveFormats, b: ActiveFormats): boolean {
  return (
    a.h1 === b.h1 &&
    a.h2 === b.h2 &&
    a.h3 === b.h3 &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.strike === b.strike &&
    a.highlight === b.highlight &&
    a.code === b.code &&
    a.inlineMath === b.inlineMath &&
    a.bullet === b.bullet &&
    a.ordered === b.ordered &&
    a.todo === b.todo &&
    a.quote === b.quote
  );
}

interface InlineSpec {
  marker: string;
  placeholderZh: string;
  placeholderEn: string;
}

const INLINE_SPECS: Record<InlineWrapKind, InlineSpec> = {
  bold: { marker: '**', placeholderZh: '加粗文字', placeholderEn: 'bold text' },
  italic: { marker: '*', placeholderZh: '斜体文字', placeholderEn: 'italic text' },
  strike: { marker: '~~', placeholderZh: '删除文字', placeholderEn: 'strikethrough' },
  highlight: { marker: '==', placeholderZh: '高亮内容', placeholderEn: 'highlight' },
  code: { marker: '`', placeholderZh: 'code', placeholderEn: 'code' },
  inlineMath: { marker: '$', placeholderZh: 'x^2', placeholderEn: 'x^2' },
};

function isStarMarkerBalanced(lineText: string, relStart: number, relEnd: number, marker: string): boolean {
  if (marker === '*') {
    const before1 = lineText[relStart - 1] === '*';
    const before2 = lineText[relStart - 2] === '*';
    const after1 = lineText[relEnd] === '*';
    const after2 = lineText[relEnd + 1] === '*';
    // Accept *x* and ***x***, reject **x** (exact 2 stars on both sides).
    const leftCount = (before1 ? 1 : 0) + (before2 ? 1 : 0) + (lineText[relStart - 3] === '*' ? 1 : 0);
    const rightCount = (after1 ? 1 : 0) + (after2 ? 1 : 0) + (lineText[relEnd + 2] === '*' ? 1 : 0);
    if (leftCount === 0 || rightCount === 0) return false;
    return leftCount % 2 === 1 && rightCount % 2 === 1;
  }
  if (marker === '**') {
    const leftCount =
      (lineText[relStart - 1] === '*' ? 1 : 0) +
      (lineText[relStart - 2] === '*' ? 1 : 0) +
      (lineText[relStart - 3] === '*' ? 1 : 0);
    const rightCount =
      (lineText[relEnd] === '*' ? 1 : 0) +
      (lineText[relEnd + 1] === '*' ? 1 : 0) +
      (lineText[relEnd + 2] === '*' ? 1 : 0);
    return leftCount >= 2 && rightCount >= 2;
  }
  return (
    lineText.slice(Math.max(0, relStart - marker.length), relStart) === marker &&
    lineText.slice(relEnd, relEnd + marker.length) === marker
  );
}

/** Compute TransactionSpec that wraps/unwraps an inline Markdown delimiter. */
export function buildInlineWrapSpec(
  state: EditorState,
  kind: InlineWrapKind,
  lang: Lang = 'zh-CN',
): TransactionSpec {
  const { marker, placeholderZh, placeholderEn } = INLINE_SPECS[kind];
  const mLen = marker.length;
  const sel = state.selection.main;
  const doc = state.doc;

  // Case 1: Empty selection -> insert marker + placeholder + marker and select placeholder.
  if (sel.empty) {
    const placeholder = lang === 'en-US' ? placeholderEn : placeholderZh;
    const insert = `${marker}${placeholder}${marker}`;
    const anchor = sel.from + mLen;
    return {
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.range(anchor, anchor + placeholder.length),
      scrollIntoView: true,
    };
  }

  const selected = doc.sliceString(sel.from, sel.to);
  const line = doc.lineAt(sel.from);
  const sameLine = sel.to <= line.to;

  // Case 2: Selection itself already includes the delimiters (e.g. `**foo**`).
  if (selected.length >= mLen * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    // Guard against misreading `**foo**` as single `*` wrap when inner still starts/ends with `*`.
    const isActuallyBoldNotItalic =
      marker === '*' && selected.startsWith('**') && selected.endsWith('**') && !selected.startsWith('***');
    if (!isActuallyBoldNotItalic) {
      const inner = selected.slice(mLen, selected.length - mLen);
      return {
        changes: { from: sel.from, to: sel.to, insert: inner },
        selection: EditorSelection.range(sel.from, sel.from + inner.length),
        scrollIntoView: true,
      };
    }
  }

  // Case 3: Delimiters surround the selection directly (e.g. `**[foo]**`).
  if (sameLine) {
    const relStart = sel.from - line.from;
    const relEnd = sel.to - line.from;
    if (isStarMarkerBalanced(line.text, relStart, relEnd, marker)) {
      return {
        changes: [
          { from: sel.from - mLen, to: sel.from, insert: '' },
          { from: sel.to, to: sel.to + mLen, insert: '' },
        ],
        selection: EditorSelection.range(sel.from - mLen, sel.to - mLen),
        scrollIntoView: true,
      };
    }
  }

  // Case 4: Wrap selected text and keep the inner text selected for instant toggle-off.
  return {
    changes: [
      { from: sel.from, to: sel.from, insert: marker },
      { from: sel.to, to: sel.to, insert: marker },
    ],
    selection: EditorSelection.range(sel.from + mLen, sel.to + mLen),
    scrollIntoView: true,
  };
}

const HEADING_RE = /^(#{1,6})\s+/;
const LIST_OR_TODO_RE = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)/;
const QUOTE_RE = /^(\s*)>\s?/;

/** Compute TransactionSpec that toggles/replaces line prefixes across all selected lines. */
export function buildLinePrefixSpec(state: EditorState, kind: LinePrefixKind): TransactionSpec {
  const doc = state.doc;
  const sel = state.selection.main;
  const startLine = doc.lineAt(sel.from);
  const endPos = sel.empty ? sel.to : Math.max(sel.from, sel.to - (doc.lineAt(sel.to).from === sel.to ? 1 : 0));
  const endLine = doc.lineAt(endPos);

  const lines: Array<{ number: number; from: number; to: number; text: string }> = [];
  for (let n = startLine.number; n <= endLine.number; n++) {
    const l = doc.line(n);
    lines.push({ number: l.number, from: l.from, to: l.to, text: l.text });
  }

  const allAlreadyMatch = lines.every((l) => {
    switch (kind) {
      case 'h1':
        return /^#\s+/.test(l.text);
      case 'h2':
        return /^##\s+/.test(l.text);
      case 'h3':
        return /^###\s+/.test(l.text);
      case 'bullet':
        return /^\s*[-*+]\s+(?!\[[ xX]\])/.test(l.text);
      case 'ordered':
        return /^\s*\d+\.\s+/.test(l.text);
      case 'todo':
        return /^\s*[-*+]\s+\[[ xX]\]\s+/.test(l.text);
      case 'quote':
        return /^\s*>\s?/.test(l.text);
    }
  });

  const changes: Array<{ from: number; to: number; insert: string }> = [];
  let firstLineDelta = 0;

  lines.forEach((l, idx) => {
    if (kind === 'h1' || kind === 'h2' || kind === 'h3') {
      const targetPrefix = kind === 'h1' ? '# ' : kind === 'h2' ? '## ' : '### ';
      const existing = HEADING_RE.exec(l.text);
      if (allAlreadyMatch && existing) {
        changes.push({ from: l.from, to: l.from + existing[0].length, insert: '' });
        if (idx === 0) firstLineDelta = -existing[0].length;
      } else if (existing) {
        changes.push({ from: l.from, to: l.from + existing[0].length, insert: targetPrefix });
        if (idx === 0) firstLineDelta = targetPrefix.length - existing[0].length;
      } else {
        changes.push({ from: l.from, to: l.from, insert: targetPrefix });
        if (idx === 0) firstLineDelta = targetPrefix.length;
      }
      return;
    }

    if (kind === 'quote') {
      const existing = QUOTE_RE.exec(l.text);
      if (allAlreadyMatch && existing) {
        changes.push({ from: l.from, to: l.from + existing[0].length, insert: '' });
        if (idx === 0) firstLineDelta = -existing[0].length;
      } else if (!existing) {
        changes.push({ from: l.from, to: l.from, insert: '> ' });
        if (idx === 0) firstLineDelta = 2;
      }
      return;
    }

    // List / ordered / todo share mutually exclusive list prefixes while keeping indentation.
    const existingList = LIST_OR_TODO_RE.exec(l.text);
    const indent = existingList ? existingList[1] : (/^(\s*)/.exec(l.text)?.[1] ?? '');
    const replaceLen = existingList ? existingList[0].length : indent.length;

    if (allAlreadyMatch && existingList) {
      const removed = existingList[0].slice(indent.length);
      changes.push({ from: l.from + indent.length, to: l.from + existingList[0].length, insert: '' });
      if (idx === 0) firstLineDelta = -removed.length;
      return;
    }

    const marker =
      kind === 'bullet' ? '- ' : kind === 'todo' ? '- [ ] ' : `${idx + 1}. `;
    changes.push({ from: l.from + indent.length, to: l.from + replaceLen, insert: marker });
    if (idx === 0) firstLineDelta = marker.length - (replaceLen - indent.length);
  });

  if (changes.length === 0) {
    return { scrollIntoView: true };
  }

  // Keep caret positioned naturally on single-line toggles.
  if (sel.empty && lines.length === 1) {
    const nextPos = Math.max(startLine.from, sel.head + firstLineDelta);
    return {
      changes,
      selection: EditorSelection.cursor(nextPos),
      scrollIntoView: true,
    };
  }

  return {
    changes,
    scrollIntoView: true,
  };
}

interface TemplateContent {
  text: string;
  /** Offset range within `text` to select for immediate typing. */
  select?: [number, number];
}

function getBlockTemplate(id: BlockTemplateId, lang: Lang, selectedText: string): TemplateContent {
  const isEn = lang === 'en-US';
  const body = selectedText.trim();

  switch (id) {
    case 'callout-note':
    case 'callout-tip':
    case 'callout-warning':
    case 'callout-danger': {
      const kind = id.slice('callout-'.length);
      const defaultTitle: Record<string, string> = isEn
        ? { note: 'Note', tip: 'Tip', warning: 'Warning', danger: 'Caution' }
        : { note: '提示', tip: '技巧', warning: '注意', danger: '警告' };
      const title = defaultTitle[kind] ?? 'Note';
      const inner = body
        ? body
            .split('\n')
            .map((line) => `> ${line}`)
            .join('\n')
        : `> ${isEn ? 'Write details here' : '在这里输入内容'}`;
      const prefix = `> [!${kind}] `;
      const text = `${prefix}${title}\n${inner}`;
      return { text, select: [prefix.length, prefix.length + title.length] };
    }
    case 'code': {
      const langTag = 'ts';
      const placeholder = body || (isEn ? '// Write code here' : '// 在此输入代码');
      const header = `\`\`\`${langTag}\n`;
      const text = `${header}${placeholder}\n\`\`\``;
      return { text, select: [header.length, header.length + placeholder.length] };
    }
    case 'table': {
      const h1 = isEn ? 'Column 1' : '列 1';
      const h2 = isEn ? 'Column 2' : '列 2';
      const h3 = isEn ? 'Column 3' : '列 3';
      const c = isEn ? 'Text' : '内容';
      const text = `| ${h1} | ${h2} | ${h3} |\n| :--- | :---: | ---: |\n| ${c} | ${c} | ${c} |`;
      return { text, select: [2, 2 + h1.length] };
    }
    case 'math': {
      const formula = body || '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}';
      const header = '$$\n';
      const text = `${header}${formula}\n$$`;
      return { text, select: [header.length, header.length + formula.length] };
    }
    case 'mermaid-flowchart': {
      const start = isEn ? 'Start' : '开始';
      const text = isEn
        ? `\`\`\`mermaid\nflowchart LR\n  A[${start}] --> B{Check}\n  B -->|Yes| C[Run]\n  B -->|No| D[Done]\n\`\`\``
        : `\`\`\`mermaid\nflowchart LR\n  A[${start}] --> B{判断}\n  B -->|是| C[执行]\n  B -->|否| D[结束]\n\`\`\``;
      const idx = text.indexOf(start);
      return { text, select: [idx, idx + start.length] };
    }
    case 'mermaid-sequence': {
      const req = isEn ? 'Request' : '请求';
      const text = isEn
        ? `\`\`\`mermaid\nsequenceDiagram\n  participant U as User\n  participant S as Server\n  U->>S: ${req}\n  S-->>U: Response\n\`\`\``
        : `\`\`\`mermaid\nsequenceDiagram\n  participant U as 用户\n  participant S as 服务端\n  U->>S: ${req}\n  S-->>U: 响应\n\`\`\``;
      const idx = text.indexOf(req);
      return { text, select: [idx, idx + req.length] };
    }
    case 'mermaid-mindmap': {
      const root = isEn ? 'Core Topic' : '核心主题';
      const text = isEn
        ? `\`\`\`mermaid\nmindmap\n  root((${root}))\n    Branch A\n      Point 1\n    Branch B\n      Point 2\n\`\`\``
        : `\`\`\`mermaid\nmindmap\n  root((${root}))\n    分支 A\n      要点 1\n    分支 B\n      要点 2\n\`\`\``;
      const idx = text.indexOf(root);
      return { text, select: [idx, idx + root.length] };
    }
    case 'mermaid-gantt': {
      const title = isEn ? 'Project Plan' : '项目计划';
      const text = isEn
        ? `\`\`\`mermaid\ngantt\n  title ${title}\n  dateFormat YYYY-MM-DD\n  section Phase 1\n  Research :a1, 2026-12-25, 3d\n  Build :after a1, 5d\n\`\`\``
        : `\`\`\`mermaid\ngantt\n  title ${title}\n  dateFormat YYYY-MM-DD\n  section 阶段一\n  调研 :a1, 2026-12-25, 3d\n  开发 :after a1, 5d\n\`\`\``;
      const idx = text.indexOf(title);
      return { text, select: [idx, idx + title.length] };
    }
    case 'mermaid-pie': {
      const title = isEn ? 'Time Split' : '时间分配';
      const text = isEn
        ? `\`\`\`mermaid\npie title ${title}\n  "Build" : 50\n  "Research" : 30\n  "Test" : 20\n\`\`\``
        : `\`\`\`mermaid\npie title ${title}\n  "开发" : 50\n  "调研" : 30\n  "测试" : 20\n\`\`\``;
      const idx = text.indexOf(title);
      return { text, select: [idx, idx + title.length] };
    }
    case 'mermaid-state': {
      const s1 = isEn ? 'Todo' : '待办';
      const text = isEn
        ? `\`\`\`mermaid\nstateDiagram-v2\n  [*] --> ${s1}\n  ${s1} --> Doing\n  Doing --> Done\n  Done --> [*]\n\`\`\``
        : `\`\`\`mermaid\nstateDiagram-v2\n  [*] --> ${s1}\n  ${s1} --> 进行中\n  进行中 --> 已完成\n  已完成 --> [*]\n\`\`\``;
      const idx = text.indexOf(s1);
      return { text, select: [idx, idx + s1.length] };
    }
    case 'mermaid-er': {
      const text =
        '```mermaid\nerDiagram\n  NOTE ||--o{ LINK : contains\n  NOTE {\n    string title\n    string path\n  }\n```';
      const idx = text.indexOf('NOTE');
      return { text, select: [idx, idx + 4] };
    }
    case 'columns-2': {
      const left = body || (isEn ? 'Left content' : '左侧内容');
      const right = isEn ? 'Right content' : '右侧内容';
      const header = ':::columns [50, 50]\n:::column\n';
      const text = `${header}${left}\n:::\n:::column\n${right}\n:::\n:::`;
      return { text, select: [header.length, header.length + left.length] };
    }
    case 'columns-3': {
      const c1 = body || (isEn ? 'Column 1' : '栏 1');
      const c2 = isEn ? 'Column 2' : '栏 2';
      const c3 = isEn ? 'Column 3' : '栏 3';
      const header = ':::columns [33, 33, 34]\n:::column\n';
      const text = `${header}${c1}\n:::\n:::column\n${c2}\n:::\n:::column\n${c3}\n:::\n:::`;
      return { text, select: [header.length, header.length + c1.length] };
    }
  }
}

const BARE_LIST_MARKER_RE = /^\s*(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)?\s*$/;

/** Insert a standalone block template cleanly on its own line and select its first editable part. */
export function buildBlockInsertSpec(
  state: EditorState,
  id: BlockTemplateId,
  lang: Lang = 'zh-CN',
): TransactionSpec {
  const doc = state.doc;
  const sel = state.selection.main;
  const selectedText = sel.empty ? '' : doc.sliceString(sel.from, sel.to);
  const tpl = getBlockTemplate(id, lang, selectedText);

  const startLine = doc.lineAt(sel.from);
  const endLine = doc.lineAt(sel.to);
  const replacingFullLine =
    startLine.text.slice(0, sel.from - startLine.from).trim().length === 0 &&
    endLine.text.slice(sel.to - endLine.from).trim().length === 0;
  const replacingBareMarker =
    sel.empty && startLine.number === endLine.number && BARE_LIST_MARKER_RE.test(startLine.text);

  let from = sel.from;
  let to = sel.to;
  let leading = '';
  let trailing = '';

  if (replacingFullLine || replacingBareMarker) {
    from = startLine.from;
    to = endLine.to;
    if (endLine.to === doc.length) {
      trailing = '\n';
    } else {
      const nextLine = doc.line(endLine.number + 1);
      if (nextLine.text.trim().length > 0) trailing = '\n';
    }
  } else {
    // Mid-line insertion: break out cleanly onto a fresh paragraph.
    leading = startLine.text.trim().length === 0 ? '' : '\n\n';
    if (endLine.to === doc.length || doc.sliceString(sel.to, endLine.to).trim().length > 0) {
      trailing = '\n';
    }
  }

  const insert = `${leading}${tpl.text}${trailing}`;
  const contentStart = from + leading.length;
  const selection = tpl.select
    ? EditorSelection.range(contentStart + tpl.select[0], contentStart + tpl.select[1])
    : EditorSelection.cursor(contentStart + tpl.text.length);

  return {
    changes: { from, to, insert },
    selection,
    scrollIntoView: true,
  };
}

export function buildHorizontalRuleSpec(state: EditorState): TransactionSpec {
  const doc = state.doc;
  const sel = state.selection.main;
  const line = doc.lineAt(sel.from);
  const isEmptyOrMarker = sel.empty && BARE_LIST_MARKER_RE.test(line.text);
  const insert = isEmptyOrMarker ? '---\n\n' : '\n\n---\n\n';
  const from = isEmptyOrMarker ? line.from : sel.from;
  const to = isEmptyOrMarker ? line.to : sel.to;
  return {
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
  };
}

export function buildLinkSpec(state: EditorState, lang: Lang = 'zh-CN'): TransactionSpec {
  const sel = state.selection.main;
  const labelDefault = lang === 'en-US' ? 'link text' : '链接文字';
  const urlDefault = 'https://';
  if (sel.empty) {
    const insert = `[${labelDefault}](${urlDefault})`;
    return {
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.range(sel.from + 1, sel.from + 1 + labelDefault.length),
      scrollIntoView: true,
    };
  }
  const selected = state.doc.sliceString(sel.from, sel.to);
  if (/^https?:\/\//i.test(selected.trim())) {
    const insert = `[${labelDefault}](${selected.trim()})`;
    return {
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.range(sel.from + 1, sel.from + 1 + labelDefault.length),
      scrollIntoView: true,
    };
  }
  const insert = `[${selected}](${urlDefault})`;
  const urlStart = sel.from + 1 + selected.length + 2;
  return {
    changes: { from: sel.from, to: sel.to, insert },
    selection: EditorSelection.range(urlStart, urlStart + urlDefault.length),
    scrollIntoView: true,
  };
}

export function buildImageSpec(state: EditorState, lang: Lang = 'zh-CN'): TransactionSpec {
  const sel = state.selection.main;
  const altDefault = lang === 'en-US' ? 'image caption' : '图片说明';
  const urlDefault = 'https://';
  const alt = sel.empty ? altDefault : state.doc.sliceString(sel.from, sel.to);
  const insert = `![${alt}](${urlDefault})`;
  if (sel.empty) {
    return {
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.range(sel.from + 2, sel.from + 2 + alt.length),
      scrollIntoView: true,
    };
  }
  const urlStart = sel.from + 2 + alt.length + 2;
  return {
    changes: { from: sel.from, to: sel.to, insert },
    selection: EditorSelection.range(urlStart, urlStart + urlDefault.length),
    scrollIntoView: true,
  };
}

/** Check if the cursor/selection sits inside a matching inline Markdown delimiter on the same line. */
function cursorInsideMarker(lineText: string, relFrom: number, relTo: number, marker: string): boolean {
  const mLen = marker.length;
  // Direct surround check
  if (relFrom >= mLen && relTo + mLen <= lineText.length) {
    if (isStarMarkerBalanced(lineText, relFrom, relTo, marker)) {
      return true;
    }
  }
  // Scan pairs on the same line (ignoring simple false matches)
  const positions: number[] = [];
  if (marker === '*' || marker === '**') {
    // Walk star runs carefully to separate single `*` from double `**`
    let i = 0;
    while (i < lineText.length) {
      if (lineText[i] === '*') {
        let j = i;
        while (j < lineText.length && lineText[j] === '*') j++;
        const runLen = j - i;
        if (marker === '*' && runLen % 2 === 1) positions.push(i);
        if (marker === '**' && runLen >= 2) positions.push(i);
        i = j;
      } else {
        i++;
      }
    }
  } else {
    let idx = lineText.indexOf(marker, 0);
    while (idx !== -1) {
      positions.push(idx);
      idx = lineText.indexOf(marker, idx + mLen);
    }
  }

  for (let i = 0; i + 1 < positions.length; i += 2) {
    const open = positions[i];
    const close = positions[i + 1];
    if (relFrom > open && relTo <= close) {
      return true;
    }
  }
  return false;
}

export function detectActiveFormats(state: EditorState): ActiveFormats {
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const text = line.text;
  const relFrom = Math.max(0, sel.from - line.from);
  const relTo = Math.min(text.length, sel.to - line.from);
  const sameLine = sel.from >= line.from && sel.to <= line.to;

  return {
    h1: /^#\s+/.test(text),
    h2: /^##\s+/.test(text),
    h3: /^###\s+/.test(text),
    bold: sameLine && cursorInsideMarker(text, relFrom, relTo, '**'),
    italic: sameLine && cursorInsideMarker(text, relFrom, relTo, '*'),
    strike: sameLine && cursorInsideMarker(text, relFrom, relTo, '~~'),
    highlight: sameLine && cursorInsideMarker(text, relFrom, relTo, '=='),
    code: sameLine && cursorInsideMarker(text, relFrom, relTo, '`'),
    inlineMath: sameLine && cursorInsideMarker(text, relFrom, relTo, '$'),
    bullet: /^\s*[-*+]\s+(?!\[[ xX]\])/.test(text),
    ordered: /^\s*\d+\.\s+/.test(text),
    todo: /^\s*[-*+]\s+\[[ xX]\]\s+/.test(text),
    quote: /^\s*>\s?/.test(text),
  };
}

export function runInlineWrap(view: EditorView, kind: InlineWrapKind, lang: Lang) {
  view.dispatch(buildInlineWrapSpec(view.state, kind, lang));
  view.focus();
}

export function runLinePrefix(view: EditorView, kind: LinePrefixKind) {
  view.dispatch(buildLinePrefixSpec(view.state, kind));
  view.focus();
}

export function runBlockTemplate(view: EditorView, id: BlockTemplateId, lang: Lang) {
  view.dispatch(buildBlockInsertSpec(view.state, id, lang));
  view.focus();
}

export function runHorizontalRule(view: EditorView) {
  view.dispatch(buildHorizontalRuleSpec(view.state));
  view.focus();
}

export function runInsertLink(view: EditorView, lang: Lang) {
  view.dispatch(buildLinkSpec(view.state, lang));
  view.focus();
}

export function runInsertImage(view: EditorView, lang: Lang) {
  view.dispatch(buildImageSpec(view.state, lang));
  view.focus();
}

/**
 * Insert `[[` (matching `wikilinkSuggest.ts` which appends `target]]`)
 * and pop up live vault note autocomplete immediately.
 */
export function runInsertWikilink(view: EditorView) {
  const sel = view.state.selection.main;
  if (!sel.empty) {
    const selected = view.state.doc.sliceString(sel.from, sel.to);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: `[[${selected}]]` },
      selection: EditorSelection.cursor(sel.from + selected.length + 4),
      scrollIntoView: true,
    });
    view.focus();
    return;
  }
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: '[[' },
    selection: EditorSelection.cursor(sel.from + 2),
    scrollIntoView: true,
  });
  view.focus();
  startCompletion(view);
}

/** Insert `#` (with leading space when mid-word) and open live tag autocomplete. */
export function runInsertTag(view: EditorView) {
  const sel = view.state.selection.main;
  if (!sel.empty) {
    const selected = view.state.doc.sliceString(sel.from, sel.to).trim();
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: `#${selected} ` },
      selection: EditorSelection.cursor(sel.from + selected.length + 2),
      scrollIntoView: true,
    });
    view.focus();
    return;
  }
  const prevChar = sel.from > 0 ? view.state.doc.sliceString(sel.from - 1, sel.from) : '';
  const needSpace = prevChar.length > 0 && !/\s/.test(prevChar);
  const insert = needSpace ? ' #' : '#';
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: EditorSelection.cursor(sel.from + insert.length),
    scrollIntoView: true,
  });
  view.focus();
  startCompletion(view);
}

export function runEmbedDatabase(view: EditorView, relPath: string) {
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.from);
  const isEmpty = line.text.trim().length === 0;
  const insert = isEmpty ? `![[${relPath}]]\n` : `\n\n![[${relPath}]]\n`;
  const from = isEmpty ? line.from : sel.from;
  const to = isEmpty ? line.to : sel.to;
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
  });
  view.focus();
}

export function runUndo(view: EditorView) {
  undo(view);
  view.focus();
}

export function runRedo(view: EditorView) {
  redo(view);
  view.focus();
}

const CALLOUT_HEADER_RE =
  /^(\s*>+\s*)(\[![a-zA-Z]+\])([ \t]*)(.*)$/;
const CALLOUT_PLACEHOLDERS = new Set(['在这里输入内容', 'Write details here']);

/**
 * Smart Enter handler for Markdown notes:
 * - Pressing Enter on a callout header (even while the default title is still selected)
 *   preserves the title and moves cleanly into the callout body instead of deleting the title.
 * - Continues non-empty callout/blockquote (`> `), bullet (`- `), ordered (`N. `), and task (`- [ ] `) lines.
 * - Clears empty continuation markers to exit the block cleanly.
 * Returns `null` when default CodeMirror Enter behavior should run.
 */
export function buildSmartEnterSpec(state: EditorState): TransactionSpec | null {
  const sel = state.selection.main;
  const doc = state.doc;
  const line = doc.lineAt(sel.head);
  const startLine = doc.lineAt(sel.from);

  // Only intervene on single-line selections/cursors.
  if (startLine.number !== line.number) return null;

  // 1. Callout header line: `> [!warning] 注意`
  const chm = CALLOUT_HEADER_RE.exec(line.text);
  if (chm) {
    const prefix = chm[1];
    const titleStart = line.from + prefix.length + chm[2].length + chm[3].length;
    // Only act if caret/selection is after `[!kind]` (including auto-selected title placeholder).
    if (sel.from >= titleStart) {
      if (line.number < doc.lines) {
        const nextLine = doc.line(line.number + 1);
        const qbm = /^(\s*>+\s?)(.*)$/.exec(nextLine.text);
        if (qbm && CALLOUT_PLACEHOLDERS.has(qbm[2].trim())) {
          const bodyTextStart = nextLine.from + qbm[1].length + qbm[2].indexOf(qbm[2].trim());
          const bodyTextEnd = bodyTextStart + qbm[2].trim().length;
          return {
            selection: EditorSelection.range(bodyTextStart, bodyTextEnd),
            scrollIntoView: true,
          };
        }
      }
      const insert = `\n${prefix}`;
      return {
        changes: { from: line.to, to: line.to, insert },
        selection: EditorSelection.cursor(line.to + insert.length),
        scrollIntoView: true,
      };
    }
  }

  // Remaining continuations apply only when selection is collapsed.
  if (!sel.empty) return null;

  const beforeCursor = line.text.slice(0, sel.head - line.from);

  // 2. Empty blockquote / callout body line -> exit cleanly.
  if (/^\s*>+\s*$/.test(line.text)) {
    return {
      changes: { from: line.from, to: line.to, insert: '' },
      selection: EditorSelection.cursor(line.from),
      scrollIntoView: true,
    };
  }

  // 3. Non-empty blockquote / callout body line -> continue `> `.
  const qm = /^(\s*>+\s?)/.exec(line.text);
  if (qm && sel.head >= line.from + qm[1].length) {
    const insert = `\n${qm[1]}`;
    return {
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + insert.length),
      scrollIntoView: true,
    };
  }

  // 4. Task list item: `- [ ] text` or `1. [x] text`
  const tm = /^(\s*)([-*+]|\d+\.)(\s+)\[[ xX]\](\s+)(.*)$/.exec(line.text);
  if (tm) {
    const indent = tm[1];
    const marker = tm[2];
    const body = tm[5];
    if (body.trim().length === 0 && beforeCursor.length >= line.text.length - body.length) {
      return {
        changes: { from: line.from, to: line.to, insert: '' },
        selection: EditorSelection.cursor(line.from),
        scrollIntoView: true,
      };
    }
    const markerLen = line.text.length - body.length;
    if (sel.head >= line.from + markerLen) {
      const nextMarker = /^\d+\.$/.test(marker) ? `${Number.parseInt(marker, 10) + 1}.` : marker;
      const insert = `\n${indent}${nextMarker}${tm[3]}[ ] `;
      return {
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.cursor(sel.from + insert.length),
        scrollIntoView: true,
      };
    }
  }

  // 5. Bullet list item: `- text`, `* text`, `+ text`
  const bm = /^(\s*)([-*+])(\s+)(.*)$/.exec(line.text);
  if (bm) {
    const body = bm[4];
    const markerLen = bm[1].length + bm[2].length + bm[3].length;
    if (body.trim().length === 0 && sel.head >= line.from + markerLen) {
      return {
        changes: { from: line.from, to: line.to, insert: '' },
        selection: EditorSelection.cursor(line.from),
        scrollIntoView: true,
      };
    }
    if (sel.head >= line.from + markerLen) {
      const insert = `\n${bm[1]}${bm[2]}${bm[3]}`;
      return {
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.cursor(sel.from + insert.length),
        scrollIntoView: true,
      };
    }
  }

  // 6. Ordered list item: `1. text`
  const om = /^(\s*)(\d+)\.(\s+)(.*)$/.exec(line.text);
  if (om) {
    const body = om[4];
    const markerLen = om[1].length + om[2].length + 1 + om[3].length;
    if (body.trim().length === 0 && sel.head >= line.from + markerLen) {
      return {
        changes: { from: line.from, to: line.to, insert: '' },
        selection: EditorSelection.cursor(line.from),
        scrollIntoView: true,
      };
    }
    if (sel.head >= line.from + markerLen) {
      const nextNum = Number.parseInt(om[2], 10) + 1;
      const insert = `\n${om[1]}${nextNum}.${om[3]}`;
      return {
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.cursor(sel.from + insert.length),
        scrollIntoView: true,
      };
    }
  }

  return null;
}

export function runSmartEnter(view: EditorView): boolean {
  if (completionStatus(view.state) === 'active') return false;
  const spec = buildSmartEnterSpec(view.state);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}
