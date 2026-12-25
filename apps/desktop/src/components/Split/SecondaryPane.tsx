import { useEffect, useRef, useState } from 'react';
import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ArrowLeft, FileText, LayoutDashboard, Network, Table2, X } from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/ipc';
import type { OpenTab } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { DatabaseView } from '../Database/DatabaseView';
import { renderEmbeddedDatabase } from '../Database/EmbeddedDatabase';
import { columnsWidgetExtension } from '../Editor/columnsWidget';
import { embedWidgetExtension } from '../Editor/embedWidget';
import { codeHighlightExtension, livePreviewPlugin, resolveCodeLanguage } from '../Editor/livePreview';
import { richBlocksExtension } from '../Editor/richBlocks';
import { GraphView } from '../Graph/GraphView';

function ReadOnlyNotePreview({ relPath, standalone = false }: { relPath: string; standalone?: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const openTarget = useAppStore((s) => s.openTarget);
  const openDatabase = useAppStore((s) => s.openDatabase);
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setError(null);
    const reader = standalone ? api.standaloneRead(relPath) : api.noteRead(relPath);
    reader
      .then((doc) => {
        if (!cancelled) setContent(doc.content);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [relPath]);

  useEffect(() => {
    if (!hostRef.current || content === null) return;
    if (viewRef.current) {
      viewRef.current.destroy();
      viewRef.current = null;
    }
    const handleOpenLink = (raw: string) => {
      void openTarget(raw);
    };
    const state = EditorState.create({
      doc: content,
      extensions: [
        markdown({ codeLanguages: resolveCodeLanguage }),
        codeHighlightExtension(),
        EditorView.lineWrapping,
        EditorView.editable.of(false),
        EditorState.readOnly.of(true),
        columnsWidgetExtension({
          onOpenLink: handleOpenLink,
          slashSource: () => null,
          wikilinkSource: () => null,
        }),
        embedWidgetExtension(renderEmbeddedDatabase, (dbRel) => openDatabase(dbRel)),
        richBlocksExtension(handleOpenLink, true, () => useAppStore.getState().resolvedTheme),
        livePreviewPlugin(handleOpenLink, true),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [content, resolvedTheme, openDatabase, openTarget]);

  if (error) {
    return <div className="p-4 text-xs text-[var(--danger)]">{error}</div>;
  }
  if (content === null) {
    return <div className="p-4 text-xs text-[var(--text-muted)]">…</div>;
  }
  return <div ref={hostRef} className="yd-editor-wrap yd-editor-reading flex-1 min-h-0 overflow-hidden" />;
}

export function SecondaryPane({ tab }: { tab: OpenTab }) {
  const lang = useAppStore((s) => s.settings.language);
  const closeSplitPane = useAppStore((s) => s.closeSplitPane);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  return (
    <section
      data-testid="secondary-split-pane"
      className="yd-split-pane flex flex-col flex-1 min-w-0 min-h-0 border-l border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
    >
      <div className="flex items-center justify-between h-8 shrink-0 px-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] gap-2">
        <div className="flex items-center gap-1.5 min-w-0 text-xs font-medium text-[var(--text-primary)]">
          {tab.kind === 'database' ? (
            <Table2 size={12} className="shrink-0 opacity-80" />
          ) : tab.kind === 'graph' ? (
            <Network size={12} className="shrink-0 text-[var(--accent)]" />
          ) : tab.kind === 'workbench' ? (
            <LayoutDashboard size={12} className="shrink-0 text-[var(--accent)]" />
          ) : (
            <FileText size={12} className="shrink-0 opacity-70" />
          )}
          <span className="truncate">{tab.title}</span>
          {tab.kind === 'note' && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)] shrink-0">
              {t(lang, 'editorModeReading')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title={t(lang, 'openInPrimary')}
            onClick={() => void setActiveTab(tab.id)}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ArrowLeft size={12.5} />
          </button>
          <button
            type="button"
            data-testid="close-split-btn"
            title={t(lang, 'closeSplit')}
            onClick={closeSplitPane}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X size={12.5} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {tab.kind === 'note' || tab.kind === 'standalone' ? (
          <ReadOnlyNotePreview relPath={tab.rel_path} standalone={tab.kind === 'standalone'} />
        ) : tab.kind === 'database' ? (
          <DatabaseView dbRelPath={tab.rel_path} />
        ) : tab.kind === 'graph' ? (
          <GraphView />
        ) : (
          <div className="p-6 text-xs text-[var(--text-muted)]">
            {lang === 'zh-CN' ? '请在主区查看工作台' : 'Open Workbench in primary pane'}
          </div>
        )}
      </div>
    </section>
  );
}
