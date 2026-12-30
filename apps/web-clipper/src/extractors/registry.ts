import type { ExtractedArticle } from '../shared/types';
import { extractGenericArticle } from './generic';
import { extractWeChatArticle, isWeChatUrl } from './wechat';

export function extractArticleFromDocument(doc: Document, pageUrl: string): ExtractedArticle {
  if (isWeChatUrl(pageUrl)) {
    const wechat = extractWeChatArticle(doc, pageUrl);
    if (wechat && wechat.contentHtml.trim().length > 0) {
      return wechat;
    }
  }
  return extractGenericArticle(doc, pageUrl);
}
