import { EditorView, WidgetType } from '@codemirror/view';
import katex from 'katex';
import { isSafeExternalUrl } from '../../lib/types';
import {
  parseCodeFences,
  parseWikilinkTarget,
  splitLinesWithOffsets,
  splitTableCells,
} from './markdownBlocks';

const EXPLICIT_MD_LANGS = new Set(['markdown', 'md', 'gfm', 'mdx']);
const AUTO_DETECT_LANGS = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'prompt']);
const NON_MD_HINT_RE = /^\s*(?:const|let|var|function|class|import|export|def|fn|pub|struct|impl|SELECT|INSERT|UPDATE|DELETE|\{)\b/;

/**
 * Decide whether a fenced code block should be offered as nested rendered Markdown.
 * Explicit `markdown`/`md`/`gfm`/`mdx` always match; `text`/`prompt`/empty match only
 * when at least two clear Markdown structural cues are present (never hijacking logs or code).
 */
export function isMarkdownCodeBlock(lang: string, body: string): boolean {
  const key = lang.trim().toLowerCase();
  if (EXPLICIT_MD_LANGS.has(key)) return body.trim().length > 0;
  if (!AUTO_DETECT_LANGS.has(key)) return false;

  const trimmed = body.trim();
  if (trimmed.length < 6) return false;
  const lines = trimmed.split(/\r?\n/);
  if (lines.length < 2 && !/\*\*[^*\n]+\*\*/.test(trimmed)) return false;
  if (lines.filter((l) => NON_MD_HINT_RE.test(l)).length >= 2) return false;

  let cues = 0;
  if (/^#{1,6}\s+\S/m.test(trimmed)) cues++;
  if (/^\s*\d+\.\s+\S/m.test(trimmed)) cues++;
  if (/^\s*[-*+]\s+\S/m.test(trimmed)) cues++;
  if (/^\s*>\s+\S/m.test(trimmed)) cues++;
  if (/\*\*[^*\n]+\*\*/.test(trimmed)) cues++;
  if (/^```/m.test(trimmed)) cues++;
  if (/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(trimmed)) cues++;
  if (/\[\[[^\]\n]+\]\]/.test(trimmed)) cues++;
  if (/\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(trimmed)) cues++;
  if (/^\s*[-*+]\s+\[[ xX]\]\s+/m.test(trimmed)) cues++;

  return cues >= 2;
}

function appendInlineMarkdown(
  parent: HTMLElement,
  text: string,
  onOpenLink: (rawTarget: string) => void,
) {
  const tokenRe =
    /(`[^`\n]+`|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|==[^=\n]+==|~~[^~\n]+~~|\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)|\[\[[^\]\n]+\]\]|!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)|\[[^\]\n]+\]\(([^)\s]+)\)|(?<![*\w])\*[^*\s][^*\n]*?\*(?![*\w])|(?<=^|\s)#[a-zA-Z0-9_\u4e00-\u9fa5/-]+)/g;

  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    }
    const tok = m[0];

    if (tok.startsWith('`')) {
      const el = document.createElement('code');
      el.className = 'yd-lp-code';
      el.textContent = tok.slice(1, -1);
      parent.appendChild(el);
    } else if (tok.startsWith('***')) {
      const strong = document.createElement('strong');
      const em = document.createElement('em');
      em.textContent = tok.slice(3, -3);
      strong.appendChild(em);
      parent.appendChild(strong);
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
      del.className = 'yd-lp-strike';
      del.textContent = tok.slice(2, -2);
      parent.appendChild(del);
    } else if (tok.startsWith('$')) {
      const span = document.createElement('span');
      try {
        span.innerHTML = katex.renderToString(tok.slice(1, -1), {
          displayMode: false,
          throwOnError: false,
          strict: false,
          trust: false,
        });
      } catch {
        span.textContent = tok;
      }
      parent.appendChild(span);
    } else if (tok.startsWith('[[')) {
      const inner = tok.slice(2, -2);
      const parsed = parseWikilinkTarget(inner);
      const btn = document.createElement('span');
      btn.className = 'yd-lp-wikilink';
      btn.textContent = parsed.alias || parsed.target;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenLink(inner);
      });
      parent.appendChild(btn);
    } else if (tok.startsWith('![')) {
      const url = m[2];
      const altMatch = /^!\[([^\]]*)\]/.exec(tok);
      if (url && isSafeExternalUrl(url)) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = altMatch?.[1] ?? '';
        img.className = 'yd-md-nested-img';
        img.loading = 'lazy';
        parent.appendChild(img);
      } else {
        parent.appendChild(document.createTextNode(tok));
      }
    } else if (tok.startsWith('[')) {
      const lm = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/.exec(tok);
      if (lm && isSafeExternalUrl(lm[2])) {
        const a = document.createElement('a');
        a.className = 'yd-lp-wikilink';
        a.href = lm[2];
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = lm[1];
        a.addEventListener('mousedown', (e) => e.stopPropagation());
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(tok));
      }
    } else if (tok.startsWith('*')) {
      const em = document.createElement('em');
      em.textContent = tok.slice(1, -1);
      parent.appendChild(em);
    } else if (tok.startsWith('#')) {
      const chip = document.createElement('span');
      chip.className = 'yd-fm-chip yd-fm-chip-tag';
      chip.textContent = tok;
      parent.appendChild(chip);
    }

    last = m.index + tok.length;
  }

  if (last < text.length) {
    parent.appendChild(document.createTextNode(text.slice(last)));
  }
}

function isTableAlignRow(line: string, cols: number): boolean {
  const cells = splitTableCells(line);
  return cells.length === cols && cols >= 2 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function createCopyButton(rawText: string, label = '复制'): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'yd-code-copy';
  btn.textContent = label;
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void navigator.clipboard?.writeText(rawText.replace(/\r?\n$/, '')).then(() => {
      btn.textContent = '已复制';
      btn.classList.add('copied');
      window.setTimeout(() => {
        if (!btn.isConnected) return;
        btn.textContent = label;
        btn.classList.remove('copied');
      }, 1400);
    }).catch(() => {});
  });
  return btn;
}

/** Recursively render Markdown into safe DOM nodes (depth-capped to avoid runaway recursion). */
export function renderMarkdownToDom(
  container: HTMLElement,
  source: string,
  onOpenLink: (rawTarget: string) => void,
  depth = 0,
) {
  if (depth > 3) {
    const pre = document.createElement('pre');
    pre.className = 'yd-md-nested-pre';
    pre.textContent = source;
    container.appendChild(pre);
    return;
  }

  const normalized = source.replace(/\r\n/g, '\n');
  const innerFences = parseCodeFences(normalized);
  const lines = splitLinesWithOffsets(normalized);

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const text = line.text;

    // 1. Nested fenced code block
    const fence = innerFences.find((f) => f.openFrom === line.from);
    if (fence) {
      const innerBody = normalized.slice(fence.bodyFrom, fence.bodyTo).replace(/\n$/, '');
      if (isMarkdownCodeBlock(fence.lang, innerBody) && depth < 3) {
        const sub = document.createElement('div');
        sub.className = 'yd-md-nested-subcard';
        const subHdr = document.createElement('div');
        subHdr.className = 'yd-md-nested-subhdr';
        const subLang = document.createElement('span');
        subLang.textContent = (fence.lang || 'markdown').toUpperCase();
        subHdr.appendChild(subLang);
        subHdr.appendChild(createCopyButton(innerBody));
        sub.appendChild(subHdr);
        const subBody = document.createElement('div');
        subBody.className = 'yd-md-nested-body';
        renderMarkdownToDom(subBody, innerBody, onOpenLink, depth + 1);
        sub.appendChild(subBody);
        container.appendChild(sub);
      } else {
        const preWrap = document.createElement('div');
        preWrap.className = 'yd-md-nested-codewrap';
        const bar = document.createElement('div');
        bar.className = 'yd-md-nested-subhdr';
        const langEl = document.createElement('span');
        langEl.textContent = (fence.lang || 'text').toUpperCase();
        bar.appendChild(langEl);
        bar.appendChild(createCopyButton(innerBody));
        const pre = document.createElement('pre');
        pre.className = 'yd-md-nested-pre';
        const code = document.createElement('code');
        code.textContent = innerBody;
        pre.appendChild(code);
        preWrap.appendChild(bar);
        preWrap.appendChild(pre);
        container.appendChild(preWrap);
      }
      while (i < lines.length && lines[i].from < fence.to) i++;
      continue;
    }

    // Skip blank lines
    if (!text.trim()) {
      i++;
      continue;
    }

    // 2. Block math $$...$$
    if (text.trim() === '$$') {
      let j = i + 1;
      while (j < lines.length && lines[j].text.trim() !== '$$') j++;
      if (j < lines.length) {
        const latex = lines
          .slice(i + 1, j)
          .map((l) => l.text)
          .join('\n')
          .trim();
        const mathBox = document.createElement('div');
        mathBox.className = 'yd-md-nested-math';
        try {
          mathBox.innerHTML = katex.renderToString(latex, {
            displayMode: true,
            throwOnError: false,
            strict: false,
            trust: false,
          });
        } catch {
          mathBox.textContent = latex;
        }
        container.appendChild(mathBox);
        i = j + 1;
        continue;
      }
    }

    // 3. Horizontal rule
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(text.trim())) {
      const hr = document.createElement('hr');
      hr.className = 'yd-md-nested-hr';
      container.appendChild(hr);
      i++;
      continue;
    }

    // 4. Headings
    const hm = /^(#{1,6})\s+(.*)$/.exec(text);
    if (hm) {
      const level = Math.min(6, hm[1].length);
      const h = document.createElement(`h${level}`);
      h.className = `yd-md-nested-h yd-md-nested-h${Math.min(4, level)}`;
      appendInlineMarkdown(h, hm[2], onOpenLink);
      container.appendChild(h);
      i++;
      continue;
    }

    // 5. GFM Table
    if (text.includes('|') && i + 1 < lines.length) {
      const headers = splitTableCells(text);
      if (isTableAlignRow(lines[i + 1].text, headers.length)) {
        const tbl = document.createElement('table');
        tbl.className = 'yd-gfm-table yd-md-nested-table';
        const thead = document.createElement('thead');
        const htr = document.createElement('tr');
        for (const hd of headers) {
          const th = document.createElement('th');
          appendInlineMarkdown(th, hd, onOpenLink);
          htr.appendChild(th);
        }
        thead.appendChild(htr);
        tbl.appendChild(thead);

        const tbody = document.createElement('tbody');
        let j = i + 2;
        while (j < lines.length && lines[j].text.trim() && lines[j].text.includes('|')) {
          const cells = splitTableCells(lines[j].text);
          const tr = document.createElement('tr');
          for (let c = 0; c < headers.length; c++) {
            const td = document.createElement('td');
            appendInlineMarkdown(td, cells[c] ?? '', onOpenLink);
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
          j++;
        }
        tbl.appendChild(tbody);
        container.appendChild(tbl);
        i = j;
        continue;
      }
    }

    // 6. Blockquote / Callout
    if (text.trimStart().startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].text.trimStart().startsWith('>')) {
        qLines.push(lines[i].text.replace(/^\s*>\s?/, ''));
        i++;
      }
      const cm =
        /^\[!(note|abstract|summary|info|todo|tip|hint|success|check|question|help|warning|caution|important|failure|danger|error|bug|example|quote)\]\s*(.*)$/i.exec(
          qLines[0] ?? '',
        );
      const box = document.createElement('div');
      if (cm) {
        const kind = cm[1].toLowerCase();
        const family =
          kind === 'info' || kind === 'abstract' || kind === 'summary'
            ? 'info'
            : kind === 'tip' || kind === 'hint' || kind === 'success' || kind === 'check'
              ? 'tip'
              : kind === 'warning' || kind === 'caution' || kind === 'important' || kind === 'question' || kind === 'help'
                ? 'warning'
                : kind === 'danger' || kind === 'failure' || kind === 'error' || kind === 'bug'
                  ? 'danger'
                  : kind === 'example'
                    ? 'example'
                    : kind === 'quote'
                      ? 'quote'
                      : 'note';
        box.className = `yd-md-nested-callout yd-md-callout-${family}`;
        const title = document.createElement('div');
        title.className = `yd-md-nested-callout-title yd-lp-callout-title-${family}`;
        title.textContent = cm[2].trim() || kind.toUpperCase();
        box.appendChild(title);
        if (qLines.length > 1) {
          const inner = document.createElement('div');
          renderMarkdownToDom(inner, qLines.slice(1).join('\n'), onOpenLink, depth + 1);
          box.appendChild(inner);
        }
      } else {
        box.className = 'yd-md-nested-quote';
        renderMarkdownToDom(box, qLines.join('\n'), onOpenLink, depth + 1);
      }
      container.appendChild(box);
      continue;
    }

    // 7. Task / Bullet list
    if (/^\s*[-*+]\s+/.test(text)) {
      const ul = document.createElement('ul');
      ul.className = 'yd-md-nested-list';
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i].text)) {
        const itemText = lines[i].text.replace(/^\s*[-*+]\s+/, '');
        const li = document.createElement('li');
        const task = /^\[([ xX])\]\s+(.*)$/.exec(itemText);
        if (task) {
          li.className = 'yd-md-nested-task';
          const cb = document.createElement('span');
          cb.className = `yd-md-nested-cb${task[1].toLowerCase() === 'x' ? ' checked' : ''}`;
          cb.textContent = task[1].toLowerCase() === 'x' ? '✓' : '';
          li.appendChild(cb);
          const span = document.createElement('span');
          appendInlineMarkdown(span, task[2], onOpenLink);
          li.appendChild(span);
        } else {
          appendInlineMarkdown(li, itemText, onOpenLink);
        }
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }

    // 8. Ordered list
    if (/^\s*\d+\.\s+/.test(text)) {
      const ol = document.createElement('ol');
      ol.className = 'yd-md-nested-ol';
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i].text)) {
        const li = document.createElement('li');
        appendInlineMarkdown(li, lines[i].text.replace(/^\s*\d+\.\s+/, ''), onOpenLink);
        ol.appendChild(li);
        i++;
      }
      container.appendChild(ol);
      continue;
    }

    // 9. Plain paragraph line (preserve single-line breaks cleanly inside prompts)
    const p = document.createElement('p');
    p.className = 'yd-md-nested-p';
    appendInlineMarkdown(p, text, onOpenLink);
    container.appendChild(p);
    i++;
  }
}

export class NestedMarkdownCodeWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly body: string,
    readonly blockFrom: number,
    readonly blockTo: number,
    readonly onOpenLink: (rawTarget: string) => void,
    readonly onEditBlock: (view: EditorView, from: number, to: number) => void,
  ) {
    super();
  }

  eq(other: NestedMarkdownCodeWidget) {
    return (
      other.lang === this.lang &&
      other.body === this.body &&
      other.blockFrom === this.blockFrom
    );
  }

  toDOM(view: EditorView) {
    const card = document.createElement('div');
    card.className = 'yd-rich-card yd-md-code-card';
    card.contentEditable = 'false';

    let mode: 'preview' | 'source' = 'preview';

    const header = document.createElement('div');
    header.className = 'yd-md-code-header';

    const left = document.createElement('div');
    left.className = 'yd-md-code-label-group';
    const langBadge = document.createElement('span');
    langBadge.className = 'yd-code-lang';
    langBadge.textContent = (this.lang || 'text').toUpperCase();
    const nestedPill = document.createElement('span');
    nestedPill.className = 'yd-md-nested-pill';
    nestedPill.textContent = '嵌套渲染';
    left.appendChild(langBadge);
    left.appendChild(nestedPill);

    const right = document.createElement('div');
    right.className = 'yd-md-code-actions';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'yd-code-copy';
    toggleBtn.textContent = '源码';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'yd-code-copy';
    editBtn.textContent = '编辑';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onEditBlock(view, this.blockFrom, this.blockTo);
    });

    right.appendChild(toggleBtn);
    right.appendChild(editBtn);
    right.appendChild(createCopyButton(this.body));

    header.appendChild(left);
    header.appendChild(right);
    card.appendChild(header);

    const previewEl = document.createElement('div');
    previewEl.className = 'yd-md-nested-body';
    renderMarkdownToDom(previewEl, this.body, this.onOpenLink, 0);

    const sourceEl = document.createElement('pre');
    sourceEl.className = 'yd-md-nested-source';
    sourceEl.style.display = 'none';
    const codeEl = document.createElement('code');
    codeEl.textContent = this.body;
    sourceEl.appendChild(codeEl);

    toggleBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      mode = mode === 'preview' ? 'source' : 'preview';
      previewEl.style.display = mode === 'preview' ? '' : 'none';
      sourceEl.style.display = mode === 'source' ? '' : 'none';
      toggleBtn.textContent = mode === 'preview' ? '源码' : '预览';
    });

    card.appendChild(previewEl);
    card.appendChild(sourceEl);
    return card;
  }

  ignoreEvent() {
    return true;
  }
}
