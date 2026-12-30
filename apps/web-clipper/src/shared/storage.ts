import { DEFAULT_CLIPPER_SETTINGS, type ClipperSettings } from './types';

const STORAGE_KEY = 'yundian.clipper.settings';

export async function loadSettings(): Promise<ClipperSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { ...DEFAULT_CLIPPER_SETTINGS };
  }
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const raw = res[STORAGE_KEY] as Partial<ClipperSettings> | undefined;
  return {
    ...DEFAULT_CLIPPER_SETTINGS,
    ...raw,
    defaultTags: Array.isArray(raw?.defaultTags) && raw.defaultTags.length > 0
      ? raw.defaultTags
      : [...DEFAULT_CLIPPER_SETTINGS.defaultTags],
  };
}

export async function saveSettings(patch: Partial<ClipperSettings>): Promise<ClipperSettings> {
  const cur = await loadSettings();
  const next: ClipperSettings = { ...cur, ...patch };
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
  }
  return next;
}
