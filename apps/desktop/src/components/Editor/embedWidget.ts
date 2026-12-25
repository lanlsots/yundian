import { RangeSetBuilder, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';
import { findCodeFenceRanges, findFrontmatterEnd, parseColumnsBlocks } from './markdownBlocks';

export type EmbedRenderer = (dbRelPath: string, onOpenDb: () => void) => ReturnType<typeof createElement>;

class DatabaseEmbedWidget extends WidgetType {
  private root: Root | null = null;

  constructor(
    readonly dbRelPath: string,
    readonly renderEmbed: EmbedRenderer,
    readonly onOpenDb: (relPath: string) => void,
  ) {
    super();
  }

  eq(other: DatabaseEmbedWidget) {
    return other.dbRelPath === this.dbRelPath;
  }

  toDOM() {
    const container = document.createElement('div');
    container.className = 'yd-embed-card';
    container.contentEditable = 'false';
    this.root = createRoot(container);
    this.root.render(
      this.renderEmbed(this.dbRelPath, () => this.onOpenDb(this.dbRelPath)),
    );
    return container;
  }

  destroy() {
    const r = this.root;
    this.root = null;
    if (r) {
      // Defer unmount slightly so React doesn't warn during CM6 commit phase.
      window.setTimeout(() => r.unmount(), 0);
    }
  }

  ignoreEvent() {
    return true;
  }
}

function buildEmbedDecorations(
  docText: string,
  renderEmbed: EmbedRenderer,
  onOpenDb: (relPath: string) => void,
): DecorationSet {
  const fmEnd = findFrontmatterEnd(docText);
  const fences = findCodeFenceRanges(docText, fmEnd);
  const cols = parseColumnsBlocks(docText);
  const builder = new RangeSetBuilder<Decoration>();

  let pos = fmEnd;
  while (pos < docText.length) {
    const nl = docText.indexOf('\n', pos);
    const eolEnd = nl === -1 ? docText.length : nl + 1;
    const lineEnd = nl === -1 ? docText.length : docText[nl - 1] === '\r' ? nl - 1 : nl;
    const line = docText.slice(pos, lineEnd).trim();
    const inFence = fences.some(([a, b]) => pos >= a && pos < b);
    const inCol = cols.some((c) => pos >= c.from && pos <= c.to);
    if (!inFence && !inCol) {
      const m = /^!\[\[([^\]|]+?\.ydbase\.yaml)(?:\|[^\]]*)?\]\]$/i.exec(line);
      if (m) {
        builder.add(
          pos,
          lineEnd,
          Decoration.replace({
            block: true,
            widget: new DatabaseEmbedWidget(m[1].trim(), renderEmbed, onOpenDb),
          }),
        );
      }
    }
    pos = eolEnd;
  }
  return builder.finish();
}

export function embedWidgetExtension(
  renderEmbed: EmbedRenderer,
  onOpenDb: (relPath: string) => void,
) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildEmbedDecorations(state.doc.toString(), renderEmbed, onOpenDb);
    },
    update(decos, tr) {
      if (!tr.docChanged) return decos;
      return buildEmbedDecorations(tr.newDoc.toString(), renderEmbed, onOpenDb);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
