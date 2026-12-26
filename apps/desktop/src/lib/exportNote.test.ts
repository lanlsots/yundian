import { describe, expect, it } from 'vitest';
import { buildNoteExportHtml, compareSemver, sanitizeFileStem } from './exportNote';

describe('exportNote', () => {
  it('renders markdown safely and strips XSS / javascript URLs', () => {
    const md = [
      '---',
      'title: Secret',
      '---',
      '',
      '# Title <script>alert(1)</script>',
      '',
      'Click [bad](javascript:alert(1)) or [ok](https://example.com) and [[Target|Alias]].',
      '',
      '- [x] Done',
      '- [ ] Todo',
      '',
      '> [!tip] Note',
      '> Body line',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
    ].join('\n');

    const html = buildNoteExportHtml('Test <Doc>', md);
    expect(html).toContain('<title>Test &lt;Doc&gt;</title>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('<span class="wikilink">Alias</span>');
    expect(html).toContain('checked');
    expect(html).toContain('class="callout callout-tip"');
    expect(html).toContain('<table><thead><tr><th>A</th><th>B</th></tr></thead>');
    expect(html).not.toContain('title: Secret');
  });

  it('compares semver versions and sanitizes file stems', () => {
    expect(compareSemver('0.2.0', 'v0.2.1')).toBeGreaterThan(0);
    expect(compareSemver('0.2.0', 'v0.2.0')).toBe(0);
    expect(compareSemver('0.3.0', 'v0.2.9')).toBeLessThan(0);
    expect(compareSemver('0.2.0', 'v1.0.0-beta.1')).toBeGreaterThan(0);
    expect(sanitizeFileStem('a/b:c*d?')).toBe('a_b_c_d_');
    expect(sanitizeFileStem('   ')).toBe('yundian-note');
  });
});
