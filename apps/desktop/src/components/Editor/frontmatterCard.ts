import { EditorView, WidgetType } from '@codemirror/view';
import { parse as parseYaml } from 'yaml';
import { isSafeExternalUrl } from '../../lib/types';
import { findFrontmatterEnd, parseWikilinkTarget, splitLinesWithOffsets } from './markdownBlocks';

export interface FrontmatterEntry {
  key: string;
  value: unknown;
}

export interface ParsedFrontmatter {
  from: number;
  to: number;
  rawYaml: string;
  entries: FrontmatterEntry[];
  data: Record<string, unknown>;
  error?: string;
}

/**
 * Decode common Web-Clipper / HTML entities strictly for read-only display
 * (never mutating underlying Markdown bytes; output always goes to textContent).
 */
export function decodeDisplayEntities(input: string): string {
  return input
    .replace(/\\x26quot;|&#34;|&quot;/gi, '"')
    .replace(/\\x26apos;|&#39;|&apos;/gi, "'")
    .replace(/\\x26amp;|&amp;/gi, '&')
    .replace(/\\x26lt;|&lt;/gi, '<')
    .replace(/\\x26gt;|&gt;/gi, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : _m;
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : _m;
    });
}

export function parseFrontmatterBlock(docText: string): ParsedFrontmatter | null {
  const fmEnd = findFrontmatterEnd(docText);
  const bom = docText.startsWith('\uFEFF') ? 1 : 0;
  if (fmEnd <= bom) return null;

  const lines = splitLinesWithOffsets(docText.slice(bom, fmEnd));
  if (lines.length < 2) return null;

  const closeLine = lines[lines.length - 1];
  const replaceTo = bom + closeLine.to;
  const rawYaml = lines
    .slice(1, -1)
    .map((l) => l.text)
    .join('\n');

  try {
    const parsed: unknown = parseYaml(rawYaml);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        from: bom,
        to: replaceTo,
        rawYaml,
        entries: [],
        data: {},
      };
    }
    const data = parsed as Record<string, unknown>;
    const entries = Object.entries(data).map(([key, value]) => ({ key, value }));
    return {
      from: bom,
      to: replaceTo,
      rawYaml,
      entries,
      data,
    };
  } catch (err) {
    return {
      from: bom,
      to: replaceTo,
      rawYaml,
      entries: [],
      data: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const KNOWN_KEY_LABELS: Record<string, string> = {
  author: '作者',
  authors: '作者',
  created: '创建',
  date: '日期',
  updated: '更新',
  modified: '更新',
  published: '发布',
  tags: '标签',
  tag: '标签',
  aliases: '别名',
  alias: '别名',
  status: '状态',
  priority: '优先级',
  category: '分类',
  type: '类型',
  due: '截止',
  source: '来源',
  url: '链接',
  owner: '负责',
  rating: '评分',
};

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

function asCleanString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return decodeDisplayEntities(v.trim());
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return v.toISOString().slice(0, 10);
  }
  return null;
}

function buildValueNode(
  key: string,
  val: unknown,
  onOpenLink: (rawTarget: string) => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'yd-fm-val';

  const isTagField = key.toLowerCase() === 'tags' || key.toLowerCase() === 'tag';

  const appendScalar = (item: unknown) => {
    if (item === null || item === undefined) {
      const empty = document.createElement('span');
      empty.className = 'yd-fm-empty';
      empty.textContent = '—';
      wrap.appendChild(empty);
      return;
    }

    if (typeof item === 'boolean') {
      const badge = document.createElement('span');
      badge.className = `yd-fm-chip ${item ? 'yd-fm-chip-ok' : 'yd-fm-chip-muted'}`;
      badge.textContent = item ? '是' : '否';
      wrap.appendChild(badge);
      return;
    }

    const str = asCleanString(item);
    if (str === null) {
      const fallback = document.createElement('span');
      fallback.className = 'yd-fm-text';
      fallback.textContent = JSON.stringify(item);
      wrap.appendChild(fallback);
      return;
    }
    if (!str) return;

    // Wikilink value e.g. "[[geeknewtalk]]" or "[[path|Alias]]"
    const wlMatch = /^\[\[([^\]\n]+)\]\]$/.exec(str);
    if (wlMatch) {
      const parsed = parseWikilinkTarget(wlMatch[1]);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'yd-fm-chip yd-fm-chip-link';
      chip.textContent = parsed.alias || parsed.target;
      chip.title = wlMatch[1];
      chip.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenLink(wlMatch[1]);
      });
      wrap.appendChild(chip);
      return;
    }

    // Tag pill
    if (isTagField) {
      const pill = document.createElement('span');
      pill.className = 'yd-fm-chip yd-fm-chip-tag';
      pill.textContent = str.startsWith('#') ? str : `#${str}`;
      wrap.appendChild(pill);
      return;
    }

    // Safe external URL
    if (isSafeExternalUrl(str)) {
      const a = document.createElement('a');
      a.className = 'yd-fm-chip yd-fm-chip-url';
      a.href = str;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = str;
      a.textContent = `${getHostname(str)} ↗`;
      a.addEventListener('mousedown', (e) => {
        e.stopPropagation();
      });
      wrap.appendChild(a);
      return;
    }

    // Plain chip/text for arrays vs scalar
    const span = document.createElement('span');
    span.className = Array.isArray(val) ? 'yd-fm-chip yd-fm-chip-neutral' : 'yd-fm-text';
    span.textContent = str;
    wrap.appendChild(span);
  };

  if (Array.isArray(val)) {
    for (const item of val) appendScalar(item);
  } else {
    appendScalar(val);
  }
  return wrap;
}

export class FrontmatterWidget extends WidgetType {
  constructor(
    readonly fm: ParsedFrontmatter,
    readonly onOpenLink: (rawTarget: string) => void,
    readonly onEditSource: (view: EditorView, from: number, to: number) => void,
  ) {
    super();
  }

  eq(other: FrontmatterWidget) {
    return (
      other.fm.from === this.fm.from &&
      other.fm.to === this.fm.to &&
      other.fm.rawYaml === this.fm.rawYaml
    );
  }

  toDOM(view: EditorView) {
    const card = document.createElement('section');
    card.className = 'yd-fm-card';
    card.contentEditable = 'false';
    card.setAttribute('aria-label', '笔记属性');

    const lowerMap = new Map<string, unknown>();
    for (const e of this.fm.entries) {
      lowerMap.set(e.key.toLowerCase(), e.value);
    }

    const titleText = asCleanString(lowerMap.get('title'));
    const descText =
      asCleanString(lowerMap.get('description')) ??
      asCleanString(lowerMap.get('summary')) ??
      asCleanString(lowerMap.get('excerpt'));
    const sourceUrlRaw = asCleanString(lowerMap.get('source')) ?? asCleanString(lowerMap.get('url'));
    const sourceUrl = sourceUrlRaw && isSafeExternalUrl(sourceUrlRaw) ? sourceUrlRaw : null;
    const createdText =
      asCleanString(lowerMap.get('created')) ?? asCleanString(lowerMap.get('date'));

    // Top bar
    const header = document.createElement('div');
    header.className = 'yd-fm-header';

    const leftMeta = document.createElement('div');
    leftMeta.className = 'yd-fm-header-left';

    const badge = document.createElement('span');
    badge.className = 'yd-fm-badge';
    badge.textContent = '属性';
    leftMeta.appendChild(badge);

    if (createdText) {
      const datePill = document.createElement('span');
      datePill.className = 'yd-fm-date';
      datePill.textContent = createdText;
      leftMeta.appendChild(datePill);
    }

    if (sourceUrl) {
      const srcLink = document.createElement('a');
      srcLink.className = 'yd-fm-source-pill';
      srcLink.href = sourceUrl;
      srcLink.target = '_blank';
      srcLink.rel = 'noopener noreferrer';
      srcLink.title = sourceUrl;
      srcLink.textContent = `${getHostname(sourceUrl)} ↗`;
      srcLink.addEventListener('mousedown', (e) => e.stopPropagation());
      leftMeta.appendChild(srcLink);
    }

    const actions = document.createElement('div');
    actions.className = 'yd-fm-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'yd-code-copy';
    editBtn.textContent = '编辑 YAML';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onEditSource(view, this.fm.from, this.fm.to);
    });
    actions.appendChild(editBtn);

    header.appendChild(leftMeta);
    header.appendChild(actions);
    card.appendChild(header);

    if (this.fm.error) {
      const errBox = document.createElement('div');
      errBox.className = 'yd-fm-error';
      errBox.textContent = `YAML 解析失败：${this.fm.error}`;
      card.appendChild(errBox);
      return card;
    }

    if (titleText) {
      const titleEl = document.createElement('div');
      titleEl.className = 'yd-fm-title';
      titleEl.textContent = titleText;
      card.appendChild(titleEl);
    }

    if (descText) {
      const descEl = document.createElement('p');
      descEl.className = 'yd-fm-desc';
      descEl.textContent = descText;
      card.appendChild(descEl);
    }

    // Structured grid for remaining metadata keys (exclude hoisted hero keys)
    const hoisted = new Set(['title', 'description', 'summary', 'excerpt']);
    if (sourceUrl) hoisted.add(lowerMap.has('source') ? 'source' : 'url');
    if (createdText) hoisted.add(lowerMap.has('created') ? 'created' : 'date');

    const gridEntries = this.fm.entries.filter((e) => !hoisted.has(e.key.toLowerCase()));
    if (gridEntries.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'yd-fm-grid';
      for (const entry of gridEntries) {
        const keyEl = document.createElement('div');
        keyEl.className = 'yd-fm-key';
        keyEl.textContent = KNOWN_KEY_LABELS[entry.key.toLowerCase()] ?? entry.key;
        keyEl.title = entry.key;
        const valEl = buildValueNode(entry.key, entry.value, this.onOpenLink);
        grid.appendChild(keyEl);
        grid.appendChild(valEl);
      }
      card.appendChild(grid);
    }

    return card;
  }

  ignoreEvent() {
    return true;
  }
}
