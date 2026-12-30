import type { ClipImageRef, DownloadedImage } from '../shared/types';
import { inferImageExtFromMime, isLikelyHttpUrl } from '../shared/utils';

const WECHAT_REFERER_RULE_ID = 9001;
const MAX_CONCURRENCY = 4;
const IMAGE_TIMEOUT_MS = 12_000;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Ensures extension-initiated fetches to WeChat image CDNs include
 * `Referer: https://mp.weixin.qq.com/` so anti-hotlink 403s never happen.
 * Scoped strictly to `initiatorDomains: [chrome.runtime.id]` so normal browsing is untouched.
 */
export async function ensureWeChatRefererRule(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.declarativeNetRequest?.updateSessionRules) {
    return;
  }
  const extId = chrome.runtime.id;
  if (!extId) return;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [WECHAT_REFERER_RULE_ID],
      addRules: [
        {
          id: WECHAT_REFERER_RULE_ID,
          priority: 1,
          action: {
            type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
            requestHeaders: [
              {
                header: 'Referer',
                operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
                value: 'https://mp.weixin.qq.com/',
              },
            ],
          },
          condition: {
            requestDomains: ['mmbiz.qpic.cn', 'mmbiz.qlogo.cn', 'qpic.cn', 'wx.qlogo.cn'],
            initiatorDomains: [extId],
            resourceTypes: ['xmlhttprequest', 'other', 'image'] as chrome.declarativeNetRequest.ResourceType[],
          },
        },
      ],
    });
  } catch {
    // Non-fatal in environments without DNR support.
  }
}

function sniffRasterExt(bytes: Uint8Array, mime: string, fallback: string): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'webp';
  }
  const lower = mime.toLowerCase();
  if (lower.startsWith('image/svg') || lower.includes('html') || lower.includes('xml')) {
    return null;
  }
  if (lower.startsWith('image/')) {
    return inferImageExtFromMime(lower, fallback);
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function fetchOneImage(
  ref: ClipImageRef,
  slug: string,
): Promise<DownloadedImage | null> {
  if (!isLikelyHttpUrl(ref.url)) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
    try {
      const resp = await fetch(ref.url, {
        signal: controller.signal,
        credentials: 'omit',
      });
      if (!resp.ok) continue;
      const mime = resp.headers.get('content-type') ?? '';
      const ab = await resp.arrayBuffer();
      if (ab.byteLength < 64 || ab.byteLength > MAX_IMAGE_BYTES) return null;
      const bytes = new Uint8Array(ab);
      const ext = sniffRasterExt(bytes, mime, ref.suggestedExt);
      if (!ext) return null;
      const seq = String(ref.index + 1).padStart(2, '0');
      const normalizedMime =
        ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      return {
        index: ref.index,
        relPath: `assets/${slug}-${seq}.${ext}`,
        mime: normalizedMime,
        dataBase64: bytesToBase64(bytes),
        bytes: bytes.byteLength,
      };
    } catch {
      if (attempt === 1) return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function downloadClipImages(
  refs: ClipImageRef[],
  slug: string,
): Promise<{ downloaded: DownloadedImage[]; failed: number }> {
  if (refs.length === 0) return { downloaded: [], failed: 0 };
  await ensureWeChatRefererRule();

  const downloaded: DownloadedImage[] = [];
  let failed = 0;
  let cursor = 0;

  const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, refs.length) }, async () => {
    while (cursor < refs.length) {
      const ref = refs[cursor++];
      const res = await fetchOneImage(ref, slug);
      if (res) downloaded.push(res);
      else failed++;
    }
  });
  await Promise.all(workers);

  downloaded.sort((a, b) => a.index - b.index);
  return { downloaded, failed };
}
