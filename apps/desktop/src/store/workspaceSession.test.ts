import { describe, expect, it } from 'vitest';
import {
  computeMovedRelPath,
  emptyNavHistory,
  isPathUnderFolder,
  pruneNavHistory,
  pushNavHistory,
  remapPathForFolderRename,
  remapStateForFolderRename,
  removeStateUnderFolder,
  replaceNavHistoryId,
  sanitizeWorkspaceSession,
  stepNavHistory,
} from './workspaceSession';

describe('workspaceSession & navHistory', () => {
  it('sanitizes valid and corrupted workspace sessions cleanly', () => {
    expect(sanitizeWorkspaceSession(null)).toBeNull();
    expect(sanitizeWorkspaceSession('bad')).toBeNull();

    const s = sanitizeWorkspaceSession({
      tabs: [
        { id: 'note:a.md', kind: 'note', rel_path: 'a.md', title: 'A' },
        { id: 'note:a.md', kind: 'note', rel_path: 'a.md', title: 'Dup' },
        { id: 'bad', kind: 'unknown', rel_path: 'x', title: 'X' },
        { id: 'graph:global', kind: 'graph', rel_path: '__graph__', title: 'Graph' },
      ],
      activeTabId: 'note:missing.md',
      secondaryTabId: 'note:a.md',
      expandedFolders: ['Projects', '', 123, 'Projects'],
      sidebarOpen: false,
      inspectorOpen: true,
    });
    expect(s).not.toBeNull();
    expect(s!.tabs.map((t) => t.id)).toEqual(['note:a.md', 'graph:global']);
    expect(s!.activeTabId).toBe('note:a.md');
    // Secondary tab matching activeTabId is cleared automatically.
    expect(s!.secondaryTabId).toBeNull();
    expect(s!.expandedFolders).toEqual(['Projects']);
    expect(s!.sidebarOpen).toBe(false);
  });

  it('tracks back/forward navigation, truncates forward tail, and prunes closed tabs', () => {
    let h = emptyNavHistory();
    h = pushNavHistory(h, 'note:a.md');
    h = pushNavHistory(h, 'note:a.md'); // duplicate ignored
    h = pushNavHistory(h, 'note:b.md');
    h = pushNavHistory(h, 'note:c.md');
    expect(h).toEqual({ stack: ['note:a.md', 'note:b.md', 'note:c.md'], index: 2 });

    const back1 = stepNavHistory(h, -1);
    expect(back1.tabId).toBe('note:b.md');
    const back2 = stepNavHistory(back1.next, -1);
    expect(back2.tabId).toBe('note:a.md');
    expect(stepNavHistory(back2.next, -1).tabId).toBeNull();

    // Branching from A drops B and C.
    const branched = pushNavHistory(back2.next, 'graph:global');
    expect(branched).toEqual({ stack: ['note:a.md', 'graph:global'], index: 1 });

    // Rename & prune.
    const renamed = replaceNavHistoryId(branched, 'note:a.md', 'note:dir/a.md');
    expect(renamed.stack).toEqual(['note:dir/a.md', 'graph:global']);
    const pruned = pruneNavHistory(renamed, new Set(['graph:global']));
    expect(pruned).toEqual({ stack: ['graph:global'], index: 0 });
  });

  it('computes safe folder drop target paths and rejects no-op moves', () => {
    expect(computeMovedRelPath('a.md', 'Projects')).toBe('Projects/a.md');
    expect(computeMovedRelPath('Projects/a.md', '')).toBe('a.md');
    expect(computeMovedRelPath('Projects/a.md', 'Reading')).toBe('Reading/a.md');
    expect(computeMovedRelPath('Projects/a.md', 'Projects')).toBeNull();
    expect(computeMovedRelPath('a.md', '')).toBeNull();
    expect(computeMovedRelPath('Projects', 'Projects/Sub')).toBeNull();
  });

  it('remaps and removes tabs, nav history, expanded folders, and recents without prefix collisions', () => {
    expect(remapPathForFolderRename('Docs/a.md', 'Docs', 'Archive')).toBe('Archive/a.md');
    expect(remapPathForFolderRename('docs/Sub/b.md', 'Docs', 'Archive')).toBe('Archive/Sub/b.md');
    expect(remapPathForFolderRename('Docs2/c.md', 'Docs', 'Archive')).toBeNull();
    expect(isPathUnderFolder('Docs/a.md', 'Docs')).toBe(true);
    expect(isPathUnderFolder('Docs2/a.md', 'Docs')).toBe(false);

    const baseState = {
      tabs: [
        { id: 'note:Docs/a.md', kind: 'note' as const, rel_path: 'Docs/a.md', title: 'a' },
        { id: 'db:Docs/_db.ydbase.yaml', kind: 'database' as const, rel_path: 'Docs/_db.ydbase.yaml', title: 'DB' },
        { id: 'note:Docs2/other.md', kind: 'note' as const, rel_path: 'Docs2/other.md', title: 'other' },
      ],
      activeTabId: 'note:Docs/a.md',
      secondaryTabId: 'db:Docs/_db.ydbase.yaml',
      navHistory: {
        stack: ['note:Docs/a.md', 'db:Docs/_db.ydbase.yaml', 'note:Docs2/other.md'],
        index: 1,
      },
      expandedFolders: { Docs: true, 'Docs/Sub': true, Docs2: true },
      recentNotePaths: ['Docs/a.md', 'Docs2/other.md'],
    };

    const renamed = remapStateForFolderRename(baseState, 'Docs', 'Library');
    expect(renamed.tabs.map((t) => t.id)).toEqual([
      'note:Library/a.md',
      'db:Library/_db.ydbase.yaml',
      'note:Docs2/other.md',
    ]);
    expect(renamed.activeTabId).toBe('note:Library/a.md');
    expect(renamed.secondaryTabId).toBe('db:Library/_db.ydbase.yaml');
    expect(renamed.navHistory.stack).toEqual([
      'note:Library/a.md',
      'db:Library/_db.ydbase.yaml',
      'note:Docs2/other.md',
    ]);
    expect(renamed.expandedFolders).toEqual({ Library: true, 'Library/Sub': true, Docs2: true });
    expect(renamed.recentNotePaths).toEqual(['Library/a.md', 'Docs2/other.md']);

    const removed = removeStateUnderFolder(baseState, 'Docs');
    expect(removed.tabs.map((t) => t.id)).toEqual(['note:Docs2/other.md']);
    expect(removed.activeTabId).toBe('note:Docs2/other.md');
    expect(removed.secondaryTabId).toBeNull();
    expect(removed.navHistory.stack).toEqual(['note:Docs2/other.md']);
    expect(removed.expandedFolders).toEqual({ Docs2: true });
    expect(removed.recentNotePaths).toEqual(['Docs2/other.md']);
  });
});
