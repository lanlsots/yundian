import { useEffect, useState } from 'react';
import { CheckCircle2, FolderOpen, Save, Terminal } from 'lucide-react';
import { clearVaultDirHandle, saveVaultDirHandle } from '../offscreen/idb';
import { loadSettings, saveSettings } from '../shared/storage';
import type { ClipperSettings, NativePingResult, RuntimeMessage } from '../shared/types';
import { parseTagsInput } from '../shared/utils';

export function Options() {
  const [settings, setSettings] = useState<ClipperSettings | null>(null);
  const [nativePing, setNativePing] = useState<NativePingResult | null>(null);
  const [tagsText, setTagsText] = useState('clippings');
  const [savedMsg, setSavedMsg] = useState('');
  const [dirMsg, setDirMsg] = useState('');

  const extId = typeof chrome !== 'undefined' && chrome.runtime?.id ? chrome.runtime.id : '<扩展ID>';

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      setSettings(s);
      setTagsText(s.defaultTags.join(', '));
      document.documentElement.dataset.theme = s.theme;
      const ping = (await chrome.runtime
        .sendMessage({ type: 'PING_NATIVE' } satisfies RuntimeMessage)
        .catch(() => ({ ok: false }))) as NativePingResult;
      setNativePing(ping);
    })();
  }, []);

  if (!settings) return null;

  const handleSave = async () => {
    const next = await saveSettings({
      ...settings,
      defaultTags: parseTagsInput(tagsText),
    });
    setSettings(next);
    document.documentElement.dataset.theme = next.theme;
    setSavedMsg('设置已保存');
    setTimeout(() => setSavedMsg(''), 2000);
  };

  const handlePickVaultDir = async () => {
    try {
      const picker = (window as unknown as {
        showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
      }).showDirectoryPicker;
      if (!picker) {
        setDirMsg('当前浏览器不支持 File System Access API，请使用 Chrome / Edge');
        return;
      }
      const handle = await picker({ mode: 'readwrite' });
      await saveVaultDirHandle(handle);
      const next = await saveSettings({ vaultDirName: handle.name });
      setSettings(next);
      setDirMsg(`已授权目录：${handle.name}`);
    } catch {
      setDirMsg('已取消选择目录');
    }
  };

  const handleClearVaultDir = async () => {
    await clearVaultDirHandle();
    const next = await saveSettings({ vaultDirName: '' });
    setSettings(next);
    setDirMsg('已清除浏览器目录授权');
  };

  const installCmd = `powershell -ExecutionPolicy Bypass -File scripts/install_clipper_host.ps1 -ExtensionId ${extId}`;

  return (
    <div className="yc-options">
      <div className="yc-card" style={{ padding: '18px 20px', gap: 14 }}>
        <div className="yc-row">
          <div className="yc-brand" style={{ fontSize: 16 }}>
            <img src="icons/icon48.png" alt="Yundian" style={{ width: 26, height: 26 }} />
            <span>Yundian Web Clipper 设置</span>
          </div>
          {nativePing?.ok ? (
            <span className="yc-badge yc-badge-ok">Native Host 已连接 (v{nativePing.version})</span>
          ) : (
            <span className="yc-badge yc-badge-warn">未检测到 Native Host</span>
          )}
        </div>

        <div className="yc-grid-2">
          <div className="yc-field">
            <label className="yc-label">默认保存子目录</label>
            <input
              className="yc-input yc-mono"
              value={settings.folder}
              onChange={(e) => setSettings({ ...settings, folder: e.target.value })}
            />
          </div>
          <div className="yc-field">
            <label className="yc-label">默认标签（逗号分隔）</label>
            <input
              className="yc-input"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
            />
          </div>
        </div>

        <div className="yc-field">
          <label className="yc-label">Native Host 目标 Vault 绝对路径（留空则自动使用 Yundian 最近打开的库）</label>
          <input
            className="yc-input yc-mono"
            value={settings.vaultPath}
            placeholder={nativePing?.last_vault_path ?? '例如 E:\\MyVault'}
            onChange={(e) => setSettings({ ...settings, vaultPath: e.target.value })}
          />
        </div>

        <div className="yc-field">
          <label className="yc-label">主题</label>
          <select
            className="yc-select"
            style={{ width: 180 }}
            value={settings.theme}
            onChange={(e) =>
              setSettings({ ...settings, theme: e.target.value as ClipperSettings['theme'] })
            }
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label className="yc-check">
            <input
              type="checkbox"
              checked={settings.downloadImages}
              onChange={(e) => setSettings({ ...settings, downloadImages: e.target.checked })}
            />
            <span>默认下载网页与公众号正文图片到本地 ./assets/</span>
          </label>
          <label className="yc-check">
            <input
              type="checkbox"
              checked={settings.openInApp}
              onChange={(e) => setSettings({ ...settings, openInApp: e.target.checked })}
            />
            <span>保存完成后自动唤起 Yundian（云点）打开预览</span>
          </label>
          <label className="yc-check">
            <input
              type="checkbox"
              checked={settings.datePrefix}
              onChange={(e) => setSettings({ ...settings, datePrefix: e.target.checked })}
            />
            <span>默认在文件名开头添加日期前缀（YYYY-MM-DD-）</span>
          </label>
        </div>

        <div className="yc-row">
          <button type="button" className="yc-btn yc-btn-primary" onClick={() => void handleSave()}>
            <Save size={14} />
            <span>保存设置</span>
          </button>
          {savedMsg && (
            <span className="yc-badge yc-badge-ok">
              <CheckCircle2 size={12} />
              {savedMsg}
            </span>
          )}
        </div>
      </div>

      <div className="yc-card" style={{ marginTop: 14, padding: '16px 20px', gap: 10 }}>
        <div className="yc-row">
          <span style={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <FolderOpen size={15} />
            模式 A：浏览器目录直写（零安装）
          </span>
          {settings.vaultDirName && (
            <span className="yc-badge yc-badge-ok">已绑定：{settings.vaultDirName}</span>
          )}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          使用 Chrome / Edge 原生 File System Access API 授权你的知识库文件夹，无需安装任何后台程序。
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="yc-btn" onClick={() => void handlePickVaultDir()}>
            选择本地 Vault 目录…
          </button>
          {settings.vaultDirName && (
            <button type="button" className="yc-btn" onClick={() => void handleClearVaultDir()}>
              清除授权
            </button>
          )}
        </div>
        {dirMsg && <div className="yc-banner yc-banner-ok">{dirMsg}</div>}
      </div>

      <div className="yc-card" style={{ marginTop: 14, padding: '16px 20px', gap: 10 }}>
        <div style={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Terminal size={15} />
          模式 B：启用 Native Host（无弹窗写入 + 自动在云点打开）
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          在 Yundian 仓库目录运行以下命令（写入当前用户 HKCU 注册表，无需管理员权限、无常驻进程、不监听端口）：
        </div>
        <code className="yc-code">{installCmd}</code>
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          当前扩展 ID：<span className="yc-mono">{extId}</span>
        </div>
      </div>
    </div>
  );
}
