import { useEffect, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { openSearchPanel } from '@codemirror/search';
import {
  AlertCircle,
  AlertTriangle,
  Bold,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Code,
  Code2,
  Columns2,
  Columns3,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  GanttChart,
  GitBranch,
  Hash,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image as ImageIcon,
  Info,
  Italic,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Minus,
  Network,
  PieChart,
  Plus,
  Printer,
  Quote,
  Redo2,
  Search,
  Sigma,
  SquareCode,
  Strikethrough,
  Table,
  Undo2,
  Workflow,
  Copy,
} from 'lucide-react';
import { type Lang, t } from '../../i18n';
import { buildNoteExportHtml, sanitizeFileStem } from '../../lib/exportNote';
import { api, hasBackend } from '../../lib/ipc';
import { useAppStore } from '../../store/useAppStore';
import {
  type ActiveFormats,
  type BlockTemplateId,
  runBlockTemplate,
  runEmbedDatabase,
  runHorizontalRule,
  runInlineWrap,
  runInsertImage,
  runInsertLink,
  runInsertTag,
  runInsertWikilink,
  runLinePrefix,
  runRedo,
  runUndo,
} from './editorCommands';

const TOOLBAR_STORAGE_KEY = 'yundian.editorToolbarVisible';

interface EditorToolbarProps {
  getView: () => EditorView | null;
  activeFormats: ActiveFormats;
  lang: Lang;
  onRequestNewDb: () => void;
}

interface IconButtonProps {
  icon: React.ReactNode;
  label: string;
  hint: string;
  active?: boolean;
  onClick: () => void;
  testId?: string;
}

function ToolbarButton({ icon, label, hint, active, onClick, testId }: IconButtonProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      aria-pressed={active !== undefined ? active : undefined}
      title={hint}
      onMouseDown={(e) => {
        // Keep CodeMirror focus & selection intact when clicking a toolbar button.
        e.preventDefault();
      }}
      onClick={onClick}
      className={`yd-tb-btn${active ? ' active' : ''}`}
    >
      {icon}
    </button>
  );
}

function ToolbarDivider() {
  return <span className="yd-tb-divider" aria-hidden="true" />;
}

export function EditorToolbar({
  getView,
  activeFormats,
  lang,
  onRequestNewDb,
}: EditorToolbarProps) {
  const databases = useAppStore((s) => s.databases);
  const editorMode = useAppStore((s) => s.editorMode);
  const setEditorMode = useAppStore((s) => s.setEditorMode);
  const outlineOpen = useAppStore((s) => s.outlineOpen);
  const toggleOutlineOpen = useAppStore((s) => s.toggleOutlineOpen);
  const zenMode = useAppStore((s) => s.zenMode);
  const toggleZenMode = useAppStore((s) => s.toggleZenMode);
  const pushToast = useAppStore((s) => s.pushToast);
  const [visible, setVisible] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TOOLBAR_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const exportRef = useRef<HTMLDivElement | null>(null);

  const setToolbarVisible = (next: boolean) => {
    setVisible(next);
    setMenuOpen(false);
    try {
      window.localStorage.setItem(TOOLBAR_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage errors in restricted WebViews.
    }
  };

  useEffect(() => {
    if (!menuOpen && !exportOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setExportOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen, exportOpen]);

  const handleExportHtml = async () => {
    setExportOpen(false);
    const note = useAppStore.getState().activeNote;
    if (!note) return;
    const html = buildNoteExportHtml(note.title, note.content);
    const fileName = `${sanitizeFileStem(note.title)}.html`;
    try {
      if (hasBackend()) {
        const dest = await api.dialogSaveHtml(fileName, html);
        if (dest) pushToast('success', `${t(lang, 'exportedHtml')}: ${dest}`);
      } else {
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        pushToast('success', t(lang, 'exportedHtml'));
      }
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  const handleCopyMarkdown = async () => {
    setExportOpen(false);
    const note = useAppStore.getState().activeNote;
    if (!note) return;
    try {
      await navigator.clipboard.writeText(note.content);
      pushToast('success', t(lang, 'copiedMarkdown'));
    } catch {
      pushToast('error', lang === 'zh-CN' ? '复制失败' : 'Copy failed');
    }
  };

  const withView = (fn: (view: EditorView) => void) => {
    const view = getView();
    if (!view) return;
    fn(view);
  };

  const insertTemplate = (id: BlockTemplateId) => {
    setMenuOpen(false);
    withView((v) => runBlockTemplate(v, id, lang));
  };

  const modeControls = (
    <div className="yd-tb-mode-group">
      <ToolbarButton
        testId="tb-find"
        icon={<Search size={13.5} />}
        label={t(lang, 'findInNote')}
        hint={`${t(lang, 'findInNote')} (Ctrl+F / Ctrl+H)`}
        onClick={() => withView((v) => openSearchPanel(v))}
      />
      <ToolbarButton
        testId="tb-outline"
        icon={<List size={13.5} />}
        label={t(lang, 'outline')}
        hint={t(lang, 'outline')}
        active={outlineOpen}
        onClick={toggleOutlineOpen}
      />
      <div className="yd-wb-seg" role="group" aria-label="Editor mode">
        {(
          [
            { id: 'live', label: t(lang, 'editorModeLive'), icon: <Eye size={11} /> },
            { id: 'source', label: t(lang, 'editorModeSource'), icon: <Code2 size={11} /> },
            { id: 'reading', label: t(lang, 'editorModeReading'), icon: <BookOpen size={11} /> },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            data-testid={`editor-mode-${m.id}`}
            title={`${m.label} (Ctrl+Shift+M)`}
            className={`inline-flex items-center gap-1${editorMode === m.id ? ' active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setEditorMode(m.id)}
          >
            {m.icon}
            <span>{m.label}</span>
          </button>
        ))}
      </div>
      <div className="relative" ref={exportRef}>
        <ToolbarButton
          testId="tb-export"
          icon={<Download size={13.5} />}
          label={t(lang, 'exportLabel')}
          hint={t(lang, 'exportLabel')}
          active={exportOpen}
          onClick={() => setExportOpen((prev) => !prev)}
        />
        {exportOpen && (
          <div className="yd-tb-popover" style={{ right: 0, minWidth: 176 }} role="menu">
            <div className="yd-tb-popover-group">
              <MenuRow
                icon={<FileCode2 size={13} />}
                title={t(lang, 'exportHtml')}
                meta=".html"
                onClick={() => void handleExportHtml()}
              />
              <MenuRow
                icon={<Printer size={13} />}
                title={t(lang, 'exportPrintPdf')}
                meta="PDF"
                onClick={() => {
                  setExportOpen(false);
                  window.print();
                }}
              />
              <MenuRow
                icon={<Copy size={13} />}
                title={t(lang, 'copyMarkdown')}
                meta=".md"
                onClick={() => void handleCopyMarkdown()}
              />
            </div>
          </div>
        )}
      </div>
      <ToolbarButton
        testId="editor-zen-btn"
        icon={zenMode ? <Minimize2 size={13.5} /> : <Maximize2 size={13.5} />}
        label={zenMode ? t(lang, 'exitZenMode') : t(lang, 'zenMode')}
        hint={`${zenMode ? t(lang, 'exitZenMode') : t(lang, 'zenMode')} (Ctrl+\\)`}
        active={zenMode}
        onClick={toggleZenMode}
      />
    </div>
  );

  if (editorMode === 'reading') {
    return (
      <div role="toolbar" aria-label={t(lang, 'editorModeReading')} className="yd-editor-toolbar">
        <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] px-1">
          <BookOpen size={12.5} />
          <span>{t(lang, 'editorModeReading')}</span>
        </div>
        {modeControls}
      </div>
    );
  }

  if (!visible) {
    return (
      <div className="relative h-0 shrink-0 z-10">
        <div className="absolute top-2 right-3 flex items-center gap-1">
          <button
            type="button"
            data-testid="tb-expand"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setToolbarVisible(true)}
            className="flex items-center gap-1 h-6 px-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] shadow-[var(--shadow-sm)] cursor-pointer transition-colors"
            title={t(lang, 'tbShowToolbar')}
          >
            <ChevronDown size={12} />
            <span>{t(lang, 'tbShowToolbar')}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="toolbar"
      aria-label={t(lang, 'tbShowToolbar')}
      className="yd-editor-toolbar"
    >
      <div className="yd-tb-scroll">
        {/* History */}
        <ToolbarButton
          testId="tb-undo"
          icon={<Undo2 size={14} />}
          label={t(lang, 'tbUndo')}
          hint={`${t(lang, 'tbUndo')} (Ctrl+Z)`}
          onClick={() => withView(runUndo)}
        />
        <ToolbarButton
          testId="tb-redo"
          icon={<Redo2 size={14} />}
          label={t(lang, 'tbRedo')}
          hint={`${t(lang, 'tbRedo')} (Ctrl+Y)`}
          onClick={() => withView(runRedo)}
        />

        <ToolbarDivider />

        {/* Headings */}
        <ToolbarButton
          testId="tb-h1"
          icon={<Heading1 size={15} />}
          label={t(lang, 'tbH1')}
          hint={`${t(lang, 'tbH1')} · # `}
          active={activeFormats.h1}
          onClick={() => withView((v) => runLinePrefix(v, 'h1'))}
        />
        <ToolbarButton
          testId="tb-h2"
          icon={<Heading2 size={15} />}
          label={t(lang, 'tbH2')}
          hint={`${t(lang, 'tbH2')} · ## `}
          active={activeFormats.h2}
          onClick={() => withView((v) => runLinePrefix(v, 'h2'))}
        />
        <ToolbarButton
          testId="tb-h3"
          icon={<Heading3 size={15} />}
          label={t(lang, 'tbH3')}
          hint={`${t(lang, 'tbH3')} · ### `}
          active={activeFormats.h3}
          onClick={() => withView((v) => runLinePrefix(v, 'h3'))}
        />

        <ToolbarDivider />

        {/* Inline formatting */}
        <ToolbarButton
          testId="tb-bold"
          icon={<Bold size={14} />}
          label={t(lang, 'tbBold')}
          hint={`${t(lang, 'tbBold')} · **text** (Ctrl+B)`}
          active={activeFormats.bold}
          onClick={() => withView((v) => runInlineWrap(v, 'bold', lang))}
        />
        <ToolbarButton
          testId="tb-italic"
          icon={<Italic size={14} />}
          label={t(lang, 'tbItalic')}
          hint={`${t(lang, 'tbItalic')} · *text* (Ctrl+I)`}
          active={activeFormats.italic}
          onClick={() => withView((v) => runInlineWrap(v, 'italic', lang))}
        />
        <ToolbarButton
          testId="tb-strike"
          icon={<Strikethrough size={14} />}
          label={t(lang, 'tbStrike')}
          hint={`${t(lang, 'tbStrike')} · ~~text~~ (Ctrl+Shift+X)`}
          active={activeFormats.strike}
          onClick={() => withView((v) => runInlineWrap(v, 'strike', lang))}
        />
        <ToolbarButton
          testId="tb-highlight"
          icon={<Highlighter size={14} />}
          label={t(lang, 'tbHighlight')}
          hint={`${t(lang, 'tbHighlight')} · ==text== (Ctrl+Shift+H)`}
          active={activeFormats.highlight}
          onClick={() => withView((v) => runInlineWrap(v, 'highlight', lang))}
        />
        <ToolbarButton
          testId="tb-inline-code"
          icon={<Code size={14} />}
          label={t(lang, 'tbInlineCode')}
          hint={`${t(lang, 'tbInlineCode')} · \`code\` (Ctrl+E)`}
          active={activeFormats.code}
          onClick={() => withView((v) => runInlineWrap(v, 'code', lang))}
        />
        <ToolbarButton
          testId="tb-inline-math"
          icon={<Sigma size={14} />}
          label={t(lang, 'tbInlineMath')}
          hint={`${t(lang, 'tbInlineMath')} · $x^2$`}
          active={activeFormats.inlineMath}
          onClick={() => withView((v) => runInlineWrap(v, 'inlineMath', lang))}
        />

        <ToolbarDivider />

        {/* Lists & structure */}
        <ToolbarButton
          testId="tb-bullet"
          icon={<List size={15} />}
          label={t(lang, 'tbBullet')}
          hint={`${t(lang, 'tbBullet')} · - `}
          active={activeFormats.bullet}
          onClick={() => withView((v) => runLinePrefix(v, 'bullet'))}
        />
        <ToolbarButton
          testId="tb-ordered"
          icon={<ListOrdered size={15} />}
          label={t(lang, 'tbOrdered')}
          hint={`${t(lang, 'tbOrdered')} · 1. `}
          active={activeFormats.ordered}
          onClick={() => withView((v) => runLinePrefix(v, 'ordered'))}
        />
        <ToolbarButton
          testId="tb-todo"
          icon={<ListTodo size={15} />}
          label={t(lang, 'tbTodo')}
          hint={`${t(lang, 'tbTodo')} · - [ ] `}
          active={activeFormats.todo}
          onClick={() => withView((v) => runLinePrefix(v, 'todo'))}
        />
        <ToolbarButton
          testId="tb-quote"
          icon={<Quote size={14} />}
          label={t(lang, 'tbQuote')}
          hint={`${t(lang, 'tbQuote')} · > `}
          active={activeFormats.quote}
          onClick={() => withView((v) => runLinePrefix(v, 'quote'))}
        />
        <ToolbarButton
          testId="tb-divider"
          icon={<Minus size={14} />}
          label={t(lang, 'tbDivider')}
          hint={`${t(lang, 'tbDivider')} · ---`}
          onClick={() => withView(runHorizontalRule)}
        />

        <ToolbarDivider />

        {/* Links & media */}
        <ToolbarButton
          testId="tb-wikilink"
          icon={<Link2 size={14} />}
          label={t(lang, 'tbWikilink')}
          hint={`${t(lang, 'tbWikilink')} · [[note]]`}
          onClick={() => withView(runInsertWikilink)}
        />
        <ToolbarButton
          testId="tb-link"
          icon={<ExternalLink size={14} />}
          label={t(lang, 'tbLink')}
          hint={`${t(lang, 'tbLink')} · [text](url)`}
          onClick={() => withView((v) => runInsertLink(v, lang))}
        />
        <ToolbarButton
          testId="tb-image"
          icon={<ImageIcon size={14} />}
          label={t(lang, 'tbImage')}
          hint={`${t(lang, 'tbImage')} · ![alt](url)`}
          onClick={() => withView((v) => runInsertImage(v, lang))}
        />
        <ToolbarButton
          testId="tb-tag"
          icon={<Hash size={14} />}
          label={t(lang, 'tbTag')}
          hint={`${t(lang, 'tbTag')} · #tag`}
          onClick={() => withView(runInsertTag)}
        />

        <ToolbarDivider />

        {/* Rich blocks */}
        <ToolbarButton
          testId="tb-table"
          icon={<Table size={14} />}
          label={t(lang, 'tbTable')}
          hint={`${t(lang, 'tbTable')} · | A | B |`}
          onClick={() => insertTemplate('table')}
        />
        <ToolbarButton
          testId="tb-codeblock"
          icon={<SquareCode size={14} />}
          label={t(lang, 'tbCodeBlock')}
          hint={`${t(lang, 'tbCodeBlock')} · \`\`\`ts`}
          onClick={() => insertTemplate('code')}
        />
        <ToolbarButton
          testId="tb-callout"
          icon={<MessageSquareText size={14} />}
          label={t(lang, 'tbCallout')}
          hint={`${t(lang, 'tbCallout')} · > [!note]`}
          onClick={() => insertTemplate('callout-note')}
        />
        <ToolbarButton
          testId="tb-flowchart"
          icon={<GitBranch size={14} />}
          label={t(lang, 'tbFlowchart')}
          hint={`${t(lang, 'tbFlowchart')} · Mermaid flowchart`}
          onClick={() => insertTemplate('mermaid-flowchart')}
        />
        <ToolbarButton
          testId="tb-mathblock"
          icon={<span className="font-serif text-[13px] font-semibold leading-none">∑</span>}
          label={t(lang, 'tbMathBlock')}
          hint={`${t(lang, 'tbMathBlock')} · $$...$$`}
          onClick={() => insertTemplate('math')}
        />
        <ToolbarButton
          testId="tb-columns2"
          icon={<Columns2 size={14} />}
          label={t(lang, 'tbColumns2')}
          hint={`${t(lang, 'tbColumns2')} · :::columns`}
          onClick={() => insertTemplate('columns-2')}
        />
      </div>

      {/* Pinned right controls outside horizontal scroll so the popover is never clipped */}
      <div className="flex items-center gap-0.5 shrink-0 pl-1 border-l border-[var(--border-subtle)]">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            data-testid="tb-more"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenuOpen((prev) => !prev)}
            className={`yd-tb-more-btn${menuOpen ? ' active' : ''}`}
            title={t(lang, 'tbMore')}
          >
            <Plus size={13} />
            <span>{t(lang, 'tbMore')}</span>
            <ChevronDown size={11} className="opacity-70" />
          </button>

          {menuOpen && (
            <div className="yd-tb-popover" role="menu">
              <div className="yd-tb-popover-group">
                <div className="yd-tb-popover-label">{t(lang, 'tbGroupCallouts')}</div>
                <MenuRow
                  icon={<Info size={13} className="text-[var(--accent)]" />}
                  title={t(lang, 'tbCalloutNote')}
                  meta="[!note]"
                  onClick={() => insertTemplate('callout-note')}
                />
                <MenuRow
                  icon={<Lightbulb size={13} className="text-[var(--success)]" />}
                  title={t(lang, 'tbCalloutTip')}
                  meta="[!tip]"
                  onClick={() => insertTemplate('callout-tip')}
                />
                <MenuRow
                  icon={<AlertTriangle size={13} className="text-[var(--warning)]" />}
                  title={t(lang, 'tbCalloutWarning')}
                  meta="[!warning]"
                  onClick={() => insertTemplate('callout-warning')}
                />
                <MenuRow
                  icon={<AlertCircle size={13} className="text-[var(--danger)]" />}
                  title={t(lang, 'tbCalloutDanger')}
                  meta="[!danger]"
                  onClick={() => insertTemplate('callout-danger')}
                />
              </div>

              <div className="yd-tb-popover-group">
                <div className="yd-tb-popover-label">{t(lang, 'tbGroupDiagrams')}</div>
                <MenuRow
                  icon={<Workflow size={13} />}
                  title={t(lang, 'tbSequence')}
                  meta="sequence"
                  onClick={() => insertTemplate('mermaid-sequence')}
                />
                <MenuRow
                  icon={<Network size={13} />}
                  title={t(lang, 'tbMindmap')}
                  meta="mindmap"
                  onClick={() => insertTemplate('mermaid-mindmap')}
                />
                <MenuRow
                  icon={<GanttChart size={13} />}
                  title={t(lang, 'tbGantt')}
                  meta="gantt"
                  onClick={() => insertTemplate('mermaid-gantt')}
                />
                <MenuRow
                  icon={<PieChart size={13} />}
                  title={t(lang, 'tbPie')}
                  meta="pie"
                  onClick={() => insertTemplate('mermaid-pie')}
                />
                <MenuRow
                  icon={<GitBranch size={13} />}
                  title={t(lang, 'tbState')}
                  meta="state"
                  onClick={() => insertTemplate('mermaid-state')}
                />
                <MenuRow
                  icon={<Table size={13} />}
                  title={t(lang, 'tbEr')}
                  meta="erDiagram"
                  onClick={() => insertTemplate('mermaid-er')}
                />
              </div>

              <div className="yd-tb-popover-group">
                <div className="yd-tb-popover-label">{t(lang, 'tbGroupLayout')}</div>
                <MenuRow
                  icon={<Columns3 size={13} />}
                  title={t(lang, 'tbColumns3')}
                  meta=":::columns"
                  onClick={() => insertTemplate('columns-3')}
                />
                {databases.slice(0, 5).map((db) => (
                  <MenuRow
                    key={db.rel_path}
                    icon={<Database size={13} className="text-[var(--accent)]" />}
                    title={`${t(lang, 'tbEmbedDb')}: ${db.name}`}
                    meta="![[db]]"
                    onClick={() => {
                      setMenuOpen(false);
                      withView((v) => runEmbedDatabase(v, db.rel_path));
                    }}
                  />
                ))}
                <MenuRow
                  icon={<Plus size={13} />}
                  title={t(lang, 'tbNewDb')}
                  meta=".ydbase"
                  onClick={() => {
                    setMenuOpen(false);
                    onRequestNewDb();
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {modeControls}

        <button
          type="button"
          data-testid="tb-collapse"
          aria-label={t(lang, 'tbHideToolbar')}
          title={t(lang, 'tbHideToolbar')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setToolbarVisible(false)}
          className="yd-tb-btn"
        >
          <ChevronUp size={14} />
        </button>
      </div>
    </div>
  );
}

function MenuRow({
  icon,
  title,
  meta,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  meta: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="yd-tb-menu-item"
    >
      <span className="flex items-center gap-2 min-w-0 truncate">
        <span className="shrink-0 text-[var(--text-secondary)]">{icon}</span>
        <span className="truncate">{title}</span>
      </span>
      <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0 pl-2">
        {meta}
      </span>
    </button>
  );
}
