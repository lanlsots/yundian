import { describe, expect, it } from 'vitest';
import { collectInlineSpans } from './inlineRules';

describe('inlineRules pure span matcher', () => {
  it('parses highlight, wikilink, and code nested inside bold without clobbering', () => {
    const line = '**加粗 ==高亮== [[NoteA|别名]] `fn()`**';
    const { spans } = collectInlineSpans(line, 100);
    const kinds = spans.map((s) => s.kind);
    expect(kinds).toContain('bold');
    expect(kinds).toContain('highlight');
    expect(kinds).toContain('wikilink');
    expect(kinds).toContain('code');
    const wl = spans.find((s) => s.kind === 'wikilink');
    expect(wl && wl.kind === 'wikilink' ? wl.raw : null).toBe('NoteA|别名');
  });

  it('prevents strikethrough from overlapping subscript matches', () => {
    const line = '~~a~b~c~~ and H~2~O and x^2^';
    const { spans } = collectInlineSpans(line, 0);
    expect(spans.filter((s) => s.kind === 'strike')).toHaveLength(1);
    const subs = spans.filter((s) => s.kind === 'sub').map((s) => line.slice(s.from, s.to));
    expect(subs).toEqual(['~2~']);
    const sups = spans.filter((s) => s.kind === 'sup').map((s) => line.slice(s.from, s.to));
    expect(sups).toEqual(['^2^']);
  });

  it('protects inline code from outer formatting and rejects unsafe link schemes', () => {
    const line = '`==not_hl== [[not_link]]` [bad](javascript:alert(1)) [ok](https://example.com)';
    const { spans } = collectInlineSpans(line, 0);
    expect(spans.filter((s) => s.kind === 'highlight')).toHaveLength(0);
    expect(spans.filter((s) => s.kind === 'wikilink')).toHaveLength(0);
    const links = spans.filter((s) => s.kind === 'link');
    expect(links).toHaveLength(1);
    expect(links[0].kind === 'link' ? links[0].url : '').toBe('https://example.com');
  });

  it('skips numeric currency while matching inline math, tags, footnotes, and anchors', () => {
    const line = 'Price $100 and $200 vs $x^2+1$ #arch/rust [^1] ^blk-9';
    const { spans, isFootnoteDef } = collectInlineSpans(line, 0);
    expect(isFootnoteDef).toBe(false);
    const maths = spans.filter((s) => s.kind === 'math');
    expect(maths).toHaveLength(1);
    expect(maths[0].kind === 'math' ? maths[0].tex : '').toBe('x^2+1');
    expect(spans.some((s) => s.kind === 'tag')).toBe(true);
    expect(spans.some((s) => s.kind === 'footnote_ref')).toBe(true);
    expect(spans.some((s) => s.kind === 'anchor')).toBe(true);
  });

  it('detects footnote definition lines and preserves safe kbd/mark tags', () => {
    const { spans, isFootnoteDef } = collectInlineSpans('[^1]: Press <kbd>Ctrl+K</kbd> to <mark>search</mark>', 0);
    expect(isFootnoteDef).toBe(true);
    expect(spans.filter((s) => s.kind === 'safe_tag')).toHaveLength(2);
  });
});
