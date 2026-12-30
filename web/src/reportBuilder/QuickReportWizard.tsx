import "../styles/07-modals.css";
import "../styles/07-modals-lazy.css";
import "../styles/08-settings.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import { parseFlatDcf, type ModelForm, type PageBlock, type TrackrNode } from "../api";
import { executeDocumentReport, renderReportDocument } from "../reportRunner";
import {
  discoverSourceFields,
  REPORT_FORMATS,
  resolveDefaultRuntimeParams,
  type ReportDocSpec,
} from "../reportStudio";
import { REPORT_KIND_META, type ReportDef, type ReportKind } from "../reports";
import { IconX } from "../Icons";
import { backdropCloser, useDialogA11y } from "./studioHelpers";
import {
  buildQuickReportSpec,
  QUICK_REPORT_TEMPLATES,
  type QuickReportTemplateId,
} from "./quickReportSpec";

export interface QuickReportWizardProps {
  container: TrackrNode;
  allBlocks: PageBlock[];
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  initialCollectionBlockId?: number;
  onClose: () => void;
  onSave: (def: Omit<ReportDef, "id" | "containerId">) => Promise<void>;
  onCustomizeInStudio: (draft: { name: string; kind: ReportKind; spec: ReportDocSpec }) => void;
  onNotify?: (msg: string) => void;
}

export function QuickReportWizard(props: QuickReportWizardProps) {
  const availableCollections = createMemo(() =>
    props.allBlocks
      .filter((b) => b.kind === "collection")
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const host = props.allNodes.find((n) => n.id === b.container_id);
        return {
          block: b,
          tag: (cfg.collection_tag || "").trim(),
          title: cfg.title || "Collection",
          pageTitle: host?.title ?? "Page",
          isLocal: b.container_id === props.container.id,
        };
      })
      .sort((a, b) => (a.isLocal === b.isLocal ? a.title.localeCompare(b.title) : a.isLocal ? -1 : 1)),
  );

  const defaultColId =
    props.initialCollectionBlockId ??
    availableCollections().find((c) => c.isLocal)?.block.id ??
    availableCollections()[0]?.block.id ??
    0;

  const [step, setStep] = createSignal<1 | 2 | 3>(1);
  const [templateId, setTemplateId] = createSignal<QuickReportTemplateId>("summary");
  const [name, setName] = createSignal(`${props.container.title} Summary`);
  const [kind, setKind] = createSignal<ReportKind>("pdf");
  const [colBlockId, setColBlockId] = createSignal<number>(defaultColId);
  const [filterField, setFilterField] = createSignal("");
  const [filterValue, setFilterValue] = createSignal("");
  const [includeBodies, setIncludeBodies] = createSignal(true);
  const [askDateRange, setAskDateRange] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  const availableFields = createMemo(() => {
    const col = availableCollections().find((c) => c.block.id === colBlockId());
    return discoverSourceFields(
      {
        id: "probe",
        name: "work",
        collectionBlockId: col?.block.id,
        collectionTag: col?.tag || undefined,
      },
      props.container,
      props.allNodes,
      props.allBlocks,
      props.formsByModel,
    );
  });

  const dateCandidate = createMemo(
    () => availableFields().find((f) => /date|due|updated_at/i.test(f)) ?? "updated_at",
  );

  const [selectedCols, setSelectedCols] = createSignal<string[]>(
    availableFields().slice(0, 4),
  );

  const effectiveCols = createMemo(() => {
    const valid = selectedCols().filter((c) => availableFields().includes(c));
    return valid.length > 0 ? valid : availableFields().slice(0, 4);
  });

  const [dragOrderCol, setDragOrderCol] = createSignal<string | null>(null);
  const [dragOverOrderCol, setDragOverOrderCol] = createSignal<string | null>(null);

  function toggleCol(field: string) {
    const cur = effectiveCols();
    if (cur.includes(field)) {
      if (cur.length <= 1) return;
      setSelectedCols(cur.filter((c) => c !== field));
    } else {
      setSelectedCols([...cur, field]);
    }
  }

  function moveSelectedCol(field: string, dir: -1 | 1) {
    const cur = [...effectiveCols()];
    const idx = cur.indexOf(field);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= cur.length) return;
    const [item] = cur.splice(idx, 1);
    cur.splice(nextIdx, 0, item);
    setSelectedCols(cur);
  }

  function reorderSelectedCol(src: string, dst: string) {
    if (!src || !dst || src === dst) return;
    const cur = [...effectiveCols()];
    const fromIdx = cur.indexOf(src);
    const toIdx = cur.indexOf(dst);
    if (fromIdx < 0 || toIdx < 0) return;
    const [item] = cur.splice(fromIdx, 1);
    cur.splice(toIdx, 0, item);
    setSelectedCols(cur);
  }

  function pickTemplate(id: QuickReportTemplateId) {
    const tpl = QUICK_REPORT_TEMPLATES.find((t) => t.id === id);
    setTemplateId(id);
    if (tpl) {
      setName(`${props.container.title} ${tpl.label}`);
      setKind(tpl.defaultKind);
      setAskDateRange(id === "timesheet" || id === "invoice");
    }
  }

  const draftSpec = createMemo(() =>
    buildQuickReportSpec(
      {
        templateId: templateId(),
        name: name().trim() || "Report",
        collectionBlockId: colBlockId(),
        selectedColumns: effectiveCols(),
        filterField: filterField(),
        filterValue: filterValue(),
        includeBodies: includeBodies(),
        askDateRange: askDateRange(),
        dateField: dateCandidate(),
      },
      props.container,
      props.allBlocks,
      props.allNodes,
      props.formsByModel,
    ),
  );

  const draftDef = createMemo((): ReportDef => ({
    id: 0,
    containerId: props.container.id,
    name: name().trim() || "Report",
    kind: kind(),
    docSpec: draftSpec(),
  }));

  const runtimeParams = createMemo(() => resolveDefaultRuntimeParams(draftSpec()));

  const rendered = createMemo(() =>
    renderReportDocument(
      draftDef(),
      props.container,
      props.allNodes,
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    ),
  );

  async function handleSave() {
    if (saving()) return;
    setSaving(true);
    try {
      await props.onSave({
        name: name().trim() || "Report",
        kind: kind(),
        docSpec: draftSpec(),
      });
      props.onClose();
    } finally {
      setSaving(false);
    }
  }

  function handleRunNow() {
    const res = executeDocumentReport(
      draftDef(),
      props.container,
      props.allNodes,
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    );
    props.onNotify?.(res.detail);
  }

  const isHtmlPreview = () => kind() === "pdf" || kind() === "html";

  return (
    <Portal>
      <div class="modal-backdrop studio-modal-backdrop" {...backdropCloser(props.onClose)}>
        <div
          ref={dialogRef}
          class="modal qr-wizard-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Quick Report"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              props.onClose();
            }
          }}
        >
          {/* Sticky Header */}
          <div class="modal-head qr-head">
            <div class="qr-head-title">
              <h3>Quick Report</h3>
              <div class="qr-stepper" role="tablist" aria-label="Report steps">
                <button
                  type="button"
                  class={step() === 1 ? "qr-step active" : step() > 1 ? "qr-step done" : "qr-step"}
                  onClick={() => setStep(1)}
                >
                  1. Style
                </button>
                <button
                  type="button"
                  class={step() === 2 ? "qr-step active" : step() > 2 ? "qr-step done" : "qr-step"}
                  onClick={() => setStep(2)}
                >
                  2. Data
                </button>
                <button
                  type="button"
                  class={step() === 3 ? "qr-step active" : "qr-step"}
                  onClick={() => setStep(3)}
                >
                  3. Preview
                </button>
              </div>
            </div>
            <button
              type="button"
              class="icon-btn"
              title="Close"
              aria-label="Close"
              onClick={props.onClose}
            ><IconX size={14} /></button>
          </div>

          {/* STEP 1: Template, Name & Output Format */}
          <Show when={step() === 1}>
            <div class="qr-body">
              <div class="field">
                <label><span>Report Name</span></label>
                <input
                  class="input"
                  value={name()}
                  onInput={(e) => setName(e.currentTarget.value)}
                  placeholder="e.g. Monthly Summary, Client Invoice…"
                />
              </div>

              <div class="field">
                <label><span>Choose a Layout</span></label>
                <div class="qr-tpl-grid">
                  <For each={QUICK_REPORT_TEMPLATES}>
                    {(tpl) => (
                      <button
                        type="button"
                        class={templateId() === tpl.id ? "qr-tpl-card active" : "qr-tpl-card"}
                        onClick={() => pickTemplate(tpl.id)}
                      >
                        <span class="qr-tpl-icon">{tpl.icon}</span>
                        <span class="qr-tpl-label">{tpl.label}</span>
                        <span class="qr-tpl-desc">{tpl.description}</span>
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="field">
                <label><span>Output Format</span></label>
                <div class="segmented qr-format-seg">
                  <For each={REPORT_FORMATS}>
                    {(k) => (
                      <button
                        type="button"
                        class={kind() === k ? "active" : ""}
                        onClick={() => setKind(k)}
                      >
                        {REPORT_KIND_META[k].shortLabel}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </Show>

          {/* STEP 2: Source Collection, Tap-to-Toggle Columns & Optional Filter */}
          <Show when={step() === 2}>
            <div class="qr-body">
              <div class="field">
                <label><span>Data Source</span></label>
                <select
                  class="input"
                  value={String(colBlockId())}
                  onChange={(e) => {
                    const nextId = Number(e.currentTarget.value || 0);
                    setColBlockId(nextId);
                    setSelectedCols(availableFields().slice(0, 4));
                  }}
                >
                  <option value="0">All items in {props.container.title}</option>
                  <For each={availableCollections()}>
                    {(c) => (
                      <option value={String(c.block.id)}>
                        {c.title} {c.isLocal ? "(this page)" : `(${c.pageTitle})`}
                      </option>
                    )}
                  </For>
                </select>
              </div>

              <div class="field">
                <label>
                  <span>Columns to Include</span>
                  <span class="muted">{effectiveCols().length} selected</span>
                </label>
                <div class="qr-col-chips">
                  <For each={availableFields()}>
                    {(f) => {
                      const active = () => effectiveCols().includes(f);
                      return (
                        <button
                          type="button"
                          class={active() ? "qr-col-chip active" : "qr-col-chip"}
                          onClick={() => toggleCol(f)}
                        >
                          <span>{active() ? "✓" : "+"}</span>
                          <span>{f}</span>
                        </button>
                      );
                    }}
                  </For>
                </div>
                <Show when={effectiveCols().length > 1}>
                  <div class="qr-col-order-wrap">
                    <span class="muted" style="font-size: 11px">Column order (drag or tap arrows)</span>
                    <div class="qr-col-order-list">
                      <For each={effectiveCols()}>
                        {(col, idx) => (
                          <div
                            class={[
                              "qr-col-order-pill",
                              dragOrderCol() === col ? "dragging" : "",
                              dragOverOrderCol() === col && dragOrderCol() !== col ? "drop-target" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            draggable="true"
                            onDragStart={(e) => {
                              setDragOrderCol(col);
                              e.dataTransfer?.setData("application/x-trackr-qr-col", col);
                              if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                            }}
                            onDragOver={(e) => {
                              if (!dragOrderCol() || dragOrderCol() === col) return;
                              e.preventDefault();
                              if (dragOverOrderCol() !== col) setDragOverOrderCol(col);
                            }}
                            onDragLeave={() => {
                              if (dragOverOrderCol() === col) setDragOverOrderCol(null);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              const src = dragOrderCol();
                              setDragOrderCol(null);
                              setDragOverOrderCol(null);
                              if (src && src !== col) reorderSelectedCol(src, col);
                            }}
                            onDragEnd={() => {
                              setDragOrderCol(null);
                              setDragOverOrderCol(null);
                            }}
                          >
                            <button
                              type="button"
                              class="qr-order-step"
                              title={`Move ${col} left`}
                              aria-label={`Move ${col} left`}
                              disabled={idx() === 0}
                              onClick={() => moveSelectedCol(col, -1)}
                            >
                              ‹
                            </button>
                            <span class="qr-order-name">{col}</span>
                            <button
                              type="button"
                              class="qr-order-step"
                              title={`Move ${col} right`}
                              aria-label={`Move ${col} right`}
                              disabled={idx() === effectiveCols().length - 1}
                              onClick={() => moveSelectedCol(col, 1)}
                            >
                              ›
                            </button>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>

              <div class="field">
                <label><span>Quick Filter (optional)</span></label>
                <div class="qr-filter-pair">
                  <select
                    class="input"
                    value={filterField()}
                    onChange={(e) => setFilterField(e.currentTarget.value)}
                  >
                    <option value="">All rows</option>
                    <For each={availableFields()}>
                      {(f) => <option value={f}>{f}</option>}
                    </For>
                  </select>
                  <Show when={filterField()}>
                    <input
                      class="input"
                      value={filterValue()}
                      onInput={(e) => setFilterValue(e.currentTarget.value)}
                      placeholder="equals value…"
                    />
                  </Show>
                </div>
              </div>

              <Show when={templateId() === "digest"}>
                <label class="vs-row vs-toggle-row" style="padding: 4px 2px">
                  <span class="vs-label" style="font-size: 13px; color: var(--text)">Include full note body</span>
                  <span class={includeBodies() ? "vs-switch on" : "vs-switch"}>
                    <input
                      type="checkbox"
                      checked={includeBodies()}
                      onChange={(e) => setIncludeBodies(e.currentTarget.checked)}
                    />
                    <span class="vs-switch-thumb" />
                  </span>
                </label>
              </Show>

              <label class="vs-row vs-toggle-row" style="padding: 4px 2px">
                <span class="vs-label" style="font-size: 13px; color: var(--text)">
                  Ask for date range on run ({dateCandidate()})
                </span>
                <span class={askDateRange() ? "vs-switch on" : "vs-switch"}>
                  <input
                    type="checkbox"
                    checked={askDateRange()}
                    onChange={(e) => setAskDateRange(e.currentTarget.checked)}
                  />
                  <span class="vs-switch-thumb" />
                </span>
              </label>
            </div>
          </Show>

          {/* STEP 3: Live Preview & Instant Export / Save / Studio Handoff */}
          <Show when={step() === 3}>
            <div class="qr-body qr-preview-body">
              <div class="qr-preview-bar">
                <span class="pill accent">{REPORT_KIND_META[kind()].shortLabel}</span>
                <span class="muted" style="font-size: 12px">
                  {rendered().itemCount} {rendered().itemCount === 1 ? "row" : "rows"}
                </span>
                <button
                  type="button"
                  class="link-btn"
                  style="margin-left: auto; font-size: 12px"
                  onClick={() =>
                    props.onCustomizeInStudio({
                      name: name().trim() || "Report",
                      kind: kind(),
                      spec: draftSpec(),
                    })
                  }
                >
                  Customize in Studio →
                </button>
              </div>

              <div class="qr-preview-frame-wrap">
                <Show
                  when={isHtmlPreview()}
                  fallback={<pre class="qr-preview-text">{rendered().content}</pre>}
                >
                  <iframe
                    class="qr-preview-iframe"
                    title="Quick report preview"
                    sandbox="allow-same-origin"
                    srcdoc={rendered().content}
                  />
                </Show>
              </div>
            </div>
          </Show>

          {/* Sticky Footer Navigation */}
          <div class="modal-footer qr-footer">
            <Show
              when={step() > 1}
              fallback={
                <button type="button" class="btn" onClick={props.onClose}>
                  Cancel
                </button>
              }
            >
              <button
                type="button"
                class="btn"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              >
                ← Back
              </button>
            </Show>

            <div class="row" style="gap: 6px">
              <Show when={step() < 3}>
                <button
                  type="button"
                  class="btn primary"
                  onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                >
                  Next →
                </button>
              </Show>
              <Show when={step() === 3}>
                <button type="button" class="btn" onClick={handleRunNow}>
                  {kind() === "pdf" ? "Print / PDF" : `↓ ${REPORT_KIND_META[kind()].shortLabel}`}
                </button>
                <button
                  type="button"
                  class="btn primary"
                  disabled={saving()}
                  onClick={() => void handleSave()}
                >
                  {saving() ? "Saving…" : "Save Report"}
                </button>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
