# Yundian Web Clipper（云点浏览器剪藏插件）

本地优先的 Chrome / Edge **Manifest V3** 扩展，将任意网页（特别针对**微信公众号 `mp.weixin.qq.com`**深度优化）清洗广告后保存为干净的 Markdown + 本地图片到 Yundian 知识库（默认 `Clippings/`），并支持一键在 Yundian 中自动打开预览。

## 安装（开发者模式加载）

1. 在 Chrome 或 Edge 打开 `chrome://extensions`（或 `edge://extensions`）。
2. 开启右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本目录构建产物：
   `e:\python\yundian\apps\web-clipper\dist`

## 两种保存模式

- **模式 A（零配置开箱即用）**：打开插件设置页 →「选择本地 Vault 目录…」，通过 File System Access API 授权你的知识库文件夹；未授权时自动降级导出包含 `.md` 与 `assets/` 的 `.zip` 压缩包，也可一键复制 Markdown。
- **模式 B（推荐：无弹窗写入 + 自动在云点打开）**：复制扩展 ID（32 位 `a-p` 字母），在仓库根目录执行：
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/install_clipper_host.ps1 -ExtensionId <你的扩展ID>
  ```
  该命令仅写入当前用户 `HKCU` 注册表（免管理员权限、无常驻进程、不监听端口），由 Chrome 按需启动 `yundian-cli.exe native-host` 完成原子写入、索引增量同步并唤起 `yundian-desktop.exe` 打开新笔记。

## 微信公众号专项处理

- 定位 `#js_content` 克隆清洗，不修改原网页。
- 自动回填 `data-src` / `data-actualsrc` / `data-original` 懒加载图片，通过 `declarativeNetRequest` 仅对扩展自身请求附加 `Referer: https://mp.weixin.qq.com/` 绕过 `mmbiz.qpic.cn` 防盗链并下载至 `./assets/`。
- 自动剔除隐藏广告、1×1 追踪像素、二维码、音频挂件及文末「往期推荐 / 点击关注」营销区块。
- 自动去除 `.code-snippet__fix` 行号栏，还原带语言标识的围栏代码块。
- 完整解码 HTML 实体（修复 `\x26quot;` 问题），生成兼容 Yundian / Obsidian 的标准 YAML Frontmatter。

## 开发与测试

```powershell
npm --prefix apps/web-clipper run typecheck
npm --prefix apps/web-clipper test
npm --prefix apps/web-clipper run build
```
