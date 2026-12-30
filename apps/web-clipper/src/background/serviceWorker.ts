import { strToU8, zipSync } from 'fflate';
import { loadSettings } from '../shared/storage';
import type {
  ExtractedArticle,
  NativePingResult,
  RuntimeMessage,
  SaveClipOutcome,
} from '../shared/types';
import { normalizeFolderPath, sanitizeFileName, slugifyAssetPrefix } from '../shared/utils';
import { downloadClipImages, ensureWeChatRefererRule } from './imageFetcher';

const NATIVE_HOST_NAME = 'com.yundian.clipper';

chrome.runtime.onInstalled.addListener(() => {
  void ensureWeChatRefererRule();
});

chrome.runtime.onStartup?.addListener(() => {
  void ensureWeChatRefererRule();
});

async function pingNativeHost(): Promise<NativePingResult> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, { op: 'ping' }, (resp) => {
        if (chrome.runtime.lastError || !resp) {
          resolve({ ok: false, error: chrome.runtime.lastError?.message ?? 'Native host unavailable' });
          return;
        }
        resolve(resp as NativePingResult);
      });
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
}

async function saveViaNativeHost(payload: {
  vaultPath: string;
  folder: string;
  fileName: string;
  markdown: string;
  images: Array<{ rel_path: string; data_base64: string }>;
  openInApp: boolean;
}): Promise<{
  ok: boolean;
  rel_path?: string;
  abs_path?: string;
  images_saved?: number;
  opened_in_app?: boolean;
  warnings?: string[];
  error?: string;
}> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(
        NATIVE_HOST_NAME,
        {
          op: 'save_clip',
          vault_path: payload.vaultPath || undefined,
          folder: payload.folder,
          file_name: payload.fileName,
          markdown: payload.markdown,
          images: payload.images,
          open_in_app: payload.openInApp,
        },
        (resp) => {
          if (chrome.runtime.lastError || !resp) {
            resolve({ ok: false, error: chrome.runtime.lastError?.message ?? 'Native host error' });
            return;
          }
          resolve(resp);
        },
      );
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
}

async function ensureOffscreenDocument(): Promise<void> {
  const existing = await chrome.offscreen.hasDocument?.();
  if (existing) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['LOCAL_STORAGE' as chrome.offscreen.Reason],
    justification: 'Persist File System Access API Vault handle and write clipped Markdown + images.',
  });
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function triggerZipDownload(
  folder: string,
  fileName: string,
  markdown: string,
  images: Array<{ relPath: string; dataBase64: string }>,
): Promise<string> {
  const entries: Record<string, Uint8Array> = {};
  const prefix = folder ? `${folder}/` : '';
  entries[`${prefix}${fileName}.md`] = strToU8(markdown);
  for (const img of images) {
    entries[`${prefix}${img.relPath}`] = base64ToBytes(img.dataBase64);
  }
  const zipped = zipSync(entries, { level: 6 });
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < zipped.length; i += chunk) {
    binary += String.fromCharCode(...zipped.subarray(i, i + chunk));
  }
  const dataUrl = `data:application/zip;base64,${btoa(binary)}`;
  const zipName = `${fileName}.zip`;
  if (!chrome.downloads?.download) {
    throw new Error('缺少浏览器 downloads 权限，请在扩展管理页重新加载插件后重试');
  }
  const downloadId = await chrome.downloads.download({
    url: dataUrl,
    filename: zipName,
    saveAs: true,
  });
  if (!downloadId) {
    throw new Error('浏览器未启动下载任务，请检查下载权限或重试');
  }
  return zipName;
}

async function extractActiveTab(): Promise<{ ok: boolean; article?: ExtractedArticle; error?: string }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    return { ok: false, error: '无法读取当前标签页' };
  }
  if (/^(chrome|edge|about|devtools|chrome-extension):/i.test(tab.url)) {
    return { ok: false, error: '浏览器内部页面不支持剪藏' };
  }
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['content.js'],
  });
  // Read back from globalThis because Vite wraps IIFE bundles in an outer function
  // whose return value is always `undefined`.
  const readBack = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const g = globalThis as Record<string, unknown>;
      const res = g.__YUNDIAN_CLIP_RESULT__ ?? null;
      const err = g.__YUNDIAN_CLIP_ERROR__ ?? null;
      delete g.__YUNDIAN_CLIP_RESULT__;
      delete g.__YUNDIAN_CLIP_ERROR__;
      return { res, err };
    },
  });
  const payload = readBack?.[0]?.result as { res?: ExtractedArticle | null; err?: string | null } | undefined;
  if (payload?.err) {
    return { ok: false, error: `解析页面出错：${payload.err}` };
  }
  const article = payload?.res ?? undefined;
  if (!article || !article.contentHtml || !article.contentHtml.trim()) {
    return { ok: false, error: '未能从当前页面提取到有效正文（请等待页面完全加载后重试）' };
  }
  return { ok: true, article };
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  (async () => {
    try {
      if (message.type === 'PING_NATIVE') {
        sendResponse(await pingNativeHost());
        return;
      }

      if (message.type === 'EXTRACT_ACTIVE_TAB') {
        sendResponse(await extractActiveTab());
        return;
      }

      if (message.type === 'SAVE_CLIP') {
        const settings = await loadSettings();
        const folder = normalizeFolderPath(message.overrides.folder || settings.folder || 'Clippings');
        const fileName = sanitizeFileName(message.overrides.title || message.article.title, message.overrides.datePrefix);
        const slug = slugifyAssetPrefix(message.overrides.title || message.article.title);
        const warnings: string[] = [];

        let downloaded: Array<{ index: number; relPath: string; dataBase64: string }> = [];
        let imagesFailed = 0;
        const downloadedMap = new Map<number, string>();

        if (message.overrides.downloadImages && message.article.images.length > 0) {
          const res = await downloadClipImages(message.article.images, slug);
          downloaded = res.downloaded;
          imagesFailed = res.failed;
          for (const img of res.downloaded) {
            downloadedMap.set(img.index, `./${img.relPath}`);
          }
          if (imagesFailed > 0) {
            warnings.push(`${imagesFailed} 张图片下载失败，已保留原链接`);
          }
        }

        // Pure string substitution (MV3 service worker has no DOM).
        let markdown = message.markdownTemplate;
        for (const ref of message.article.images) {
          const token = `__YD_IMG_${ref.index}__`;
          const replacement = downloadedMap.get(ref.index) ?? ref.url;
          markdown = markdown.split(token).join(replacement);
        }

        const prefer = message.preferMode ?? 'auto';

        // 1. Try Native Messaging Host first in auto/native mode
        if (prefer === 'auto' || prefer === 'native') {
          const ping = await pingNativeHost();
          if (ping.ok) {
            const vaultPath = message.overrides.vaultPath || settings.vaultPath || ping.last_vault_path || '';
            const res = await saveViaNativeHost({
              vaultPath,
              folder,
              fileName,
              markdown,
              images: downloaded.map((img) => ({
                rel_path: img.relPath,
                data_base64: img.dataBase64,
              })),
              openInApp: message.overrides.openInApp,
            });
            if (res.ok) {
              const out: SaveClipOutcome = {
                ok: true,
                mode: 'native',
                relPath: res.rel_path,
                absPath: res.abs_path,
                imagesSaved: res.images_saved ?? downloaded.length,
                imagesFailed,
                openedInApp: Boolean(res.opened_in_app),
                warnings: [...warnings, ...(res.warnings ?? [])],
              };
              sendResponse(out);
              return;
            }
            if (prefer === 'native') {
              sendResponse({ ok: false, mode: 'native', imagesSaved: 0, imagesFailed, openedInApp: false, warnings, error: res.error });
              return;
            }
            warnings.push(`Native Host 写入失败，已回退：${res.error ?? '未知错误'}`);
          }
        }

        // 2. Try File System Access API via Offscreen Document
        if (prefer === 'auto' || prefer === 'fsa') {
          try {
            await ensureOffscreenDocument();
            const fsaRes = await chrome.runtime.sendMessage({
              type: 'OFFSCREEN_WRITE_FSA',
              folder,
              fileName,
              markdown,
              images: downloaded.map((d) => ({ relPath: d.relPath, dataBase64: d.dataBase64 })),
            } satisfies RuntimeMessage);
            if (fsaRes?.ok) {
              sendResponse({
                ok: true,
                mode: 'fsa',
                relPath: fsaRes.relPath,
                imagesSaved: downloaded.length,
                imagesFailed,
                openedInApp: false,
                warnings,
              } satisfies SaveClipOutcome);
              return;
            }
            if (prefer === 'fsa') {
              sendResponse({ ok: false, mode: 'fsa', imagesSaved: 0, imagesFailed, openedInApp: false, warnings, error: fsaRes?.error ?? '未授权目录' });
              return;
            }
          } catch {
            // Fall through to ZIP download when FSA handle isn't configured yet.
          }
        }

        // 3. Fallback: Download self-contained ZIP (Markdown + assets/)
        const zipName = await triggerZipDownload(folder, fileName, markdown, downloaded);
        warnings.push('尚未连接 Native Host 或授权本地 Vault 目录，已弹出 ZIP 下载保存框（云点不会自动打开 ZIP）');
        sendResponse({
          ok: true,
          mode: 'zip',
          relPath: zipName,
          imagesSaved: downloaded.length,
          imagesFailed,
          openedInApp: false,
          warnings,
        } satisfies SaveClipOutcome);
      }
    } catch (e) {
      sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  })();
  return true;
});
