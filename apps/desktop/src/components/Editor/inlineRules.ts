/**
 * Pure, DOM-free inline Markdown span matcher shared by livePreview.ts and unit tests.
 * Keeps bold/bold-italic from clobbering inner ==highlight==, [[wikilink]], and `code`,
 * and keeps ~~strikethrough~~ from clobbering inner ~sub~ matches.
 */

export type InlineSpan =
  | { kind: 'code'; from: number; to: number }
  | { kind: 'md_image'; from: number; to: number; alt: string; url: string }
  | { kind: 'math'; from: number; to: number; tex: string }
  | { kind: 'link'; from: number; to: number; label: string; url: string }
  | { kind: 'safe_tag'; from: number; to: number; tag: 'kbd' | 'mark'; content: string }
  | { kind: 'bold_italic'; from: number; to: number }
  | { kind: 'bold'; from: number; to: number }
  | { kind: 'italic'; from: number; to: number }
  | { kind: 'highlight'; from: number; to: number }
  | { kind: 'strike'; from: number; to: number }
  | { kind: 'sub'; from: number; to: number }
  | { kind: 'sup'; from: number; to: number }
  | { kind: 'footnote_ref'; from: number; to: number }
  | { kind: 'wikilink'; from: number; to: number; raw: string }
  | { kind: 'tag'; from: number; to: number }
  | { kind: 'anchor'; from: number; to: number };

export interface LineInlineResult {
  spans: InlineSpan[];
  isFootnoteDef: boolean;
}

export function collectInlineSpans(text: string, lineFrom: number): LineInlineResult {
  const spans: InlineSpan[] = [];
  const inlineCodeSpans: Array<[number, number]> = [];
  const noItalicSpans: Array<[number, number]> = [];
  const strikeSpans: Array<[number, number]> = [];

  const inInlineCode = (abs: number) => inlineCodeSpans.some(([a, b]) => abs >= a && abs < b);
  const inNoItalic = (abs: number) => noItalicSpans.some(([a, b]) => abs >= a && abs < b);
  const overlapsStrike = (s: number, e: number) =>
    strikeSpans.some(([a, b]) => Math.max(s, a) < Math.min(e, b));

  // Inline code `...`
  const codeRe = /`([^`\n]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = codeRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    inlineCodeSpans.push([s, e]);
    spans.push({ kind: 'code', from: s, to: e });
  }

  // Standard Markdown images ![alt](url)
  const mdImgRe = /!\[([^\]]*)\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g;
  while ((m = mdImgRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    const url = m[2].startsWith('<') && m[2].endsWith('>') ? m[2].slice(1, -1).trim() : m[2].trim();
    inlineCodeSpans.push([s, e]);
    spans.push({ kind: 'md_image', from: s, to: e, alt: m[1], url });
  }

  const isFootnoteDef = /^\[\^([^\]]+)\]:\s*/.test(text);

  // Inline Math $...$ (avoids currency like "$100")
  const inlineMathRe = /(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g;
  while ((m = inlineMathRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    if (/^\d+(?:[.,]\d+)?$/.test(m[1].trim())) continue;
    inlineCodeSpans.push([s, e]);
    spans.push({ kind: 'math', from: s, to: e, tex: m[1] });
  }

  // Standard Markdown links [label](url)
  const linkRe = /(?<!!)\[([^\]\n]+)\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g;
  while ((m = linkRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    const url = m[2].startsWith('<') && m[2].endsWith('>') ? m[2].slice(1, -1).trim() : m[2].trim();
    const lower = url.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:')) {
      continue;
    }
    inlineCodeSpans.push([s, e]);
    spans.push({ kind: 'link', from: s, to: e, label: m[1], url });
  }

  // Safe inline <kbd> and <mark> HTML tags
  const safeTagRe = /<(kbd|mark)>([^<\n]+)<\/\1>/gi;
  while ((m = safeTagRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    inlineCodeSpans.push([s, e]);
    spans.push({
      kind: 'safe_tag',
      from: s,
      to: e,
      tag: m[1].toLowerCase() as 'kbd' | 'mark',
      content: m[2],
    });
  }

  // Bold+Italic ***...***
  const biRe = /\*\*\*([^*\n]+)\*\*\*/g;
  while ((m = biRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    noItalicSpans.push([s, e]);
    spans.push({ kind: 'bold_italic', from: s, to: e });
  }

  // Bold **...** (keeps inner ==highlight==, [[wikilink]], `code`, [link](url) parsable)
  const boldRe = /\*\*([^*\n]+)\*\*/g;
  while ((m = boldRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s) || inNoItalic(s)) continue;
    noItalicSpans.push([s, e]);
    spans.push({ kind: 'bold', from: s, to: e });
  }

  // Italic *...* or _..._
  const italicRe = /(?<![*\w])(\*([^*\s][^*\n]*?)\*|_([^_\s][^_\n]*?)_)(?![*\w])/g;
  while ((m = italicRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s) || inNoItalic(s)) continue;
    spans.push({ kind: 'italic', from: s, to: e });
  }

  // Highlight ==...==
  const hlRe = /==([^=\n]+)==/g;
  while ((m = hlRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    spans.push({ kind: 'highlight', from: s, to: e });
  }

  // Strikethrough ~~...~~ (allows single `~` inside, e.g. `~~a~b~c~~`)
  const strikeRe = /~~((?:(?!~~)[^\n])+)~~/g;
  while ((m = strikeRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    strikeSpans.push([s, e]);
    spans.push({ kind: 'strike', from: s, to: e });
  }

  // Subscript ~...~ (skip inside ~~strikethrough~~)
  const subRe = /(?<!~)~([^~\s][^~\n]*)~(?!~)/g;
  while ((m = subRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s) || overlapsStrike(s, e)) continue;
    spans.push({ kind: 'sub', from: s, to: e });
  }

  // Superscript ^...^
  const supRe = /(?<!\^)\^([^\^\s][^\^\n]*)\^(?!\^)/g;
  while ((m = supRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    spans.push({ kind: 'sup', from: s, to: e });
  }

  // Footnote ref [^id]
  const fnRefRe = /\[\^([^\]\n]+)\](?!:)/g;
  while ((m = fnRefRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    spans.push({ kind: 'footnote_ref', from: s, to: e });
  }

  // Wikilinks [[...]]
  const wlRe = /(?<!!)\[\[([^\]\n]+)\]\]/g;
  while ((m = wlRe.exec(text)) !== null) {
    const s = lineFrom + m.index;
    const e = s + m[0].length;
    if (inInlineCode(s)) continue;
    spans.push({ kind: 'wikilink', from: s, to: e, raw: m[1] });
  }

  // Inline #tags
  const tagRe = /(^|[\s(\[{,;，；])(#[^\s#()[\]{},;，；`]+)/g;
  while ((m = tagRe.exec(text)) !== null) {
    const hashStart = lineFrom + m.index + m[1].length;
    const hashEnd = hashStart + m[2].length;
    if (inInlineCode(hashStart) || /^#\d+$/.test(m[2])) continue;
    if (hashStart === lineFrom) continue;
    spans.push({ kind: 'tag', from: hashStart, to: hashEnd });
  }

  // Trailing ^block-id anchor
  const am = /\s+(\^[a-zA-Z0-9_-]+)\s*$/.exec(text);
  if (am) {
    const anchorStart = lineFrom + am.index + (am[0].length - am[0].trimStart().length);
    const anchorEnd = anchorStart + am[1].length;
    if (!inInlineCode(anchorStart)) {
      spans.push({ kind: 'anchor', from: anchorStart, to: anchorEnd });
    }
  }

  return { spans, isFootnoteDef };
}
