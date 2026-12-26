import { StateField, type EditorState, type Range, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { bodyRows } from "../docEmbeds";

// Block rows in the text: each row's lines (a one-line `:::trackr-embed N:::` or
// `:::trackr-row …:::`, or a row with text cells from its header to its closing
// line) are replaced by a block widget whose DOM is a host element the editor
// portals the row into, keyed by the row's first block.

/** A row in the editor's text: its lead block, its first and last line (1-based) and its item ids. */
export interface DocRow {
  lead: number;
  first: number;
  last: number;
  ids: number[];
}

const EMPTY_DOC_ROWS: DocRow[] = [];
const rowsCache = new WeakMap<Text, { key: string; rows: DocRow[] }>();

/** The rows of the editor's text whose blocks are in `validIds`, read once per text. */
export function docRows(doc: Text, validIds: readonly number[]): DocRow[] {
  if (validIds.length === 0) return EMPTY_DOC_ROWS;
  const key = validIds.join(",");
  const hit = rowsCache.get(doc);
  if (hit && hit.key === key) return hit.rows;
  const valid = new Set(validIds);
  const rows = bodyRows(doc.toString(), (id) => valid.has(id)).map((r) => ({
    lead: r.lead,
    first: r.line + 1,
    last: r.end + 1,
    ids: r.row.flatMap((c) => c.ids),
  }));
  rowsCache.set(doc, { key, rows });
  return rows;
}

/** The row whose lines hold line `ln` (1-based), or null. */
export function rowAtLine(rows: readonly DocRow[], ln: number): DocRow | null {
  return rows.find((r) => r.first <= ln && ln <= r.last) ?? null;
}

/** The row starting at line `ln`, or null. */
export function rowStartingAt(rows: readonly DocRow[], ln: number): DocRow | null {
  return rows.find((r) => r.first === ln) ?? null;
}

/** The row ending at line `ln`, or null. */
export function rowEndingAt(rows: readonly DocRow[], ln: number): DocRow | null {
  return rows.find((r) => r.last === ln) ?? null;
}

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
  validIds: readonly number[],
  getHost: (blockId: number) => HTMLDivElement,
): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const r of docRows(doc, validIds)) {
    ranges.push(
      Decoration.replace({
        widget: new EmbedSlotWidget(r.lead, getHost),
        block: true,
      }).range(doc.line(r.first).from, doc.line(r.last).to),
    );
  }
  return Decoration.set(ranges, true);
}

export function makeEmbedBlockExtension(
  validIds: number[],
  getHost: (blockId: number) => HTMLDivElement,
) {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildEmbedBlockDecorations(state.doc, validIds, getHost);
    },
    update(decos, tr) {
      if (!tr.docChanged) return decos;
      return buildEmbedBlockDecorations(tr.state.doc, validIds, getHost);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return [field, EditorView.atomicRanges.of((view) => view.state.field(field))];
}
