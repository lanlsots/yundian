import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { ArrowLeftRight, ChevronsLeft, ChevronsRight, List } from 'lucide-react';
import { type Lang, t } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { type EditorDocCache } from './richBlocks';

export interface OutlineHeading {
  level: number;
  text: string;
  from: number;
  lineNumber: number;
}

const DOCK_MIN_CONTAINER_WIDTH = 640;

/** Strip common inline Markdown syntax so outline labels stay clean and readable. */
export function stripHeadingMarkdown(raw: string): string {
  return raw
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\s+#+\s*$/, '')
    .trim();
}

/** Extract ordered ATX headings outside YAML frontmatter and fenced code blocks. */
export function extractOutlineHeadings(cache: EditorDocCache): OutlineHeading[] {
  const { docText, fmEnd, fences } = cache;
  const out: OutlineHeading[] = [];
  let fenceIdx = 0;

  let pos = fmEnd;
  let lineNumber = 1;
  // Count line numbers before fmEnd so lineNumber matches document lines.
  for (let i = 0; i < fmEnd; i++) {
    if (docText.charCodeAt(i) === 10) lineNumber++;
  }

  while (pos < docText.length) {
    let nl = docText.indexOf('\n', pos);
    if (nl === -1) nl = docText.length;
    const lineEnd = nl > pos && docText.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;

    while (fenceIdx < fences.length && fences[fenceIdx].to <= pos) {
      fenceIdx++;
    }
    const inFence =
      fenceIdx < fences.length && pos >= fences[fenceIdx].from && pos < fences[fenceIdx].to;

    if (!inFence) {
      const line = docText.slice(pos, lineEnd);
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      if (m) {
        const clean = stripHeadingMarkdown(m[2]);
        if (clean) {
          out.push({
            level: m[1].length,
            text: clean,
            from: pos,
            lineNumber,
          });
        }
      }
    }

    pos = nl + 1;
    lineNumber++;
  }

  return out;
}

interface EditorOutlineProps {
  headings: OutlineHeading[];
  getView: () => EditorView | null;
  containerWidth: number;
  lang: Lang;
  docKey: string;
}

export function EditorOutline({
  headings,
  getView,
  containerWidth,
  lang,
  docKey,
}: EditorOutlineProps) {
  const outlineOpen = useAppStore((s) => s.outlineOpen);
  const setOutlineOpen = useAppStore((s) => s.setOutlineOpen);
  const outlineSide = useAppStore((s) => s.outlineSide);
  const setOutlineSide = useAppStore((s) => s.setOutlineSide);
  const isLeft = outlineSide === 'left';
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const canDock = containerWidth === 0 || containerWidth >= DOCK_MIN_CONTAINER_WIDTH;
  const prevCanDockRef = useRef(canDock);
  const prevOutlineOpenRef = useRef(outlineOpen);
  const isOpen = canDock ? outlineOpen : overlayOpen;

  const baseLevel = useMemo(
    () => (headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 1),
    [headings],
  );

  useEffect(() => {
    if (prevCanDockRef.current !== canDock) {
      prevCanDockRef.current = canDock;
      prevOutlineOpenRef.current = outlineOpen;
      setOverlayOpen(false);
      return;
    }
    if (!canDock && prevOutlineOpenRef.current !== outlineOpen) {
      prevOutlineOpenRef.current = outlineOpen;
      setOverlayOpen((prev) => !prev);
    } else {
      prevOutlineOpenRef.current = outlineOpen;
    }
  }, [canDock, outlineOpen]);

  const setOpen = (next: boolean) => {
    if (canDock) {
      setOutlineOpen(next);
    } else {
      setOverlayOpen(next);
    }
  };

  // Scroll-spy against CodeMirror's scroll container.
  useEffect(() => {
    if (headings.length === 0) {
      setActiveIdx(0);
      return;
    }
    const view = getView();
    if (!view) return;
    const scroller = view.scrollDOM;
    let rafId = 0;

    const updateActive = () => {
      rafId = 0;
      const threshold = scroller.scrollTop + 72;
      let chosen = 0;
      for (let i = 0; i < headings.length; i++) {
        const pos = Math.min(headings[i].from, view.state.doc.length);
        try {
          const blockTop = view.lineBlockAt(pos).top;
          if (blockTop <= threshold) {
            chosen = i;
          } else {
            break;
          }
        } catch {
          break;
        }
      }
      setActiveIdx((prev) => (prev === chosen ? prev : chosen));
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateActive);
      }
    };

    updateActive();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [headings, getView, docKey, isOpen]);

  // Keep active outline item scrolled into view inside the panel.
  useEffect(() => {
    if (!isOpen) return;
    const el = itemRefs.current[activeIdx];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIdx, isOpen]);

  const jumpTo = (heading: OutlineHeading, idx: number) => {
    const view = getView();
    if (!view) return;
    const pos = Math.min(heading.from, view.state.doc.length);
    setActiveIdx(idx);
    if (!canDock) setOverlayOpen(false);
    const block = view.lineBlockAt(pos);
    view.scrollDOM.scrollTo({
      top: Math.max(0, block.top - 16),
      behavior: 'smooth',
    });
    view.dispatch({
      selection: { anchor: pos },
    });
    view.focus();
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        data-testid="outline-expand"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(true)}
        title={t(lang, 'outline')}
        className={`yd-outline-fab${isLeft ? ' is-left' : ''}`}
      >
        <List size={13} />
        <span>{t(lang, 'outline')}</span>
      </button>
    );
  }

  return (
    <aside
      data-testid="editor-outline-panel"
      data-outline-side={outlineSide}
      aria-label={t(lang, 'outline')}
      className={`yd-outline-panel${canDock ? '' : ' is-overlay'}${isLeft ? ' is-left' : ''}`}
    >
      <div className="yd-outline-header">
        <span className="yd-outline-title">{t(lang, 'outline')}</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            data-testid="outline-swap-side"
            aria-label={isLeft ? t(lang, 'outlineMoveRight') : t(lang, 'outlineMoveLeft')}
            title={isLeft ? t(lang, 'outlineMoveRight') : t(lang, 'outlineMoveLeft')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOutlineSide(isLeft ? 'right' : 'left')}
            className="yd-outline-collapse-btn"
          >
            <ArrowLeftRight size={13} />
          </button>
          <button
            type="button"
            data-testid="outline-collapse"
            aria-label={t(lang, 'outlineCollapse')}
            title={t(lang, 'outlineCollapse')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen(false)}
            className="yd-outline-collapse-btn"
          >
            {isLeft ? <ChevronsLeft size={15} /> : <ChevronsRight size={15} />}
          </button>
        </div>
      </div>

      <div ref={listRef} className="yd-outline-list">
        {headings.length === 0 ? (
          <div className="yd-outline-empty">{t(lang, 'noOutline')}</div>
        ) : (
          headings.map((h, i) => {
            const depth = Math.max(0, h.level - baseLevel);
            const active = i === activeIdx;
            const isTop = h.level === baseLevel && baseLevel <= 2;
            return (
              <button
                key={`${h.from}-${h.text}`}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                data-outline-level={h.level}
                aria-current={active ? 'location' : undefined}
                title={h.text}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => jumpTo(h, i)}
                style={{ paddingLeft: 10 + depth * 13 }}
                className={`yd-outline-item${active ? ' active' : ''}${isTop ? ' is-top' : ''}`}
              >
                {h.text}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
