import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { parseFlatDcf, type ContainerBlock, type ModelForm, type TrackrNode } from "./api";
import {
  OUTPUT_KIND_META,
  type ContainerOutputDef,
  type ContainerOutputKind,
} from "./reports";
import { executeDocumentOutput, renderOutputDocument } from "./outputRunner";
import {
  buildOutputBlueprint,
  discoverSourceFields,
  distinctValuesForSourceField,
  evaluateStudioSpec,
  firstUnusedName,
  makeStudioId,
  REPORT_FORMATS,
  resolveDefaultRuntimeParams,
  specForOutput,
  type OutputBlueprintId,
  type OutputCalcRow,
  type OutputDataSource,
  type OutputDocBlock,
  type OutputDocSpec,
  type OutputDocTheme,
  type OutputFontFamily,
  type OutputMargins,
  type OutputParamDef,
  type OutputParamType,
  type OutputRuntimeParams,
  type OutputTableAgg,
  type OutputTableColumn,
  type OutputValueFormat,
} from "./outputStudio";

const ACCENT_SWATCHES = [
  "#1d4ed8",
  "#111827",
  "#0f766e",
  "#7c3aed",
  "#b91c1c",
  "#b45309",
];


const BLOCK_KIND_LABELS: Record<OutputDocBlock["kind"], { icon: string; label: string }> = {
  header: { icon: "▣", label: "Header" },
  meta: { icon: "◫", label: "Meta Grid" },
  table: { icon: "⊞", label: "Data Table" },
  calculations: { icon: "Σ", label: "Calculations" },
  equation: { icon: "ƒ", label: "Equation" },
  text: { icon: "¶", label: "Text / Notes" },
  divider: { icon: "—", label: "Divider" },
  items: { icon: "☰", label: "Item List" },
};

function cloneSpec(spec: OutputDocSpec): OutputDocSpec {
  return JSON.parse(JSON.stringify(spec)) as OutputDocSpec;
}

function attachPreviewIframeKeyBridge(iframe: HTMLIFrameElement) {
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
 * Backdrop handlers that close only on a click that both starts and ends on the
 * backdrop, so a text selection dragged out of the dialog does not close it.
 */
function backdropCloser(close: () => void) {
  let downOnBackdrop = false;
  return {
    onMouseDown: (e: MouseEvent) => {
      downOnBackdrop = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      const ok = downOnBackdrop && e.target === e.currentTarget;
      downOnBackdrop = false;
      if (ok) close();
    },
  };
}

function isEditableElement(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable);
}

function ParameterControlsBar(props: {
  spec: OutputDocSpec;
  values: OutputRuntimeParams;
  container: TrackrNode;
  allNodes: TrackrNode[];
  allBlocks: ContainerBlock[];
  onChange: (key: string, value: string) => void;
}) {
  return (
    <Show when={props.spec.params.length > 0}>
      <div class="studio-params-bar">
        <For each={props.spec.params}>
          {(p) => {
            const dynamicChoices = () => {
              if (p.type !== "select") return [];
              const out: string[] = [];
              const seen = new Set<string>();
              if (p.sourceField) {
                const src =
                  props.spec.sources.find((s) => s.id === p.sourceId) ?? props.spec.sources[0];
                for (const v of distinctValuesForSourceField(
                  src,
                  p.sourceField,
                  props.container,
                  props.allNodes,
                  props.allBlocks,
                )) {
                  if (!seen.has(v)) {
                    seen.add(v);
                    out.push(v);
                  }
                }
              }
              if (p.choices) {
                for (const c of p.choices.split(",").map((s) => s.trim()).filter(Boolean)) {
                  if (!seen.has(c)) {
                    seen.add(c);
                    out.push(c);
                  }
                }
              }
              return out;
            };
            return (
              <label class="studio-param-field">
                <span>{p.label || p.key}</span>
                <Show
                  when={p.type === "select"}
                  fallback={
                    <input
                      class="input compact"
                      type={p.type === "date" ? "date" : p.type === "number" ? "number" : "text"}
                      step={p.type === "number" ? "any" : undefined}
                      value={props.values[p.key] ?? ""}
                      onInput={(e) => props.onChange(p.key, e.currentTarget.value)}
                    />
                  }
                >
                  <select
                    class="input compact"
                    value={props.values[p.key] ?? ""}
                    onChange={(e) => props.onChange(p.key, e.currentTarget.value)}
                  >
                    <option value="">All</option>
                    <For each={dynamicChoices()}>{(opt) => <option value={opt}>{opt}</option>}</For>
                  </select>
                </Show>
              </label>
            );
          }}
        </For>
      </div>
    </Show>
  );
}

/* ============================================================================
 * 1. Report Studio (side-by-side editor and live preview)
 * ============================================================================ */

export function OutputStudioModal(props: {
  initial?: ContainerOutputDef | null;
  initialBlueprint?: OutputBlueprintId;
  container: TrackrNode;
  allBlocks: ContainerBlock[];
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  onClose: () => void;
  onSave: (
    def: Omit<ContainerOutputDef, "id" | "containerId">,
    existingId?: number,
  ) => Promise<void>;
  onNotify?: (msg: string) => void;
}) {
  // Older v1 reports open as their converted spec, so saving keeps their settings.
  const starter = props.initial
    ? { name: props.initial.name, spec: cloneSpec(specForOutput(props.initial, props.container, props.allNodes)) }
    : buildOutputBlueprint(
        props.initialBlueprint ?? "invoice",
        props.container,
        props.allBlocks,
        props.allNodes,
        props.formsByModel,
      );

  const initialName = props.initial?.name || starter.name;
  const initialKind: ContainerOutputKind =
    props.initial && REPORT_FORMATS.includes(props.initial.kind) ? props.initial.kind : "pdf";
  // What was last saved (or opened); closing with anything else asks first.
  const savedSnapshot = JSON.stringify({ name: initialName, kind: initialKind, spec: starter.spec });
  const [name, setName] = createSignal(initialName);
  const [kind, setKind] = createSignal<ContainerOutputKind>(initialKind);
  const [spec, setSpec] = createSignal<OutputDocSpec>(starter.spec);
  const [runtimeParams, setRuntimeParams] = createSignal<OutputRuntimeParams>(
    resolveDefaultRuntimeParams(starter.spec),
  );
  const [tab, setTab] = createSignal<"blocks" | "data" | "params" | "style">("blocks");
  const [expandedBlockId, setExpandedBlockId] = createSignal<string>(
    starter.spec.blocks.find((b) => b.kind === "table")?.id ?? starter.spec.blocks[0]?.id ?? "",
  );
  const [saving, setSaving] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [confirmClose, setConfirmClose] = createSignal(false);
  let modalEl: HTMLDivElement | undefined;

  const isDirty = () => JSON.stringify({ name: name(), kind: kind(), spec: spec() }) !== savedSnapshot;

  function requestClose() {
    if (saving()) return;
    if (isDirty()) setConfirmClose(true);
    else props.onClose();
  }

  // Escape in a field only leaves the field; elsewhere it closes (asking first when there are unsaved edits).
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (confirmClose()) {
        setConfirmClose(false);
        return;
      }
      const active = document.activeElement;
      if (isEditableElement(active) && modalEl?.contains(active)) {
        active.blur();
        return;
      }
      requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const availableCollections = createMemo(() =>
    props.allBlocks
      .filter((b) => b.kind === "collection")
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const cont = props.allNodes.find((n) => n.id === b.container_id);
        return {
          block: b,
          tag: (cfg.collection_tag || "").trim(),
          title: cfg.title || "Collection",
          containerTitle: cont?.title ?? "Container",
          isLocal: b.container_id === props.container.id,
        };
      })
      .sort((a, b) => (a.isLocal === b.isLocal ? a.title.localeCompare(b.title) : a.isLocal ? -1 : 1)),
  );

  const draftOutputDef = createMemo((): ContainerOutputDef => ({
    id: props.initial?.id ?? 0,
    containerId: props.container.id,
    name: name().trim() || "Untitled report",
    kind: kind(),
    docSpec: spec(),
  }));

  const evaluated = createMemo(() =>
    evaluateStudioSpec(
      spec(),
      name().trim() || "Untitled report",
      props.container,
      props.allNodes,
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    ),
  );

  const rendered = createMemo(() =>
    renderOutputDocument(
      draftOutputDef(),
      props.container,
      props.allNodes,
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    ),
  );

  function updateSpec(mut: (prev: OutputDocSpec) => OutputDocSpec) {
    setSpec((prev) => mut(prev));
  }

  function applyBlueprint(bp: OutputBlueprintId) {
    const built = buildOutputBlueprint(
      bp,
      props.container,
      props.allBlocks,
      props.allNodes,
      props.formsByModel,
    );
    if (!props.initial) setName(built.name);
    setSpec(built.spec);
    setRuntimeParams(resolveDefaultRuntimeParams(built.spec));
    setExpandedBlockId(
      built.spec.blocks.find((b) => b.kind === "table")?.id ?? built.spec.blocks[0]?.id ?? "",
    );
  }

  function patchBlock(blockId: string, updater: (b: OutputDocBlock) => OutputDocBlock) {
    updateSpec((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === blockId ? updater(b) : b)),
    }));
  }

  function moveBlock(blockId: string, dir: -1 | 1) {
    updateSpec((prev) => {
      const list = [...prev.blocks];
      const idx = list.findIndex((b) => b.id === blockId);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= list.length) return prev;
      const [moved] = list.splice(idx, 1);
      list.splice(target, 0, moved);
      return { ...prev, blocks: list };
    });
  }

  function removeBlock(blockId: string) {
    updateSpec((prev) => ({
      ...prev,
      blocks: prev.blocks.filter((b) => b.id !== blockId),
    }));
  }

  function addBlock(blockKind: OutputDocBlock["kind"]) {
    const id = makeStudioId("b");
    const defaultSrcId = spec().sources[0]?.id ?? "";
    let created: OutputDocBlock;
    if (blockKind === "header") {
      created = {
        id,
        kind: "header",
        title: "{{output}}",
        subtitle: "{{today}}",
        align: "split",
        showAccentBar: true,
      };
    } else if (blockKind === "meta") {
      created = {
        id,
        kind: "meta",
        leftHeading: "Details",
        leftPairs: [{ label: "Container", value: "{{container}}" }],
        rightHeading: "Summary",
        rightPairs: [{ label: "Date", value: "{{today}}" }],
      };
    } else if (blockKind === "table") {
      const src = spec().sources[0];
      const flds = src
        ? discoverSourceFields(src, props.container, props.allNodes, props.allBlocks, props.formsByModel)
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
            .map((f): OutputTableColumn => ({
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
            expr: `count("${spec().sources[0]?.name || "work"}")`,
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
    updateSpec((prev) => ({ ...prev, blocks: [...prev.blocks, created] }));
    setExpandedBlockId(id);
  }

  function addDataSource() {
    const firstCol = availableCollections()[0];
    const src: OutputDataSource = {
      id: makeStudioId("src"),
      name: firstUnusedName("table", spec().sources.map((s) => s.name)),
      collectionBlockId: firstCol?.block.id,
      collectionTag: firstCol?.tag || undefined,
      sortDir: "asc",
    };
    updateSpec((prev) => ({ ...prev, sources: [...prev.sources, src] }));
  }

  function patchSource(srcId: string, patch: Partial<OutputDataSource>) {
    updateSpec((prev) => ({
      ...prev,
      sources: prev.sources.map((s) => (s.id === srcId ? { ...s, ...patch } : s)),
    }));
  }

  function removeSource(srcId: string) {
    if (spec().sources.length <= 1) return;
    updateSpec((prev) => ({
      ...prev,
      sources: prev.sources.filter((s) => s.id !== srcId),
    }));
  }

  function addParam() {
    const key = firstUnusedName("param_", spec().params.map((p) => p.key));
    const p: OutputParamDef = {
      id: makeStudioId("p"),
      key,
      label: `Parameter ${key.slice("param_".length)}`,
      type: "text",
      defaultValue: "",
    };
    updateSpec((prev) => ({ ...prev, params: [...prev.params, p] }));
    setRuntimeParams((prev) => ({ ...prev, [key]: "" }));
  }

  function patchParam(paramId: string, patch: Partial<OutputParamDef>) {
    const oldParam = spec().params.find((p) => p.id === paramId);
    updateSpec((prev) => ({
      ...prev,
      params: prev.params.map((p) => (p.id === paramId ? { ...p, ...patch } : p)),
    }));
    if (oldParam && patch.key !== undefined && patch.key !== oldParam.key) {
      const oldKey = oldParam.key;
      const newKey = patch.key;
      setRuntimeParams((prev) => {
        const next = { ...prev };
        next[newKey] = next[oldKey] ?? "";
        delete next[oldKey];
        return next;
      });
    }
    // A new default shows in the preview right away.
    if (oldParam && patch.defaultValue !== undefined) {
      const key = patch.key ?? oldParam.key;
      const resolved = resolveDefaultRuntimeParams({ ...spec(), params: [{ ...oldParam, ...patch }] })[key] ?? "";
      setRuntimeParams((prev) => ({ ...prev, [key]: resolved }));
    }
  }

  function removeParam(paramId: string) {
    updateSpec((prev) => ({
      ...prev,
      params: prev.params.filter((p) => p.id !== paramId),
    }));
  }

  async function handleSave() {
    if (saving()) return;
    setSaving(true);
    try {
      await props.onSave(
        {
          name: name().trim() || "Untitled report",
          kind: kind(),
          docSpec: spec(),
        },
        props.initial?.id,
      );
      props.onClose();
    } finally {
      setSaving(false);
    }
  }

  function handleRunNow() {
    const res = executeDocumentOutput(
      draftOutputDef(),
      props.container,
      props.allNodes,
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    );
    props.onNotify?.(res.detail);
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(rendered().content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  }

  const isHtmlPreview = () => kind() === "pdf" || kind() === "html";

  return (
    <div class="modal-backdrop" {...backdropCloser(requestClose)}>
      <div class="modal studio-modal" ref={modalEl} onClick={(e) => e.stopPropagation()}>
        <Show when={confirmClose()}>
          <div
            class="studio-confirm-close row"
            role="alertdialog"
            style="gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--subtle-bg)"
          >
            <span style="flex: 1">This report has unsaved changes. Close without saving?</span>
            <button type="button" class="btn compact" onClick={() => setConfirmClose(false)}>
              Keep editing
            </button>
            <button type="button" class="btn compact danger" onClick={() => props.onClose()}>
              Discard changes
            </button>
          </div>
        </Show>
        {/* Top Studio Toolbar */}
        <div class="studio-topbar">
          <div class="row" style="gap: 8px; flex: 1; min-width: 0">
            <span class="pill accent">
              {OUTPUT_KIND_META[kind()].icon} {OUTPUT_KIND_META[kind()].shortLabel}
            </span>
            <input
              class="input compact studio-name-input"
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder="Report name (e.g. Customer invoice)"
            />
            <div class="segmented">
              <For each={REPORT_FORMATS}>
                {(k) => (
                  <button
                    type="button"
                    class={kind() === k ? "active" : ""}
                    onClick={() => setKind(k)}
                  >
                    {OUTPUT_KIND_META[k].shortLabel}
                  </button>
                )}
              </For>
            </div>
          </div>

          <div class="row" style="gap: 6px; flex-shrink: 0">
            <div class="row studio-bp-strip" style="gap: 4px">
              <span class="muted" style="font-size: 11px">Starter:</span>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("invoice")}>
                Invoice
              </button>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("timesheet")}>
                Work Log
              </button>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("report")}>
                Report
              </button>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("blank")}>
                Blank
              </button>
            </div>
            <button type="button" class="btn compact" onClick={handleRunNow}>
              {kind() === "pdf" ? "↓ Print / PDF" : `↓ ${OUTPUT_KIND_META[kind()].shortLabel}`}
            </button>
            <button
              type="button"
              class="btn compact primary"
              disabled={saving()}
              onClick={() => void handleSave()}
            >
              {saving() ? "Saving…" : "Save report"}
            </button>
            <button type="button" class="icon-btn" title="Close" onClick={requestClose}>
              ×
            </button>
          </div>
        </div>

        {/* 2-Pane Studio Body: Left Controls | Right Live Preview */}
        <div class="studio-body">
          {/* LEFT BUILDER PANE */}
          <div class="studio-sidebar">
            <div class="segmented studio-tabs">
              <button
                type="button"
                class={tab() === "blocks" ? "active" : ""}
                onClick={() => setTab("blocks")}
              >
                Blocks ({spec().blocks.length})
              </button>
              <button
                type="button"
                class={tab() === "data" ? "active" : ""}
                onClick={() => setTab("data")}
              >
                Data ({spec().sources.length})
              </button>
              <button
                type="button"
                class={tab() === "params" ? "active" : ""}
                onClick={() => setTab("params")}
              >
                Params ({spec().params.length})
              </button>
              <button
                type="button"
                class={tab() === "style" ? "active" : ""}
                onClick={() => setTab("style")}
              >
                Format
              </button>
            </div>

            <div class="studio-sidebar-scroll">
              {/* TAB 1: BLOCKS */}
              <Show when={tab() === "blocks"}>
                <div class="studio-add-blocks">
                  <span class="muted" style="font-size: 11px; width: 100%">+ Add block:</span>
                  <For
                    each={
                      ["header", "meta", "table", "items", "calculations", "equation", "text", "divider"] as OutputDocBlock["kind"][]
                    }
                  >
                    {(bk) => (
                      <button
                        type="button"
                        class="ghost-pill"
                        onClick={() => addBlock(bk)}
                      >
                        {BLOCK_KIND_LABELS[bk].icon} {BLOCK_KIND_LABELS[bk].label}
                      </button>
                    )}
                  </For>
                </div>

                <div class="studio-block-list">
                  <For each={spec().blocks} keyed={(b) => b.id}>
                    {(blk, idx) => {
                      const isOpen = () => expandedBlockId() === blk().id;
                      const meta = () => BLOCK_KIND_LABELS[blk().kind];
                      const summaryLabel = () => {
                        const b = blk();
                        if (b.kind === "header") return b.title;
                        if (b.kind === "table") return b.heading || `${b.columns.length} cols`;
                        if (b.kind === "calculations") return `${b.rows.length} rows · ${b.layout}`;
                        if (b.kind === "equation") return b.label || b.math.slice(0, 28);
                        if (b.kind === "text") return b.heading || b.markdown.slice(0, 28);
                        if (b.kind === "meta") return `${b.leftHeading || "Left"} / ${b.rightHeading || "Right"}`;
                        if (b.kind === "items") return b.heading || `${b.layout}${b.showBody ? " · with body" : ""}`;
                        return b.style;
                      };
                      return (
                        <div class={isOpen() ? "studio-block-card open" : "studio-block-card"}>
                          <div
                            class="studio-block-head"
                            onClick={() => setExpandedBlockId(isOpen() ? "" : blk().id)}
                          >
                            <span class="ws-tab-icon">{meta().icon}</span>
                            <strong>{meta().label}</strong>
                            <span class="muted studio-block-summary">{summaryLabel()}</span>
                            <div class="row" style="gap: 2px; margin-left: auto" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                class="icon-btn"
                                disabled={idx() === 0}
                                title="Move up"
                                onClick={() => moveBlock(blk().id, -1)}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                class="icon-btn"
                                disabled={idx() === spec().blocks.length - 1}
                                title="Move down"
                                onClick={() => moveBlock(blk().id, 1)}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                class="icon-btn danger-hover"
                                title="Remove block"
                                onClick={() => removeBlock(blk().id)}
                              >
                                ×
                              </button>
                            </div>
                          </div>

                          <Show when={isOpen()}>
                            <div class="studio-block-editor">
                              {/* HEADER EDITOR */}
                              <Show when={blk().kind === "header"}>
                                {(() => {
                                  const hb = () => blk() as Extract<OutputDocBlock, { kind: "header" }>;
                                  return (
                                    <>
                                      <div class="studio-grid-2">
                                        <label class="field compact">
                                          <span>Title</span>
                                          <input
                                            class="input compact"
                                            value={hb().title}
                                            onInput={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "header" }>),
                                                title: e.currentTarget.value,
                                              }))
                                            }
                                          />
                                        </label>
                                        <label class="field compact">
                                          <span>Subtitle</span>
                                          <input
                                            class="input compact"
                                            value={hb().subtitle ?? ""}
                                            onInput={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "header" }>),
                                                subtitle: e.currentTarget.value,
                                              }))
                                            }
                                          />
                                        </label>
                                      </div>
                                      <div class="studio-grid-2">
                                        <label class="field compact">
                                          <span>Right Brand / Company</span>
                                          <input
                                            class="input compact"
                                            value={hb().rightTitle ?? ""}
                                            onInput={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "header" }>),
                                                rightTitle: e.currentTarget.value,
                                              }))
                                            }
                                          />
                                        </label>
                                        <label class="field compact">
                                          <span>Alignment</span>
                                          <select
                                            class="input compact"
                                            value={hb().align}
                                            onChange={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "header" }>),
                                                align: e.currentTarget.value as "split" | "left" | "center",
                                              }))
                                            }
                                          >
                                            <option value="split">Split (Left + Right)</option>
                                            <option value="left">Left</option>
                                            <option value="center">Center</option>
                                          </select>
                                        </label>
                                      </div>
                                      <label class="field compact">
                                        <span>Right Lines (one per line · supports {"{{params}}"})</span>
                                        <textarea
                                          class="input compact"
                                          rows={2}
                                          value={hb().rightLines ?? ""}
                                          onInput={(e) =>
                                            patchBlock(blk().id, (b) => ({
                                              ...(b as Extract<OutputDocBlock, { kind: "header" }>),
                                              rightLines: e.currentTarget.value,
                                            }))
                                          }
                                        />
                                      </label>
                                      <label class="row" style="gap: 6px; font-size: 12px; cursor: pointer">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(hb().showAccentBar)}
                                          onChange={(e) =>
                                            patchBlock(blk().id, (b) => ({
                                              ...(b as Extract<OutputDocBlock, { kind: "header" }>),
                                              showAccentBar: e.currentTarget.checked,
                                            }))
                                          }
                                        />
                                        <span>Show accent bottom border</span>
                                      </label>
                                    </>
                                  );
                                })()}
                              </Show>

                              {/* META GRID EDITOR */}
                              <Show when={blk().kind === "meta"}>
                                {(() => {
                                  const mb = () => blk() as Extract<OutputDocBlock, { kind: "meta" }>;
                                  const renderPairCol = (side: "left" | "right") => {
                                    const heading = () =>
                                      side === "left" ? mb().leftHeading ?? "" : mb().rightHeading ?? "";
                                    const pairs = () =>
                                      side === "left" ? mb().leftPairs : mb().rightPairs;
                                    const setSide = (
                                      nextPairs: { label: string; value: string }[],
                                      nextHeading?: string,
                                    ) =>
                                      patchBlock(blk().id, (b) => {
                                        const cur = b as Extract<OutputDocBlock, { kind: "meta" }>;
                                        return side === "left"
                                          ? {
                                              ...cur,
                                              leftHeading: nextHeading !== undefined ? nextHeading : cur.leftHeading,
                                              leftPairs: nextPairs,
                                            }
                                          : {
                                              ...cur,
                                              rightHeading: nextHeading !== undefined ? nextHeading : cur.rightHeading,
                                              rightPairs: nextPairs,
                                            };
                                      });
                                    return (
                                      <div class="studio-subbox">
                                        <input
                                          class="input compact"
                                          placeholder={`${side === "left" ? "Left" : "Right"} heading (e.g. Bill To)`}
                                          value={heading()}
                                          onInput={(e) => setSide(pairs(), e.currentTarget.value)}
                                        />
                                        <For each={pairs()} keyed={false}>
                                          {(pair, pi) => (
                                            <div class="row" style="gap: 4px">
                                              <input
                                                class="input compact"
                                                style="width: 38%"
                                                placeholder="Label"
                                                value={pair().label}
                                                onInput={(e) => {
                                                  const copy = pairs().map((x, i) =>
                                                    i === pi ? { ...x, label: e.currentTarget.value } : x,
                                                  );
                                                  setSide(copy);
                                                }}
                                              />
                                              <input
                                                class="input compact"
                                                style="flex: 1"
                                                placeholder="Value or {{expr}}"
                                                value={pair().value}
                                                onInput={(e) => {
                                                  const copy = pairs().map((x, i) =>
                                                    i === pi ? { ...x, value: e.currentTarget.value } : x,
                                                  );
                                                  setSide(copy);
                                                }}
                                              />
                                              <button
                                                type="button"
                                                class="icon-btn danger-hover"
                                                onClick={() =>
                                                  setSide(pairs().filter((_, i) => i !== pi))
                                                }
                                              >
                                                ×
                                              </button>
                                            </div>
                                          )}
                                        </For>
                                        <button
                                          type="button"
                                          class="link-btn"
                                          style="font-size: 11px; align-self: flex-start"
                                          onClick={() => setSide([...pairs(), { label: "Field", value: "" }])}
                                        >
                                          + Add {side} row
                                        </button>
                                      </div>
                                    );
                                  };
                                  return (
                                    <div style="display: flex; flex-direction: column; gap: 8px">
                                      {renderPairCol("left")}
                                      {renderPairCol("right")}
                                    </div>
                                  );
                                })()}
                              </Show>

                              {/* DYNAMIC TABLE EDITOR */}
                              <Show when={blk().kind === "table"}>
                                {(() => {
                                  const tb = () => blk() as Extract<OutputDocBlock, { kind: "table" }>;
                                  const boundSrc = () =>
                                    spec().sources.find((s) => s.id === tb().sourceId) ?? spec().sources[0];
                                  const srcFields = () =>
                                    boundSrc()
                                      ? discoverSourceFields(
                                          boundSrc()!,
                                          props.container,
                                          props.allNodes,
                                          props.allBlocks,
                                          props.formsByModel,
                                        )
                                      : ["title"];
                                  const patchCol = (colId: string, patch: Partial<OutputTableColumn>) =>
                                    patchBlock(blk().id, (b) => {
                                      const cur = b as Extract<OutputDocBlock, { kind: "table" }>;
                                      return {
                                        ...cur,
                                        columns: cur.columns.map((c) =>
                                          c.id === colId ? { ...c, ...patch } : c,
                                        ),
                                      };
                                    });
                                  return (
                                    <>
                                      <div class="studio-grid-2">
                                        <label class="field compact">
                                          <span>Section Heading</span>
                                          <input
                                            class="input compact"
                                            value={tb().heading ?? ""}
                                            placeholder="Optional heading"
                                            onInput={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "table" }>),
                                                heading: e.currentTarget.value,
                                              }))
                                            }
                                          />
                                        </label>
                                        <label class="field compact">
                                          <span>Data Source</span>
                                          <select
                                            class="input compact"
                                            value={tb().sourceId}
                                            onChange={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "table" }>),
                                                sourceId: e.currentTarget.value,
                                              }))
                                            }
                                          >
                                            <For each={spec().sources}>
                                              {(s) => (
                                                <option value={s.id}>
                                                  {s.name} ({(evaluated().sourcesById[s.id] ?? []).length} rows)
                                                </option>
                                              )}
                                            </For>
                                          </select>
                                        </label>
                                      </div>

                                      <div class="row" style="gap: 12px; font-size: 12px; flex-wrap: wrap">
                                        <label class="row" style="gap: 4px; cursor: pointer">
                                          <input
                                            type="checkbox"
                                            checked={Boolean(tb().striped)}
                                            onChange={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "table" }>),
                                                striped: e.currentTarget.checked,
                                              }))
                                            }
                                          />
                                          <span>Striped</span>
                                        </label>
                                        <label class="row" style="gap: 4px; cursor: pointer">
                                          <input
                                            type="checkbox"
                                            checked={Boolean(tb().bordered)}
                                            onChange={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "table" }>),
                                                bordered: e.currentTarget.checked,
                                              }))
                                            }
                                          />
                                          <span>Bordered</span>
                                        </label>
                                        <label class="row" style="gap: 4px; cursor: pointer">
                                          <input
                                            type="checkbox"
                                            checked={Boolean(tb().compact)}
                                            onChange={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "table" }>),
                                                compact: e.currentTarget.checked,
                                              }))
                                            }
                                          />
                                          <span>Compact</span>
                                        </label>
                                      </div>

                                      <div class="studio-col-list">
                                        <div class="row" style="justify-content: space-between">
                                          <span class="muted" style="font-size: 11px">Columns (Field or per-row ƒ Formula)</span>
                                          <div class="row" style="gap: 6px">
                                            <button
                                              type="button"
                                              class="link-btn"
                                              style="font-size: 11px"
                                              onClick={() =>
                                                patchBlock(blk().id, (b) => {
                                                  const cur = b as Extract<OutputDocBlock, { kind: "table" }>;
                                                  return {
                                                    ...cur,
                                                    columns: [
                                                      ...cur.columns,
                                                      {
                                                        id: makeStudioId("col"),
                                                        label: srcFields()[1] ?? "Column",
                                                        mode: "field",
                                                        field: srcFields()[1] ?? "title",
                                                        format: "text",
                                                        align: "left",
                                                        summary: "none",
                                                      },
                                                    ],
                                                  };
                                                })
                                              }
                                            >
                                              + Field Col
                                            </button>
                                            <button
                                              type="button"
                                              class="link-btn"
                                              style="font-size: 11px"
                                              onClick={() =>
                                                patchBlock(blk().id, (b) => {
                                                  const cur = b as Extract<OutputDocBlock, { kind: "table" }>;
                                                  return {
                                                    ...cur,
                                                    columns: [
                                                      ...cur.columns,
                                                      {
                                                        id: makeStudioId("col"),
                                                        label: "Amount",
                                                        mode: "formula",
                                                        formula: "Hours * Rate",
                                                        format: "currency",
                                                        align: "right",
                                                        summary: "sum",
                                                      },
                                                    ],
                                                  };
                                                })
                                              }
                                            >
                                              + ƒ Formula Col
                                            </button>
                                          </div>
                                        </div>

                                        <For each={tb().columns} keyed={(c) => c.id}>
                                          {(col) => (
                                            <div class="studio-col-row">
                                              <div class="row" style="gap: 4px">
                                                <input
                                                  class="input compact"
                                                  style="width: 34%"
                                                  value={col().label}
                                                  placeholder="Header"
                                                  onInput={(e) => patchCol(col().id, { label: e.currentTarget.value })}
                                                />
                                                <select
                                                  class="input compact"
                                                  style="width: 78px"
                                                  value={col().mode}
                                                  onChange={(e) =>
                                                    patchCol(col().id, {
                                                      mode: e.currentTarget.value as "field" | "formula",
                                                    })
                                                  }
                                                >
                                                  <option value="field">Field</option>
                                                  <option value="formula">ƒ Expr</option>
                                                </select>
                                                <Show
                                                  when={col().mode === "formula"}
                                                  fallback={
                                                    <select
                                                      class="input compact"
                                                      style="flex: 1; min-width: 0"
                                                      value={col().field ?? "title"}
                                                      onChange={(e) =>
                                                        patchCol(col().id, { field: e.currentTarget.value })
                                                      }
                                                    >
                                                      <For each={srcFields()}>
                                                        {(f) => <option value={f}>{f}</option>}
                                                      </For>
                                                    </select>
                                                  }
                                                >
                                                  <input
                                                    class="input compact mono-input"
                                                    style="flex: 1; min-width: 0"
                                                    value={col().formula ?? ""}
                                                    placeholder="e.g. Hours * Rate"
                                                    onInput={(e) =>
                                                      patchCol(col().id, { formula: e.currentTarget.value })
                                                    }
                                                  />
                                                </Show>
                                                <button
                                                  type="button"
                                                  class="icon-btn danger-hover"
                                                  onClick={() =>
                                                    patchBlock(blk().id, (b) => {
                                                      const cur = b as Extract<OutputDocBlock, { kind: "table" }>;
                                                      return {
                                                        ...cur,
                                                        columns: cur.columns.filter((x) => x.id !== col().id),
                                                      };
                                                    })
                                                  }
                                                >
                                                  ×
                                                </button>
                                              </div>
                                              <div class="row" style="gap: 4px">
                                                <select
                                                  class="input compact"
                                                  style="flex: 1"
                                                  title="Value format"
                                                  value={col().format}
                                                  onChange={(e) =>
                                                    patchCol(col().id, {
                                                      format: e.currentTarget.value as OutputValueFormat,
                                                    })
                                                  }
                                                >
                                                  <option value="text">Text</option>
                                                  <option value="number">Number</option>
                                                  <option value="currency">Currency</option>
                                                  <option value="percent">Percent</option>
                                                  <option value="date">Date</option>
                                                </select>
                                                <select
                                                  class="input compact"
                                                  style="width: 72px"
                                                  title="Alignment"
                                                  value={col().align}
                                                  onChange={(e) =>
                                                    patchCol(col().id, {
                                                      align: e.currentTarget.value as "left" | "center" | "right",
                                                    })
                                                  }
                                                >
                                                  <option value="left">Left</option>
                                                  <option value="center">Center</option>
                                                  <option value="right">Right</option>
                                                </select>
                                                <select
                                                  class="input compact"
                                                  style="flex: 1"
                                                  title="Footer summary"
                                                  value={col().summary}
                                                  onChange={(e) =>
                                                    patchCol(col().id, {
                                                      summary: e.currentTarget.value as OutputTableAgg,
                                                    })
                                                  }
                                                >
                                                  <option value="none">No footer</option>
                                                  <option value="sum">Σ Sum</option>
                                                  <option value="avg">Avg</option>
                                                  <option value="count">Count</option>
                                                  <option value="min">Min</option>
                                                  <option value="max">Max</option>
                                                </select>
                                              </div>
                                            </div>
                                          )}
                                        </For>
                                      </div>
                                    </>
                                  );
                                })()}
                              </Show>

                              {/* CALCULATIONS / TOTALS / KPIS EDITOR */}
                              <Show when={blk().kind === "calculations"}>
                                {(() => {
                                  const cb = () =>
                                    blk() as Extract<OutputDocBlock, { kind: "calculations" }>;
                                  const patchRow = (rowId: string, patch: Partial<OutputCalcRow>) =>
                                    patchBlock(blk().id, (b) => {
                                      const cur = b as Extract<OutputDocBlock, { kind: "calculations" }>;
                                      return {
                                        ...cur,
                                        rows: cur.rows.map((r) =>
                                          r.id === rowId ? { ...r, ...patch } : r,
                                        ),
                                      };
                                    });
                                  return (
                                    <>
                                      <div class="studio-grid-2">
                                        <label class="field compact">
                                          <span>Heading</span>
                                          <input
                                            class="input compact"
                                            value={cb().heading ?? ""}
                                            placeholder="Optional heading"
                                            onInput={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "calculations" }>),
                                                heading: e.currentTarget.value,
                                              }))
                                            }
                                          />
                                        </label>
                                        <label class="field compact">
                                          <span>Layout</span>
                                          <select
                                            class="input compact"
                                            value={cb().layout}
                                            onChange={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "calculations" }>),
                                                layout: e.currentTarget.value as "totals" | "kpis",
                                              }))
                                            }
                                          >
                                            <option value="totals">Invoice Totals Box</option>
                                            <option value="kpis">KPI Summary Cards</option>
                                          </select>
                                        </label>
                                      </div>

                                      <div class="muted" style="font-size: 11px">
                                        Use <code>sum("work", "Hours * Rate")</code>, <code>avg()</code>, <code>count()</code>, params, or prior row keys (e.g. <code>subtotal * 0.08</code>).
                                      </div>

                                      <For each={cb().rows} keyed={(r) => r.id}>
                                        {(row) => {
                                          const live = () => evaluated().calcResults[row().id];
                                          return (
                                            <div class="studio-col-row">
                                              <div class="row" style="gap: 4px">
                                                <input
                                                  class="input compact mono-input"
                                                  style="width: 30%"
                                                  value={row().key}
                                                  placeholder="var_key"
                                                  title="Variable name usable in later formulas"
                                                  onInput={(e) => patchRow(row().id, { key: e.currentTarget.value })}
                                                />
                                                <input
                                                  class="input compact"
                                                  style="flex: 1"
                                                  value={row().label}
                                                  placeholder="Label (e.g. Subtotal)"
                                                  onInput={(e) => patchRow(row().id, { label: e.currentTarget.value })}
                                                />
                                                <span
                                                  class={live()?.error ? "studio-live-val err" : "studio-live-val"}
                                                >
                                                  {live()?.formatted ?? "0"}
                                                </span>
                                                <button
                                                  type="button"
                                                  class="icon-btn danger-hover"
                                                  onClick={() =>
                                                    patchBlock(blk().id, (b) => {
                                                      const cur = b as Extract<OutputDocBlock, { kind: "calculations" }>;
                                                      return {
                                                        ...cur,
                                                        rows: cur.rows.filter((x) => x.id !== row().id),
                                                      };
                                                    })
                                                  }
                                                >
                                                  ×
                                                </button>
                                              </div>
                                              <div class="row" style="gap: 4px">
                                                <input
                                                  class="input compact mono-input"
                                                  style="flex: 1"
                                                  value={row().expr}
                                                  placeholder='sum("work", "Hours * Rate")'
                                                  onInput={(e) => patchRow(row().id, { expr: e.currentTarget.value })}
                                                />
                                                <select
                                                  class="input compact"
                                                  style="width: 86px"
                                                  value={row().format}
                                                  onChange={(e) =>
                                                    patchRow(row().id, {
                                                      format: e.currentTarget.value as OutputValueFormat,
                                                    })
                                                  }
                                                >
                                                  <option value="currency">Currency</option>
                                                  <option value="number">Number</option>
                                                  <option value="percent">Percent</option>
                                                  <option value="text">Text</option>
                                                </select>
                                                <label class="row" style="gap: 3px; font-size: 11px; cursor: pointer" title="Emphasize total row">
                                                  <input
                                                    type="checkbox"
                                                    checked={Boolean(row().emphasize)}
                                                    onChange={(e) =>
                                                      patchRow(row().id, { emphasize: e.currentTarget.checked })
                                                    }
                                                  />
                                                  <span>Bold</span>
                                                </label>
                                              </div>
                                            </div>
                                          );
                                        }}
                                      </For>

                                      <button
                                        type="button"
                                        class="link-btn"
                                        style="font-size: 11.5px; align-self: flex-start"
                                        onClick={() =>
                                          patchBlock(blk().id, (b) => {
                                            const cur = b as Extract<OutputDocBlock, { kind: "calculations" }>;
                                            return {
                                              ...cur,
                                              rows: [
                                                ...cur.rows,
                                                {
                                                  id: makeStudioId("c"),
                                                  key: firstUnusedName(
                                                    "calc_",
                                                    spec().blocks.flatMap((x) => (x.kind === "calculations" ? x.rows.map((r) => r.key) : [])),
                                                  ),
                                                  label: "New Calculation",
                                                  expr: "0",
                                                  format: "currency",
                                                },
                                              ],
                                            };
                                          })
                                        }
                                      >
                                        + Add calculation row
                                      </button>
                                    </>
                                  );
                                })()}
                              </Show>

                              {/* EQUATION EDITOR */}
                              <Show when={blk().kind === "equation"}>
                                {(() => {
                                  const eb = () => blk() as Extract<OutputDocBlock, { kind: "equation" }>;
                                  const insertSym = (sym: string) =>
                                    patchBlock(blk().id, (b) => {
                                      const cur = b as Extract<OutputDocBlock, { kind: "equation" }>;
                                      return { ...cur, math: cur.math + sym };
                                    });
                                  return (
                                    <>
                                      <label class="field compact">
                                        <span>Caption / Label</span>
                                        <input
                                          class="input compact"
                                          value={eb().label ?? ""}
                                          placeholder="e.g. Total Billing Formula"
                                          onInput={(e) =>
                                            patchBlock(blk().id, (b) => ({
                                              ...(b as Extract<OutputDocBlock, { kind: "equation" }>),
                                              label: e.currentTarget.value,
                                            }))
                                          }
                                        />
                                      </label>
                                      <label class="field compact">
                                        <span>Typeset Equation (supports \frac, \sum, \sqrt, \times, ^, _)</span>
                                        <input
                                          class="input compact mono-input"
                                          value={eb().math}
                                          onInput={(e) =>
                                            patchBlock(blk().id, (b) => ({
                                              ...(b as Extract<OutputDocBlock, { kind: "equation" }>),
                                              math: e.currentTarget.value,
                                            }))
                                          }
                                        />
                                      </label>
                                      <div class="row" style="gap: 4px; flex-wrap: wrap">
                                        <For each={["\\frac{a}{b}", "\\sum ", "\\times ", "\\sqrt{x}", "^{2}", "_{i}", "\\pm ", "\\approx "]}>
                                          {(sym) => (
                                            <button
                                              type="button"
                                              class="filter-chip"
                                              onClick={() => insertSym(sym)}
                                            >
                                              {sym.trim()}
                                            </button>
                                          )}
                                        </For>
                                      </div>
                                      <div class="studio-grid-2">
                                        <label class="field compact">
                                          <span>Live Evaluated Expression (optional)</span>
                                          <input
                                            class="input compact mono-input"
                                            value={eb().evalExpr ?? ""}
                                            placeholder="e.g. subtotal + tax"
                                            onInput={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "equation" }>),
                                                evalExpr: e.currentTarget.value,
                                              }))
                                            }
                                          />
                                        </label>
                                        <label class="field compact">
                                          <span>Result Format</span>
                                          <select
                                            class="input compact"
                                            value={eb().format ?? "number"}
                                            onChange={(e) =>
                                              patchBlock(blk().id, (b) => ({
                                                ...(b as Extract<OutputDocBlock, { kind: "equation" }>),
                                                format: e.currentTarget.value as OutputValueFormat,
                                              }))
                                            }
                                          >
                                            <option value="number">Number</option>
                                            <option value="currency">Currency</option>
                                            <option value="percent">Percent</option>
                                            <option value="text">Text</option>
                                          </select>
                                        </label>
                                      </div>
                                      <label class="row" style="gap: 6px; font-size: 12px; cursor: pointer">
                                        <input
                                          type="checkbox"
                                          checked={eb().showEvaluated !== false}
                                          onChange={(e) =>
                                            patchBlock(blk().id, (b) => ({
                                              ...(b as Extract<OutputDocBlock, { kind: "equation" }>),
                                              showEvaluated: e.currentTarget.checked,
                                            }))
                                          }
                                        />
                                        <span>Show live evaluated value (= …)</span>
                                      </label>
                                    </>
                                  );
                                })()}
                              </Show>

                              {/* TEXT / NOTES EDITOR */}
                              <Show when={blk().kind === "text"}>
                                {(() => {
                                  const tb = () => blk() as Extract<OutputDocBlock, { kind: "text" }>;
                                  return (
                                    <>
                                      <label class="field compact">
                                        <span>Heading (optional)</span>
                                        <input
                                          class="input compact"
                                          value={tb().heading ?? ""}
                                          onInput={(e) =>
                                            patchBlock(blk().id, (b) => ({
                                              ...(b as Extract<OutputDocBlock, { kind: "text" }>),
                                              heading: e.currentTarget.value,
                                            }))
                                          }
                                        />
                                      </label>
                                      <label class="field compact">
                                        <span>Markdown (supports {"{{param}}"}, {"{{currency(total)}}"})</span>
                                        <textarea
                                          class="input compact"
                                          rows={4}
                                          value={tb().markdown}
                                          onInput={(e) =>
                                            patchBlock(blk().id, (b) => ({
                                              ...(b as Extract<OutputDocBlock, { kind: "text" }>),
                                              markdown: e.currentTarget.value,
                                            }))
                                          }
                                        />
                                      </label>
                                    </>
                                  );
                                })()}
                              </Show>

                              {/* ITEM LIST EDITOR */}
                              <Show when={blk().kind === "items"}>
                                {(() => {
                                  type ItemsBlock = Extract<OutputDocBlock, { kind: "items" }>;
                                  const ib = () => blk() as ItemsBlock;
                                  const patchItems = (patch: Partial<ItemsBlock>) =>
                                    patchBlock(blk().id, (b) => ({ ...(b as ItemsBlock), ...patch }));
                                  const boundSrc = () => spec().sources.find((x) => x.id === ib().sourceId) ?? spec().sources[0];
                                  const srcFields = () =>
                                    boundSrc()
                                      ? discoverSourceFields(boundSrc()!, props.container, props.allNodes, props.allBlocks, props.formsByModel).filter(
                                          (f) => f !== "title" && f !== "updated_at",
                                        )
                                      : [];
                                  return (
                                    <>
                                      <div class="studio-grid-2">
                                        <label class="field compact">
                                          <span>Section Heading</span>
                                          <input class="input compact" value={ib().heading ?? ""} placeholder="Optional heading" onInput={(e) => patchItems({ heading: e.currentTarget.value })} />
                                        </label>
                                        <label class="field compact">
                                          <span>Data Source</span>
                                          <select class="input compact" value={ib().sourceId} onChange={(e) => patchItems({ sourceId: e.currentTarget.value })}>
                                            <For each={spec().sources}>
                                              {(x) => (
                                                <option value={x.id}>
                                                  {x.name} ({(evaluated().sourcesById[x.id] ?? []).length} rows)
                                                </option>
                                              )}
                                            </For>
                                          </select>
                                        </label>
                                      </div>
                                      <label class="field compact">
                                        <span>Fields under each title (comma-separated; * = all, empty = none)</span>
                                        <input class="input compact" value={ib().fields} placeholder={srcFields().slice(0, 3).join(", ")} onInput={(e) => patchItems({ fields: e.currentTarget.value })} />
                                      </label>
                                      <div class="row" style="gap: 12px; font-size: 12px; flex-wrap: wrap">
                                        <label class="row" style="gap: 4px; cursor: pointer">
                                          <input type="checkbox" checked={ib().showBody} onChange={(e) => patchItems({ showBody: e.currentTarget.checked })} />
                                          Include each page's body
                                        </label>
                                        <select class="input compact" style="width: auto" value={ib().layout} onChange={(e) => patchItems({ layout: e.currentTarget.value as ItemsBlock["layout"] })}>
                                          <option value="sections">One after another</option>
                                          <option value="cards">Cards (two columns)</option>
                                        </select>
                                      </div>
                                    </>
                                  );
                                })()}
                              </Show>

                              {/* DIVIDER EDITOR */}
                              <Show when={blk().kind === "divider"}>
                                {(() => {
                                  const db = () => blk() as Extract<OutputDocBlock, { kind: "divider" }>;
                                  return (
                                    <select
                                      class="input compact"
                                      value={db().style}
                                      onChange={(e) =>
                                        patchBlock(blk().id, (b) => ({
                                          ...(b as Extract<OutputDocBlock, { kind: "divider" }>),
                                          style: e.currentTarget.value as "line" | "dashed" | "space",
                                        }))
                                      }
                                    >
                                      <option value="line">Solid Line</option>
                                      <option value="dashed">Dashed Line</option>
                                      <option value="space">Blank Spacer</option>
                                    </select>
                                  );
                                })()}
                              </Show>
                            </div>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>

              {/* TAB 2: DYNAMIC DATA SOURCES & FILTERS */}
              <Show when={tab() === "data"}>
                <div class="studio-block-list">
                  <For each={spec().sources} keyed={(s) => s.id}>
                    {(src) => {
                      const flds = () =>
                        discoverSourceFields(
                          src(),
                          props.container,
                          props.allNodes,
                          props.allBlocks,
                          props.formsByModel,
                        );
                      const matchCount = () => (evaluated().sourcesById[src().id] ?? []).length;
                      return (
                        <div class="studio-block-card open">
                          <div class="studio-block-head">
                            <span class="ws-tab-icon">⊞</span>
                            <strong>{src().name}</strong>
                            <span class="tool-badge">{matchCount()} rows</span>
                            <Show when={spec().sources.length > 1}>
                              <button
                                type="button"
                                class="icon-btn danger-hover"
                                style="margin-left: auto"
                                onClick={() => removeSource(src().id)}
                              >
                                ×
                              </button>
                            </Show>
                          </div>
                          <div class="studio-block-editor">
                            <div class="studio-grid-2">
                              <label class="field compact">
                                <span>Source Alias (for formulas)</span>
                                <input
                                  class="input compact mono-input"
                                  value={src().name}
                                  onInput={(e) => patchSource(src().id, { name: e.currentTarget.value })}
                                />
                              </label>
                              <label class="field compact">
                                <span>Bound Table / Collection</span>
                                <select
                                  class="input compact"
                                  value={src().collectionBlockId ? String(src().collectionBlockId) : ""}
                                  onChange={(e) => {
                                    const bid = Number(e.currentTarget.value || 0);
                                    const col = availableCollections().find((c) => c.block.id === bid);
                                    patchSource(src().id, {
                                      collectionBlockId: bid > 0 ? bid : undefined,
                                      collectionTag: col?.tag || undefined,
                                    });
                                  }}
                                >
                                  <option value="">All items in {props.container.title}</option>
                                  <For each={availableCollections()}>
                                    {(c) => (
                                      <option value={String(c.block.id)}>
                                        {c.title} {c.isLocal ? "(this container)" : `(${c.containerTitle})`}
                                      </option>
                                    )}
                                  </For>
                                </select>
                              </label>
                            </div>

                            <div class="studio-subbox">
                              <span class="muted" style="font-size: 11px; font-weight: 600">Period / Date Range Filter</span>
                              <div class="studio-grid-3">
                                <label class="field compact">
                                  <span>Date Field</span>
                                  <select
                                    class="input compact"
                                    value={src().dateField ?? ""}
                                    onChange={(e) =>
                                      patchSource(src().id, { dateField: e.currentTarget.value || undefined })
                                    }
                                  >
                                    <option value="">(None)</option>
                                    <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                                  </select>
                                </label>
                                <label class="field compact">
                                  <span>Start Param</span>
                                  <select
                                    class="input compact"
                                    value={src().startDateParam ?? ""}
                                    onChange={(e) =>
                                      patchSource(src().id, { startDateParam: e.currentTarget.value || undefined })
                                    }
                                  >
                                    <option value="">(None)</option>
                                    <For each={spec().params}>
                                      {(p) => <option value={p.key}>{p.label || p.key}</option>}
                                    </For>
                                  </select>
                                </label>
                                <label class="field compact">
                                  <span>End Param</span>
                                  <select
                                    class="input compact"
                                    value={src().endDateParam ?? ""}
                                    onChange={(e) =>
                                      patchSource(src().id, { endDateParam: e.currentTarget.value || undefined })
                                    }
                                  >
                                    <option value="">(None)</option>
                                    <For each={spec().params}>
                                      {(p) => <option value={p.key}>{p.label || p.key}</option>}
                                    </For>
                                  </select>
                                </label>
                              </div>
                            </div>

                            <div class="studio-subbox">
                              <span class="muted" style="font-size: 11px; font-weight: 600">Field / Customer Filter</span>
                              <div class="studio-grid-2">
                                <label class="field compact">
                                  <span>Match Field</span>
                                  <select
                                    class="input compact"
                                    value={src().filterField ?? ""}
                                    onChange={(e) =>
                                      patchSource(src().id, { filterField: e.currentTarget.value || undefined })
                                    }
                                  >
                                    <option value="">(None)</option>
                                    <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                                  </select>
                                </label>
                                <label class="field compact">
                                  <span>Match Parameter</span>
                                  <select
                                    class="input compact"
                                    value={src().filterParam ?? ""}
                                    onChange={(e) =>
                                      patchSource(src().id, { filterParam: e.currentTarget.value || undefined })
                                    }
                                  >
                                    <option value="">(Static value below)</option>
                                    <For each={spec().params}>
                                      {(p) => <option value={p.key}>{p.label || p.key}</option>}
                                    </For>
                                  </select>
                                </label>
                              </div>
                              <Show when={src().filterField && !src().filterParam}>
                                <input
                                  class="input compact"
                                  value={src().filterValue ?? ""}
                                  placeholder="Static match value..."
                                  onInput={(e) => patchSource(src().id, { filterValue: e.currentTarget.value })}
                                />
                              </Show>
                            </div>

                            <label class="field compact">
                              <span>ƒ Script Filter (optional · supports {"{{param}}"})</span>
                              <input
                                class="input compact mono-input"
                                value={src().filterScript ?? ""}
                                placeholder='e.g. status != "Cancelled" && hours > 0'
                                onInput={(e) =>
                                  patchSource(src().id, { filterScript: e.currentTarget.value || undefined })
                                }
                              />
                            </label>
                            <Show when={evaluated().sourceErrors[src().id]}>
                              {(err) => (
                                <div class="studio-source-error" role="alert" style="color: var(--danger); font-size: 11.5px">
                                  {err()}
                                </div>
                              )}
                            </Show>

                            <div class="studio-grid-2">
                              <label class="field compact">
                                <span>Sort Rows By</span>
                                <select
                                  class="input compact"
                                  value={src().sortField ?? ""}
                                  onChange={(e) =>
                                    patchSource(src().id, { sortField: e.currentTarget.value || undefined })
                                  }
                                >
                                  <option value="">(Default)</option>
                                  <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                                </select>
                              </label>
                              <label class="field compact">
                                <span>Direction</span>
                                <select
                                  class="input compact"
                                  value={src().sortDir ?? "asc"}
                                  onChange={(e) =>
                                    patchSource(src().id, { sortDir: e.currentTarget.value as "asc" | "desc" })
                                  }
                                >
                                  <option value="asc">↑ Ascending</option>
                                  <option value="desc">↓ Descending</option>
                                </select>
                              </label>
                            </div>
                          </div>
                        </div>
                      );
                    }}
                  </For>

                  <button type="button" class="btn compact" onClick={addDataSource}>
                    + Add Another Data Source
                  </button>
                </div>
              </Show>

              {/* TAB 3: RUNTIME PARAMETERS */}
              <Show when={tab() === "params"}>
                <div class="studio-block-list">
                  <div class="muted" style="font-size: 12px">
                    Parameters appear at the top of Preview &amp; when running the output (e.g., pick a Customer and billing period to dynamically generate an invoice).
                  </div>
                  <For each={spec().params} keyed={(x) => x.id}>
                    {(p) => {
                      const src = () =>
                        spec().sources.find((s) => s.id === p().sourceId) ?? spec().sources[0];
                      const flds = () =>
                        src()
                          ? discoverSourceFields(
                              src()!,
                              props.container,
                              props.allNodes,
                              props.allBlocks,
                              props.formsByModel,
                            )
                          : ["title"];
                      return (
                        <div class="studio-col-row">
                          <div class="row" style="gap: 4px">
                            <input
                              class="input compact mono-input"
                              style="width: 34%"
                              value={p().key}
                              placeholder="key"
                              onInput={(e) => patchParam(p().id, { key: e.currentTarget.value })}
                            />
                            <input
                              class="input compact"
                              style="flex: 1"
                              value={p().label}
                              placeholder="Display Label"
                              onInput={(e) => patchParam(p().id, { label: e.currentTarget.value })}
                            />
                            <button
                              type="button"
                              class="icon-btn danger-hover"
                              onClick={() => removeParam(p().id)}
                            >
                              ×
                            </button>
                          </div>
                          <div class="row" style="gap: 4px">
                            <select
                              class="input compact"
                              style="width: 96px"
                              value={p().type}
                              onChange={(e) =>
                                patchParam(p().id, { type: e.currentTarget.value as OutputParamType })
                              }
                            >
                              <option value="text">Text</option>
                              <option value="date">Date</option>
                              <option value="number">Number</option>
                              <option value="select">Select</option>
                            </select>
                            <input
                              class="input compact"
                              style="flex: 1"
                              value={p().defaultValue ?? ""}
                              placeholder="Default (e.g. {{today}} or {{month_start}})"
                              onInput={(e) => patchParam(p().id, { defaultValue: e.currentTarget.value })}
                            />
                          </div>
                          <Show when={p().type === "select"}>
                            <div class="studio-grid-2">
                              <label class="field compact">
                                <span>Options From Source Field</span>
                                <select
                                  class="input compact"
                                  value={p().sourceField ?? ""}
                                  onChange={(e) =>
                                    patchParam(p().id, {
                                      sourceId: src()?.id,
                                      sourceField: e.currentTarget.value || undefined,
                                    })
                                  }
                                >
                                  <option value="">(Static choices only)</option>
                                  <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                                </select>
                              </label>
                              <label class="field compact">
                                <span>Extra Choices (CSV)</span>
                                <input
                                  class="input compact"
                                  value={p().choices ?? ""}
                                  placeholder="Option A, Option B"
                                  onInput={(e) => patchParam(p().id, { choices: e.currentTarget.value })}
                                />
                              </label>
                            </div>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                  <button type="button" class="btn compact" onClick={addParam}>
                    + Add Parameter
                  </button>
                </div>
              </Show>

              {/* TAB 4: FORMAT & STYLE */}
              <Show when={tab() === "style"}>
                <div class="studio-block-list">
                  <div class="field compact">
                    <span>Document Theme</span>
                    <div class="row" style="gap: 4px; flex-wrap: wrap">
                      <For each={["invoice", "clean", "executive", "minimal", "mono"] as OutputDocTheme[]}>
                        {(th) => (
                          <button
                            type="button"
                            class={spec().style.theme === th ? "ghost-pill active" : "ghost-pill"}
                            onClick={() =>
                              updateSpec((prev) => ({ ...prev, style: { ...prev.style, theme: th } }))
                            }
                          >
                            {th[0].toUpperCase() + th.slice(1)}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>

                  <div class="studio-grid-3">
                    <label class="field compact">
                      <span>Page Size</span>
                      <select
                        class="input compact"
                        value={spec().style.pageSize}
                        onChange={(e) =>
                          updateSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, pageSize: e.currentTarget.value as "letter" | "a4" | "legal" },
                          }))
                        }
                      >
                        <option value="letter">Letter</option>
                        <option value="a4">A4</option>
                        <option value="legal">Legal</option>
                      </select>
                    </label>
                    <label class="field compact">
                      <span>Orientation</span>
                      <select
                        class="input compact"
                        value={spec().style.orientation}
                        onChange={(e) =>
                          updateSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, orientation: e.currentTarget.value as "portrait" | "landscape" },
                          }))
                        }
                      >
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </label>
                    <label class="field compact">
                      <span>Margins</span>
                      <select
                        class="input compact"
                        value={spec().style.margins}
                        onChange={(e) =>
                          updateSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, margins: e.currentTarget.value as OutputMargins },
                          }))
                        }
                      >
                        <option value="compact">Compact</option>
                        <option value="normal">Normal</option>
                        <option value="wide">Wide</option>
                      </select>
                    </label>
                  </div>

                  <div class="studio-grid-3">
                    <label class="field compact">
                      <span>Font Family</span>
                      <select
                        class="input compact"
                        value={spec().style.fontFamily}
                        onChange={(e) =>
                          updateSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, fontFamily: e.currentTarget.value as OutputFontFamily },
                          }))
                        }
                      >
                        <option value="sans">Sans-serif</option>
                        <option value="serif">Serif</option>
                        <option value="mono">Monospace</option>
                      </select>
                    </label>
                    <label class="field compact">
                      <span>Font Size</span>
                      <select
                        class="input compact"
                        value={String(spec().style.fontSize)}
                        onChange={(e) =>
                          updateSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, fontSize: Number(e.currentTarget.value) || 10 },
                          }))
                        }
                      >
                        <For each={[9, 10, 11, 12, 13]}>
                          {(sz) => <option value={String(sz)}>{sz} pt</option>}
                        </For>
                      </select>
                    </label>
                    <label class="field compact">
                      <span>Currency</span>
                      <input
                        class="input compact"
                        value={spec().style.currencySymbol}
                        onInput={(e) =>
                          updateSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, currencySymbol: e.currentTarget.value || "$" },
                          }))
                        }
                      />
                    </label>
                  </div>

                  <div class="field compact">
                    <span>Accent Color</span>
                    <div class="row" style="gap: 6px">
                      <For each={ACCENT_SWATCHES}>
                        {(hex) => (
                          <button
                            type="button"
                            class={spec().style.accentColor === hex ? "studio-swatch active" : "studio-swatch"}
                            style={{ background: hex }}
                            title={hex}
                            onClick={() =>
                              updateSpec((prev) => ({ ...prev, style: { ...prev.style, accentColor: hex } }))
                            }
                          />
                        )}
                      </For>
                      <input
                        class="input compact mono-input"
                        style="width: 90px"
                        value={spec().style.accentColor}
                        onInput={(e) =>
                          updateSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, accentColor: e.currentTarget.value },
                          }))
                        }
                      />
                    </div>
                  </div>

                  <label class="field compact">
                    <span>Running Header (optional)</span>
                    <input
                      class="input compact"
                      value={spec().style.headerText ?? ""}
                      placeholder="e.g. Confidential · {{container}}"
                      onInput={(e) =>
                        updateSpec((prev) => ({
                          ...prev,
                          style: { ...prev.style, headerText: e.currentTarget.value },
                        }))
                      }
                    />
                  </label>

                  <label class="field compact">
                    <span>Running Footer</span>
                    <input
                      class="input compact"
                      value={spec().style.footerText ?? ""}
                      placeholder="Generated from {{container}} · {{today}}"
                      onInput={(e) =>
                        updateSpec((prev) => ({
                          ...prev,
                          style: { ...prev.style, footerText: e.currentTarget.value },
                        }))
                      }
                    />
                  </label>
                </div>
              </Show>
            </div>
          </div>

          {/* RIGHT LIVE PREVIEW PANE */}
          <div class="studio-preview-pane">
            <ParameterControlsBar
              spec={spec()}
              values={runtimeParams()}
              container={props.container}
              allNodes={props.allNodes}
              allBlocks={props.allBlocks}
              onChange={(k, v) => setRuntimeParams((prev) => ({ ...prev, [k]: v }))}
            />

            <div class="studio-preview-bar">
              <span class="muted" style="font-size: 11.5px">
                Live preview · {kind() === "pdf" ? "prints as PDF" : rendered().filename} · {rendered().itemCount}{" "}
                {rendered().itemCount === 1 ? "row" : "rows"}
              </span>
              <div class="row" style="gap: 6px">
                <button type="button" class="btn compact" onClick={() => void handleCopy()}>
                  {copied() ? "✓ Copied" : "Copy Source"}
                </button>
              </div>
            </div>

            <div class="studio-preview-stage">
              <Show
                when={isHtmlPreview()}
                fallback={<pre class="studio-code-preview">{rendered().content}</pre>}
              >
                <iframe
                  class="studio-iframe"
                  title="Live Output Preview"
                  sandbox="allow-same-origin"
                  srcdoc={rendered().content}
                  onLoad={(e) => attachPreviewIframeKeyBridge(e.currentTarget)}
                />
              </Show>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. Quick Run / Preview Parameterized Output Modal
 * ============================================================================ */

export function RunOutputModal(props: {
  output: ContainerOutputDef;
  container: TrackrNode;
  allNodes: TrackrNode[];
  allBlocks: ContainerBlock[];
  /** Model forms, so formula and rollup fields have values. */
  formsByModel?: Record<string, ModelForm>;
  onClose: () => void;
  onEditInStudio?: () => void;
  onNotify?: (msg: string) => void;
}) {
  const [params, setParams] = createSignal<OutputRuntimeParams>(
    props.output.docSpec ? resolveDefaultRuntimeParams(props.output.docSpec) : {},
  );
  const [copied, setCopied] = createSignal(false);

  const rendered = createMemo(() =>
    renderOutputDocument(
      props.output,
      props.container,
      props.allNodes,
      props.allBlocks,
      params(),
      props.formsByModel,
    ),
  );

  const isHtml = () => props.output.kind === "pdf" || props.output.kind === "html";

  return (
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <div class="modal" style="max-width: 920px; width: 94vw" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <div class="row" style="gap: 8px">
            <span class="pill accent">
              {OUTPUT_KIND_META[props.output.kind].icon}{" "}
              {OUTPUT_KIND_META[props.output.kind].shortLabel}
            </span>
            <h3>{props.output.name}</h3>
            <span class="muted" style="font-size: 12px">
              {rendered().itemCount} {rendered().itemCount === 1 ? "row" : "rows"}
            </span>
          </div>
          <div class="row" style="gap: 6px">
            <Show when={props.onEditInStudio}>
              <button
                type="button"
                class="btn compact"
                onClick={() => {
                  props.onClose();
                  props.onEditInStudio?.();
                }}
              >
                ✎ Studio
              </button>
            </Show>
            <button
              type="button"
              class="btn compact"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(rendered().content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  // ignore
                }
              }}
            >
              {copied() ? "✓ Copied" : "Copy"}
            </button>
            <button
              type="button"
              class="btn compact primary"
              onClick={() => {
                const res = executeDocumentOutput(
                  props.output,
                  props.container,
                  props.allNodes,
                  props.allBlocks,
                  params(),
                  props.formsByModel,
                );
                props.onNotify?.(res.detail);
              }}
            >
              {props.output.kind === "pdf"
                ? "↓ Print / Save as PDF"
                : `↓ Download ${rendered().filename}`}
            </button>
            <button type="button" class="icon-btn" onClick={props.onClose}>
              ×
            </button>
          </div>
        </div>

        <Show when={props.output.docSpec}>
          {(sp) => (
            <ParameterControlsBar
              spec={sp()}
              values={params()}
              container={props.container}
              allNodes={props.allNodes}
              allBlocks={props.allBlocks}
              onChange={(k, v) => setParams((prev) => ({ ...prev, [k]: v }))}
            />
          )}
        </Show>

        <Show
          when={isHtml()}
          fallback={<pre class="csettings-code" style="max-height: 68vh">{rendered().content}</pre>}
        >
          <iframe
            class="output-preview-frame"
            style="height: 68vh"
            title={`Preview ${props.output.name}`}
            sandbox="allow-same-origin"
            srcdoc={rendered().content}
            onLoad={(e) => attachPreviewIframeKeyBridge(e.currentTarget)}
          />
        </Show>
      </div>
    </div>
  );
}
