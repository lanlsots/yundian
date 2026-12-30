import TurndownService from 'turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';
import type { ExtractedArticle } from '../shared/types';
import { decodeHtmlEntities, formatYamlScalar, todayDateKey } from '../shared/utils';

export function buildTurndown(imageUrlMap?: Map<number, string>): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    fence: '```',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
    hr: '---',
  });
  td.use(gfm);

  // Strip residual empty/noise tags safely.
  td.remove(['script', 'style', 'noscript', 'iframe']);

  // Preserve indexed images and rewrite downloaded ones to relative `./assets/...` paths.
  td.addRule('yundianImages', {
    filter: (node) => node.nodeName === 'IMG',
    replacement: (_content, node) => {
      const el = node as HTMLImageElement;
      const idxAttr = el.getAttribute('data-yundian-img-idx');
      const idx = idxAttr !== null ? Number.parseInt(idxAttr, 10) : -1;
      const mapped = idx >= 0 ? imageUrlMap?.get(idx) : undefined;
      const src = mapped ?? el.getAttribute('src') ?? '';
      if (!src) return '';
      const alt = decodeHtmlEntities(el.getAttribute('alt') ?? '').replace(/[\[\]\r\n]/g, ' ').trim();
      return `\n\n![${alt}](${src})\n\n`;
    },
  });

  // Preserve fenced code blocks with clean language tags & newline spacing.
  td.addRule('yundianFencedPre', {
    filter: (node) => node.nodeName === 'PRE' && node.firstChild?.nodeName === 'CODE',
    replacement: (_content, node) => {
      const codeEl = node.firstChild as HTMLElement;
      const cls = codeEl.className ?? '';
      const m = /\blanguage-([a-z0-9_+#-]+)/i.exec(cls);
      const lang = m ? m[1] : '';
      const text = (codeEl.textContent ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '');
      const fence = text.includes('```') ? '````' : '```';
      return `\n\n${fence}${lang}\n${text}\n${fence}\n\n`;
    },
  });

  return td;
}

export function buildFrontmatter(
  article: ExtractedArticle,
  overrides: { title?: string; tags?: string[] } = {},
): string {
  const title = overrides.title?.trim() || article.title || 'Web Clip';
  const tags = overrides.tags && overrides.tags.length > 0 ? overrides.tags : article.suggestedTags;
  const created = article.publishedDate || todayDateKey();
  const lines: string[] = [
    '---',
    `title: ${formatYamlScalar(title)}`,
    `source: ${formatYamlScalar(article.sourceUrl)}`,
  ];
  if (article.author) {
    lines.push('author:');
    lines.push(`  - ${formatYamlScalar(`[[${article.author}]]`)}`);
  }
  lines.push(`created: ${created}`);
  if (article.description) {
    lines.push(`description: ${formatYamlScalar(article.description.slice(0, 260))}`);
  }
  if (tags.length > 0) {
    lines.push('tags:');
    for (const tag of tags) {
      lines.push(`  - ${formatYamlScalar(tag)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

export function articleToMarkdown(
  article: ExtractedArticle,
  options: {
    title?: string;
    tags?: string[];
    imageUrlMap?: Map<number, string>;
  } = {},
): string {
  const td = buildTurndown(options.imageUrlMap);
  const body = td
    .turndown(article.contentHtml)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const fm = buildFrontmatter(article, { title: options.title, tags: options.tags });
  const heading = decodeHtmlEntities(options.title?.trim() || article.title);
  const hasTopHeading = /^#\s+/.test(body);
  return hasTopHeading
    ? `${fm}\n\n${body}\n`
    : `${fm}\n\n# ${heading}\n\n${body}\n`;
}
