import { createSignal, type Accessor } from "solid-js";
import type { PageBlock, ModelForm, TrackrNode } from "../api";
import type { ReportDef, ReportKind } from "../reports";
import { writeClipboardText } from "../clipboardText";
import {
  makeStudioId,
  type evaluateStudioSpec,
  type ReportBlueprintId,
  type ReportDataSource,
  type ReportDocBlock,
  type ReportDocSpec,
  type ReportParamDef,
  type ReportTableColumn,
} from "../reportStudio";

export const ACCENT_SWATCHES = [
  "#1d4ed8",
  "#111827",
  "#0f766e",
  "#7c3aed",
  "#b91c1c",
  "#b45309",
];

export const BLOCK_KIND_LABELS: Record<ReportDocBlock["kind"], { icon: string; label: string }> = {
  header: { icon: "▣", label: "Header" },
  meta: { icon: "◫", label: "Meta Grid" },
  table: { icon: "⊞", label: "Data Table" },
  calculations: { icon: "Σ", label: "Calculations" },
  equation: { icon: "ƒ", label: "Equation" },
  text: { icon: "¶", label: "Text / Notes" },
  divider: { icon: "—", label: "Divider" },
  items: { icon: "☰", label: "Item List" },
};

export function cloneSpec(spec: ReportDocSpec): ReportDocSpec {
  return JSON.parse(JSON.stringify(spec)) as ReportDocSpec;
}

export function attachPreviewIframeKeyBridge(iframe: HTMLIFrameElement) {
  try {
    const win = iframe.contentWindow;
    if (!win) return;
    win.addEventListener("keydown", (e: KeyboardEvent) => {
      // Escape only leaves the preview; it never closes the window around it.
      if (e.key === "Escape") {
        e.preventDefault();
        iframe.blur();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const forwarded = new KeyboardEvent("keydown", {
          key: e.key,
          code: e.code,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          bubbles: true,
          cancelable: true,
        });
        window.dispatchEvent(forwarded);
        if (forwarded.defaultPrevented) e.preventDefault();
      }
    });
  } catch {
    // ignore cross-origin restrictions if any
  }
}

/**
 * Backdrop handlers that close only on a click/tap that starts and ends on the
 * backdrop, so a text selection dragged out of the dialog does not close it —
 * while still supporting touch taps and programmatic swipe-dismiss clicks.
 */
export function backdropCloser(close: () => void) {
  let sawDown = false;
  let downOnBackdrop = false;
  return {
    onPointerDown: (e: PointerEvent) => {
      sawDown = true;
      downOnBackdrop = e.target === e.currentTarget;
    },
    onMouseDown: (e: MouseEvent) => {
      sawDown = true;
      downOnBackdrop = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      const ok = (sawDown ? downOnBackdrop : true) && e.target === e.currentTarget;
      sawDown = false;
      downOnBackdrop = false;
      if (ok) close();
    },
  };
}

export function isEditableElement(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable);
}

/** A copy-to-clipboard action whose `copied` flag shows a tick for a moment after it works. */
export function createCopyFlash() {
  const [copied, setCopied] = createSignal(false);
  async function copy(text: string) {
    if (!(await writeClipboardText(text))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return { copied, copy };
}

/** A new block of the given kind, filled with sensible starter content. */
export function newStudioBlock(
  blockKind: ReportDocBlock["kind"],
  spec: ReportDocSpec,
  sourceFields: (src: ReportDataSource) => string[],
): ReportDocBlock {
  const id = makeStudioId("b");
  const defaultSrcId = spec.sources[0]?.id ?? "";
  let created: ReportDocBlock;
  if (blockKind === "header") {
    created = {
      id,
      kind: "header",
      title: "{{report}}",
      subtitle: "{{today}}",
      align: "split",
      showAccentBar: true,
    };
  } else if (blockKind === "meta") {
    created = {
      id,
      kind: "meta",
      leftHeading: "Details",
      leftPairs: [{ label: "Page", value: "{{page}}" }],
      rightHeading: "Summary",
      rightPairs: [{ label: "Date", value: "{{today}}" }],
    };
  } else if (blockKind === "table") {
    const src = spec.sources[0];
    const flds = src
      ? sourceFields(src)
      : ["title"];
    created = {
      id,
      kind: "table",
      heading: "Items",
      sourceId: defaultSrcId,
      striped: true,
      columns: [
        {
          id: makeStudioId("col"),
          label: "Item",
          mode: "field",
          field: "title",
          format: "text",
          align: "left",
          summary: "count",
        },
        ...flds
          .filter((f) => f !== "title" && f !== "updated_at")
          .slice(0, 2)
          .map((f): ReportTableColumn => ({
            id: makeStudioId("col"),
            label: f,
            mode: "field",
            field: f,
            format: "text",
            align: "left",
            summary: "none",
          })),
      ],
    };
  } else if (blockKind === "calculations") {
    created = {
      id,
      kind: "calculations",
      layout: "totals",
      rows: [
        {
          id: makeStudioId("c"),
          key: "total_count",
          label: "Total Items",
          expr: `count("${spec.sources[0]?.name || "work"}")`,
          format: "number",
          emphasize: true,
        },
      ],
    };
  } else if (blockKind === "equation") {
    created = {
      id,
      kind: "equation",
      label: "Calculation Formula",
      math: "Total = Subtotal \\times \\left(1 + \\frac{Tax}{100}\\right)",
      evalExpr: "subtotal * (1 + num(tax_rate) / 100)",
      format: "currency",
      showEvaluated: true,
    };
  } else if (blockKind === "text") {
    created = {
      id,
      kind: "text",
      heading: "Notes",
      markdown: "Summary generated on **{{today}}**.",
    };
  } else if (blockKind === "items") {
    created = { id, kind: "items", heading: "Items", sourceId: defaultSrcId, fields: "*", showBody: true, layout: "sections" };
  } else {
    created = { id, kind: "divider", style: "line" };
  }
  return created;
}

export interface StudioModalProps {
  initial?: ReportDef | null;
  initialBlueprint?: ReportBlueprintId;
  initialDraft?: { name: string; kind: ReportKind; spec: ReportDocSpec } | null;
  container: TrackrNode;
  allBlocks: PageBlock[];
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  onClose: () => void;
  onSave: (
    def: Omit<ReportDef, "id" | "containerId">,
    existingId?: number,
  ) => Promise<void>;
  onNotify?: (msg: string) => void;
}

interface StudioCollectionOption {
  block: PageBlock;
  tag: string;
  title: string;
  pageTitle: string;
  isLocal: boolean;
}

/** The Studio's state and edits, shared by its tab and block editor components. */
export interface StudioEditor {
  /** The modal's own props: the page and the vault data the report reads. */
  modal: StudioModalProps;
  spec: Accessor<ReportDocSpec>;
  evaluated: Accessor<ReturnType<typeof evaluateStudioSpec>>;
  availableCollections: Accessor<StudioCollectionOption[]>;
  expandedBlockId: Accessor<string>;
  setExpandedBlockId: (id: string) => void;
  updateSpec: (mut: (prev: ReportDocSpec) => ReportDocSpec) => void;
  addBlock: (blockKind: ReportDocBlock["kind"]) => void;
  patchBlock: (blockId: string, updater: (b: ReportDocBlock) => ReportDocBlock) => void;
  moveBlock: (blockId: string, dir: -1 | 1) => void;
  removeBlock: (blockId: string) => void;
  addDataSource: () => void;
  patchSource: (srcId: string, patch: Partial<ReportDataSource>) => void;
  removeSource: (srcId: string) => void;
  addParam: () => void;
  patchParam: (paramId: string, patch: Partial<ReportParamDef>) => void;
  removeParam: (paramId: string) => void;
}
