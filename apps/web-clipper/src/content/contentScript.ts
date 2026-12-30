import { extractArticleFromDocument } from '../extractors/registry';

/**
 * Self-contained content script (built as IIFE `content.js` via vite.content.config.ts).
 * Returns ExtractedArticle when invoked via `chrome.scripting.executeScript`.
 */
(() => {
  const g = globalThis as Record<string, unknown>;
  delete g.__YUNDIAN_CLIP_RESULT__;
  delete g.__YUNDIAN_CLIP_ERROR__;
  try {
    g.__YUNDIAN_CLIP_RESULT__ = extractArticleFromDocument(document, window.location.href);
  } catch (err) {
    g.__YUNDIAN_CLIP_ERROR__ = err instanceof Error ? err.message : String(err);
  }
})();
