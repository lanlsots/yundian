import { RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { moveBlockIntoColumn, reorderBlockText, splitTopLevelBlocks, type TopBlockRange } from './markdownBlocks';

interface DragSession {
  view: EditorView;
  fromIndex: number;
  startX: number;
  startY: number;
  activated: boolean;
  label: string;
  hoveredCell: HTMLElement | null;
  prevCursor: string;
  prevUserSelect: string;
  onMove: (e: PointerEvent) => void;
  onUp: (e: PointerEvent) => void;
  onCancel: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
}

let activeSession: DragSession | null = null;
let indicatorEl: HTMLDivElement | null = null;
let ghostEl: HTMLDivElement | null = null;

function ensureIndicator(): HTMLDivElement {
  if (!indicatorEl) {
    indicatorEl = document.createElement('div');
    indicatorEl.className = 'yd-drop-indicator';
    indicatorEl.style.display = 'none';
    document.body.appendChild(indicatorEl);
  }
  return indicatorEl;
}

function showDropIndicator(top: number, left: number, width: number) {
  const el = ensureIndicator();
  el.style.top = `${top}px`;
  el.style.left = `${left}px`;
  el.style.width = `${width}px`;
  el.style.display = 'block';
}

function hideDropIndicator() {
  if (indicatorEl) {
    indicatorEl.style.display = 'none';
  }
}

function showGhost(label: string, clientX: number, clientY: number) {
  if (!ghostEl) {
    ghostEl = document.createElement('div');
    ghostEl.className = 'yd-drag-ghost';
    document.body.appendChild(ghostEl);
  }
  ghostEl.textContent = label;
  ghostEl.style.left = `${clientX + 14}px`;
  ghostEl.style.top = `${clientY - 12}px`;
  ghostEl.style.display = 'inline-flex';
}

function hideGhost() {
  if (ghostEl) {
    ghostEl.style.display = 'none';
  }
}

function formatBlockLabel(text: string, block: TopBlockRange): string {
  const raw = text.slice(block.from, block.to).trim();
  const kindMap: Record<TopBlockRange['kind'], string> = {
    columns: '多栏布局',
    code: '代码块',
    math: '公式块',
    table: '表格',
    hr: '分割线',
    embed: '嵌入块',
    heading: '',
    blockquote: '',
    list: '',
    paragraph: '',
  };
  if (kindMap[block.kind]) {
    if (block.kind === 'code' && /^```mermaid/i.test(raw)) return 'Mermaid 图表';
    return kindMap[block.kind];
  }
  const firstLine = raw.split(/\r?\n/, 1)[0].trim();
  return firstLine.length > 26 ? `${firstLine.slice(0, 26)}…` : firstLine || '文本块';
}

function getBlockViewportBounds(
  view: EditorView,
  block: TopBlockRange,
): { top: number; bottom: number } | null {
  const docLen = view.state.doc.length;
  const fromPos = Math.max(0, Math.min(block.from, docLen));
  const toPos = Math.max(fromPos, Math.min(block.to, docLen));
  try {
    const startLB = view.lineBlockAt(fromPos);
    const endLB = view.lineBlockAt(toPos);
    return {
      top: view.documentTop + startLB.top,
      bottom: view.documentTop + endLB.bottom,
    };
  } catch {
    const startCoords = view.coordsAtPos(fromPos);
    const endCoords = view.coordsAtPos(toPos);
    if (!startCoords || !endCoords) return null;
    return { top: startCoords.top, bottom: endCoords.bottom };
  }
}

function findDropTargetIndex(
  view: EditorView,
  blocks: TopBlockRange[],
  clientY: number,
): number {
  for (let i = 0; i < blocks.length; i++) {
    const bounds = getBlockViewportBounds(view, blocks[i]);
    if (!bounds) continue;
    if (clientY < (bounds.top + bounds.bottom) / 2) {
      return i;
    }
  }
  return blocks.length;
}

function clearHoveredCell(session: DragSession) {
  if (session.hoveredCell) {
    session.hoveredCell.classList.remove('drag-over');
    session.hoveredCell = null;
  }
}

function cleanupSession() {
  const session = activeSession;
  if (!session) return;
  activeSession = null;

  clearHoveredCell(session);
  hideDropIndicator();
  hideGhost();
  window.removeEventListener('pointermove', session.onMove);
  window.removeEventListener('pointerup', session.onUp);
  window.removeEventListener('pointercancel', session.onCancel);
  window.removeEventListener('keydown', session.onKeyDown, true);
  document.body.style.cursor = session.prevCursor;
  document.body.style.userSelect = session.prevUserSelect;
}

function findColumnCellAt(
  view: EditorView,
  clientX: number,
  clientY: number,
): HTMLElement | null {
  const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
  const cell = el?.closest<HTMLElement>('.yd-column-cell') ?? null;
  return cell && view.dom.contains(cell) ? cell : null;
}

function isNearEditorX(view: EditorView, clientX: number): boolean {
  const rect = view.scrollDOM.getBoundingClientRect();
  return clientX >= rect.left - 48 && clientX <= rect.right + 24;
}

function startDragSession(view: EditorView, blockIndex: number, downEvent: PointerEvent) {
  cleanupSession();

  const docText = view.state.doc.toString();
  const blocks = splitTopLevelBlocks(docText);
  const block = blocks[blockIndex];
  if (!block) return;

  const session: DragSession = {
    view,
    fromIndex: blockIndex,
    startX: downEvent.clientX,
    startY: downEvent.clientY,
    activated: false,
    label: formatBlockLabel(docText, block),
    hoveredCell: null,
    prevCursor: document.body.style.cursor,
    prevUserSelect: document.body.style.userSelect,
    onMove(moveEvent: PointerEvent) {
      if (!activeSession) return;
      const dist = Math.hypot(
        moveEvent.clientX - activeSession.startX,
        moveEvent.clientY - activeSession.startY,
      );
      if (!activeSession.activated) {
        if (dist < 4) return;
        activeSession.activated = true;
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
      }

      showGhost(activeSession.label, moveEvent.clientX, moveEvent.clientY);

      const cell = findColumnCellAt(activeSession.view, moveEvent.clientX, moveEvent.clientY);
      if (cell) {
        if (activeSession.hoveredCell !== cell) {
          clearHoveredCell(activeSession);
          cell.classList.add('drag-over');
          activeSession.hoveredCell = cell;
        }
        hideDropIndicator();
        return;
      }

      clearHoveredCell(activeSession);
      if (!isNearEditorX(activeSession.view, moveEvent.clientX)) {
        hideDropIndicator();
        return;
      }

      const freshBlocks = splitTopLevelBlocks(activeSession.view.state.doc.toString());
      if (freshBlocks.length === 0) {
        hideDropIndicator();
        return;
      }
      const targetIdx = findDropTargetIndex(activeSession.view, freshBlocks, moveEvent.clientY);
      const refBlock = freshBlocks[Math.min(targetIdx, freshBlocks.length - 1)];
      const bounds = getBlockViewportBounds(activeSession.view, refBlock);
      if (bounds) {
        const contentRect = activeSession.view.contentDOM.getBoundingClientRect();
        const y = targetIdx >= freshBlocks.length ? bounds.bottom : bounds.top;
        showDropIndicator(y - 1, contentRect.left, contentRect.width);
      } else {
        hideDropIndicator();
      }
    },
    onUp(upEvent: PointerEvent) {
      const s = activeSession;
      if (!s) return;
      const wasActivated = s.activated;
      const fromIdx = s.fromIndex;
      const targetView = s.view;
      cleanupSession();

      if (!wasActivated) return;

      const text = targetView.state.doc.toString();
      const cell = findColumnCellAt(targetView, upEvent.clientX, upEvent.clientY);
      if (cell) {
        const colBlockIdx = Number.parseInt(cell.dataset.colBlockIndex ?? '', 10);
        const colIdx = Number.parseInt(cell.dataset.colIndex ?? '', 10);
        if (Number.isInteger(colBlockIdx) && Number.isInteger(colIdx)) {
          const next = moveBlockIntoColumn(text, fromIdx, colBlockIdx, colIdx);
          if (next !== null && next !== text) {
            targetView.dispatch({
              changes: { from: 0, to: text.length, insert: next },
            });
          }
        }
        return;
      }

      if (!isNearEditorX(targetView, upEvent.clientX)) return;
      const freshBlocks = splitTopLevelBlocks(text);
      if (freshBlocks.length <= 1) return;
      const rawTarget = findDropTargetIndex(targetView, freshBlocks, upEvent.clientY);
      const toIdx = rawTarget > fromIdx ? rawTarget - 1 : rawTarget;
      const clampedTo = Math.max(0, Math.min(freshBlocks.length - 1, toIdx));
      const next = reorderBlockText(text, fromIdx, clampedTo);
      if (next !== null && next !== text) {
        targetView.dispatch({
          changes: { from: 0, to: text.length, insert: next },
        });
      }
    },
    onCancel() {
      cleanupSession();
    },
    onKeyDown(keyEvent: KeyboardEvent) {
      if (keyEvent.key === 'Escape') {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        cleanupSession();
      }
    },
  };

  activeSession = session;
  window.addEventListener('pointermove', session.onMove);
  window.addEventListener('pointerup', session.onUp);
  window.addEventListener('pointercancel', session.onCancel);
  window.addEventListener('keydown', session.onKeyDown, true);
}

class BlockHandleWidget extends WidgetType {
  constructor(readonly blockIndex: number) {
    super();
  }
  eq(other: BlockHandleWidget) {
    return other.blockIndex === this.blockIndex;
  }
  toDOM(view: EditorView) {
    const handle = document.createElement('span');
    handle.className = 'yd-block-handle';
    handle.textContent = '⋮⋮';
    handle.dataset.blockIndex = String(this.blockIndex);
    handle.title = '拖拽重排或拖入多栏';

    // Pure Pointer Events bypass WebView2 / contenteditable HTML5 DnD hijacking.
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      startDragSession(view, this.blockIndex, e);
    });

    return handle;
  }
  ignoreEvent() {
    return true;
  }
}

function buildHandles(view: EditorView): DecorationSet {
  const text = view.state.doc.toString();
  const blocks = splitTopLevelBlocks(text);
  const builder = new RangeSetBuilder<Decoration>();
  for (const b of blocks) {
    if (b.from <= view.state.doc.length) {
      builder.add(b.from, b.from, Decoration.widget({ widget: new BlockHandleWidget(b.index), side: -1 }));
    }
  }
  return builder.finish();
}

export function blockDragExtension() {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      view: EditorView;
      constructor(view: EditorView) {
        this.view = view;
        this.decorations = buildHandles(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.decorations = buildHandles(update.view);
        }
      }
      destroy() {
        if (activeSession && activeSession.view === this.view) {
          cleanupSession();
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}
