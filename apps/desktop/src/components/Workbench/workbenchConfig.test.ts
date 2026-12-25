import { describe, expect, it } from 'vitest';
import { FILE_ICON_SETS, isValidFileIconSet } from '../Sidebar/fileIconSets';
import {
  DEFAULT_WORKBENCH_LAYOUT,
  addWorkbenchWidget,
  computeFolderStats,
  computeHealthScore,
  moveWorkbenchWidget,
  removeWorkbenchWidget,
  sanitizeWorkbenchLayout,
  toggleWorkbenchWidgetSpan,
} from './workbenchConfig';

describe('workbenchConfig & fileIconSets', () => {
  it('provides exactly 5 unique icon sets and validates IDs', () => {
    expect(FILE_ICON_SETS).toHaveLength(5);
    expect(new Set(FILE_ICON_SETS.map((s) => s.id)).size).toBe(5);
    expect(isValidFileIconSet('duotone')).toBe(true);
    expect(isValidFileIconSet('unknown')).toBe(false);
  });

  it('sanitizes corrupted or duplicate layout entries safely', () => {
    expect(sanitizeWorkbenchLayout(null)).toEqual(DEFAULT_WORKBENCH_LAYOUT);
    expect(
      sanitizeWorkbenchLayout([
        { id: 'stats', span: 'half' },
        { id: 'stats', span: 'full' },
        { id: 'bogus', span: 'full' },
        { id: 'health', span: 'weird' },
      ]),
    ).toEqual([
      { id: 'stats', span: 'half' },
      { id: 'health', span: 'half' },
    ]);
  });

  it('reorders, resizes, hides, and re-adds widgets cleanly', () => {
    const moved = moveWorkbenchWidget(DEFAULT_WORKBENCH_LAYOUT, 'health', 'stats');
    expect(moved[0].id).toBe('health');
    expect(moved).toHaveLength(DEFAULT_WORKBENCH_LAYOUT.length);

    const resized = toggleWorkbenchWidgetSpan(moved, 'health');
    expect(resized.find((w) => w.id === 'health')?.span).toBe('full');

    const removed = removeWorkbenchWidget(resized, 'databases');
    expect(removed.some((w) => w.id === 'databases')).toBe(false);

    const added = addWorkbenchWidget(removed, 'databases');
    expect(added.some((w) => w.id === 'databases')).toBe(true);
    expect(addWorkbenchWidget(added, 'databases')).toHaveLength(added.length);
  });

  it('computes folder counts and bounded health score', () => {
    const stats = computeFolderStats([
      {
        name: 'A',
        rel_path: 'A',
        kind: 'folder',
        children: [
          { name: '1.md', rel_path: 'A/1.md', kind: 'note', children: [] },
          {
            name: 'Sub',
            rel_path: 'A/Sub',
            kind: 'folder',
            children: [{ name: '2.md', rel_path: 'A/Sub/2.md', kind: 'note', children: [] }],
          },
        ],
      },
      { name: 'root.md', rel_path: 'root.md', kind: 'note', children: [] },
    ]);
    expect(stats).toEqual([
      { name: 'A', relPath: 'A', count: 2 },
      { name: '根目录', relPath: '', count: 1 },
    ]);
    expect(computeHealthScore(0, 0, 0, 0)).toBe(100);
    expect(computeHealthScore(100, 0, 0, 0)).toBe(100);
    expect(computeHealthScore(10, 10, 10, 50)).toBe(0);
  });
});
