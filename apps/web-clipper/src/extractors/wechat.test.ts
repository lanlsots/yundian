import { describe, expect, it } from 'vitest';
import { extractArticleFromDocument } from './registry';
import { articleToMarkdown } from '../markdown/convert';
import { decodeHtmlEntities, sanitizeFileName, stripTrackingParams } from '../shared/utils';

const WECHAT_HTML = `<!doctype html>
<html>
<head>
  <meta property="og:title" content="AI编程陷阱：&quot;调研-规划-执行&quot; 工作流" />
  <meta property="og:description" content="避免 \\x26quot;盲目生成\\x26quot; 与重复翻车" />
  <meta property="og:url" content="https://mp.weixin.qq.com/s/ABC123?chksm=xyz&scene=126&mpshare=1" />
  <script>var ct = "1741852800";</script>
</head>
<body>
  <h1 id="activity-name">AI编程陷阱：&quot;调研-规划-执行&quot; 工作流</h1>
  <a id="js_name">geeknewtalk</a>
  <div id="js_content" style="visibility: hidden;">
    <p>第一段正文说明。</p>
    <div style="display:none">隐藏广告垃圾</div>
    <section class="code-snippet__fix code-snippet__js" data-lang="bash">
      <ul class="code-snippet__line-index"><li>1</li><li>2</li></ul>
      <pre class="code-snippet__pre"><code>mkdir -p notes</code><code>cargo test --workspace</code></pre>
    </section>
    <p><img data-src="https://mmbiz.qpic.cn/mmbiz_png/abc123/640?wx_fmt=png" alt="架构图" data-w="800" data-h="400" /></p>
    <p><img data-src="https://mmbiz.qpic.cn/mmbiz_gif/tracker/0" width="1" height="1" /></p>
    <div class="qr_code_pc"><img src="https://mmbiz.qpic.cn/qr.png" class="qr_code_img" alt="二维码" data-w="180" /></div>
    <section><h2>核心对比</h2><table><thead><tr><th>方案</th><th>速度</th></tr></thead><tbody><tr><td>Rust</td><td>快</td></tr></tbody></table></section>
    <section><h3>往期推荐</h3><p>点击蓝字关注我们</p></section>
  </div>
</body>
</html>`;

describe('WeChat extractor & Markdown converter', () => {
  it('cleans ads/line numbers, backfills data-src, decodes entities, and rewrites local image paths', () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(WECHAT_HTML, 'text/html');
    const url = 'https://mp.weixin.qq.com/s/ABC123?chksm=xyz&scene=126';

    const art = extractArticleFromDocument(doc, url);
    expect(art.site).toBe('wechat');
    expect(art.title).toBe('AI编程陷阱："调研-规划-执行" 工作流');
    expect(art.author).toBe('geeknewtalk');
    expect(art.sourceUrl).toBe('https://mp.weixin.qq.com/s/ABC123');
    expect(art.description).toContain('"盲目生成"');
    expect(art.description).not.toContain('\\x26quot;');
    expect(art.images).toHaveLength(1);
    expect(art.images[0].url).toContain('mmbiz.qpic.cn/mmbiz_png/abc123/640');
    expect(art.images[0].suggestedExt).toBe('png');

    const map = new Map<number, string>([[0, './assets/ai-01.png']]);
    const md = articleToMarkdown(art, { imageUrlMap: map });

    expect(md).toContain('author:\n  - "[[geeknewtalk]]"');
    expect(md).toContain('tags:\n  - "clippings"\n  - "wechat"');
    expect(md).toContain('```bash\nmkdir -p notes\ncargo test --workspace\n```');
    expect(md).toContain('![架构图](./assets/ai-01.png)');
    expect(md).toMatch(/\|\s*方案\s*\|\s*速度\s*\|/);
    expect(md).toMatch(/\|\s*Rust\s*\|\s*快\s*\|/);
    expect(md).not.toContain('隐藏广告垃圾');
    expect(md).not.toContain('往期推荐');
    expect(md).not.toContain('点击蓝字关注');
    expect(md).not.toContain('tracker');
    expect(md).not.toContain('\\x26quot;');
  });

  it('extracts generic articles via Defuddle fallback and strips nav/ads', () => {
    const html = `<!doctype html>
    <html><head><title>Rust Blog</title></head>
    <body>
      <nav><a href="/">Home</a></nav>
      <div class="advertisement">Buy now!</div>
      <article>
        <h1>Understanding Ownership</h1>
        <p>Rust manages memory safely without garbage collection using ownership rules and borrowing checks across scopes.</p>
        <p>Each value in Rust has an owner, and there can only be one owner at a time, preventing data races at compile time.</p>
        <img data-original="https://example.com/diagram.webp" alt="Borrow diagram" />
      </article>
      <footer>Copyright 2026</footer>
    </body></html>`;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const art = extractArticleFromDocument(doc, 'https://blog.example.com/rust?utm_source=x');
    expect(art.site).toBe('generic');
    expect(art.sourceUrl).toBe('https://blog.example.com/rust');
    expect(art.images).toHaveLength(1);
    expect(art.images[0].url).toBe('https://example.com/diagram.webp');
    const md = articleToMarkdown(art);
    expect(md).toContain('Understanding Ownership');
    expect(md).toContain('Borrow diagram');
    expect(md).not.toContain('Buy now!');
  });

  it('sanitizes filenames, reserved names, tracking URLs, and HTML entities', () => {
    expect(decodeHtmlEntities('a \\x26quot;b\\x26quot; &amp; c')).toBe('a "b" & c');
    expect(sanitizeFileName('CON')).toBe('CON-note');
    expect(sanitizeFileName('A: B/C*D?')).toBe('A B C D');
    expect(sanitizeFileName('Hello', true, '2026-12-29')).toBe('2026-12-29-Hello');
    expect(stripTrackingParams('https://example.com/p?a=1&utm_source=tw&chksm=z#top')).toBe(
      'https://example.com/p?a=1',
    );
  });
});
