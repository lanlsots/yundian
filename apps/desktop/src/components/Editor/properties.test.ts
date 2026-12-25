import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { isSafeExternalUrl } from '../../lib/types';
import {
  buildBlockInsertSpec,
  buildInlineWrapSpec,
  buildLinePrefixSpec,
  type InlineWrapKind,
} from './editorCommands';
import { decodeDisplayEntities } from './frontmatterCard';
import {
  clampWidthsAfterDrag,
  moveBlockIntoColumn,
  parseCodeFences,
  reorderBlockText,
  splitTopLevelBlocks,
} from './markdownBlocks';
import { isMarkdownCodeBlock } from './nestedMarkdown';

function createRng(seed: number) {
  let x = seed >>> 0;
  return {
    next() {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return (x >>> 0) / 0x100000000;
    },
    int(maxExcl: number) {
      return Math.floor(this.next() * maxExcl);
    },
    bool() {
      return this.next() < 0.5;
    },
  };
}

describe('property-based regression tests for historical bugs & invariants', () => {
  it('P1: reorderBlockText conserves exact block multiset, frontmatter, and EOL across 300 random docs', () => {
    const rng = createRng(0x12345678);
    for (let t = 0; t < 300; t++) {
      const eol = rng.bool() ? '\r\n' : '\n';
      const n = 2 + rng.int(5);
      const fm = `---${eol}title: keep${eol}---${eol}${eol}`;
      const blocks = Array.from({ length: n }, (_, i) => `块_${i}_${rng.int(999)}`);
      const sep = rng.bool() ? `${eol}${eol}` : eol;
      const src = `${fm}${blocks.join(sep)}${eol}`;
      const from = rng.int(n);
      const to = rng.int(n);
      if (from === to) continue;

      const moved = reorderBlockText(src, from, to);
      expect(moved).not.toBeNull();
      expect(moved!.startsWith(fm)).toBe(true);

      const before = splitTopLevelBlocks(src)
        .map((b) => src.slice(b.from, b.to))
        .sort();
      const after = splitTopLevelBlocks(moved!)
        .map((b) => moved!.slice(b.from, b.to))
        .sort();
      expect(after).toEqual(before);
    }
  });

  it('P2: moveBlockIntoColumn never drops moved block text and clampWidthsAfterDrag preserves sum=100', () => {
    const rng = createRng(0x87654321);
    for (let t = 0; t < 200; t++) {
      const token = `独一无二块_${t}_${rng.int(9999)}`;
      const src = `${token}\n\n:::columns [50, 50]\n:::column\n左\n:::\n:::column\n右\n:::\n:::\n`;
      const targetCol = rng.int(2);
      const moved = moveBlockIntoColumn(src, 0, 0, targetCol);
      expect(moved).not.toBeNull();
      expect(moved!).toContain(token);

      const colCount = 2 + rng.int(3);
      const base = Math.floor(100 / colCount);
      const ws = Array.from({ length: colCount }, (_, i) =>
        i === colCount - 1 ? 100 - base * (colCount - 1) : base,
      );
      const clamped = clampWidthsAfterDrag(ws, rng.int(colCount - 1), rng.int(120) - 60);
      expect(clamped.reduce((a, b) => a + b, 0)).toBe(100);
      expect(clamped.every((w) => w >= 10)).toBe(true);
    }
  });

  it('P3: auto-tagged 3-backtick closing fences stay disjoint and never swallow headings', () => {
    const rng = createRng(0xabcdef01);
    const openers = ['bash', 'python', 'dataview', 'yaml'];
    const closers = ['markdown', 'text', 'sql', 'bash'];
    for (let t = 0; t < 250; t++) {
      const count = 1 + rng.int(5);
      let doc = '';
      for (let i = 0; i < count; i++) {
        doc += `### 标题${i}\n\`\`\`${openers[rng.int(openers.length)]}\ncmd_${i}\n\`\`\`${closers[rng.int(closers.length)]}\n`;
      }
      const fences = parseCodeFences(doc);
      expect(fences).toHaveLength(count);
      for (let i = 0; i < fences.length; i++) {
        expect(fences[i].from).toBeLessThanOrEqual(fences[i].to);
        expect(fences[i].to).toBeLessThanOrEqual(doc.length);
        if (i > 0) expect(fences[i].from).toBeGreaterThanOrEqual(fences[i - 1].to);
        const hPos = doc.indexOf(`### 标题${i}`);
        expect(fences.some((f) => hPos >= f.from && hPos < f.to)).toBe(false);
      }
    }
  });

  it('P4: inline wrap/unwrap is an involution across all 6 formats and never orphans bare markers', () => {
    const kinds: InlineWrapKind[] = ['bold', 'italic', 'strike', 'highlight', 'code', 'inlineMath'];
    const rng = createRng(0x2468ace0);
    const words = ['云点', 'hello', 'Notes', '知识图谱', 'alpha beta', 'x+1'];
    for (let t = 0; t < 300; t++) {
      const kind = kinds[rng.int(kinds.length)];
      const word = words[rng.int(words.length)];
      const s0 = EditorState.create({
        doc: word,
        selection: EditorSelection.range(0, word.length),
      });
      const s1 = s0.update(buildInlineWrapSpec(s0, kind, 'zh-CN')).state;
      const s2 = s1.update(buildInlineWrapSpec(s1, kind, 'zh-CN')).state;
      expect(s2.doc.toString()).toBe(word);

      // Heading toggle involution
      const hKind = (['h1', 'h2', 'h3'] as const)[rng.int(3)];
      const hs0 = EditorState.create({ doc: word, selection: EditorSelection.cursor(word.length) });
      const hs1 = hs0.update(buildLinePrefixSpec(hs0, hKind)).state;
      const hs2 = hs1.update(buildLinePrefixSpec(hs1, hKind)).state;
      expect(hs2.doc.toString()).toBe(word);
    }

    // Bare list markers replaced cleanly on block insert
    for (const marker of ['- ', '* ', '1. ', '- [ ] ', '- [x] ']) {
      const s = EditorState.create({ doc: marker, selection: EditorSelection.cursor(marker.length) });
      const next = s.update(buildBlockInsertSpec(s, 'table', 'zh-CN')).state.doc.toString();
      expect(next.startsWith('|')).toBe(true);
    }
  });

  it('P5: unsafe URL schemes rejected, entities decoded safely, and real code never hijacked as Markdown', () => {
    const evilPayloads = [
      'javascript:alert(1)',
      'JAVASCRIPT:window.__XSS__=1',
      '  JaVaScRiPt:void(0)',
      'vbscript:msgbox(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      '\tjavascript:alert(1)',
    ];
    for (const p of evilPayloads) {
      expect(isSafeExternalUrl(p)).toBe(false);
    }
    expect(isSafeExternalUrl('https://mp.weixin.qq.com/s/abc')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(true);

    expect(decodeDisplayEntities('\\x26quot;A &amp; B&#39;')).toBe('"A & B\'');
    expect(decodeDisplayEntities('&lt;tag&gt;')).toBe('<tag>');

    expect(isMarkdownCodeBlock('typescript', 'const a = 1;\nfunction foo() { return a; }\n# c')).toBe(false);
    expect(isMarkdownCodeBlock('text', 'const a = 1;\nimport x from "y";\n1. no')).toBe(false);
    expect(isMarkdownCodeBlock('text', 'ERROR 500 timeout\nretry 1')).toBe(false);
  });
});
