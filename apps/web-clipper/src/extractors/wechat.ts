import type { ClipImageRef, ExtractedArticle } from '../shared/types';
import {
  countWordsAndCjk,
  decodeHtmlEntities,
  inferImageExtFromUrl,
  isLikelyHttpUrl,
  resolveAbsoluteUrl,
  stripTrackingParams,
  todayDateKey,
} from '../shared/utils';

export function isWeChatUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'mp.weixin.qq.com' || host.endsWith('.weixin.qq.com');
  } catch {
    return false;
  }
}

const NOISE_SELECTORS = [
  '#js_pc_qr_code',
  '.qr_code_pc',
  '.rich_media_tool',
  '.reward_area',
  '.wx_profile_card_inner',
  '.original_area_primary',
  '#js_tags_preview_toast',
  '.js_article_bottom_bar',
  '.mp_profile_iframe_wrp',
  '.ct_mpda_wrp',
  '.js_ad_link',
  '.ad_content',
  '.wx_follow_context',
  '.js_sponsor_ad',
  '.weui-dialog',
  '.js_underline_content',
  '.js_audio_frame',
  '.js_qqmusic_wrp',
  'script',
  'style',
  'noscript',
  'iframe',
  'svg.svg-icon',
].join(',');

const FOOTER_NOISE_RE =
  /^(往期推荐|推荐阅读|延伸阅读|点击蓝字关注|长按.*识别.*二维码|扫码关注|点赞.*在看|觉得不错.*在看|阅读原文|版权声明.*转载)/;

function extractWeChatDate(doc: Document): string {
  const pubEl = doc.querySelector('#publish_time');
  const pubText = pubEl?.textContent?.trim() ?? '';
  const ymdMatch = /(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})/.exec(pubText);
  if (ymdMatch) {
    return `${ymdMatch[1]}-${ymdMatch[2].padStart(2, '0')}-${ymdMatch[3].padStart(2, '0')}`;
  }
  const metaTime =
    doc.querySelector('meta[property="article:published_time"]')?.getAttribute('content') ?? '';
  const metaYmd = /(\d{4}-\d{2}-\d{2})/.exec(metaTime);
  if (metaYmd) return metaYmd[1];

  // WeChat embeds `var ct = "1741852800";` inside inline scripts.
  for (const sc of doc.querySelectorAll('script')) {
    const t = sc.textContent ?? '';
    const m = /\bvar\s+(?:ct|publish_time)\s*=\s*["'](\d{10})["']/.exec(t);
    if (m) {
      const d = new Date(Number(m[1]) * 1000);
      if (!Number.isNaN(d.getTime())) {
        const y = d.getFullYear();
        const mo = String(d.getMonth() + 1).padStart(2, '0');
        const da = String(d.getDate()).padStart(2, '0');
        return `${y}-${mo}-${da}`;
      }
    }
  }
  return todayDateKey();
}

function detectCodeLanguage(node: Element): string {
  const dataLang =
    node.getAttribute('data-lang') ??
    node.querySelector('[data-lang]')?.getAttribute('data-lang') ??
    node.querySelector('code')?.getAttribute('data-lang') ??
    '';
  if (dataLang && /^[a-z0-9_+#-]+$/i.test(dataLang.trim())) {
    return dataLang.trim().toLowerCase();
  }
  const cls = `${node.className ?? ''} ${node.querySelector('code')?.className ?? ''}`;
  const m = /\blanguage-([a-z0-9_+#-]+)|\blang-([a-z0-9_+#-]+)/i.exec(cls);
  if (m) return (m[1] || m[2]).toLowerCase();

  // Gentle heuristic fallback for untagged WeChat snippets.
  const text = (node.textContent ?? '').slice(0, 600);
  if (/\b(mkdir|curl|git |npm |cargo |find \. |ls -la)\b/.test(text)) return 'bash';
  if (/\b(fn |let mut |pub struct |impl )\b/.test(text)) return 'rust';
  if (/\b(def |import |from .+ import )\b/.test(text)) return 'python';
  if (/\b(const |let |function |export |=>)\b/.test(text)) return 'javascript';
  return '';
}

function normalizeWeChatCodeSnippets(doc: Document, root: Element): void {
  const snippets = root.querySelectorAll('.code-snippet__fix, .code-snippet, pre.code-snippet__js');
  for (const snippet of snippets) {
    if (!snippet.parentNode) continue;
    // Strip line-number gutters so line numbers never pollute fenced code.
    snippet.querySelectorAll('.code-snippet__line-index, .line-numbers-rows').forEach((g) => g.remove());

    const lang = detectCodeLanguage(snippet);
    const codeLines = snippet.querySelectorAll('code');
    let rawCode = '';
    if (codeLines.length > 1) {
      rawCode = Array.from(codeLines)
        .map((c) => (c.textContent ?? '').replace(/\u00a0/g, ' '))
        .join('\n');
    } else {
      const target = codeLines[0] ?? snippet.querySelector('pre') ?? snippet;
      const cloned = target.cloneNode(true) as Element;
      cloned.querySelectorAll('br').forEach((br) => br.replaceWith(doc.createTextNode('\n')));
      rawCode = (cloned.textContent ?? '').replace(/\u00a0/g, ' ');
    }
    rawCode = rawCode.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');

    const pre = doc.createElement('pre');
    const code = doc.createElement('code');
    if (lang) code.className = `language-${lang}`;
    code.textContent = rawCode;
    pre.appendChild(code);
    snippet.replaceWith(pre);
  }
}

function isHiddenElement(el: Element): boolean {
  const style = (el.getAttribute('style') ?? '').toLowerCase();
  if (/display\s*:\s*none/.test(style)) return true;
  if (el.hasAttribute('hidden')) return true;
  // Skip visibility:hidden only when no visible descendant exists (WeChat uses it on fades).
  if (/visibility\s*:\s*hidden/.test(style) && !el.querySelector('[style*="visible"]')) {
    return true;
  }
  return false;
}

function isNoiseImage(img: HTMLImageElement, src: string): boolean {
  if (!src || src.startsWith('data:image/svg') || src.startsWith('data:image/gif;base64,R0lGOD')) {
    return true;
  }
  const lower = src.toLowerCase();
  if (lower.includes('res.wx.qq.com/t/wx_fed/') || lower.includes('mmbiz_svg')) return true;
  const wAttr = Number(img.getAttribute('data-w') ?? img.getAttribute('width') ?? 0);
  const hAttr = Number(img.getAttribute('data-h') ?? img.getAttribute('height') ?? 0);
  if ((wAttr > 0 && wAttr <= 2) || (hAttr > 0 && hAttr <= 2)) return true;
  const cls = (img.className ?? '').toLowerCase();
  if (cls.includes('qr_code') || cls.includes('wx_follow_img')) return true;
  const alt = (img.getAttribute('alt') ?? '').toLowerCase();
  if (alt.includes('二维码') && wAttr > 0 && wAttr <= 220) return true;
  return false;
}

function removeTrailingNoiseBlocks(root: Element): void {
  const candidates = Array.from(root.querySelectorAll('section, p, div, h2, h3, h4'));
  for (let i = candidates.length - 1; i >= Math.max(0, candidates.length - 14); i--) {
    const el = candidates[i];
    if (!el.parentNode) continue;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (text.length <= 60 && FOOTER_NOISE_RE.test(text)) {
      // Remove the marker heading/paragraph and any trivial promotional siblings right after it.
      let sib = el.nextElementSibling;
      let removedAfter = 0;
      while (sib && removedAfter < 4) {
        const next = sib.nextElementSibling;
        const st = (sib.textContent ?? '').trim();
        if (st.length < 180 || sib.querySelector('img')) {
          sib.remove();
          removedAfter++;
          sib = next;
        } else {
          break;
        }
      }
      el.remove();
    }
  }
}

export function extractWeChatArticle(doc: Document, pageUrl: string): ExtractedArticle | null {
  const sourceEl = doc.querySelector('#js_content') ?? doc.querySelector('.rich_media_content');
  if (!sourceEl) return null;

  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.removeAttribute('style');

  // Remove explicit ad/QR/script clutter
  clone.querySelectorAll(NOISE_SELECTORS).forEach((el) => el.remove());

  // Strip hidden honeypot nodes
  clone.querySelectorAll('*').forEach((el) => {
    if (el.parentNode && isHiddenElement(el)) el.remove();
  });

  // Restore WeChat code snippets cleanly before Turndown touches them
  normalizeWeChatCodeSnippets(doc, clone);

  // Backfill lazy images (`data-src`, `data-actualsrc`, `data-original`) and index valid ones
  const images: ClipImageRef[] = [];
  const seenUrl = new Set<string>();
  clone.querySelectorAll('img').forEach((img) => {
    const rawCandidate =
      img.getAttribute('data-src') ||
      img.getAttribute('data-actualsrc') ||
      img.getAttribute('data-original') ||
      img.getAttribute('src') ||
      '';
    const absUrl = resolveAbsoluteUrl(rawCandidate, pageUrl);
    if (!isLikelyHttpUrl(absUrl) || isNoiseImage(img, absUrl)) {
      img.remove();
      return;
    }
    let idx: number;
    if (seenUrl.has(absUrl)) {
      idx = images.find((it) => it.url === absUrl)?.index ?? images.length;
    } else {
      idx = images.length;
      seenUrl.add(absUrl);
      images.push({
        index: idx,
        url: absUrl,
        alt: decodeHtmlEntities(img.getAttribute('alt') ?? img.getAttribute('title') ?? ''),
        suggestedExt: inferImageExtFromUrl(absUrl),
      });
    }
    img.setAttribute('src', absUrl);
    img.setAttribute('data-yundian-img-idx', String(idx));
    img.removeAttribute('data-src');
    img.removeAttribute('style');
  });

  // Remove trailing "往期推荐 / 长按扫码" promotional blocks
  removeTrailingNoiseBlocks(clone);

  // Normalize `<section>` wrappers that hold direct block content into paragraphs/divs nicely
  clone.querySelectorAll('p, div, span').forEach((el) => {
    if (el.tagName === 'SPAN' && el.children.length === 0 && !(el.textContent ?? '').trim()) {
      el.remove();
    }
  });

  const rawTitle =
    doc.querySelector('#activity-name')?.textContent ??
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ??
    doc.title ??
    '公众号文章';
  const title = decodeHtmlEntities(rawTitle);

  const rawAuthor =
    doc.querySelector('#js_name')?.textContent ??
    doc.querySelector('meta[name="author"]')?.getAttribute('content') ??
    doc.querySelector('.rich_media_meta_nickname')?.textContent ??
    '';
  const author = decodeHtmlEntities(rawAuthor);

  const rawDesc =
    doc.querySelector('meta[property="og:description"]')?.getAttribute('content') ??
    doc.querySelector('meta[name="description"]')?.getAttribute('content') ??
    '';
  const description = decodeHtmlEntities(rawDesc);

  const canonical =
    doc.querySelector('meta[property="og:url"]')?.getAttribute('content') ??
    doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ??
    pageUrl;

  const plainText = (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
  const excerpt = plainText.slice(0, 180);

  return {
    site: 'wechat',
    siteLabel: '微信公众号',
    title,
    author,
    publishedDate: extractWeChatDate(doc),
    sourceUrl: stripTrackingParams(canonical),
    description: description || excerpt,
    contentHtml: clone.innerHTML,
    excerpt,
    wordCount: countWordsAndCjk(plainText),
    images,
    suggestedTags: ['clippings', 'wechat'],
  };
}
