import {
  autocompletion,
  type CompletionSource,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { Annotation, RangeSetBuilder, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  WidgetType,
} from '@codemirror/view';
import { runSmartEnter } from './editorCommands';
import { codeHighlightExtension, livePreviewPlugin, resolveCodeLanguage } from './livePreview';
import { richBlocksExtension } from './richBlocks';
import {
  addColumnToBlock,
  clampWidthsAfterDrag,
  type ColumnsBlock,
  formatColumnsHeader,
  parseColumnsBlocks,
  removeColumnFromBlock,
  unwrapColumnsBlock,
} from './markdownBlocks';

const fromColumnSync = Annotation.define<{ colBlockIndex: number; colIndex: number }>();

interface ColumnsCallbacks {
  onOpenLink: (rawTarget: string) => void;
  slashSource: CompletionSource;
  wikilinkSource: CompletionSource;
}

class ColumnsWidget extends WidgetType {
  private childViews: EditorView[] = [];
  private activeBlock: ColumnsBlock;

  constructor(
    readonly colBlockIndex: number,
    readonly initialBlock: ColumnsBlock,
    readonly colTexts: string[],
    readonly callbacks: ColumnsCallbacks,
  ) {
    super();
    this.activeBlock = initialBlock;
  }

  eq(other: ColumnsWidget) {
    return (
      other.colBlockIndex === this.colBlockIndex &&
      other.initialBlock.widths.join(',') === this.initialBlock.widths.join(',') &&
      other.colTexts.length === this.colTexts.length &&
      other.colTexts.every((t, i) => t === this.colTexts[i])
    );
  }

  toDOM(parentView: EditorView) {
    this.childViews = [];
    const root = document.createElement('div');
    root.className = 'yd-columns-widget';
    root.contentEditable = 'false';

    const toolbar = document.createElement('div');
    toolbar.className = 'yd-columns-toolbar';
    const label = document.createElement('span');
    const colWord = this.initialBlock.widths.length === 2 ? '双栏' : this.initialBlock.widths.length === 3 ? '三栏' : `${this.initialBlock.widths.length} 栏`;
    label.textContent = `${colWord} · ${this.initialBlock.widths.join(' / ')}`;
    toolbar.appendChild(label);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '4px';

    if (this.initialBlock.columns.length < 4) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.textContent = '+ 栏';
      addBtn.addEventListener('click', () => {
        const text = parentView.state.doc.toString();
        const fresh = parseColumnsBlocks(text)[this.colBlockIndex];
        if (!fresh) return;
        const next = addColumnToBlock(text, fresh);
        if (next) {
          parentView.dispatch({ changes: { from: 0, to: text.length, insert: next } });
        }
      });
      actions.appendChild(addBtn);
    }

    if (this.initialBlock.columns.length > 2) {
      const remBtn = document.createElement('button');
      remBtn.type = 'button';
      remBtn.textContent = '- 栏';
      remBtn.addEventListener('click', () => {
        const text = parentView.state.doc.toString();
        const fresh = parseColumnsBlocks(text)[this.colBlockIndex];
        if (!fresh) return;
        const next = removeColumnFromBlock(text, fresh);
        if (next) {
          parentView.dispatch({ changes: { from: 0, to: text.length, insert: next } });
        }
      });
      actions.appendChild(remBtn);
    }

    const unwrapBtn = document.createElement('button');
    unwrapBtn.type = 'button';
    unwrapBtn.textContent = '拆分还原';
    unwrapBtn.addEventListener('click', () => {
      const text = parentView.state.doc.toString();
      const fresh = parseColumnsBlocks(text)[this.colBlockIndex];
      if (!fresh) return;
      const next = unwrapColumnsBlock(text, fresh);
      parentView.dispatch({ changes: { from: 0, to: text.length, insert: next } });
    });
    actions.appendChild(unwrapBtn);
    toolbar.appendChild(actions);
    root.appendChild(toolbar);

    const grid = document.createElement('div');
    grid.className = 'yd-columns-grid';
    const cells: HTMLDivElement[] = [];
    let currentWidths = [...this.initialBlock.widths];

    this.initialBlock.columns.forEach((_col, colIdx) => {
      const cell = document.createElement('div');
      cell.className = 'yd-column-cell';
      cell.style.flex = `1 1 ${currentWidths[colIdx]}%`;
      cell.dataset.colBlockIndex = String(this.colBlockIndex);
      cell.dataset.colIndex = String(colIdx);

      const initialContent = (this.colTexts[colIdx] ?? '').replace(/\r?\n$/, '');
      const childView = new EditorView({
        doc: initialContent,
        parent: cell,
        extensions: [
          history(),
          keymap.of([{ key: 'Enter', run: runSmartEnter }, ...defaultKeymap, ...historyKeymap]),
          markdown({ codeLanguages: resolveCodeLanguage }),
          codeHighlightExtension(),
          EditorView.lineWrapping,
          richBlocksExtension(this.callbacks.onOpenLink, false),
          livePreviewPlugin(this.callbacks.onOpenLink, false),
          autocompletion({
            override: [this.callbacks.slashSource, this.callbacks.wikilinkSource],
          }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            const fullText = parentView.state.doc.toString();
            const fresh = parseColumnsBlocks(fullText)[this.colBlockIndex];
            const slice = fresh?.columns[colIdx];
            if (!fresh || !slice) return;
            const eol = fullText.includes('\r\n') ? '\r\n' : '\n';
            const rawChild = update.state.doc.toString();
            const replacement = rawChild.length > 0 ? `${rawChild}${eol}` : '';
            const currentSlice = fullText.slice(slice.bodyFrom, slice.bodyTo);
            if (currentSlice === replacement) return;
            parentView.dispatch({
              changes: { from: slice.bodyFrom, to: slice.bodyTo, insert: replacement },
              annotations: fromColumnSync.of({ colBlockIndex: this.colBlockIndex, colIndex: colIdx }),
            });
          }),
        ],
      });
      this.childViews.push(childView);
      cells.push(cell);
      grid.appendChild(cell);

      if (colIdx < this.initialBlock.columns.length - 1) {
        const resizer = document.createElement('div');
        resizer.className = 'yd-column-resizer';
        resizer.title = '拖动调整栏宽';
        resizer.addEventListener('mousedown', (downEvent) => {
          downEvent.preventDefault();
          downEvent.stopPropagation();
          const startX = downEvent.clientX;
          const startWidths = [...currentWidths];
          const gridWidth = Math.max(200, grid.getBoundingClientRect().width);

          const onMove = (moveEvent: MouseEvent) => {
            const deltaPct = ((moveEvent.clientX - startX) / gridWidth) * 100;
            currentWidths = clampWidthsAfterDrag(startWidths, colIdx, deltaPct);
            cells.forEach((c, i) => {
              c.style.flex = `1 1 ${currentWidths[i]}%`;
            });
            label.textContent = `${colWord} · ${currentWidths.join(' / ')}`;
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            const fullText = parentView.state.doc.toString();
            const fresh = parseColumnsBlocks(fullText)[this.colBlockIndex];
            if (!fresh) return;
            this.activeBlock = fresh;
            parentView.dispatch({
              changes: {
                from: fresh.headerFrom,
                to: fresh.headerTo,
                insert: formatColumnsHeader(currentWidths),
              },
            });
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        });
        grid.appendChild(resizer);
      }
    });

    root.appendChild(grid);
    void this.activeBlock;
    return root;
  }

  destroy() {
    for (const v of this.childViews) {
      v.destroy();
    }
    this.childViews = [];
  }

  ignoreEvent() {
    return true;
  }
}

function buildColumnsDecorations(
  docText: string,
  callbacks: ColumnsCallbacks,
): DecorationSet {
  const blocks = parseColumnsBlocks(docText);
  const builder = new RangeSetBuilder<Decoration>();
  blocks.forEach((b, idx) => {
    const colTexts = b.columns.map((c) => docText.slice(c.bodyFrom, c.bodyTo));
    builder.add(
      b.from,
      b.to,
      Decoration.replace({
        block: true,
        widget: new ColumnsWidget(idx, b, colTexts, callbacks),
      }),
    );
  });
  return builder.finish();
}

export function columnsWidgetExtension(callbacks: ColumnsCallbacks) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildColumnsDecorations(state.doc.toString(), callbacks);
    },
    update(decos, tr) {
      if (!tr.docChanged) return decos;
      // Preserve focused nested column EditorView (keeps Chinese IME alive!).
      if (tr.annotation(fromColumnSync)) {
        return decos.map(tr.changes);
      }
      return buildColumnsDecorations(tr.newDoc.toString(), callbacks);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
