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

export const TRACKR_LAYOUT_DIRECTIVE_TOOLTIP =
  "Trackr layout block — keep intact to preserve columns";

type LayoutDirectiveKind = "row" | "embed" | "text" | "close";

class LayoutDirectiveBadgeWidget extends WidgetType {
  readonly label: string;

  constructor(kind: LayoutDirectiveKind) {
    super();
    if (kind === "embed") {
      this.label = "Trackr embed";
    } else if (kind === "text") {
      this.label = "Column break";
    } else if (kind === "close") {
      this.label = "End layout";
    } else {
      this.label = "Trackr layout";
    }
  }

  eq(other: LayoutDirectiveBadgeWidget) {
    return other.label === this.label;
  }

  toDOM() {
    const pill = document.createElement("span");
    pill.className = "cm-trackr-directive-badge";
    pill.textContent = this.label;
    pill.title = TRACKR_LAYOUT_DIRECTIVE_TOOLTIP;
    pill.setAttribute("aria-label", TRACKR_LAYOUT_DIRECTIVE_TOOLTIP);
    return pill;
  }

  ignoreEvent() {
    return true;
  }
}

const layoutDirectiveLineDeco = Decoration.line({
  attributes: {
    class: "cm-trackr-directive-line",
    title: TRACKR_LAYOUT_DIRECTIVE_TOOLTIP,
  },
});

/** Identify whether a raw Markdown line is a Trackr layout directive (outside fenced code). */
export function classifyTrackrLayoutDirectiveLine(
  trimmed: string,
  inOpenRow: boolean,
): { kind: LayoutDirectiveKind; nextOpenRow: boolean } | null {
  if (inOpenRow) {
    if (trimmed === ":::") return { kind: "close", nextOpenRow: false };
    if (trimmed === ":::trackr-text:::") return { kind: "text", nextOpenRow: true };
    return null;
  }
  if (/^:::trackr-embed\s+\d+:::$/.test(trimmed)) {
    return { kind: "embed", nextOpenRow: false };
  }
  if (/^:::trackr-row(?:\s|$)/.test(trimmed)) {
    const closed = trimmed.endsWith(":::");
    return { kind: "row", nextOpenRow: !closed };
  }
  return null;
}

function buildSourceLayoutGuardDecorations(doc: EditorState["doc"]): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inOpenRow = false;

  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    const trimmed = line.text.trim();
    if (!inFence) {
      const m = trimmed.match(/^(`{3,}|~{3,})/);
      if (m) {
        inFence = true;
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        continue;
      }
    } else {
      const closeRe = fenceChar === "`" ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/;
      const m = trimmed.match(closeRe);
      if (m && m[1].length >= fenceLen) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    const hit = classifyTrackrLayoutDirectiveLine(trimmed, inOpenRow);
    if (!hit) continue;
    inOpenRow = hit.nextOpenRow;
    ranges.push(layoutDirectiveLineDeco.range(line.from));
    ranges.push(
      Decoration.widget({
        widget: new LayoutDirectiveBadgeWidget(hit.kind),
        side: 1,
      }).range(line.to),
    );
  }
  return Decoration.set(ranges, true);
}

/** Source-mode CodeMirror extension that subtly highlights and guards `:::trackr-row` / `:::trackr-embed` lines. */
export function makeSourceLayoutGuardExtension() {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildSourceLayoutGuardDecorations(state.doc);
    },
    update(decos, tr) {
      if (!tr.docChanged) return decos;
      return buildSourceLayoutGuardDecorations(tr.state.doc);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return [field];
}
