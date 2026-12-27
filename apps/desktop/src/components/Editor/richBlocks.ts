import { RangeSetBuilder, StateEffect, StateField, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import katex from 'katex';
import { isSafeExternalUrl } from '../../lib/types';
import { FrontmatterWidget, type ParsedFrontmatter, parseFrontmatterBlock } from './frontmatterCard';
import { NestedMarkdownCodeWidget, isMarkdownCodeBlock } from './nestedMarkdown';
import {
  type CodeFenceInfo,
  type ColumnsBlock,
  type LineInfo,
  findFrontmatterEnd,
  parseCodeFences,
  parseColumnsBlocks,
  splitLinesWithOffsets,
  splitTableCells,
} from './markdownBlocks';

export { splitTableCells };

export interface MathBlockInfo {
  from: number;
  to: number;
  latex: string;
}

export interface TableBlockInfo {
  from: number;
  to: number;
  headers: string[];
  alignments: Array<'left' | 'center' | 'right'>;
  rows: string[][];
}

export interface EditorDocCache {
  docText: string;
  fm: ParsedFrontmatter | null;
  fmEnd: number;
  fences: CodeFenceInfo[];
  maths: MathBlockInfo[];
  tables: TableBlockInfo[];
  columns: ColumnsBlock[];
}

const docCacheMap = new WeakMap<Text, EditorDocCache>();

export function buildEditorDocCache(docText: string): EditorDocCache {
  const fm = parseFrontmatterBlock(docText);
  const fmEnd = findFrontmatterEnd(docText);
  const fences = parseCodeFences(docText, fmEnd);
  const bodyLines = splitLinesWithOffsets(docText.slice(fmEnd));
  const maths = parseBlockMathRanges(docText, fmEnd, fences, bodyLines);
  const tables = parseGfmTables(docText, fmEnd, fences, maths, bodyLines);
  const columns = parseColumnsBlocks(docText);
  return { docText, fm, fmEnd, fences, maths, tables, columns };
}

/** O(1) WeakMap cache keyed on CodeMirror's immutable Text instance. */
export function getCachedEditorDoc(doc: Text): EditorDocCache {
  let cached = docCacheMap.get(doc);
  if (!cached) {
    cached = buildEditorDocCache(doc.toString());
    docCacheMap.set(doc, cached);
  }
  return cached;
}

function posInSortedRanges<T extends { from: number; to: number }>(
  pos: number,
  ranges: T[],
  inclusiveEnd = false,
): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (pos < r.from) {
      hi = mid - 1;
    } else if (inclusiveEnd ? pos > r.to : pos >= r.to) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

export function parseBlockMathRanges(
  text: string,
  startOffset = 0,
  precomputedFences?: CodeFenceInfo[],
  precomputedLines?: LineInfo[],
): MathBlockInfo[] {
  const fences = precomputedFences ?? parseCodeFences(text, startOffset);
  const lines = precomputedLines ?? splitLinesWithOffsets(text.slice(startOffset));
  const out: MathBlockInfo[] = [];

  for (let i = 0; i < lines.length; i++) {
    const absFrom = startOffset + lines[i].from;
    if (posInSortedRanges(absFrom, fences)) continue;
    const trimmed = lines[i].text.trim();

    // Single-line block math: $$ E = mc^2 $$
    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
      const latex = trimmed.slice(2, -2).trim();
      if (latex) {
        out.push({ from: absFrom, to: startOffset + lines[i].to, latex });
      }
      continue;
    }

    // Multi-line block math: $$\n...\n$$
    if (trimmed === '$$') {
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].text.trim() === '$$') {
          const innerFrom = startOffset + lines[i].eolEnd;
          const innerTo = startOffset + lines[j].from;
          out.push({
            from: absFrom,
            to: startOffset + lines[j].to,
            latex: text.slice(innerFrom, innerTo).trim(),
          });
          i = j;
          break;
        }
      }
    }
  }
  return out;
}

function parseAlignRow(line: string, expectedCols: number): Array<'left' | 'center' | 'right'> | null {
  if (!line.includes('-')) return null;
  const cells = splitTableCells(line);
  if (cells.length !== expectedCols || cells.length === 0) return null;
  const aligns: Array<'left' | 'center' | 'right'> = [];
  for (const c of cells) {
    if (!/^:?-{3,}:?$/.test(c)) return null;
    if (c.startsWith(':') && c.endsWith(':')) aligns.push('center');
    else if (c.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

export function parseGfmTables(
  text: string,
  startOffset = 0,
  precomputedFences?: CodeFenceInfo[],
  precomputedMaths?: MathBlockInfo[],
  precomputedLines?: LineInfo[],
): TableBlockInfo[] {
  const fences = precomputedFences ?? parseCodeFences(text, startOffset);
  const lines = precomputedLines ?? splitLinesWithOffsets(text.slice(startOffset));
  const maths = precomputedMaths ?? parseBlockMathRanges(text, startOffset, fences, lines);
  const skip = (pos: number) =>
    posInSortedRanges(pos, fences) || posInSortedRanges(pos, maths, true);

  const out: TableBlockInfo[] = [];

  for (let i = 0; i < lines.length - 1; i++) {
    const absFrom = startOffset + lines[i].from;
    if (skip(absFrom)) continue;
    const headLine = lines[i].text;
    if (!headLine.includes('|')) continue;
    const headers = splitTableCells(headLine);
    if (headers.length < 2) continue;
    const aligns = parseAlignRow(lines[i + 1].text, headers.length);
    if (!aligns) continue;

    const rows: string[][] = [];
    let endIdx = i + 1;
    for (let j = i + 2; j < lines.length; j++) {
      const lt = lines[j].text;
      if (!lt.trim() || !lt.includes('|') || skip(startOffset + lines[j].from)) break;
      const cells = splitTableCells(lt);
      while (cells.length < headers.length) cells.push('');
      rows.push(cells.slice(0, headers.length));
      endIdx = j;
    }

    out.push({
      from: absFrom,
      to: startOffset + lines[endIdx].to,
      headers,
      alignments: aligns,
      rows,
    });
    i = endIdx;
  }
  return out;
}

export const revealBlockEffect = StateEffect.define<{ from: number; to: number }>();
export const refreshRichThemeEffect = StateEffect.define<string>();

let mermaidPromise: Promise<typeof import('mermaid').default> | null = null;
let mermaidSeq = 1;

async function getMermaid(isDark: boolean) {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((m) => m.default);
  }
  const mermaid = await mermaidPromise;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: isDark ? 'dark' : 'neutral',
    flowchart: { useMaxWidth: true },
  });
  return mermaid;
}

class MermaidWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly blockFrom: number,
    readonly blockTo: number,
    readonly themeKey: string,
  ) {
    super();
  }
  eq(other: MermaidWidget) {
    return (
      other.source === this.source &&
      other.themeKey === this.themeKey &&
      other.blockFrom === this.blockFrom
    );
  }
  toDOM(view: EditorView) {
    const card = document.createElement('div');
    card.className = 'yd-rich-card yd-mermaid-card';
    card.contentEditable = 'false';

    const header = document.createElement('div');
    header.className = 'yd-rich-header';
    const badge = document.createElement('span');
    badge.className = 'yd-code-lang';
    badge.textContent = 'MERMAID';

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'yd-code-copy';
    editBtn.textContent = '源码';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({
        selection: { anchor: this.blockFrom },
        effects: revealBlockEffect.of({ from: this.blockFrom, to: this.blockTo }),
      });
      view.focus();
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'yd-code-copy';
    copyBtn.textContent = '复制';
    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void navigator.clipboard?.writeText(this.source).then(() => {
        copyBtn.textContent = '已复制';
        copyBtn.classList.add('copied');
        window.setTimeout(() => {
          if (!copyBtn.isConnected) return;
          copyBtn.textContent = '复制';
          copyBtn.classList.remove('copied');
        }, 1400);
      }).catch(() => {});
    });

    actions.appendChild(editBtn);
    actions.appendChild(copyBtn);
    header.appendChild(badge);
    header.appendChild(actions);
    card.appendChild(header);

    const body = document.createElement('div');
    body.className = 'yd-mermaid-body';
    body.textContent = '渲染图表中…';
    card.appendChild(body);

    const id = `yd-mermaid-${mermaidSeq++}`;
    const isDark = this.themeKey === 'dark';
    getMermaid(isDark)
      .then(async (mermaid) => {
        if (!card.isConnected) return;
        try {
          const { svg } = await mermaid.render(id, this.source);
          if (!card.isConnected) {
            document.getElementById(`d${id}`)?.remove();
            document.getElementById(id)?.remove();
            return;
          }
          body.innerHTML = svg;
          view.requestMeasure();
        } catch (err) {
          // Clean up any stray error container Mermaid injects into body.
          document.getElementById(`d${id}`)?.remove();
          document.getElementById(id)?.remove();
          if (!card.isConnected) return;
          body.textContent = '';
          const msg = document.createElement('div');
          msg.className = 'yd-rich-error';
          msg.textContent = `Mermaid 语法错误：${err instanceof Error ? err.message : String(err)}`;
          body.appendChild(msg);
          view.requestMeasure();
        }
      })
      .catch((err) => {
        if (!card.isConnected) return;
        body.textContent = `图表引擎加载失败：${String(err)}`;
      });

    return card;
  }
  ignoreEvent() {
    return true;
  }
}

class MathBlockWidget extends WidgetType {
  constructor(
    readonly latex: string,
    readonly blockFrom: number,
    readonly blockTo: number,
  ) {
    super();
  }
  eq(other: MathBlockWidget) {
    return other.latex === this.latex && other.blockFrom === this.blockFrom;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'yd-rich-card yd-math-block';
    wrap.contentEditable = 'false';
    wrap.title = '点击编辑公式源码';
    try {
      wrap.innerHTML = katex.renderToString(this.latex, {
        displayMode: true,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch (err) {
      wrap.textContent = err instanceof Error ? err.message : this.latex;
    }
    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({
        selection: { anchor: this.blockFrom },
        effects: revealBlockEffect.of({ from: this.blockFrom, to: this.blockTo }),
      });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class GfmTableWidget extends WidgetType {
  constructor(
    readonly table: TableBlockInfo,
    readonly onOpenLink: (rawTarget: string) => void,
  ) {
    super();
  }
  eq(other: GfmTableWidget) {
    return (
      other.table.from === this.table.from &&
      other.table.to === this.table.to &&
      other.table.headers.join('\0') === this.table.headers.join('\0') &&
      other.table.rows.map((r) => r.join('\0')).join('\n') ===
        this.table.rows.map((r) => r.join('\0')).join('\n')
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'yd-rich-card yd-gfm-table-wrap';
    wrap.contentEditable = 'false';

    const editBar = document.createElement('div');
    editBar.className = 'yd-gfm-table-bar';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'yd-code-copy';
    editBtn.textContent = '编辑表格';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({
        selection: { anchor: this.table.from },
        effects: revealBlockEffect.of({ from: this.table.from, to: this.table.to }),
      });
      view.focus();
    });
    editBar.appendChild(editBtn);
    wrap.appendChild(editBar);

    const tbl = document.createElement('table');
    tbl.className = 'yd-gfm-table';

    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    this.table.headers.forEach((h, i) => {
      const th = document.createElement('th');
      th.style.textAlign = this.table.alignments[i] ?? 'left';
      appendInlineCellContent(th, h, this.onOpenLink);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const row of this.table.rows) {
      const tr = document.createElement('tr');
      row.forEach((cell, i) => {
        const td = document.createElement('td');
        td.style.textAlign = this.table.alignments[i] ?? 'left';
        appendInlineCellContent(td, cell, this.onOpenLink);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

/** Safely populates a table cell using DOM nodes (never innerHTML with raw user text). */
function appendInlineCellContent(
  parent: HTMLElement,
  raw: string,
  onOpenLink: (rawTarget: string) => void,
) {
  const tokenRe =
    /(`[^`]+`|\*\*[^*]+\*\*|==[^=]+==|~~[^~]+~~|\$[^$\s][^$]*\$|\[\[[^\]\n]+\]\]|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(raw)) !== null) {
    if (m.index > last) {
      parent.appendChild(document.createTextNode(raw.slice(last, m.index)));
    }
    const tok = m[0];
    if (tok.startsWith('`')) {
      const code = document.createElement('code');
      code.className = 'yd-lp-code';
      code.textContent = tok.slice(1, -1);
      parent.appendChild(code);
    } else if (tok.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = tok.slice(2, -2);
      parent.appendChild(strong);
    } else if (tok.startsWith('==')) {
      const mark = document.createElement('mark');
      mark.className = 'yd-lp-highlight';
      mark.textContent = tok.slice(2, -2);
      parent.appendChild(mark);
    } else if (tok.startsWith('~~')) {
      const del = document.createElement('del');
      del.textContent = tok.slice(2, -2);
      parent.appendChild(del);
    } else if (tok.startsWith('$')) {
      const span = document.createElement('span');
      try {
        span.innerHTML = katex.renderToString(tok.slice(1, -1), {
          displayMode: false,
          throwOnError: false,
          trust: false,
        });
      } catch {
        span.textContent = tok;
      }
      parent.appendChild(span);
    } else if (tok.startsWith('[[')) {
      const inner = tok.slice(2, -2);
      const label = inner.includes('|') ? inner.split('|')[1] : inner.split('#')[0];
      const a = document.createElement('span');
      a.className = 'yd-lp-wikilink';
      a.textContent = label;
      a.addEventListener('mousedown', (e) => {
        e.preventDefault();
        onOpenLink(inner);
      });
      parent.appendChild(a);
    } else if (tok.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok);
      if (lm && isSafeExternalUrl(lm[2])) {
        const a = document.createElement('a');
        a.className = 'yd-lp-wikilink';
        a.textContent = lm[1];
        a.href = lm[2];
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(tok));
      }
    } else if (tok.startsWith('*')) {
      const em = document.createElement('em');
      em.textContent = tok.slice(1, -1);
      parent.appendChild(em);
    }
    last = m.index + tok.length;
  }
  if (last < raw.length) {
    parent.appendChild(document.createTextNode(raw.slice(last)));
  }
}

export function renderInlineMathHtml(latex: string): string | null {
  try {
    return katex.renderToString(latex, {
      displayMode: false,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return null;
  }
}

function buildRichBlockDecorations(
  cache: EditorDocCache,
  selectionHeads: number[],
  fmEditing: boolean,
  onOpenLink: (rawTarget: string) => void,
  skipColumns: boolean,
  themeKey: string,
): DecorationSet {
  const { docText, fm, fences, maths, tables, columns } = cache;
  const cols = skipColumns ? columns : [];
  const inCols = (pos: number) => posInSortedRanges(pos, cols, true);
  const isEditing = (from: number, to: number) =>
    selectionHeads.some((p) => p >= from && p <= to);

  type Item = { from: number; to: number; deco: Decoration };
  const items: Item[] = [];

  // 0. YAML Frontmatter metadata card (collapsed to pretty card unless user clicks "编辑 YAML")
  if (fm && !fmEditing) {
    items.push({
      from: fm.from,
      to: fm.to,
      deco: Decoration.replace({
        block: true,
        widget: new FrontmatterWidget(fm, onOpenLink, (view, from, to) => {
          const line2 = Math.min(to, from + 4);
          view.dispatch({
            selection: { anchor: line2 },
            effects: revealBlockEffect.of({ from, to }),
          });
          view.focus();
        }),
      }),
    });
  }

  // 1. Mermaid diagram & Nested Markdown fenced code blocks
  for (const f of fences) {
    if (f.closeFrom === null) continue;
    if (skipColumns && inCols(f.from)) continue;
    const blockEnd = f.closeTo ?? f.to;
    if (isEditing(f.from, blockEnd)) continue;
    const rawBody = docText.slice(f.bodyFrom, f.bodyTo).replace(/\r?\n$/, '');
    if (!rawBody.trim()) continue;

    if (f.lang.toLowerCase() === 'mermaid') {
      items.push({
        from: f.from,
        to: blockEnd,
        deco: Decoration.replace({
          block: true,
          widget: new MermaidWidget(rawBody.trim(), f.from, blockEnd, themeKey),
        }),
      });
    } else if (isMarkdownCodeBlock(f.lang, rawBody)) {
      items.push({
        from: f.from,
        to: blockEnd,
        deco: Decoration.replace({
          block: true,
          widget: new NestedMarkdownCodeWidget(
            f.lang,
            rawBody,
            f.from,
            blockEnd,
            onOpenLink,
            (view, from, to) => {
              view.dispatch({
                selection: { anchor: Math.min(to, f.bodyFrom) },
                effects: revealBlockEffect.of({ from, to }),
              });
              view.focus();
            },
          ),
        }),
      });
    }
  }

  // 2. Block math $$...$$
  for (const m of maths) {
    if (skipColumns && inCols(m.from)) continue;
    if (isEditing(m.from, m.to)) continue;
    items.push({
      from: m.from,
      to: m.to,
      deco: Decoration.replace({
        block: true,
        widget: new MathBlockWidget(m.latex, m.from, m.to),
      }),
    });
  }

  // 3. GFM Tables
  for (const tbl of tables) {
    if (skipColumns && inCols(tbl.from)) continue;
    if (isEditing(tbl.from, tbl.to)) continue;
    items.push({
      from: tbl.from,
      to: tbl.to,
      deco: Decoration.replace({
        block: true,
        widget: new GfmTableWidget(tbl, onOpenLink),
      }),
    });
  }

  const docLen = docText.length;
  const safeItems = items.filter((it) => it.from >= 0 && it.to <= docLen && it.from <= it.to);
  safeItems.sort(
    (a, b) =>
      a.from - b.from ||
      a.deco.startSide - b.deco.startSide ||
      a.to - b.to ||
      a.deco.endSide - b.deco.endSide,
  );
  const builder = new RangeSetBuilder<Decoration>();
  let lastEnd = -1;
  for (const it of safeItems) {
    if (it.from < lastEnd) continue;
    lastEnd = it.to;
    builder.add(it.from, it.to, it.deco);
  }
  return builder.finish();
}

interface RichBlockState {
  decos: DecorationSet;
  fmEditing: boolean;
}

export function richBlocksExtension(
  onOpenLink: (rawTarget: string) => void,
  skipColumns = true,
  getThemeKey: () => string = () => document.documentElement.dataset.theme || 'light',
) {
  return StateField.define<RichBlockState>({
    create(state) {
      return {
        decos: buildRichBlockDecorations(
          getCachedEditorDoc(state.doc),
          [],
          false,
          onOpenLink,
          skipColumns,
          getThemeKey(),
        ),
        fmEditing: false,
      };
    },
    update(prev, tr) {
      const revealEff = tr.effects.find((e) => e.is(revealBlockEffect));
      const themeEff = tr.effects.find((e) => e.is(refreshRichThemeEffect));
      if (!tr.docChanged && !tr.selection && !revealEff && !themeEff) {
        return prev;
      }
      const cache = getCachedEditorDoc(tr.newDoc);
      const heads = tr.newSelection.ranges.map((r) => r.head);
      const fm = cache.fm;
      const fmEditing = fm
        ? Boolean(
            (revealEff && revealEff.value.from <= fm.to && revealEff.value.to >= fm.from) ||
              (prev.fmEditing && heads.some((h) => h >= fm.from && h <= fm.to)),
          )
        : false;
      return {
        fmEditing,
        decos: buildRichBlockDecorations(
          cache,
          heads,
          fmEditing,
          onOpenLink,
          skipColumns,
          themeEff ? themeEff.value : getThemeKey(),
        ),
      };
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.decos),
  });
}
