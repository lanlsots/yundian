const RESERVED_WIN_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'chksm', 'mpshare', 'scene', 'srcid', 'sharer_sharetime', 'sharer_shareid',
  'from', 'isappinstalled', 'clicktime', 'enterid', 'ascene', 'devicetype',
  'version', 'lang', 'exportkey', 'pass_ticket', 'wx_header', 'fbclid', 'gclid',
  'spm', 'vd_source', 'share_source', 'share_plat',
]);

/** Safely decodes HTML entities (fixes broken `\x26quot;` / `&amp;` metadata strings). */
export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  let out = input
    // Recover literal \x26quot;-style escaped sequences seen in older clippers.
    .replace(/\\x26([a-zA-Z0-9#]+);/g, '&$1;');
  const named: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&apos;': "'",
    '&#39;': "'",
    '&nbsp;': ' ',
    '&mdash;': '—',
    '&ndash;': '–',
    '&hellip;': '…',
    '&ldquo;': '“',
    '&rdquo;': '”',
    '&lsquo;': '‘',
    '&rsquo;': '’',
  };
  for (let pass = 0; pass < 2; pass++) {
    const next = out
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      })
      .replace(/&[a-zA-Z]+;/g, (m) => named[m.toLowerCase()] ?? m);
    if (next === out) break;
    out = next;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function stripTrackingParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export function sanitizeFileName(rawTitle: string, datePrefix = false, dateStr = todayDateKey()): string {
  let clean = decodeHtmlEntities(rawTitle)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!clean) clean = 'Web Clip';
  if (RESERVED_WIN_NAMES.has(clean.toUpperCase())) {
    clean = `${clean}-note`;
  }
  if (clean.length > 80) {
    clean = clean.slice(0, 80).trim();
  }
  return datePrefix ? `${dateStr}-${clean}` : clean;
}

export function slugifyAssetPrefix(rawTitle: string): string {
  const ascii = decodeHtmlEntities(rawTitle)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  if (ascii.length >= 2) return ascii;
  return `clip-${Date.now().toString(36).slice(-6)}`;
}

export function todayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function inferImageExtFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const wxFmt = u.searchParams.get('wx_fmt')?.toLowerCase();
    if (wxFmt && /^(png|jpe?g|gif|webp)$/.test(wxFmt)) {
      return wxFmt === 'jpeg' ? 'jpg' : wxFmt;
    }
    const tp = u.searchParams.get('tp')?.toLowerCase();
    if (tp && /^(png|jpe?g|gif|webp)$/.test(tp)) {
      return tp === 'jpeg' ? 'jpg' : tp;
    }
    const m = /\.(png|jpe?g|gif|webp)(?:$|\?)/i.exec(u.pathname);
    if (m) return m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  } catch {
    // Ignore malformed URLs.
  }
  return 'png';
}

export function inferImageExtFromMime(mime: string, fallback = 'png'): string {
  const lower = mime.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('png')) return 'png';
  return fallback;
}

export function isLikelyHttpUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return trimmed.startsWith('https://') || trimmed.startsWith('http://');
}

export function normalizeFolderPath(folder: string): string {
  return folder
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/');
}

export function countWordsAndCjk(text: string): number {
  const cjk = (text.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  const latin = (text.replace(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ').match(/[A-Za-z0-9_]+/g) ?? []).length;
  return cjk + latin;
}

export function formatYamlScalar(value: string): string {
  return JSON.stringify(decodeHtmlEntities(value));
}

export function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，\s]+/)) {
    const clean = part.trim().replace(/^#+/, '');
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

export function resolveAbsoluteUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}
