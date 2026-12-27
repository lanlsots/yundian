import { RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { api } from '../../lib/ipc';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { parseWikilinkTarget, toggleCheckboxAtLine } from './markdownBlocks';
import { isMarkdownCodeBlock } from './nestedMarkdown';
import { getCachedEditorDoc, renderInlineMathHtml } from './richBlocks';

import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';

const PLAIN_TEXT_LANGS = new Set(['text', 'txt', 'plain', 'plaintext', 'none', '']);

export function resolveCodeLanguage(info: string): LanguageDescription | null {
  const key = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (PLAIN_TEXT_LANGS.has(key)) return null;
  return LanguageDescription.matchLanguageName(languages, key, true);
}

export const yundianHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.modifier], color: '#7c5cff', fontWeight: '500' },
  { tag: [t.string, t.special(t.string), t.regexp], color: '#1b8a5a' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#c26b14' },
  { tag: [t.comment, t.meta], color: 'var(--text-muted)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#3b6ef5' },
  { tag: [t.typeName, t.className, t.namespace], color: '#0d7b8c' },
  { tag: [t.propertyName, t.attributeName], color: '#9c4cc2' },
]);

export function codeHighlightExtension() {
  return syntaxHighlighting(yundianHighlightStyle);
}

class CodeBlockHeaderWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly bodyText: string,
  ) {
    super();
  }
  eq(other: CodeBlockHeaderWidget) {
    return other.lang === this.lang && other.bodyText === this.bodyText;
  }
  toDOM() {
    const bar = document.createElement('span');
    bar.className = 'yd-code-header';
    const label = document.createElement('span');
    label.className = 'yd-code-lang';
    label.textContent = (this.lang || 'text').toUpperCase();

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'yd-code-copy';
    copyBtn.textContent = '复制';
    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = this.bodyText.replace(/\r?\n$/, '');
      void navigator.clipboard?.writeText(text).then(() => {
        copyBtn.textContent = '已复制';
        copyBtn.classList.add('copied');
        window.setTimeout(() => {
          if (!copyBtn.isConnected) return;
          copyBtn.textContent = '复制';
          copyBtn.classList.remove('copied');
        }, 1500);
      }).catch(() => {});
    });

    bar.appendChild(label);
    bar.appendChild(copyBtn);
    return bar;
  }
  ignoreEvent() {
    return true;
  }
}

class CodeBlockFooterWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const cap = document.createElement('span');
    cap.className = 'yd-code-footer';
    return cap;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly lineFrom: number,
  ) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.lineFrom === this.lineFrom;
  }
  toDOM(view: EditorView) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `yd-lp-checkbox${this.checked ? ' checked' : ''}`;
    btn.setAttribute('aria-label', this.checked ? 'Mark incomplete' : 'Mark complete');
    btn.textContent = this.checked ? '✓' : '';
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const line = view.state.doc.lineAt(this.lineFrom);
      const next = toggleCheckboxAtLine(line.text);
      if (next !== null) {
        view.dispatch({
          changes: { from: line.from, to: line.to, insert: next },
        });
      }
    });
    return btn;
  }
  ignoreEvent() {
    return true;
  }
}

class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const hr = document.createElement('hr');
    hr.className = 'yd-lp-hr';
    return hr;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'yd-lp-bullet';
    span.textContent = '•';
    return span;
  }
}

class ExternalLinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly url: string,
    readonly onOpenNote: (rawTarget: string) => void,
  ) {
    super();
  }
  eq(other: ExternalLinkWidget) {
    return other.label === this.label && other.url === this.url;
  }
  toDOM() {
    const a = document.createElement('span');
    a.className = 'yd-lp-wikilink';
    a.textContent = this.label;
    a.title = this.url;
    a.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (isSafeRemoteImageUrl(this.url) || this.url.toLowerCase().startsWith('mailto:')) {
        void api.openUrl(this.url).catch(() => {});
      } else {
        this.onOpenNote(this.url);
      }
    });
    return a;
  }
  ignoreEvent() {
    return true;
  }
}

class InlineMathWidget extends WidgetType {
  constructor(readonly latex: string) {
    super();
  }
  eq(other: InlineMathWidget) {
    return other.latex === this.latex;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'yd-lp-math-inline';
    const html = renderInlineMathHtml(this.latex);
    if (html) {
      span.innerHTML = html;
    } else {
      span.textContent = `$${this.latex}$`;
    }
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

class InlineTagWidget extends WidgetType {
  constructor(
    readonly tag: 'kbd' | 'mark',
    readonly text: string,
  ) {
    super();
  }
  eq(other: InlineTagWidget) {
    return other.tag === this.tag && other.text === this.text;
  }
  toDOM() {
    const el = document.createElement(this.tag);
    el.className = this.tag === 'kbd' ? 'yd-lp-kbd' : 'yd-lp-highlight';
    el.textContent = this.text;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

type CalloutFamily = 'note' | 'info' | 'tip' | 'warning' | 'danger' | 'example' | 'quote';

const CALLOUT_HEADER_LINE_RE =
  /^\[!(note|abstract|summary|info|todo|tip|hint|success|check|question|help|warning|caution|important|failure|danger|error|bug|example|quote)\][ \t]*(.*)$/i;

const CALLOUT_SVG_PATHS: Record<CalloutFamily, string[]> = {
  note: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6', 'M8 13h8', 'M8 17h5'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 16v-4', 'M12 8h.01'],
  tip: ['M9 18h6', 'M10 22h4', 'M12 2a7 7 0 0 0-4 12.7c.7.5 1 1.3 1 2.1v.2h6v-.2c0-.8.3-1.6 1-2.1A7 7 0 0 0 12 2Z'],
  warning: ['M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z', 'M12 9v4', 'M12 17h.01'],
  danger: ['M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86Z', 'M12 8v4', 'M12 16h.01'],
  example: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  quote: ['M3 21c3 0 7-1 7-8V5c0-1.25-.75-2-2-2H4c-1.25 0-2 .75-2 2v6c0 1.25.75 2 2 2h4c0 3-1 5-5 6Z', 'M15 21c3 0 7-1 7-8V5c0-1.25-.75-2-2-2h-4c-1.25 0-2 .75-2 2v6c0 1.25.75 2 2 2h4c0 3-1 5-5 6Z'],
};

function classifyCalloutKind(rawKind: string): { family: CalloutFamily; className: string } {
  const kind = rawKind.toLowerCase();
  let family: CalloutFamily = 'note';
  if (kind === 'info' || kind === 'abstract' || kind === 'summary') {
    family = 'info';
  } else if (kind === 'tip' || kind === 'hint' || kind === 'success' || kind === 'check') {
    family = 'tip';
  } else if (kind === 'warning' || kind === 'caution' || kind === 'important' || kind === 'question' || kind === 'help') {
    family = 'warning';
  } else if (kind === 'danger' || kind === 'failure' || kind === 'error' || kind === 'bug') {
    family = 'danger';
  } else if (kind === 'example') {
    family = 'example';
  } else if (kind === 'quote') {
    family = 'quote';
  }
  return {
    family,
    className: family === 'note' ? 'yd-lp-callout' : `yd-lp-callout yd-lp-callout-${family}`,
  };
}

class CalloutTitleWidget extends WidgetType {
  constructor(
    readonly kind: string,
    readonly title: string,
  ) {
    super();
  }
  eq(other: CalloutTitleWidget) {
    return other.kind === this.kind && other.title === this.title;
  }
  toDOM() {
    const { family } = classifyCalloutKind(this.kind);
    const wrap = document.createElement('span');
    wrap.className = `yd-lp-callout-title yd-lp-callout-title-${family}`;

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('yd-lp-callout-icon');
    for (const d of CALLOUT_SVG_PATHS[family]) {
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    wrap.appendChild(svg);

    const upperKind = this.kind.toUpperCase();
    const trimmedTitle = this.title.trim();
    const textEl = document.createElement('span');
    textEl.className = 'yd-lp-callout-title-text';
    textEl.textContent = trimmedTitle || upperKind;
    wrap.appendChild(textEl);
    return wrap;
  }
}

class WikilinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly rawInner: string,
    readonly onOpen: (raw: string) => void,
  ) {
    super();
  }
  eq(other: WikilinkWidget) {
    return other.label === this.label && other.rawInner === this.rawInner;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'yd-lp-wikilink';
    span.textContent = this.label;
    span.title = this.rawInner;
    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.onOpen(this.rawInner);
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

const imageCache = new Map<string, string | null>();

function isSafeRemoteImageUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.startsWith('https://') || lower.startsWith('http://');
}

function safeDecodeUri(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

function isSafeRelativeImagePath(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return false;
  return isImageTarget(trimmed.split(/[?#]/)[0]);
}

class MarkdownImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly url: string,
  ) {
    super();
  }
  eq(other: MarkdownImageWidget) {
    return other.alt === this.alt && other.url === this.url;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span');
    wrap.className = 'yd-lp-img-wrap';
    const img = document.createElement('img');
    img.alt = this.alt || 'image';
    img.loading = 'lazy';
    // Prevent anti-hotlink 403s on CDNs like WeChat mmbiz.qpic.cn.
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('load', () => {
      view.requestMeasure();
    });
    img.addEventListener('error', () => {
      wrap.textContent = '';
      const fb = document.createElement('span');
      fb.className = 'yd-lp-img-fallback';
      const msg = document.createElement('span');
      msg.textContent = `图片加载失败${this.alt ? `：${this.alt}` : ''}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '在浏览器打开';
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        void api.openUrl(this.url).catch(() => {});
      });
      fb.appendChild(msg);
      fb.appendChild(btn);
      wrap.appendChild(fb);
      view.requestMeasure();
    });
    img.src = this.url;
    wrap.appendChild(img);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class ImageEmbedWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly alt = '',
  ) {
    super();
  }
  eq(other: ImageEmbedWidget) {
    return other.target === this.target && other.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span');
    wrap.className = 'yd-lp-img-wrap';
    const img = document.createElement('img');
    img.alt = this.alt || this.target;
    img.addEventListener('load', () => view.requestMeasure());
    const cached = imageCache.get(this.target);
    if (cached) {
      img.src = cached;
      wrap.appendChild(img);
    } else if (cached === undefined) {
      const ph = document.createElement('span');
      ph.className = 'yd-lp-img-fallback';
      ph.textContent = `加载图片 ${this.target}…`;
      wrap.appendChild(ph);
      api
        .assetReadDataUrl(this.target)
        .then((url) => {
          imageCache.set(this.target, url);
          wrap.textContent = '';
          if (url) {
            img.src = url;
            wrap.appendChild(img);
          } else {
            ph.textContent = `找不到本地图片：${this.target}`;
            wrap.appendChild(ph);
          }
          view.requestMeasure();
        })
        .catch(() => {
          imageCache.set(this.target, null);
          ph.textContent = `找不到本地图片：${this.target}`;
          view.requestMeasure();
        });
    } else {
      const ph = document.createElement('span');
      ph.className = 'yd-lp-img-fallback';
      ph.textContent = `找不到本地图片：${this.target}`;
      wrap.appendChild(ph);
    }
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function isImageTarget(target: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(target);
}

function collectDecorations(
  view: EditorView,
  onOpenLink: (rawTarget: string) => void,
  skipColumns: boolean,
): DecorationSet {
  const { docText, fmEnd, fences, maths: mathBlocks, tables: gfmTables, columns } =
    getCachedEditorDoc(view.state.doc);
  const cols = skipColumns ? columns : [];
  const activeLines = new Set<number>();
  const selectionHeads: number[] = [];
  // Only reveal raw Markdown syntax on the active line when the editor actually holds focus.
  if (view.hasFocus) {
    for (const r of view.state.selection.ranges) {
      selectionHeads.push(r.head);
      const startLine = view.state.doc.lineAt(r.from).number;
      const endLine = view.state.doc.lineAt(r.to).number;
      for (let ln = startLine; ln <= endLine; ln++) {
        activeLines.add(ln);
      }
    }
  }

  type Item = { from: number; to: number; deco: Decoration };
  const items: Item[] = [];

  const inColumns = (pos: number) => cols.some((c) => pos >= c.from && pos <= c.to);

  let inCalloutClass: string | null = null;

  for (const { from: vFrom, to: vTo } of view.visibleRanges) {
    let pos = vFrom;
    while (pos <= vTo) {
      const line = view.state.doc.lineAt(pos);
      const lineFrom = line.from;
      const lineTo = line.to;
      const text = line.text;
      const isActive = activeLines.has(line.number);

      if (lineFrom < fmEnd) {
        items.push({
          from: lineFrom,
          to: lineFrom,
          deco: Decoration.line({ class: 'yd-lp-frontmatter' }),
        });
        pos = lineTo + 1;
        continue;
      }

      if (skipColumns && inColumns(lineFrom)) {
        pos = lineTo + 1;
        continue;
      }

      const fence = fences.find((f) => lineFrom >= f.from && lineFrom < f.to);
      if (fence) {
        // Mermaid & nested-Markdown code blocks are replaced by richBlocksExtension when not actively edited.
        const fenceEnd = fence.closeTo ?? fence.to;
        const fenceBody = docText.slice(fence.bodyFrom, fence.bodyTo).replace(/\r?\n$/, '');
        const isReplacedRichFence =
          fence.closeFrom !== null &&
          fenceBody.trim().length > 0 &&
          (fence.lang.toLowerCase() === 'mermaid' || isMarkdownCodeBlock(fence.lang, fenceBody)) &&
          !selectionHeads.some((h) => h >= fence.from && h <= fenceEnd);
        if (isReplacedRichFence) {
          pos = lineTo + 1;
          continue;
        }
        const isOpenLine = lineFrom === fence.openFrom;
        const isCloseLine = fence.closeFrom !== null && lineFrom === fence.closeFrom;
        const classes = ['yd-lp-codeblock'];
        if (isOpenLine && !isActive) classes.push('yd-lp-codeblock-first');
        else if (isOpenLine) classes.push('yd-lp-codeblock-first-active');
        if (isCloseLine && !isActive) classes.push('yd-lp-codeblock-last');
        else if (isCloseLine || (fence.closeFrom === null && lineTo >= fence.to)) {
          classes.push('yd-lp-codeblock-last-active');
        }
        items.push({
          from: lineFrom,
          to: lineFrom,
          deco: Decoration.line({ class: classes.join(' ') }),
        });
        if (!isActive) {
          if (isOpenLine) {
            const bodyText = docText.slice(fence.bodyFrom, fence.bodyTo);
            items.push({
              from: lineFrom,
              to: lineTo,
              deco: Decoration.replace({ widget: new CodeBlockHeaderWidget(fence.lang, bodyText) }),
            });
          } else if (isCloseLine) {
            items.push({
              from: lineFrom,
              to: lineTo,
              deco: Decoration.replace({ widget: new CodeBlockFooterWidget() }),
            });
          }
        }
        pos = lineTo + 1;
        continue;
      }

      // Skip block math & GFM table ranges rendered by richBlocksExtension when not edited.
      const inRichMath = mathBlocks.some(
        (m) =>
          lineFrom >= m.from &&
          lineFrom <= m.to &&
          !selectionHeads.some((h) => h >= m.from && h <= m.to),
      );
      const inRichTable = gfmTables.some(
        (tbl) =>
          lineFrom >= tbl.from &&
          lineFrom <= tbl.to &&
          !selectionHeads.some((h) => h >= tbl.from && h <= tbl.to),
      );
      if (inRichMath || inRichTable) {
        pos = lineTo + 1;
        continue;
      }

      // Callout & Blockquote (all mainstream Obsidian callout types)
      if (text.trimStart().startsWith('>')) {
        const leadingMatch = /^(\s*>+\s?)/.exec(text);
        const prefixLen = leadingMatch ? leadingMatch[0].length : 0;
        const stripped = text.slice(prefixLen);
        const calloutMatch = CALLOUT_HEADER_LINE_RE.exec(stripped);
        let isCalloutHeader = false;

        if (calloutMatch) {
          isCalloutHeader = true;
          const kind = calloutMatch[1].toLowerCase();
          inCalloutClass = classifyCalloutKind(kind).className;
          if (!isActive) {
            items.push({
              from: lineFrom,
              to: lineTo,
              deco: Decoration.replace({
                widget: new CalloutTitleWidget(kind, calloutMatch[2]),
              }),
            });
          }
        } else {
          // Resolve callout class even if viewport starts mid-callout.
          if (inCalloutClass === null) {
            for (let back = line.number - 1; back >= Math.max(1, line.number - 40); back--) {
              const prevText = view.state.doc.line(back).text;
              if (!prevText.trimStart().startsWith('>')) break;
              const pm = /^(\s*>+\s?)/.exec(prevText);
              const cm = CALLOUT_HEADER_LINE_RE.exec(prevText.slice(pm ? pm[0].length : 0));
              if (cm) {
                inCalloutClass = classifyCalloutKind(cm[1]).className;
                break;
              }
            }
          }
          if (!isActive && prefixLen > 0) {
            items.push({
              from: lineFrom,
              to: lineFrom + prefixLen,
              deco: Decoration.replace({}),
            });
          }
        }

        const lineClasses = [inCalloutClass ?? 'yd-lp-quote'];
        if (inCalloutClass) {
          const prevIsQuote =
            !isCalloutHeader &&
            line.number > 1 &&
            view.state.doc.line(line.number - 1).text.trimStart().startsWith('>');
          const nextLineText =
            line.number < view.state.doc.lines ? view.state.doc.line(line.number + 1).text : '';
          const nextStartsNewCallout = (() => {
            if (!nextLineText.trimStart().startsWith('>')) return true;
            const nm = /^(\s*>+\s?)/.exec(nextLineText);
            return CALLOUT_HEADER_LINE_RE.test(nextLineText.slice(nm ? nm[0].length : 0));
          })();
          if (!prevIsQuote) lineClasses.push('yd-lp-callout-first');
          if (nextStartsNewCallout) lineClasses.push('yd-lp-callout-last');
        }
        items.push({
          from: lineFrom,
          to: lineFrom,
          deco: Decoration.line({ class: lineClasses.join(' ') }),
        });
      } else {
        inCalloutClass = null;
      }

      // Horizontal rule
      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(text.trim()) && !isActive) {
        items.push({
          from: lineFrom,
          to: lineTo,
          deco: Decoration.replace({ widget: new HrWidget() }),
        });
        pos = lineTo + 1;
        continue;
      }

      // Headings
      const hm = /^(#{1,6})\s+/.exec(text);
      if (hm) {
        const lvl = Math.min(4, hm[1].length);
        items.push({
          from: lineFrom,
          to: lineFrom,
          deco: Decoration.line({ class: `yd-lp-h${lvl}` }),
        });
        if (!isActive) {
          items.push({
            from: lineFrom,
            to: lineFrom + hm[0].length,
            deco: Decoration.replace({}),
          });
        } else {
          items.push({
            from: lineFrom,
            to: lineFrom + hm[0].length,
            deco: Decoration.mark({ class: 'yd-lp-syntax-dim' }),
          });
        }
      }

      // Task checkboxes & unordered bullets (hide raw `- ` on inactive lines)
      const tm = /^(\s*)([-*+]|\d+\.)(\s+)(\[[ xX]\])/.exec(text);
      if (tm) {
        const checked = tm[4][1].toLowerCase() === 'x';
        if (!isActive) {
          items.push({
            from: lineFrom + tm[1].length,
            to: lineFrom + tm[1].length + tm[2].length + tm[3].length,
            deco: Decoration.replace({}),
          });
        }
        const cbStart = lineFrom + tm[1].length + tm[2].length + tm[3].length;
        items.push({
          from: cbStart,
          to: cbStart + tm[4].length,
          deco: Decoration.replace({ widget: new CheckboxWidget(checked, lineFrom) }),
        });
      } else if (!isActive) {
        const bm = /^(\s*)([-*+])(\s+)/.exec(text);
        if (bm) {
          items.push({
            from: lineFrom + bm[1].length,
            to: lineFrom + bm[1].length + bm[2].length,
            deco: Decoration.replace({ widget: new BulletWidget() }),
          });
        }
      }

      // Standalone image embed
      const imgEmbed = /^!\[\[([^\]]+)\]\]\s*$/.exec(text.trim());
      if (imgEmbed && !isActive) {
        const { target } = parseWikilinkTarget(imgEmbed[1]);
        if (isImageTarget(target)) {
          items.push({
            from: lineFrom,
            to: lineTo,
            deco: Decoration.replace({ widget: new ImageEmbedWidget(target) }),
          });
          pos = lineTo + 1;
          continue;
        }
      }

      // Inline decorations (skip code spans safely; bold/bold-italic only block inner italic, not highlight/wikilink!)
      const inlineCodeSpans: Array<[number, number]> = [];
      const noItalicSpans: Array<[number, number]> = [];
      const strikeSpans: Array<[number, number]> = [];
      const codeRe = /`([^`\n]+)`/g;
      let cm: RegExpExecArray | null;
      while ((cm = codeRe.exec(text)) !== null) {
        const s = lineFrom + cm.index;
        const e = s + cm[0].length;
        inlineCodeSpans.push([s, e]);
        if (!isActive) {
          items.push({ from: s, to: s + 1, deco: Decoration.replace({}) });
          items.push({ from: e - 1, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s, to: e, deco: Decoration.mark({ class: 'yd-lp-code' }) });
      }

      const inInlineCode = (abs: number) =>
        inlineCodeSpans.some(([a, b]) => abs >= a && abs < b);
      const inNoItalic = (abs: number) =>
        noItalicSpans.some(([a, b]) => abs >= a && abs < b);
      const overlapsStrike = (s: number, e: number) =>
        strikeSpans.some(([a, b]) => Math.max(s, a) < Math.min(e, b));

      // Standard Markdown images: ![alt](https://...) or ![alt](./local.png)
      // Handles standalone, indented inside list items, and inline images.
      const mdImgRe = /!\[([^\]]*)\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g;
      let im: RegExpExecArray | null;
      while ((im = mdImgRe.exec(text)) !== null) {
        const s = lineFrom + im.index;
        const e = s + im[0].length;
        if (inInlineCode(s)) continue;
        const alt = im[1];
        const rawUrl = im[2].startsWith('<') && im[2].endsWith('>') ? im[2].slice(1, -1).trim() : im[2].trim();
        inlineCodeSpans.push([s, e]);
        if (!isActive) {
          if (isSafeRemoteImageUrl(rawUrl)) {
            items.push({
              from: s,
              to: e,
              deco: Decoration.replace({ widget: new MarkdownImageWidget(alt, rawUrl) }),
            });
          } else if (isSafeRelativeImagePath(rawUrl)) {
            const cleanPath = safeDecodeUri(rawUrl.split(/[?#]/)[0]).replace(/^\.\//, '');
            items.push({
              from: s,
              to: e,
              deco: Decoration.replace({ widget: new ImageEmbedWidget(cleanPath, alt) }),
            });
          }
        }
      }

      // Footnote definition line `[^id]: ...`
      const fnDef = /^\[\^([^\]]+)\]:\s*/.exec(text);
      if (fnDef) {
        items.push({
          from: lineFrom,
          to: lineFrom,
          deco: Decoration.line({ class: 'yd-lp-footnote-def' }),
        });
      }

      // Inline Math `$...$` (avoids plain currency `$100` / `$5 and $10`)
      const inlineMathRe = /(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g;
      let mm: RegExpExecArray | null;
      while ((mm = inlineMathRe.exec(text)) !== null) {
        const s = lineFrom + mm.index;
        const e = s + mm[0].length;
        if (inInlineCode(s)) continue;
        // Skip likely currency like "$100" followed by another "$200"
        if (/^\d+(?:[.,]\d+)?$/.test(mm[1].trim())) continue;
        inlineCodeSpans.push([s, e]);
        if (!isActive) {
          items.push({
            from: s,
            to: e,
            deco: Decoration.replace({ widget: new InlineMathWidget(mm[1]) }),
          });
        } else {
          items.push({ from: s, to: e, deco: Decoration.mark({ class: 'yd-lp-code' }) });
        }
      }

      // Standard Markdown links `[label](url)` (excluding images `![...]`)
      const linkRe = /(?<!!)\[([^\]\n]+)\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g;
      let lm: RegExpExecArray | null;
      while ((lm = linkRe.exec(text)) !== null) {
        const s = lineFrom + lm.index;
        const e = s + lm[0].length;
        if (inInlineCode(s)) continue;
        const label = lm[1];
        const rawUrl = lm[2].startsWith('<') && lm[2].endsWith('>') ? lm[2].slice(1, -1).trim() : lm[2].trim();
        if (
          rawUrl.toLowerCase().startsWith('javascript:') ||
          rawUrl.toLowerCase().startsWith('vbscript:') ||
          rawUrl.toLowerCase().startsWith('data:')
        ) {
          continue;
        }
        inlineCodeSpans.push([s, e]);
        if (!isActive) {
          items.push({
            from: s,
            to: e,
            deco: Decoration.replace({
              widget: new ExternalLinkWidget(label, rawUrl, onOpenLink),
            }),
          });
        } else {
          items.push({ from: s, to: e, deco: Decoration.mark({ class: 'yd-lp-wikilink' }) });
        }
      }

      // Safe inline `<kbd>` and `<mark>` HTML tags
      const safeTagRe = /<(kbd|mark)>([^<\n]+)<\/\1>/gi;
      let stm: RegExpExecArray | null;
      while ((stm = safeTagRe.exec(text)) !== null) {
        const s = lineFrom + stm.index;
        const e = s + stm[0].length;
        if (inInlineCode(s)) continue;
        inlineCodeSpans.push([s, e]);
        if (!isActive) {
          items.push({
            from: s,
            to: e,
            deco: Decoration.replace({
              widget: new InlineTagWidget(stm[1].toLowerCase() as 'kbd' | 'mark', stm[2]),
            }),
          });
        }
      }

      // Bold+Italic `***...***`
      const biRe = /\*\*\*([^*\n]+)\*\*\*/g;
      let bim: RegExpExecArray | null;
      while ((bim = biRe.exec(text)) !== null) {
        const s = lineFrom + bim.index;
        const e = s + bim[0].length;
        if (inInlineCode(s)) continue;
        noItalicSpans.push([s, e]);
        if (!isActive) {
          items.push({ from: s, to: s + 3, deco: Decoration.replace({}) });
          items.push({ from: e - 3, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s + 3, to: e - 3, deco: Decoration.mark({ class: 'yd-lp-strong yd-lp-em' }) });
      }

      // Bold **...** (keeps inner ==highlight==, [[wikilink]], `code`, [link](url) parsable)
      const boldRe = /\*\*([^*\n]+)\*\*/g;
      let bm: RegExpExecArray | null;
      while ((bm = boldRe.exec(text)) !== null) {
        const s = lineFrom + bm.index;
        const e = s + bm[0].length;
        if (inInlineCode(s) || inNoItalic(s)) continue;
        noItalicSpans.push([s, e]);
        if (!isActive) {
          items.push({ from: s, to: s + 2, deco: Decoration.replace({}) });
          items.push({ from: e - 2, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s + 2, to: e - 2, deco: Decoration.mark({ class: 'yd-lp-strong' }) });
      }

      // Italic `*...*` or `_..._` (skip snake_case and bold spans)
      const italicRe = /(?<![*\w])(\*([^*\s][^*\n]*?)\*|_([^_\s][^_\n]*?)_)(?![*\w])/g;
      let itm: RegExpExecArray | null;
      while ((itm = italicRe.exec(text)) !== null) {
        const s = lineFrom + itm.index;
        const e = s + itm[0].length;
        if (inInlineCode(s) || inNoItalic(s)) continue;
        if (!isActive) {
          items.push({ from: s, to: s + 1, deco: Decoration.replace({}) });
          items.push({ from: e - 1, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s + 1, to: e - 1, deco: Decoration.mark({ class: 'yd-lp-em' }) });
      }

      // Highlight `==...==` (Obsidian / Typora)
      const hlRe = /==([^=\n]+)==/g;
      let hlm: RegExpExecArray | null;
      while ((hlm = hlRe.exec(text)) !== null) {
        const s = lineFrom + hlm.index;
        const e = s + hlm[0].length;
        if (inInlineCode(s)) continue;
        if (!isActive) {
          items.push({ from: s, to: s + 2, deco: Decoration.replace({}) });
          items.push({ from: e - 2, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s + 2, to: e - 2, deco: Decoration.mark({ class: 'yd-lp-highlight' }) });
      }

      // Strikethrough ~~...~~
      const strikeRe = /~~([^~\n]+)~~/g;
      let sm: RegExpExecArray | null;
      while ((sm = strikeRe.exec(text)) !== null) {
        const s = lineFrom + sm.index;
        const e = s + sm[0].length;
        if (inInlineCode(s)) continue;
        strikeSpans.push([s, e]);
        if (!isActive) {
          items.push({ from: s, to: s + 2, deco: Decoration.replace({}) });
          items.push({ from: e - 2, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s + 2, to: e - 2, deco: Decoration.mark({ class: 'yd-lp-strike' }) });
      }

      // Subscript `~...~` & Superscript `^...^` (skip inside ~~strikethrough~~)
      const subRe = /(?<!~)~([^~\s][^~\n]*)~(?!~)/g;
      let subm: RegExpExecArray | null;
      while ((subm = subRe.exec(text)) !== null) {
        const s = lineFrom + subm.index;
        const e = s + subm[0].length;
        if (inInlineCode(s) || overlapsStrike(s, e)) continue;
        if (!isActive) {
          items.push({ from: s, to: s + 1, deco: Decoration.replace({}) });
          items.push({ from: e - 1, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s + 1, to: e - 1, deco: Decoration.mark({ class: 'yd-lp-sub' }) });
      }
      const supRe = /(?<!\^)\^([^\^\s][^\^\n]*)\^(?!\^)/g;
      let supm: RegExpExecArray | null;
      while ((supm = supRe.exec(text)) !== null) {
        const s = lineFrom + supm.index;
        const e = s + supm[0].length;
        if (inInlineCode(s)) continue;
        if (!isActive) {
          items.push({ from: s, to: s + 1, deco: Decoration.replace({}) });
          items.push({ from: e - 1, to: e, deco: Decoration.replace({}) });
        }
        items.push({ from: s + 1, to: e - 1, deco: Decoration.mark({ class: 'yd-lp-sup' }) });
      }

      // Footnote inline ref `[^id]`
      const fnRefRe = /\[\^([^\]\n]+)\](?!:)/g;
      let fnm: RegExpExecArray | null;
      while ((fnm = fnRefRe.exec(text)) !== null) {
        const s = lineFrom + fnm.index;
        const e = s + fnm[0].length;
        if (inInlineCode(s)) continue;
        items.push({ from: s, to: e, deco: Decoration.mark({ class: 'yd-lp-footnote' }) });
      }

      // Wikilinks [[...]] (not embeds ![[...]])
      const wlRe = /(?<!!)\[\[([^\]\n]+)\]\]/g;
      let wm: RegExpExecArray | null;
      while ((wm = wlRe.exec(text)) !== null) {
        const s = lineFrom + wm.index;
        const e = s + wm[0].length;
        if (inInlineCode(s)) continue;
        const parsed = parseWikilinkTarget(wm[1]);
        const label = parsed.alias || parsed.target;
        if (!isActive) {
          items.push({
            from: s,
            to: e,
            deco: Decoration.replace({
              widget: new WikilinkWidget(label, wm[1], onOpenLink),
            }),
          });
        } else {
          items.push({ from: s, to: e, deco: Decoration.mark({ class: 'yd-lp-wikilink' }) });
        }
      }

      // Inline #tags
      const tagRe = /(^|[\s(\[{,;，；])(#[^\s#()[\]{},;，；`]+)/g;
      let tgm: RegExpExecArray | null;
      while ((tgm = tagRe.exec(text)) !== null) {
        const hashStart = lineFrom + tgm.index + tgm[1].length;
        const hashEnd = hashStart + tgm[2].length;
        if (inInlineCode(hashStart) || /^#\d+$/.test(tgm[2])) continue;
        if (hashStart === lineFrom) continue; // heading `# ` already handled
        items.push({ from: hashStart, to: hashEnd, deco: Decoration.mark({ class: 'yd-lp-tag' }) });
      }

      // Trailing ^block-id anchor
      const am = /\s+(\^[a-zA-Z0-9_-]+)\s*$/.exec(text);
      if (am) {
        const anchorStart = lineFrom + am.index + (am[0].length - am[0].trimStart().length);
        const anchorEnd = anchorStart + am[1].length;
        if (!inInlineCode(anchorStart)) {
          items.push({
            from: anchorStart,
            to: anchorEnd,
            deco: Decoration.mark({ class: 'yd-lp-anchor' }),
          });
        }
      }

      pos = lineTo + 1;
    }
  }

  // RangeSetBuilder strictly requires sorting by (from, startSide, to, endSide).
  const docLen = view.state.doc.length;
  const safeItems = items.filter((it) => it.from >= 0 && it.to <= docLen && it.from <= it.to);
  safeItems.sort(
    (a, b) =>
      a.from - b.from ||
      a.deco.startSide - b.deco.startSide ||
      a.to - b.to ||
      a.deco.endSide - b.deco.endSide,
  );
  const builder = new RangeSetBuilder<Decoration>();
  let lastReplaceEnd = -1;
  for (const it of safeItems) {
    const isLine =
      it.from === it.to && it.deco.startSide < 0 && it.deco.spec && 'attributes' in it.deco.spec;
    if (isLine) {
      builder.add(it.from, it.to, it.deco);
      continue;
    }
    const isReplace =
      Boolean(it.deco.spec && 'widget' in it.deco.spec) ||
      Boolean(it.deco.spec && !('class' in it.deco.spec));
    if (isReplace) {
      if (it.from < lastReplaceEnd) continue;
      lastReplaceEnd = it.to;
    }
    builder.add(it.from, it.to, it.deco);
  }
  return builder.finish();
}

export function livePreviewPlugin(
  onOpenLink: (rawTarget: string) => void,
  skipColumns = true,
) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = collectDecorations(view, onOpenLink, skipColumns);
      }
      update(update: ViewUpdate) {
        // Never mutate inline replacement decorations mid-IME composition.
        if (update.view.composing) return;
        if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged) {
          this.decorations = collectDecorations(update.view, onOpenLink, skipColumns);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}
