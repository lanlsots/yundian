import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Save,
  Settings,
  User,
} from 'lucide-react';
import { articleToMarkdown } from '../markdown/convert';
import { loadSettings, saveSettings } from '../shared/storage';
import type {
  ClipperSettings,
  ExtractedArticle,
  NativePingResult,
  RuntimeMessage,
  SaveClipOutcome,
} from '../shared/types';
import { parseTagsInput } from '../shared/utils';

function applyTheme(theme: ClipperSettings['theme']) {
  document.documentElement.dataset.theme = theme;
}

export function Popup() {
  const [loading, setLoading] = useState(true);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [article, setArticle] = useState<ExtractedArticle | null>(null);
  const [settings, setSettings] = useState<ClipperSettings | null>(null);
  const [nativePing, setNativePing] = useState<NativePingResult | null>(null);

  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState('Clippings');
  const [tagsText, setTagsText] = useState('clippings');
  const [downloadImages, setDownloadImages] = useState(true);
  const [openInApp, setOpenInApp] = useState(true);
  const [datePrefix, setDatePrefix] = useState(false);

  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<SaveClipOutcome | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const s = await loadSettings();
      if (!active) return;
      setSettings(s);
      applyTheme(s.theme);
      setFolder(s.folder);
      setDownloadImages(s.downloadImages);
      setOpenInApp(s.openInApp);
      setDatePrefix(s.datePrefix);

      const [pingResp, extResp] = await Promise.all([
        chrome.runtime.sendMessage({ type: 'PING_NATIVE' } satisfies RuntimeMessage).catch(() => ({ ok: false })),
        chrome.runtime.sendMessage({ type: 'EXTRACT_ACTIVE_TAB' } satisfies RuntimeMessage).catch((e) => ({ ok: false, error: String(e) })),
      ]);

      if (!active) return;
      setNativePing((pingResp as NativePingResult) ?? { ok: false });

      if (extResp?.ok && extResp.article) {
        const art = extResp.article as ExtractedArticle;
        setArticle(art);
        setTitle(art.title);
        const mergedTags = Array.from(new Set([...s.defaultTags, ...art.suggestedTags]));
        setTagsText(mergedTags.join(', '));
      } else {
        setExtractError(extResp?.error ?? '未能提取当前网页正文');
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (preferMode: 'auto' | 'zip' = 'auto') => {
    if (!article || busy) return;
    setBusy(true);
    setOutcome(null);
    const tags = parseTagsInput(tagsText);
    await saveSettings({ folder, downloadImages, openInApp, datePrefix });
    try {
      const placeholderMap = new Map<number, string>();
      if (downloadImages) {
        for (const ref of article.images) {
          placeholderMap.set(ref.index, `__YD_IMG_${ref.index}__`);
        }
      }
      const markdownTemplate = articleToMarkdown(article, {
        title: title.trim() || article.title,
        tags,
        imageUrlMap: downloadImages ? placeholderMap : undefined,
      });

      const res = (await chrome.runtime.sendMessage({
        type: 'SAVE_CLIP',
        article,
        markdownTemplate,
        overrides: {
          title: title.trim() || article.title,
          folder,
          tags,
          downloadImages,
          openInApp,
          datePrefix,
          vaultPath: settings?.vaultPath ?? '',
        },
        preferMode,
      } satisfies RuntimeMessage)) as SaveClipOutcome | undefined;
      if (!res || typeof res.ok !== 'boolean') {
        throw new Error('后台服务未返回保存结果，请在扩展管理页刷新插件后重试');
      }
      setOutcome(res);
    } catch (e) {
      setOutcome({
        ok: false,
        mode: 'zip',
        imagesSaved: 0,
        imagesFailed: 0,
        openedInApp: false,
        warnings: [],
        error: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!article) return;
    const md = articleToMarkdown(article, {
      title: title.trim() || article.title,
      tags: parseTagsInput(tagsText),
    });
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const openOptions = () => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open('options.html', '_blank');
    }
  };

  const nativeReady = Boolean(nativePing?.ok);

  return (
    <div className="yc-popup">
      <header className="yc-header">
        <div className="yc-brand">
          <img src="icons/icon48.png" alt="Yundian" />
          <span>云点剪藏</span>
        </div>
        <button
          type="button"
          className="yc-icon-btn"
          title="插件设置"
          onClick={openOptions}
        >
          <Settings size={15} />
        </button>
      </header>

      <main className="yc-body">
        {loading ? (
          <div className="yc-center">
            <Loader2 size={20} className="yc-spin" />
            <span>正在解析网页正文…</span>
          </div>
        ) : extractError ? (
          <div className="yc-banner yc-banner-err">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <AlertCircle size={14} />
              <span>无法剪藏此页面</span>
            </div>
            <div style={{ marginTop: 4 }}>{extractError}</div>
          </div>
        ) : article ? (
          <>
            <div className="yc-card">
              <div className="yc-row">
                <span className="yc-badge">{article.siteLabel}</span>
                <div className="yc-meta">
                  {article.author && (
                    <span>
                      <User size={11} />
                      {article.author}
                    </span>
                  )}
                  <span>
                    <FileText size={11} />
                    {article.wordCount} 字
                  </span>
                  <span>
                    <ImageIcon size={11} />
                    {article.images.length} 图
                  </span>
                </div>
              </div>

              <div className="yc-field">
                <label className="yc-label" htmlFor="yc-title">标题</label>
                <input
                  id="yc-title"
                  data-testid="clip-title-input"
                  className="yc-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              {article.excerpt && (
                <div className="yc-excerpt">
                  <div className="yc-excerpt-text">{article.excerpt}</div>
                </div>
              )}
            </div>

            <div className="yc-card">
              <div className="yc-grid-2">
                <div className="yc-field">
                  <label className="yc-label" htmlFor="yc-folder">保存目录</label>
                  <input
                    id="yc-folder"
                    data-testid="clip-folder-input"
                    className="yc-input yc-mono"
                    value={folder}
                    onChange={(e) => setFolder(e.target.value)}
                    placeholder="Clippings"
                  />
                </div>
                <div className="yc-field">
                  <label className="yc-label" htmlFor="yc-tags">标签</label>
                  <input
                    id="yc-tags"
                    data-testid="clip-tags-input"
                    className="yc-input"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="clippings, wechat"
                  />
                </div>
              </div>

              <label className="yc-check">
                <input
                  type="checkbox"
                  checked={downloadImages}
                  onChange={(e) => setDownloadImages(e.target.checked)}
                />
                <span>下载正文图片到本地 ./assets/（防盗链）</span>
              </label>

              <label className="yc-check">
                <input
                  type="checkbox"
                  checked={nativeReady && openInApp}
                  disabled={!nativeReady}
                  onChange={(e) => setOpenInApp(e.target.checked)}
                />
                <span>保存后在 Yundian（云点）中打开预览</span>
              </label>

              <label className="yc-check">
                <input
                  type="checkbox"
                  checked={datePrefix}
                  onChange={(e) => setDatePrefix(e.target.checked)}
                />
                <span>文件名前添加日期（YYYY-MM-DD-）</span>
              </label>
            </div>

            <div
              className="yc-status"
              data-testid="clip-connection-status"
              title={!nativeReady && nativePing?.error ? nativePing.error : undefined}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <FolderOpen size={13} />
                {nativeReady ? (
                  <span className="yc-badge yc-badge-ok">已连接 Native Host</span>
                ) : (
                  <span className="yc-badge yc-badge-warn">浏览器目录 / ZIP 模式</span>
                )}
              </span>
              <button type="button" className="yc-link-btn" onClick={openOptions}>
                {nativeReady ? '管理' : '配置连接'}
              </button>
            </div>

            {outcome && (
              <div
                data-testid="clip-outcome"
                className={`yc-banner ${outcome.ok ? 'yc-banner-ok' : 'yc-banner-err'}`}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  {outcome.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                  <span>
                    {outcome.ok
                      ? outcome.mode === 'zip'
                        ? `已导出 ZIP：${outcome.relPath}`
                        : `已保存：${outcome.relPath}（${outcome.imagesSaved} 图）`
                      : `保存失败：${outcome.error}`}
                  </span>
                </div>
                {outcome.ok && outcome.absPath && (
                  <div style={{ marginTop: 4, fontSize: 10.5, fontFamily: 'monospace', wordBreak: 'break-all', opacity: 0.9 }}>
                    {outcome.absPath}
                  </div>
                )}
                {outcome.ok && outcome.mode === 'zip' && (
                  <div style={{ marginTop: 4, fontSize: 11 }}>
                    保存到浏览器“下载”目录，请解压或点上方「配置连接」直写知识库。
                  </div>
                )}
                {outcome.warnings.length > 0 && (
                  <div style={{ marginTop: 4, fontSize: 11, color: 'var(--warning)' }}>
                    {outcome.warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </main>

      {article && (
        <footer className="yc-footer">
          <button
            type="button"
            data-testid="clip-save-btn"
            className="yc-btn yc-btn-primary"
            disabled={busy}
            onClick={() => void handleSave('auto')}
          >
            <Save size={14} />
            <span>
              {busy
                ? '正在抓取图片并保存…'
                : nativeReady && openInApp
                  ? '保存并在云点中打开'
                  : '保存为 Markdown'}
            </span>
          </button>
          <div className="yc-grid-2">
            <button
              type="button"
              className="yc-btn"
              disabled={busy}
              onClick={() => void handleCopyMarkdown()}
            >
              <Copy size={13} />
              <span>{copied ? '已复制 MD' : '复制 Markdown'}</span>
            </button>
            <button
              type="button"
              className="yc-btn"
              disabled={busy}
              onClick={() => void handleSave('zip')}
            >
              <Download size={13} />
              <span>下载 ZIP 包</span>
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
