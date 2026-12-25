import { describe, expect, it } from 'vitest';
import type { TreeNode } from '../lib/types';
import {
  buildDailyNotePath,
  formatBytes,
  listTemplateFiles,
  normalizeFolderPref,
  renderTemplateVariables,
} from './templates';

describe('daily notes & templates helpers', () => {
  it('normalizes folder prefs safely and builds daily note paths', () => {
    expect(normalizeFolderPref(' Daily\\Notes/ ', 'Daily')).toBe('Daily/Notes');
    expect(normalizeFolderPref('../evil', 'Daily')).toBe('Daily');
    expect(buildDailyNotePath('Journal', '2026-12-25')).toBe('Journal/2026-12-25.md');
  });

  it('replaces {{date}}, {{time}}, and {{title}} template variables', () => {
    const out = renderTemplateVariables('# {{title}} ({{DATE}} {{ time }})\n', {
      title: '周会纪要',
      date: '2026-12-25',
      time: '16:45',
    });
    expect(out).toBe('# 周会纪要 (2026-12-25 16:45)\n');
  });

  it('lists markdown templates strictly inside configured folder', () => {
    const tree: TreeNode[] = [
      {
        name: 'Templates',
        rel_path: 'Templates',
        kind: 'folder',
        children: [
          { name: '周报.md', rel_path: 'Templates/周报.md', kind: 'note', children: [] },
          { name: 'daily.md', rel_path: 'Templates/daily.md', kind: 'note', children: [] },
          { name: '_db.ydbase.yaml', rel_path: 'Templates/_db.ydbase.yaml', kind: 'database', children: [] },
        ],
      },
      { name: '其他.md', rel_path: '其他.md', kind: 'note', children: [] },
    ];
    expect(listTemplateFiles(tree, 'Templates')).toEqual([
      { name: '周报', rel_path: 'Templates/周报.md' },
      { name: 'daily', rel_path: 'Templates/daily.md' },
    ]);
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
  });
});
