import type { TreeNode } from '../lib/types';

export const DAILY_FOLDER_KEY = 'yundian.dailyNotesFolder';
export const TEMPLATES_FOLDER_KEY = 'yundian.templatesFolder';

export function normalizeFolderPref(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('..')) return fallback;
  return cleaned;
}

export function readStoredDailyFolder(): string {
  if (typeof window === 'undefined') return 'Daily';
  try {
    return normalizeFolderPref(window.localStorage.getItem(DAILY_FOLDER_KEY) ?? 'Daily', 'Daily');
  } catch {
    return 'Daily';
  }
}

export function saveStoredDailyFolder(folder: string): string {
  const norm = normalizeFolderPref(folder, 'Daily');
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DAILY_FOLDER_KEY, norm);
    } catch {
      // Ignore storage errors.
    }
  }
  return norm;
}

export function readStoredTemplatesFolder(): string {
  if (typeof window === 'undefined') return 'Templates';
  try {
    return normalizeFolderPref(
      window.localStorage.getItem(TEMPLATES_FOLDER_KEY) ?? 'Templates',
      'Templates',
    );
  } catch {
    return 'Templates';
  }
}

export function saveStoredTemplatesFolder(folder: string): string {
  const norm = normalizeFolderPref(folder, 'Templates');
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TEMPLATES_FOLDER_KEY, norm);
    } catch {
      // Ignore storage errors.
    }
  }
  return norm;
}

export function localTodayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function localTimeHHMM(now = new Date()): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function buildDailyNotePath(folder: string, dateKey = localTodayDateKey()): string {
  const norm = normalizeFolderPref(folder, 'Daily');
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : localTodayDateKey();
  return `${norm}/${safeDate}.md`;
}

export function renderTemplateVariables(
  template: string,
  vars: { date?: string; time?: string; title?: string } = {},
): string {
  const date = vars.date ?? localTodayDateKey();
  const time = vars.time ?? localTimeHHMM();
  const title = vars.title ?? '';
  return template
    .replace(/\{\{\s*date\s*\}\}/gi, date)
    .replace(/\{\{\s*time\s*\}\}/gi, time)
    .replace(/\{\{\s*title\s*\}\}/gi, title);
}

export function defaultDailyNoteContent(dateKey: string): string {
  return `---\ntitle: ${dateKey}\ncreated: ${dateKey}\ntags:\n  - daily\n---\n\n# ${dateKey}\n\n## 今日焦点\n\n- [ ] \n\n## 随手记录\n\n\n## 复盘与链接\n\n`;
}

export function listTemplateFiles(
  tree: TreeNode[],
  templatesFolder: string,
): Array<{ name: string; rel_path: string }> {
  const norm = normalizeFolderPref(templatesFolder, 'Templates').toLowerCase();
  const out: Array<{ name: string; rel_path: string }> = [];
  const walk = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'folder') {
        walk(node.children);
      } else if (node.kind === 'note') {
        const lower = node.rel_path.toLowerCase();
        if (lower.startsWith(`${norm}/`)) {
          out.push({
            name: node.name.replace(/\.(md|markdown)$/i, ''),
            rel_path: node.rel_path,
          });
        }
      }
    }
  };
  walk(tree);
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  return out;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
