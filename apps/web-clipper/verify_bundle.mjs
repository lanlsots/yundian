import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(__dirname, 'dist', 'content.js'), 'utf8');

const html = `<!doctype html><html><body>
  <h1 id="activity-name">18.7K Star! Docker Desktop替代方案</h1>
  <a id="js_name">码栈派</a>
  <div id="js_content" style="visibility: hidden;">
    <p>Docker Desktop 是 Mac/win 上跑容器的标准选择。</p>
    <p><img data-src="https://mmbiz.qpic.cn/mmbiz_png/abc/640?wx_fmt=png" data-w="900" alt="界面图" /></p>
  </div>
</body></html>`;

const dom = new JSDOM(html, { url: 'https://mp.weixin.qq.com/s/test123' });
const sandbox = {
  window: dom.window,
  document: dom.window.document,
  URL: dom.window.URL,
  DOMParser: dom.window.DOMParser,
  Node: dom.window.Node,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
};
sandbox.globalThis = sandbox;

const ret = vm.runInNewContext(code, sandbox);
const res = sandbox.__YUNDIAN_CLIP_RESULT__;
const err = sandbox.__YUNDIAN_CLIP_ERROR__;

if (err) throw new Error(`Bundle threw extractor error: ${err}`);
if (!res || res.site !== 'wechat' || res.author !== '码栈派' || res.images.length !== 1) {
  throw new Error(`Unexpected bundle output: ${JSON.stringify(res)}`);
}

console.log(
  `BUNDLE_VERIFY PASS: ret=${String(ret)} (proves globalThis readback is required!), site=${res.site}, title=${res.title}, author=${res.author}, words=${res.wordCount}, imgs=${res.images.length}`,
);
