export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed;
  return null;
}

function renderInline(md: string): string {
  let out = escapeHtml(md);
  // Inline code first using placeholder tokens so inner chars aren't formatted.
  const codes: string[] = [];
  out = out.replace(/`([^`\n]+)`/g, (_, code: string) => {
    const idx = codes.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, url: string) => {
    const safe = sanitizeUrl(url.replace(/&amp;/g, '&'));
    return safe ? `<img src="${escapeHtml(safe)}" alt="${alt}" />` : `<span>[${alt}]</span>`;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) => {
    const safe = sanitizeUrl(url.replace(/&amp;/g, '&'));
    return safe
      ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`
      : label;
  });
  out = out.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => {
    return `<span class="wikilink">${alias || target}</span>`;
  });
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  out = out.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, i: string) => codes[Number(i)] ?? '');
  return out;
}

function stripFrontmatter(md: string): string {
  const normalized = md.replace(/^\uFEFF/, '');
  if (!normalized.startsWith('---\n') && !normalized.startsWith('---\r\n')) {
    return normalized;
  }
  const lines = normalized.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---' || lines[i] === '...') {
      return lines.slice(i + 1).join('\n');
    }
  }
  return normalized;
}

/** Converts Markdown into a self-contained, XSS-safe printable HTML document. */
export function buildNoteExportHtml(title: string, markdown: string): string {
  const bodyMd = stripFrontmatter(markdown);
  const lines = bodyMd.split(/\r?\n/);
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(/^(`{3,}|~{3,})(.*)$/);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2].trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(marker)) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        `<pre><code class="lang-${escapeHtml(lang)}">${escapeHtml(buf.join('\n'))}</code></pre>`,
      );
      continue;
    }

    if (/^(\*{3,}|-{3,}|_{3,})$/.test(line.trim())) {
      blocks.push('<hr />');
      i++;
      continue;
    }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const lvl = h[1].length;
      blocks.push(`<h${lvl}>${renderInline(h[2])}</h${lvl}>`);
      i++;
      continue;
    }

    if (line.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      const callout = qLines[0]?.match(/^\[!([a-zA-Z]+)\]\s*(.*)$/);
      if (callout) {
        const rest = qLines.slice(1).map(renderInline).join('<br />');
        const cTitle = callout[2] ? renderInline(callout[2]) : escapeHtml(callout[1].toUpperCase());
        blocks.push(
          `<aside class="callout callout-${escapeHtml(callout[1].toLowerCase())}"><strong>${cTitle}</strong>${rest ? `<div>${rest}</div>` : ''}</aside>`,
        );
      } else {
        blocks.push(`<blockquote>${qLines.map(renderInline).join('<br />')}</blockquote>`);
      }
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const splitRow = (r: string) =>
        r
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => renderInline(c.trim()));
      const headers = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      const ths = headers.map((c) => `<th>${c}</th>`).join('');
      const trs = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
      blocks.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
      continue;
    }

    // Unordered / task list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const raw = lines[i].replace(/^\s*[-*+]\s+/, '');
        const task = raw.match(/^\[([ xX])\]\s+(.*)$/);
        if (task) {
          const checked = task[1].toLowerCase() === 'x';
          items.push(
            `<li class="task"><input type="checkbox" disabled${checked ? ' checked' : ''} /> ${renderInline(task[2])}</li>`,
          );
        } else {
          items.push(`<li>${renderInline(raw)}</li>`);
        }
        i++;
      }
      blocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
        i++;
      }
      blocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Ignore container fence markers cleanly when exporting columns.
    if (/^:::\s*(columns|column)?/.test(line.trim())) {
      i++;
      continue;
    }

    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|>|`{3,}|~{3,}|[-*+]\s+|\d+\.\s+|:::)/.test(lines[i])
    ) {
      pLines.push(renderInline(lines[i]));
      i++;
    }
    blocks.push(`<p>${pLines.join('<br />')}</p>`);
  }

  const safeTitle = escapeHtml(title || 'Yundian Note');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  body { font-family: "Inter", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif; color: #18181c; background: #ffffff; max-width: 760px; margin: 0 auto; padding: 48px 28px; line-height: 1.72; font-size: 15px; }
  h1, h2, h3, h4 { line-height: 1.3; margin: 1.4em 0 0.55em; font-weight: 700; }
  h1 { font-size: 1.9em; border-bottom: 1px solid #e5e5eb; padding-bottom: 0.3em; }
  p, ul, ol, blockquote, pre, table, .callout { margin: 0.85em 0; }
  code { font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace; background: #f4f4f6; padding: 0.12em 0.38em; border-radius: 4px; font-size: 0.9em; }
  pre { background: #f4f4f6; padding: 14px 16px; border-radius: 8px; overflow-x: auto; border: 1px solid #e5e5eb; }
  pre code { background: none; padding: 0; }
  blockquote { border-left: 3px solid #4f6ef7; margin-left: 0; padding: 2px 14px; color: #4c4c57; }
  .callout { border: 1px solid #d0d0da; border-left: 4px solid #4f6ef7; border-radius: 8px; padding: 10px 14px; background: #f8f9fd; }
  .wikilink { color: #4f6ef7; border-bottom: 1px dashed #4f6ef7; }
  mark { background: #fef08a; padding: 0 3px; border-radius: 3px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #d0d0da; padding: 7px 10px; text-align: left; }
  th { background: #f4f4f6; font-weight: 600; }
  ul li.task { list-style: none; margin-left: -1.3em; }
  img { max-width: 100%; border-radius: 6px; }
  hr { border: none; border-top: 1px solid #e5e5eb; margin: 1.6em 0; }
  @media print { body { max-width: none; padding: 0; } }
</style>
</head>
<body>
${blocks.join('\n')}
</body>
</html>
`;
}

/** Compare semver tags like `v0.2.0` vs `0.2.1`. Returns >0 if `latest` is newer than `current`. */
export function compareSemver(current: string, latest: string): number {
  const parse = (s: string) =>
    s
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function sanitizeFileStem(title: string): string {
  const cleaned = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return cleaned || 'yundian-note';
}
