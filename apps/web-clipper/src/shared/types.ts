export type SourceSite = 'wechat' | 'zhihu' | 'juejin' | 'generic';

export interface ClipImageRef {
  /** Stable placeholder index (`0`, `1`, ...) mapped to `./assets/<slug>-01.<ext>` */
  index: number;
  url: string;
  alt: string;
  suggestedExt: string;
}

export interface ExtractedArticle {
  site: SourceSite;
  siteLabel: string;
  title: string;
  author: string;
  publishedDate: string;
  sourceUrl: string;
  description: string;
  /** Sanitized HTML ready for Turndown conversion */
  contentHtml: string;
  /** Plain text preview snippet */
  excerpt: string;
  wordCount: number;
  images: ClipImageRef[];
  suggestedTags: string[];
}

export interface DownloadedImage {
  index: number;
  relPath: string;
  mime: string;
  dataBase64: string;
  bytes: number;
}

export interface ClipperSettings {
  folder: string;
  vaultPath: string;
  vaultDirName: string;
  downloadImages: boolean;
  openInApp: boolean;
  datePrefix: boolean;
  defaultTags: string[];
  theme: 'system' | 'light' | 'dark';
}

export const DEFAULT_CLIPPER_SETTINGS: ClipperSettings = {
  folder: 'Clippings',
  vaultPath: '',
  vaultDirName: '',
  downloadImages: true,
  openInApp: true,
  datePrefix: false,
  defaultTags: ['clippings'],
  theme: 'system',
};

export interface NativePingResult {
  ok: boolean;
  host?: string;
  version?: string;
  last_vault_path?: string | null;
  desktop_exe?: string | null;
  error?: string;
}

export interface SaveClipOutcome {
  ok: boolean;
  mode: 'native' | 'fsa' | 'zip';
  relPath?: string;
  absPath?: string;
  imagesSaved: number;
  imagesFailed: number;
  openedInApp: boolean;
  warnings: string[];
  error?: string;
}

export type RuntimeMessage =
  | { type: 'EXTRACT_ACTIVE_TAB' }
  | { type: 'PING_NATIVE' }
  | {
      type: 'SAVE_CLIP';
      article: ExtractedArticle;
      /** Pre-rendered Markdown from DOM context (uses `__YD_IMG_<idx>__` placeholders when downloading images). */
      markdownTemplate: string;
      overrides: {
        title: string;
        folder: string;
        tags: string[];
        downloadImages: boolean;
        openInApp: boolean;
        datePrefix: boolean;
        vaultPath: string;
      };
      preferMode?: 'auto' | 'native' | 'fsa' | 'zip';
    }
  | {
      type: 'OFFSCREEN_WRITE_FSA';
      folder: string;
      fileName: string;
      markdown: string;
      images: Array<{ relPath: string; dataBase64: string }>;
    }
  | {
      type: 'OFFSCREEN_CHECK_FSA';
    };
