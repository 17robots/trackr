import { StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { markerLead } from "../docEmbeds";

// Block rows in the text: each block marker line (`:::trackr-embed N:::` or
// `:::trackr-row …:::`) is replaced by a block widget whose DOM is a host element
// the editor portals the row into, keyed by the row's first block.

class EmbedSlotWidget extends WidgetType {
  readonly blockId: number;
  readonly getHost: (blockId: number) => HTMLDivElement;

  constructor(blockId: number, getHost: (blockId: number) => HTMLDivElement) {
    super();
    this.blockId = blockId;
    this.getHost = getHost;
  }

  eq(other: EmbedSlotWidget) {
    return other.blockId === this.blockId;
  }

  toDOM() {
    return this.getHost(this.blockId);
  }

  get estimatedHeight() {
    const h = this.getHost(this.blockId).offsetHeight;
    return h > 0 ? h : 220;
  }

  updateDOM(dom: HTMLElement) {
    return dom === this.getHost(this.blockId);
  }

  ignoreEvent() {
    return true;
  }
}

function buildEmbedBlockDecorations(
  doc: EditorState["doc"],
  validSet: Set<number>,
  getHost: (blockId: number) => HTMLDivElement,
): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const seen = new Set<number>();
  for (let ln = 1; ln <= doc.lines; ln += 1) {
    const line = doc.line(ln);
    const id = markerLead(line.text, (x) => validSet.has(x));
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    ranges.push(
      Decoration.replace({
        widget: new EmbedSlotWidget(id, getHost),
        block: true,
      }).range(line.from, line.to),
    );
  }
  return Decoration.set(ranges, true);
}

export function makeEmbedBlockExtension(
  validIds: number[],
  getHost: (blockId: number) => HTMLDivElement,
) {
  const validSet = new Set(validIds);
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildEmbedBlockDecorations(state.doc, validSet, getHost);
    },
    update(decos, tr) {
      if (!tr.docChanged) return decos;
      return buildEmbedBlockDecorations(tr.state.doc, validSet, getHost);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return [field, EditorView.atomicRanges.of((view) => view.state.field(field))];
}
