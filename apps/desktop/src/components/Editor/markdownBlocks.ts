export interface ColumnSlice {
  index: number;
  headerFrom: number;
  headerTo: number;
  bodyFrom: number;
  bodyTo: number;
}

export interface ColumnsBlock {
  from: number;
  to: number;
  headerFrom: number;
  headerTo: number;
  widths: number[];
  columns: ColumnSlice[];
}

export interface TopBlockRange {
  index: number;
  from: number;
  to: number;
  kind: 'columns' | 'code' | 'math' | 'heading' | 'blockquote' | 'list' | 'table' | 'hr' | 'embed' | 'paragraph';
}

export interface LineInfo {
  from: number;
  to: number;
  eolEnd: number;
  text: string;
}

export function detectLineEnding(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

export function splitLinesWithOffsets(text: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let pos = 0;
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos);
    if (nl === -1) {
      const hasCr = text.endsWith('\r');
      lines.push({
        from: pos,
        to: hasCr ? text.length - 1 : text.length,
        eolEnd: text.length,
        text: hasCr ? text.slice(pos, text.length - 1) : text.slice(pos),
      });
      break;
    }
    const lineTo = nl > pos && text[nl - 1] === '\r' ? nl - 1 : nl;
    lines.push({
      from: pos,
      to: lineTo,
      eolEnd: nl + 1,
      text: text.slice(pos, lineTo),
    });
    pos = nl + 1;
  }
  if (lines.length === 0) {
    lines.push({ from: 0, to: 0, eolEnd: 0, text: '' });
  }
  return lines;
}

export function splitTableCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function findFrontmatterEnd(text: string): number {
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const lines = splitLinesWithOffsets(text.slice(bom));
  if (lines.length < 2 || lines[0].text !== '---') return bom;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].text === '---' || lines[i].text === '...') {
      return bom + lines[i].eolEnd;
    }
  }
  return bom;
}

export interface CodeFenceInfo {
  from: number;
  to: number;
  openFrom: number;
  openTo: number;
  closeFrom: number | null;
  closeTo: number | null;
  lang: string;
  bodyFrom: number;
  bodyTo: number;
}

const TAGGED_CLOSE_LANG_RE = /^[a-zA-Z0-9_+-]+$/;
const MD_WRAPPER_LANGS = new Set(['markdown', 'md', 'gfm', 'mdx']);

function isLikelyPairedInnerFence(
  lines: LineInfo[],
  fromIdx: number,
  ch: string,
  len: number,
): boolean {
  // Check whether lines right after ` ```lang ` look like a small code snippet
  // closed by a bare ` ``` ` (casual 3-backtick nested Markdown without 4 backticks).
  const nextLine = lines[fromIdx + 1]?.text ?? '';
  if (/^\s*(?:#{1,6}\s|!\[|\*\(|[-*+]\s|\d+\.\s|>\s|\|)/.test(nextLine)) {
    return false;
  }
  let sawBareClose = false;
  for (let j = fromIdx + 1; j < lines.length; j++) {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[j].text);
    if (!m) continue;
    if (m[1][0] === ch && m[1].length >= len && m[2].trim() === '') {
      sawBareClose = true;
      break;
    }
    return false;
  }
  return sawBareClose;
}

export function parseCodeFences(text: string, startOffset = 0): CodeFenceInfo[] {
  const lines = splitLinesWithOffsets(text.slice(startOffset));
  const out: CodeFenceInfo[] = [];
  let open: {
    ch: string;
    len: number;
    from: number;
    to: number;
    eolEnd: number;
    lang: string;
    skipInnerCloses: number;
  } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.text);
    if (!m) continue;
    const ch = m[1][0];
    const len = m[1].length;
    const info = m[2].trim();
    if (!open) {
      open = {
        ch,
        len,
        from: startOffset + line.from,
        to: startOffset + line.to,
        eolEnd: startOffset + line.eolEnd,
        lang: info.split(/\s+/)[0] || '',
        skipInnerCloses: 0,
      };
    } else if (ch === open.ch && len >= open.len) {
      if (info === '') {
        if (open.skipInnerCloses > 0) {
          open.skipInnerCloses--;
          continue;
        }
        out.push({
          from: open.from,
          to: startOffset + line.eolEnd,
          openFrom: open.from,
          openTo: open.to,
          closeFrom: startOffset + line.from,
          closeTo: startOffset + line.to,
          lang: open.lang,
          bodyFrom: open.eolEnd,
          bodyTo: startOffset + line.from,
        });
        open = null;
      } else if (open.len === 3 && len === 3 && TAGGED_CLOSE_LANG_RE.test(info)) {
        if (
          MD_WRAPPER_LANGS.has(open.lang.toLowerCase()) &&
          isLikelyPairedInnerFence(lines, i, ch, len)
        ) {
          open.skipInnerCloses++;
          continue;
        }
        // Tolerate corrupted closing fences where external clippers/scripts
        // tagged the closing ``` with a guessed language (e.g. ```markdown, ```text, ```sql).
        out.push({
          from: open.from,
          to: startOffset + line.eolEnd,
          openFrom: open.from,
          openTo: open.to,
          closeFrom: startOffset + line.from,
          closeTo: startOffset + line.to,
          lang: open.lang,
          bodyFrom: open.eolEnd,
          bodyTo: startOffset + line.from,
        });
        open = null;
      }
    }
  }
  if (open) {
    out.push({
      from: open.from,
      to: text.length,
      openFrom: open.from,
      openTo: open.to,
      closeFrom: null,
      closeTo: null,
      lang: open.lang,
      bodyFrom: open.eolEnd,
      bodyTo: text.length,
    });
  }
  return out;
}

export function findCodeFenceRanges(text: string, startOffset = 0): Array<[number, number]> {
  return parseCodeFences(text, startOffset).map((f) => [f.from, f.to]);
}

function inRanges(pos: number, ranges: Array<[number, number]>): boolean {
  return ranges.some(([a, b]) => pos >= a && pos < b);
}

export function equalWidths(count: number): number[] {
  const base = Math.floor(100 / count);
  const rem = 100 % count;
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? base + rem : base));
}

function parseWidthsHeader(header: string, colCount: number): number[] {
  const rest = header.replace(/^:::columns/, '').trim();
  if (!rest) return equalWidths(colCount);
  const m = /^\[([\d,\s]+)\]$/.exec(rest);
  if (!m) return equalWidths(colCount);
  const nums = m[1].split(',').map((s) => Number.parseInt(s.trim(), 10));
  if (nums.length !== colCount || nums.some((n) => !Number.isFinite(n) || n <= 0)) {
    return equalWidths(colCount);
  }
  const sum = nums.reduce((a, b) => a + b, 0);
  return sum === 100 ? nums : equalWidths(colCount);
}

export function formatColumnsHeader(widths: number[]): string {
  return `:::columns [${widths.map((w) => Math.round(w)).join(', ')}]`;
}

/**
 * Parses single-level `:::columns [w1, w2]` blocks in UTF-16 CodeMirror offsets.
 * Nested or unclosed blocks safely return nothing so user text is never dropped.
 */
export function parseColumnsBlocks(text: string): ColumnsBlock[] {
  const bodyStart = findFrontmatterEnd(text);
  const fences = findCodeFenceRanges(text, bodyStart);
  const lines = splitLinesWithOffsets(text.slice(bodyStart));
  const blocks: ColumnsBlock[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const absFrom = bodyStart + line.from;
    const trimmed = line.text.trimEnd();
    if (inRanges(absFrom, fences)) continue;
    if (trimmed !== ':::columns' && !trimmed.startsWith(':::columns ')) continue;

    let nested = false;
    let activeHeader: { from: number; to: number } | null = null;
    let activeBodyFrom = 0;
    const cols: ColumnSlice[] = [];
    let closedIdx = -1;

    for (let j = i + 1; j < lines.length; j++) {
      const nl = lines[j];
      const nAbsFrom = bodyStart + nl.from;
      if (inRanges(nAbsFrom, fences)) continue;
      const nt = nl.text.trimEnd();
      if (nt === ':::columns' || nt.startsWith(':::columns ')) {
        nested = true;
        continue;
      }
      if (nt === ':::column') {
        if (activeHeader) {
          cols.push({
            index: cols.length,
            headerFrom: activeHeader.from,
            headerTo: activeHeader.to,
            bodyFrom: activeBodyFrom,
            bodyTo: nAbsFrom,
          });
        }
        activeHeader = { from: nAbsFrom, to: bodyStart + nl.to };
        activeBodyFrom = bodyStart + nl.eolEnd;
        continue;
      }
      if (nt === ':::') {
        if (activeHeader) {
          cols.push({
            index: cols.length,
            headerFrom: activeHeader.from,
            headerTo: activeHeader.to,
            bodyFrom: activeBodyFrom,
            bodyTo: nAbsFrom,
          });
          activeHeader = null;
          continue;
        }
        closedIdx = j;
        break;
      }
    }

    if (closedIdx !== -1) {
      if (!nested && cols.length >= 2 && cols.length <= 4) {
        blocks.push({
          from: absFrom,
          to: bodyStart + lines[closedIdx].to,
          headerFrom: absFrom,
          headerTo: bodyStart + line.to,
          widths: parseWidthsHeader(trimmed, cols.length),
          columns: cols,
        });
      }
      i = closedIdx;
    }
  }
  return blocks;
}

/**
 * Splits the Markdown body (after frontmatter) into draggable top-level logical blocks.
 */
export function splitTopLevelBlocks(text: string): TopBlockRange[] {
  const bodyStart = findFrontmatterEnd(text);
  const columns = parseColumnsBlocks(text);
  const fences = findCodeFenceRanges(text, bodyStart);
  const lines = splitLinesWithOffsets(text.slice(bodyStart));
  const out: TopBlockRange[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const absFrom = bodyStart + line.from;
    if (line.text.trim() === '') {
      i++;
      continue;
    }

    const col = columns.find((c) => absFrom >= c.from && absFrom <= c.to);
    if (col) {
      out.push({ index: out.length, from: col.from, to: col.to, kind: 'columns' });
      while (i < lines.length && bodyStart + lines[i].from <= col.to) {
        i++;
      }
      continue;
    }

    const fence = fences.find(([a, b]) => absFrom >= a && absFrom < b);
    if (fence) {
      let endPos = fence[1];
      if (endPos > absFrom && text[endPos - 1] === '\n') endPos--;
      if (endPos > absFrom && text[endPos - 1] === '\r') endPos--;
      out.push({ index: out.length, from: fence[0], to: endPos, kind: 'code' });
      while (i < lines.length && bodyStart + lines[i].from < fence[1]) {
        i++;
      }
      continue;
    }

    // Single-line or multi-line display math blocks ($$...$$) stay atomic.
    const trimmed = line.text.trim();
    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
      out.push({ index: out.length, from: absFrom, to: bodyStart + line.to, kind: 'math' });
      i++;
      continue;
    }
    if (trimmed === '$$') {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].text.trim() === '$$') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        out.push({
          index: out.length,
          from: absFrom,
          to: bodyStart + lines[closeIdx].to,
          kind: 'math',
        });
        i = closeIdx + 1;
        continue;
      }
    }

    if (/^#{1,6}\s+/.test(line.text)) {
      out.push({ index: out.length, from: absFrom, to: bodyStart + line.to, kind: 'heading' });
      i++;
      continue;
    }
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.text.trim())) {
      out.push({ index: out.length, from: absFrom, to: bodyStart + line.to, kind: 'hr' });
      i++;
      continue;
    }
    if (/^!\[\[[^\]]+\]\]\s*$/.test(line.text.trim())) {
      out.push({ index: out.length, from: absFrom, to: bodyStart + line.to, kind: 'embed' });
      i++;
      continue;
    }
    if (line.text.trimStart().startsWith('>')) {
      const start = absFrom;
      let end = bodyStart + line.to;
      i++;
      while (i < lines.length && lines[i].text.trimStart().startsWith('>')) {
        end = bodyStart + lines[i].to;
        i++;
      }
      out.push({ index: out.length, from: start, to: end, kind: 'blockquote' });
      continue;
    }
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line.text)) {
      const start = absFrom;
      let end = bodyStart + line.to;
      i++;
      while (
        i < lines.length &&
        lines[i].text.trim() !== '' &&
        (/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i].text) || /^\s{2,}/.test(lines[i].text))
      ) {
        end = bodyStart + lines[i].to;
        i++;
      }
      out.push({ index: out.length, from: start, to: end, kind: 'list' });
      continue;
    }
    const isUnpipedTableStart =
      line.text.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[i + 1].text);
    if (line.text.trimStart().startsWith('|') || isUnpipedTableStart) {
      const start = absFrom;
      let end = bodyStart + line.to;
      i++;
      while (i < lines.length && lines[i].text.trim() !== '' && lines[i].text.includes('|')) {
        end = bodyStart + lines[i].to;
        i++;
      }
      out.push({ index: out.length, from: start, to: end, kind: 'table' });
      continue;
    }

    // Plain paragraph line: keep each non-blank line independently draggable (Notion-style).
    out.push({ index: out.length, from: absFrom, to: bodyStart + line.to, kind: 'paragraph' });
    i++;
  }

  return out;
}

export function reorderBlockText(
  text: string,
  fromIdx: number,
  toIdx: number,
): string | null {
  const blocks = splitTopLevelBlocks(text);
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= blocks.length || toIdx >= blocks.length) {
    return null;
  }
  const prefix = text.slice(0, blocks[0].from);
  const suffix = text.slice(blocks[blocks.length - 1].to);
  const seps = blocks.slice(0, -1).map((b, i) => text.slice(b.to, blocks[i + 1].from));
  const eol = detectLineEnding(text);
  const items = blocks.map((b, i) => {
    const prevSep = i > 0 ? seps[i - 1] : null;
    const nextSep = i < seps.length ? seps[i] : null;
    return {
      orig: i,
      kind: b.kind,
      raw: text.slice(b.from, b.to),
      singleSep: prevSep === eol || nextSep === eol,
    };
  });

  const [moved] = items.splice(fromIdx, 1);
  items.splice(toIdx, 0, moved);

  const allSameSep = seps.length > 0 && seps.every((s) => s === seps[0]);
  let out = prefix;
  for (let i = 0; i < items.length; i++) {
    out += items[i].raw;
    if (i + 1 < items.length) {
      const prev = items[i];
      const curr = items[i + 1];
      if (allSameSep) {
        out += seps[0];
      } else if (curr.orig === prev.orig + 1) {
        out += seps[prev.orig] || `${eol}${eol}`;
      } else if (prev.kind === 'paragraph' && curr.kind === 'paragraph' && prev.singleSep && curr.singleSep) {
        out += eol;
      } else {
        out += `${eol}${eol}`;
      }
    }
  }
  return out + suffix;
}

/** Moves a top-level block outside columns directly into a target column cell. */
export function moveBlockIntoColumn(
  text: string,
  blockIdx: number,
  colBlockIdx: number,
  targetColIdx: number,
): string | null {
  const blocks = splitTopLevelBlocks(text);
  const cols = parseColumnsBlocks(text);
  const block = blocks[blockIdx];
  const colBlock = cols[colBlockIdx];
  if (!block || !colBlock || block.kind === 'columns') return null;
  const targetCol = colBlock.columns[targetColIdx];
  if (!targetCol) return null;

  const eol = detectLineEnding(text);
  const movedRaw = text.slice(block.from, block.to);

  // Remove source block plus exactly one adjacent separator so neighbors never glue together.
  let delFrom = block.from;
  let delTo = block.to;
  const before = text.slice(0, delFrom);
  const after = text.slice(delTo);
  const hasDoubleBefore = before.endsWith(`${eol}${eol}`);
  const hasSingleBefore = before.endsWith(eol);
  const hasDoubleAfter = after.startsWith(`${eol}${eol}`);
  const hasSingleAfter = after.startsWith(eol);

  if (hasDoubleAfter && hasSingleBefore && !hasDoubleBefore) {
    // Last line of a tight list before a blank-line gap: keep the gap for the next block.
    delFrom -= eol.length;
  } else if (hasDoubleAfter) {
    delTo += eol.length * 2;
  } else if (hasSingleAfter) {
    delTo += eol.length;
  } else if (hasDoubleBefore) {
    delFrom -= eol.length * 2;
  } else if (hasSingleBefore) {
    delFrom -= eol.length;
  }

  const existingBody = text.slice(targetCol.bodyFrom, targetCol.bodyTo);
  const insertText =
    existingBody.trim().length === 0
      ? `${movedRaw}${eol}`
      : `${existingBody.trimEnd()}${eol}${eol}${movedRaw}${eol}`;

  const edits: Array<{ from: number; to: number; insert: string }> = [
    { from: delFrom, to: delTo, insert: '' },
    { from: targetCol.bodyFrom, to: targetCol.bodyTo, insert: insertText },
  ];
  // Avoid overlapping edits; apply right-to-left.
  if (Math.max(delFrom, targetCol.bodyFrom) < Math.min(delTo, targetCol.bodyTo)) {
    return null;
  }
  edits.sort((a, b) => b.from - a.from);
  let out = text;
  for (const e of edits) {
    out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  }
  return out;
}

export function clampWidthsAfterDrag(
  widths: number[],
  dividerIdx: number,
  deltaPct: number,
): number[] {
  const next = [...widths];
  if (dividerIdx < 0 || dividerIdx >= next.length - 1) return next;
  const pairSum = next[dividerIdx] + next[dividerIdx + 1];
  const minW = 15;
  const proposedLeft = Math.round(next[dividerIdx] + deltaPct);
  const left = Math.max(minW, Math.min(pairSum - minW, proposedLeft));
  next[dividerIdx] = left;
  next[dividerIdx + 1] = pairSum - left;
  return next;
}

export function addColumnToBlock(text: string, colBlock: ColumnsBlock): string | null {
  if (colBlock.columns.length >= 4) return null;
  const eol = detectLineEnding(text);
  const newWidths = equalWidths(colBlock.columns.length + 1);
  const lastCol = colBlock.columns[colBlock.columns.length - 1];
  const closingMatch = /^:::[ \t]*(?:\r?\n|$)/.exec(text.slice(lastCol.bodyTo));
  const insertAt = closingMatch
    ? lastCol.bodyTo + closingMatch[0].length
    : lastCol.bodyTo;

  const newColSnippet = `:::column${eol}${eol}:::${eol}`;
  let out = text.slice(0, insertAt) + newColSnippet + text.slice(insertAt);
  out =
    out.slice(0, colBlock.headerFrom) +
    formatColumnsHeader(newWidths) +
    out.slice(colBlock.headerTo);
  return out;
}

export function removeColumnFromBlock(text: string, colBlock: ColumnsBlock): string | null {
  if (colBlock.columns.length <= 2) return null;
  const eol = detectLineEnding(text);
  const lastCol = colBlock.columns[colBlock.columns.length - 1];
  const closingMatch = /^:::[ \t]*(?:\r?\n|$)/.exec(text.slice(lastCol.bodyTo));
  const closeEnd = closingMatch
    ? lastCol.bodyTo + closingMatch[0].length
    : lastCol.bodyTo + 3;
  const droppedBody = text.slice(lastCol.bodyFrom, lastCol.bodyTo).trim();
  const prevCol = colBlock.columns[colBlock.columns.length - 2];
  const newWidths = equalWidths(colBlock.columns.length - 1);

  let out = text.slice(0, lastCol.headerFrom) + text.slice(closeEnd);
  if (droppedBody.length > 0) {
    const prevBodyEnd = prevCol.bodyTo;
    const prevExisting = text.slice(prevCol.bodyFrom, prevBodyEnd).trimEnd();
    const merged = prevExisting ? `${prevExisting}${eol}${eol}${droppedBody}${eol}` : `${droppedBody}${eol}`;
    out = out.slice(0, prevCol.bodyFrom) + merged + out.slice(prevBodyEnd);
  }
  out =
    out.slice(0, colBlock.headerFrom) +
    formatColumnsHeader(newWidths) +
    out.slice(colBlock.headerTo);
  return out;
}

export function unwrapColumnsBlock(text: string, colBlock: ColumnsBlock): string {
  const eol = detectLineEnding(text);
  const inner = colBlock.columns
    .map((c) => text.slice(c.bodyFrom, c.bodyTo).trim())
    .filter((s) => s.length > 0)
    .join(`${eol}${eol}`);
  return text.slice(0, colBlock.from) + inner + text.slice(colBlock.to);
}

export function toggleCheckboxAtLine(lineText: string): string | null {
  const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\])/.exec(lineText);
  if (!m) return null;
  const next = m[2] === ' ' ? 'x' : ' ';
  return lineText.slice(0, m[1].length) + next + lineText.slice(m[1].length + 1);
}

export function parseWikilinkTarget(inner: string): {
  target: string;
  heading?: string;
  block?: string;
  alias?: string;
} {
  const pipeIdx = inner.indexOf('|');
  const beforeAlias = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
  const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : undefined;
  const hashIdx = beforeAlias.indexOf('#');
  if (hashIdx >= 0) {
    const target = beforeAlias.slice(0, hashIdx).trim();
    const frag = beforeAlias.slice(hashIdx + 1).trim();
    if (frag.startsWith('^')) {
      return { target, block: frag.slice(1), alias };
    }
    return { target, heading: frag, alias };
  }
  return { target: beforeAlias.trim(), alias };
}
