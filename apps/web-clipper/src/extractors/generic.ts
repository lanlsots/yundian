import Defuddle from 'defuddle';
import type { ClipImageRef, ExtractedArticle, SourceSite } from '../shared/types';
import {
  countWordsAndCjk,
  decodeHtmlEntities,
  inferImageExtFromUrl,
  isLikelyHttpUrl,
  resolveAbsoluteUrl,
  stripTrackingParams,
  todayDateKey,
} from '../shared/utils';

const GENERIC_NOISE_SELECTORS = [
  '.advertisement',
  '.ads',
  '.ad-banner',
  '.adsbygoogle',
  '[data-ad-slot]',
  '.cookie-banner',
  '.newsletter-signup',
  '.share-buttons',
  '.social-share',
  '.related-posts',
  '.comments-area',
  '#comments',
  '.sidebar',
  'script',
  'style',
  'noscript',
].join(',');

function detectSite(url: string): { site: SourceSite; label: string; tags: string[] } {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('zhihu.com')) return { site: 'zhihu', label: '知乎', tags: ['clippings', 'zhihu'] };
    if (host.includes('juejin.cn')) return { site: 'juejin', label: '掘金', tags: ['clippings', 'juejin'] };
    return { site: 'generic', label: host.replace(/^www\./, ''), tags: ['clippings'] };
  } catch {
    return { site: 'generic', label: '网页', tags: ['clippings'] };
  }
}

export function extractGenericArticle(doc: Document, pageUrl: string): ExtractedArticle {
  const { site, label, tags } = detectSite(pageUrl);

  // Parse on a cloned Document so the live tab is never mutated.
  const parser = new DOMParser();
  const clonedDoc = parser.parseFromString(doc.documentElement.outerHTML, 'text/html');

  // Backfill common lazy-load attributes before Defuddle scores elements.
  clonedDoc.querySelectorAll('img').forEach((img) => {
    const src =
      img.getAttribute('data-actualsrc') ||
      img.getAttribute('data-original') ||
      img.getAttribute('data-lazy-src') ||
      img.getAttribute('data-src') ||
      img.getAttribute('src') ||
      '';
    if (src) {
      img.setAttribute('src', resolveAbsoluteUrl(src, pageUrl));
    }
  });
  clonedDoc.querySelectorAll(GENERIC_NOISE_SELECTORS).forEach((el) => el.remove());

  let contentHtml = '';
  let defTitle = '';
  let defAuthor = '';
  let defDesc = '';
  let defPublished = '';

  try {
    const defuddled = new Defuddle(clonedDoc, { url: pageUrl }).parse();
    contentHtml = defuddled.content ?? '';
    defTitle = defuddled.title ?? '';
    defAuthor = defuddled.author ?? '';
    defDesc = defuddled.description ?? '';
    defPublished = defuddled.published ?? '';
  } catch {
    // Graceful fallback if Defuddle fails on exotic DOMs.
    const main = clonedDoc.querySelector('article, main, [role="main"]') ?? clonedDoc.body;
    contentHtml = main?.innerHTML ?? '';
  }

  // Re-index images inside the cleaned HTML
  const container = document.createElement('div');
  container.innerHTML = contentHtml;
  container.querySelectorAll(GENERIC_NOISE_SELECTORS).forEach((el) => el.remove());

  const images: ClipImageRef[] = [];
  const seenUrl = new Set<string>();
  container.querySelectorAll('img').forEach((img) => {
    const raw = img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src') || '';
    const absUrl = resolveAbsoluteUrl(raw, pageUrl);
    if (!isLikelyHttpUrl(absUrl)) {
      img.remove();
      return;
    }
    const w = Number(img.getAttribute('width') ?? 0);
    const h = Number(img.getAttribute('height') ?? 0);
    if ((w > 0 && w <= 2) || (h > 0 && h <= 2)) {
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
  });

  const title = decodeHtmlEntities(
    defTitle ||
      doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
      doc.querySelector('h1')?.textContent ||
      doc.title ||
      'Web Clip',
  );
  const author = decodeHtmlEntities(
    defAuthor ||
      doc.querySelector('meta[name="author"]')?.getAttribute('content') ||
      '',
  );
  const description = decodeHtmlEntities(
    defDesc ||
      doc.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
      doc.querySelector('meta[name="description"]')?.getAttribute('content') ||
      '',
  );
  const ymdMatch = /(\d{4}-\d{2}-\d{2})/.exec(defPublished);
  const publishedDate = ymdMatch ? ymdMatch[1] : todayDateKey();

  const plainText = (container.textContent ?? '').replace(/\s+/g, ' ').trim();
  const excerpt = plainText.slice(0, 180);

  return {
    site,
    siteLabel: label,
    title,
    author,
    publishedDate,
    sourceUrl: stripTrackingParams(pageUrl),
    description: description || excerpt,
    contentHtml: container.innerHTML,
    excerpt,
    wordCount: countWordsAndCjk(plainText),
    images,
    suggestedTags: tags,
  };
}
