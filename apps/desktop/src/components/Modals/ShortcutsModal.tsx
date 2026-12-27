import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { t } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

interface ShortcutGroup {
  titleZh: string;
  titleEn: string;
  items: { keys: string; zh: string; en: string }[];
}

const GROUPS: ShortcutGroup[] = [
  {
    titleZh: '导航与窗口',
    titleEn: 'Navigation & Window',
    items: [
      { keys: 'Ctrl + K / P', zh: '打开搜索与命令面板', en: 'Open search & command palette' },
      { keys: 'Ctrl + O', zh: '打开单篇 Markdown 文件', en: 'Open standalone Markdown file' },
      { keys: 'Alt + ← / →', zh: '标签浏览历史后退 / 前进', en: 'Navigate back / forward' },
      { keys: 'Ctrl + Shift + G', zh: '打开知识图谱', en: 'Open Knowledge Graph' },
      { keys: 'Ctrl + Shift + H', zh: '打开工作台', en: 'Open Workbench' },
      { keys: 'Ctrl + ,', zh: '打开设置', en: 'Open Settings' },
      { keys: 'Ctrl + /', zh: '打开快捷键速查表', en: 'Open shortcut cheat sheet' },
    ],
  },
  {
    titleZh: '编辑与阅读',
    titleEn: 'Editing & Reading',
    items: [
      { keys: 'Ctrl + F / H', zh: '页内查找 / 替换', en: 'Find / Replace in note' },
      { keys: 'Ctrl + Shift + M', zh: '切换实时 / 源码 / 阅读模式', en: 'Cycle Live / Source / Reading mode' },
      { keys: 'Ctrl + \\', zh: '切换专注写作模式', en: 'Toggle Focus mode' },
      { keys: 'Ctrl + Shift + D', zh: '打开或创建今日日记', en: 'Open or create Daily Note' },
      { keys: 'Ctrl + V', zh: '粘贴剪贴板截图至 assets/', en: 'Paste clipboard image into assets/' },
      { keys: '/', zh: '打开斜杠菜单（含模板）', en: 'Open slash menu (incl. templates)' },
      { keys: '[[ / ![[ / #', zh: '触发双链 / 嵌入 / 标签补全', en: 'Wikilink / embed / tag autocomplete' },
    ],
  },
  {
    titleZh: '鼠标与文件操作',
    titleEn: 'Mouse & Files',
    items: [
      { keys: '拖拽 .md / 文件夹', zh: '打开单篇笔记或切换知识库', en: 'Open .md file or switch vault' },
      { keys: '拖拽图片', zh: '导入当前库 assets/ 并插入引用', en: 'Import image into assets/ and embed' },
      { keys: '标签中键 / 右键', zh: '关闭标签 / 批关 / 右侧分屏对照', en: 'Close / batch close / split pane' },
      { keys: '侧栏边缘拖拽', zh: '调整左右面板宽度（双击重置）', en: 'Resize side panels (double-click resets)' },
    ],
  },
];

export function ShortcutsModal() {
  const open = useAppStore((s) => s.shortcutsOpen);
  const setOpen = useAppStore((s) => s.setShortcutsOpen);
  const lang = useAppStore((s) => s.settings.language);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-4"
      onMouseDown={() => setOpen(false)}
    >
      <div
        data-testid="shortcuts-modal"
        className="w-full max-w-3xl max-h-[84vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Keyboard size={15} className="text-[var(--accent)]" />
            <h3 className="text-[14px] font-semibold">{t(lang, 'shortcutsTitle')}</h3>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-5 text-[12.5px]">
          {GROUPS.map((group, idx) => {
            const fullWidth = idx === GROUPS.length - 1 && GROUPS.length % 2 === 1;
            return (
              <div
                key={group.titleEn}
                className={`space-y-2${fullWidth ? ' md:col-span-2' : ''}`}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {lang === 'zh-CN' ? group.titleZh : group.titleEn}
                </div>
                <div
                  className={`rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] ${
                    fullWidth
                      ? 'grid grid-cols-1 md:grid-cols-2 md:divide-x divide-[var(--border-subtle)]'
                      : 'divide-y divide-[var(--border-subtle)]'
                  }`}
                >
                  {group.items.map((item) => (
                    <div
                      key={item.keys}
                      className={`flex items-center justify-between gap-3 px-3 py-2${
                        fullWidth ? ' border-b border-[var(--border-subtle)] last:border-b-0 md:[&:nth-last-child(-n+2)]:border-b-0' : ''
                      }`}
                    >
                      <span className="text-[var(--text-secondary)]">
                        {lang === 'zh-CN' ? item.zh : item.en}
                      </span>
                      <kbd className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-mono text-[var(--text-primary)] whitespace-nowrap">
                        {item.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
