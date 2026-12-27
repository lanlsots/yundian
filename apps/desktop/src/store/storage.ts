import { isApiError, type AppSettings, type TreeNode } from '../lib/types';
import type { AppState } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  language: 'zh-CN',
  editor_width: 'normal',
  font_size: 15,
  last_vault_path: null,
  recent_vaults: [],
};

export function resolveTheme(pref: AppSettings['theme']): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function applyThemeToDom(theme: 'light' | 'dark', fontSize: number, pref?: AppSettings['theme']) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty('--editor-font-size', `${fontSize}px`);
  if (pref) {
    try {
      window.localStorage.setItem('yundian.themePref', pref);
    } catch {
      // Ignore storage errors.
    }
  }
}

export function errMsg(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export function readStoredOutlineOpen(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem('yundian.editorOutlineVisible') !== 'false';
  } catch {
    return true;
  }
}

export function readStoredOutlineSide(): 'left' | 'right' {
  if (typeof window === 'undefined') return 'right';
  try {
    return window.localStorage.getItem('yundian.editorOutlineSide') === 'left' ? 'left' : 'right';
  } catch {
    return 'right';
  }
}

export function readStoredIconSet(): AppState['fileIconSet'] {
  if (typeof window === 'undefined') return 'classic';
  try {
    const raw = window.localStorage.getItem('yundian.fileIconSet');
    if (raw === 'classic' || raw === 'duotone' || raw === 'paper' || raw === 'neon' || raw === 'mono') {
      return raw;
    }
    return 'classic';
  } catch {
    return 'classic';
  }
}

export function readStoredPanelWidth(key: string, fallback: number, min: number, max: number): number {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = Number(window.localStorage.getItem(key));
    if (!Number.isFinite(raw) || raw <= 0) return fallback;
    return Math.min(max, Math.max(min, Math.round(raw)));
  } catch {
    return fallback;
  }
}

export function flattenNotes(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) {
    if (n.kind === 'note') out.push(n);
    if (n.children.length > 0) out.push(...flattenNotes(n.children));
  }
  return out;
}
