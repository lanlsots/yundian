import { useCallback, useEffect, useRef, useState } from 'react';
import { autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { Compartment, EditorState } from '@codemirror/state';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { EditorView, keymap } from '@codemirror/view';
import { AlertTriangle, RotateCcw, Upload } from 'lucide-react';
import { t } from '../../i18n';
import { api, onVaultEvent } from '../../lib/ipc';
import { listTemplateFiles, renderTemplateVariables } from '../../store/templates';
import { useAppStore } from '../../store/useAppStore';
import { renderEmbeddedDatabase } from '../Database/EmbeddedDatabase';
import { blockDragExtension } from './blockDrag';
import { columnsWidgetExtension } from './columnsWidget';
import {
  type ActiveFormats,
  EMPTY_ACTIVE_FORMATS,
  activeFormatsEqual,
  detectActiveFormats,
  runInlineWrap,
  runSmartEnter,
} from './editorCommands';
import { EditorOutline, type OutlineHeading, extractOutlineHeadings } from './EditorOutline';
import { EditorToolbar } from './EditorToolbar';
import { embedWidgetExtension } from './embedWidget';
import { codeHighlightExtension, livePreviewPlugin, resolveCodeLanguage } from './livePreview';
import { getCachedEditorDoc, refreshRichThemeEffect, richBlocksExtension } from './richBlocks';
import { createSlashCompletion } from './slashMenu';
import { tagCompletion, wikilinkCompletion } from './wikilinkSuggest';

interface YundianEditorProps {
  onRequestNewDb: () => void;
}

const ZH_SEARCH_PHRASES: Record<string, string> = {
  Find: '查找',
  Replace: '替换',
  next: '下一个',
  previous: '上一个',
  all: '全选',
  'match case': '区分大小写',
  regexp: '正则',
  'by word': '全词匹配',
  replace: '替换',
  'replace all': '全部替换',
  close: '关闭',
  'Go to line': '跳转行号',
  go: '跳转',
};

export function YundianEditor({ onRequestNewDb }: YundianEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const currentRelRef = useRef<string | null>(null);
  const modeCompRef = useRef<Compartment>(new Compartment());
  const editableCompRef = useRef<Compartment>(new Compartment());
  const phrasesCompRef = useRef<Compartment>(new Compartment());
  const slashSourceRef = useRef<ReturnType<typeof createSlashCompletion> | null>(null);
  const activeFormatsRef = useRef<ActiveFormats>(EMPTY_ACTIVE_FORMATS);
  const [activeFormats, setActiveFormats] = useState<ActiveFormats>(EMPTY_ACTIVE_FORMATS);
  const [outlineHeadings, setOutlineHeadings] = useState<OutlineHeading[]>([]);
  const [splitWidth, setSplitWidth] = useState<number>(0);
  const getView = useCallback(() => viewRef.current, []);

  const activeNote = useAppStore((s) => s.activeNote);
  const lang = useAppStore((s) => s.settings.language);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const editorWidth = useAppStore((s) => s.settings.editor_width);
  const editorMode = useAppStore((s) => s.editorMode);
  const scrollTarget = useAppStore((s) => s.scrollTargetLine);
  const setNoteDraft = useAppStore((s) => s.setNoteDraft);
  const saveActiveNote = useAppStore((s) => s.saveActiveNote);
  const reloadActiveNoteFromDisk = useAppStore((s) => s.reloadActiveNoteFromDisk);
  const openTarget = useAppStore((s) => s.openTarget);
  const openDatabase = useAppStore((s) => s.openDatabase);
  const pushToast = useAppStore((s) => s.pushToast);
  const outlineSide = useAppStore((s) => s.outlineSide);
  const onRequestNewDbRef = useRef(onRequestNewDb);
  const openTargetRef = useRef(openTarget);
  const openDatabaseRef = useRef(openDatabase);
  const prevEditorModeRef = useRef(editorMode);
  const prevThemeRef = useRef(resolvedTheme);
  onRequestNewDbRef.current = onRequestNewDb;
  openTargetRef.current = openTarget;
  openDatabaseRef.current = openDatabase;

  useEffect(() => {
    if (!hostRef.current || !activeNote) return;

    // Only rebuild EditorView when switching to a different note.
    if (viewRef.current && currentRelRef.current === activeNote.relPath) {
      const currentDoc = viewRef.current.state.doc.toString();
      if (currentDoc !== activeNote.content && !activeNote.dirty) {
        viewRef.current.dispatch({
          changes: { from: 0, to: currentDoc.length, insert: activeNote.content },
        });
      }
      return;
    }

    if (viewRef.current) {
      viewRef.current.destroy();
      viewRef.current = null;
    }
    currentRelRef.current = activeNote.relPath;

    const slashSource = createSlashCompletion({
      getDatabases: () => useAppStore.getState().databases,
      onCreateDatabase: () => onRequestNewDbRef.current(),
      getTemplates: () => {
        const s = useAppStore.getState();
        return listTemplateFiles(s.tree, s.templatesFolder);
      },
      onInsertTemplate: (tplRelPath, from, to) => {
        void (async () => {
          try {
            const doc = await api.noteRead(tplRelPath);
            const curTitle = useAppStore.getState().activeNote?.title ?? '';
            const rendered = renderTemplateVariables(doc.content, { title: curTitle });
            viewRef.current?.dispatch({
              changes: { from, to, insert: rendered },
            });
          } catch (err) {
            pushToast('error', String(err));
          }
        })();
      },
    });
    slashSourceRef.current = slashSource;

    const handleOpenLink = (raw: string) => {
      void openTargetRef.current(raw);
    };

    const buildModeExtensions = (mode: 'live' | 'source' | 'reading') => {
      if (mode === 'source') return [];
      const base = [
        columnsWidgetExtension({
          onOpenLink: handleOpenLink,
          slashSource,
          wikilinkSource: wikilinkCompletion,
        }),
        embedWidgetExtension(renderEmbeddedDatabase, (dbRel) => openDatabaseRef.current(dbRel)),
        richBlocksExtension(handleOpenLink, true, () => useAppStore.getState().resolvedTheme),
        livePreviewPlugin(handleOpenLink, true, () => {
          const cur = useAppStore.getState().activeNote;
          return {
            notePath: cur?.relPath ?? null,
            isStandalone: Boolean(cur?.standalone),
          };
        }),
      ];
      return mode === 'live' ? [...base, blockDragExtension()] : base;
    };

    const buildEditableExtensions = (mode: 'live' | 'source' | 'reading') =>
      mode === 'reading'
        ? [EditorView.editable.of(false), EditorState.readOnly.of(true)]
        : [EditorView.editable.of(true), EditorState.readOnly.of(false)];

    const curMode = useAppStore.getState().editorMode;
    const curLang = useAppStore.getState().settings.language;

    const state = EditorState.create({
      doc: activeNote.content,
      extensions: [
        history(),
        search({ top: true }),
        highlightSelectionMatches(),
        phrasesCompRef.current.of(
          EditorState.phrases.of(curLang === 'zh-CN' ? ZH_SEARCH_PHRASES : {}),
        ),
        keymap.of([
          {
            key: 'Mod-h',
            run: openSearchPanel,
          },
          {
            key: 'Mod-s',
            run: () => {
              void saveActiveNote();
              return true;
            },
          },
          {
            key: 'Mod-b',
            run: (view) => {
              if (useAppStore.getState().editorMode === 'reading') return false;
              runInlineWrap(view, 'bold', useAppStore.getState().settings.language);
              return true;
            },
          },
          {
            key: 'Mod-i',
            run: (view) => {
              if (useAppStore.getState().editorMode === 'reading') return false;
              runInlineWrap(view, 'italic', useAppStore.getState().settings.language);
              return true;
            },
          },
          {
            key: 'Mod-e',
            run: (view) => {
              if (useAppStore.getState().editorMode === 'reading') return false;
              runInlineWrap(view, 'code', useAppStore.getState().settings.language);
              return true;
            },
          },
          {
            key: 'Mod-Shift-x',
            run: (view) => {
              if (useAppStore.getState().editorMode === 'reading') return false;
              runInlineWrap(view, 'strike', useAppStore.getState().settings.language);
              return true;
            },
          },
          {
            key: 'Mod-Shift-h',
            run: (view) => {
              if (useAppStore.getState().editorMode === 'reading') return false;
              runInlineWrap(view, 'highlight', useAppStore.getState().settings.language);
              return true;
            },
          },
          {
            key: 'Enter',
            run: (view) => {
              if (useAppStore.getState().editorMode === 'reading') return false;
              return runSmartEnter(view);
            },
          },
          ...searchKeymap,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        markdown({ codeLanguages: resolveCodeLanguage }),
        codeHighlightExtension(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          class: editorWidth === 'wide' ? 'yd-wide' : '',
          spellcheck: 'false',
        }),
        modeCompRef.current.of(buildModeExtensions(curMode)),
        editableCompRef.current.of(buildEditableExtensions(curMode)),
        autocompletion({
          override: [slashSource, wikilinkCompletion, tagCompletion],
          activateOnTyping: true,
        }),
        EditorView.domEventHandlers({
          paste(event, view) {
            const items = event.clipboardData?.items;
            if (!items) return false;
            for (const item of Array.from(items)) {
              if (item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (!file) continue;
                event.preventDefault();
                const ext = item.type.split('/')[1] || 'png';
                const reader = new FileReader();
                reader.onload = async () => {
                  try {
                    const dataUrl = String(reader.result);
                    const rel = await api.assetSaveClipboard(dataUrl, ext);
                    const pos = view.state.selection.main.head;
                    view.dispatch({
                      changes: { from: pos, to: pos, insert: `![[${rel}]]` },
                    });
                  } catch (err) {
                    pushToast('error', String(err));
                  }
                };
                reader.readAsDataURL(file);
                return true;
              }
            }
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            setNoteDraft(update.state.doc.toString());
            setOutlineHeadings(extractOutlineHeadings(getCachedEditorDoc(update.state.doc)));
          }
          if (update.docChanged || update.selectionSet) {
            const next = detectActiveFormats(update.state);
            if (!activeFormatsEqual(activeFormatsRef.current, next)) {
              activeFormatsRef.current = next;
              setActiveFormats(next);
            }
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;
    const initialFormats = detectActiveFormats(state);
    activeFormatsRef.current = initialFormats;
    setActiveFormats(initialFormats);
    setOutlineHeadings(extractOutlineHeadings(getCachedEditorDoc(state.doc)));

    return () => {
      // Keep instance alive across same-note re-renders; unmount cleanup handled below.
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNote?.relPath]);

  // Keep doc in sync on external reload (when not dirty).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activeNote || currentRelRef.current !== activeNote.relPath) return;
    const cur = view.state.doc.toString();
    if (!activeNote.dirty && cur !== activeNote.content) {
      view.dispatch({
        changes: { from: 0, to: cur.length, insert: activeNote.content },
      });
    }
  }, [activeNote?.content, activeNote?.dirty, activeNote?.relPath]);

  // Toggle line width class dynamically without destroying editor.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.contentDOM.classList.toggle('yd-wide', editorWidth === 'wide');
  }, [editorWidth]);

  // Re-render Mermaid diagrams in the matching palette when switching Light/Dark theme.
  useEffect(() => {
    if (prevThemeRef.current === resolvedTheme) return;
    prevThemeRef.current = resolvedTheme;
    const view = viewRef.current;
    if (!view || useAppStore.getState().editorMode === 'source') return;
    view.dispatch({ effects: refreshRichThemeEffect.of(resolvedTheme) });
  }, [resolvedTheme]);

  // Switch Live Preview / Source / Reading modes dynamically without remounting EditorView.
  useEffect(() => {
    if (prevEditorModeRef.current === editorMode) return;
    prevEditorModeRef.current = editorMode;
    const view = viewRef.current;
    if (!view) return;
    const handleOpenLink = (raw: string) => {
      void openTargetRef.current(raw);
    };
    const slashSource =
      slashSourceRef.current ??
      createSlashCompletion({
        getDatabases: () => useAppStore.getState().databases,
        onCreateDatabase: () => onRequestNewDbRef.current(),
      });
    const modeExts =
      editorMode === 'source'
        ? []
        : [
            columnsWidgetExtension({
              onOpenLink: handleOpenLink,
              slashSource,
              wikilinkSource: wikilinkCompletion,
            }),
            embedWidgetExtension(renderEmbeddedDatabase, (dbRel) => openDatabaseRef.current(dbRel)),
            richBlocksExtension(handleOpenLink, true, () => useAppStore.getState().resolvedTheme),
            livePreviewPlugin(handleOpenLink, true, () => {
              const cur = useAppStore.getState().activeNote;
              return {
                notePath: cur?.relPath ?? null,
                isStandalone: Boolean(cur?.standalone),
              };
            }),
            ...(editorMode === 'live' ? [blockDragExtension()] : []),
          ];
    const editableExts =
      editorMode === 'reading'
        ? [EditorView.editable.of(false), EditorState.readOnly.of(true)]
        : [EditorView.editable.of(true), EditorState.readOnly.of(false)];
    view.dispatch({
      effects: [
        modeCompRef.current.reconfigure(modeExts),
        editableCompRef.current.reconfigure(editableExts),
      ],
    });
  }, [editorMode]);

  // Update CodeMirror search panel localization when toggling language.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: phrasesCompRef.current.reconfigure(
        EditorState.phrases.of(lang === 'zh-CN' ? ZH_SEARCH_PHRASES : {}),
      ),
    });
  }, [lang]);

  // Scroll to heading when clicking outline or wikilink#heading.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !scrollTarget || !activeNote || scrollTarget.relPath !== activeNote.relPath) {
      return;
    }
    const targetHeading = scrollTarget.heading.toLowerCase();
    for (let i = 1; i <= view.state.doc.lines; i++) {
      const line = view.state.doc.line(i);
      const hm = /^#{1,6}\s+(.*)$/.exec(line.text);
      if (hm && hm[1].trim().toLowerCase() === targetHeading) {
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 48 }),
        });
        view.focus();
        break;
      }
    }
  }, [scrollTarget, activeNote]);

  useEffect(() => {
    const el = splitRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setSplitWidth(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number') setSplitWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeNote?.relPath]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onVaultEvent('external-image://insert', (payload) => {
      if (disposed || !Array.isArray(payload)) return;
      const view = viewRef.current;
      const state = useAppStore.getState();
      if (!view || !state.activeNote || state.activeNote.standalone || state.editorMode === 'reading') {
        return;
      }
      const inserts = payload
        .filter((p): p is string => typeof p === 'string' && p.length > 0)
        .map((rel) => `![[${rel}]]`)
        .join('\n');
      if (!inserts) return;
      const pos = view.state.selection.main.head;
      view.dispatch({
        changes: { from: pos, to: pos, insert: `\n${inserts}\n` },
        selection: { anchor: pos + inserts.length + 2 },
      });
      pushToast(
        'success',
        state.settings.language === 'zh-CN'
          ? `已导入 ${payload.length} 张图片至 assets/`
          : `Imported ${payload.length} image(s) to assets/`,
      );
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [pushToast]);

  useEffect(() => {
    return () => {
      if (viewRef.current) {
        viewRef.current.destroy();
        viewRef.current = null;
        currentRelRef.current = null;
      }
    };
  }, []);

  if (!activeNote) return null;

  return (
    <div className="flex flex-col h-full min-h-0">
      <EditorToolbar
        getView={getView}
        activeFormats={activeFormats}
        lang={lang}
        onRequestNewDb={onRequestNewDb}
      />
      <div
        ref={splitRef}
        className={`relative flex flex-1 min-h-0 overflow-hidden${outlineSide === 'left' ? ' flex-row-reverse' : ''}`}
      >
        <div className="flex flex-col flex-1 min-w-0 min-h-0">
          {activeNote.conflict && (
            <div className="mx-6 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3.5 py-2 text-xs text-[var(--warning)]">
              <div className="flex items-center gap-2">
                <AlertTriangle size={14} />
                <span className="font-medium">{t(lang, 'conflictTitle')}</span>
                <span className="opacity-85">{t(lang, 'conflictDesc')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void reloadActiveNoteFromDisk()}
                  className="flex items-center gap-1 rounded px-2 py-1 bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)] cursor-pointer"
                >
                  <RotateCcw size={11} />
                  <span>{t(lang, 'reloadDisk')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void saveActiveNote(true)}
                  className="flex items-center gap-1 rounded px-2 py-1 bg-[var(--danger)] text-white cursor-pointer"
                >
                  <Upload size={11} />
                  <span>{t(lang, 'forceOverwrite')}</span>
                </button>
              </div>
            </div>
          )}
          <div
            ref={hostRef}
            data-editor-mode={editorMode}
            className={`yd-editor-wrap flex-1 min-h-0 overflow-hidden${
              editorMode === 'source'
                ? ' yd-editor-source'
                : editorMode === 'reading'
                  ? ' yd-editor-reading'
                  : ''
            }`}
          />
        </div>
        <EditorOutline
          headings={outlineHeadings}
          getView={getView}
          containerWidth={splitWidth}
          lang={lang}
          docKey={activeNote.relPath}
        />
      </div>
    </div>
  );
}
