import { createSignal, For, onSettled, Show } from "solid-js";
import {
  parseFlatDcf,
  type ContainerBlock,
  type ContainerTemplate,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "./api";
import {
  buildContainerExport,
  isDocumentOutputKind,
  OUTPUT_KIND_META,
  parseBulkImportText,
  type ContainerOutputDef,
  type ContainerOutputEvent,
  type ContainerOutputKind,
  type ImportedEntry,
  type OutputLayout,
  type OutputPageSize,
} from "./integrations";
import {
  executeDocumentOutput,
  filterNodesForOutput,
  renderOutputDocument,
} from "./outputRunner";
import { OutputStudioModal, RunOutputModal } from "./OutputBuilderModal";
import type { OutputBlueprintId } from "./outputStudio";

export type ContainerSettingsTab =
  | "general"
  | "models"
  | "import"
  | "outputs";

export interface ContainerSettingsViewProps {
  container: TrackrNode;
  workspaceId: number;
  apiBaseUrl: string;
  section: ContainerSettingsTab;
  onChangeSection: (s: ContainerSettingsTab) => void;
  onBackToContainer: () => void;
  onNotify?: (msg: string) => void;

  // Container context
  canvasBlocks: ContainerBlock[];
  allBlocks?: ContainerBlock[];
  allNodes: TrackrNode[];
  templates: ContainerTemplate[];
  models: Model[];
  formsByModel: Record<string, ModelForm>;

  // General & Templates
  onRenameContainer: (nextTitle: string) => Promise<void>;
  onToggleFullWidth: (fullWidth: boolean) => void;
  onMoveContainer?: () => void;
  onSaveLayoutTemplate: (name: string) => Promise<void>;
  onDeleteLayoutTemplate: (tpl: ContainerTemplate) => Promise<void>;
  onExportBlueprint: () => Promise<void>;
  onDeleteContainer: () => Promise<void>;

  // Models
  onNewModel: () => void;
  onEditModel: (m: Model) => void;
  onBrowseModel: (modelName: string) => void;
  onDeleteModel?: (m: Model) => Promise<void>;

  onBulkImport: (
    entries: ImportedEntry[],
    opts: { targetModel?: string; targetCollectionTag?: string },
  ) => Promise<void>;

  // Outputs
  outputs: ContainerOutputDef[];
  onSaveOutput: (
    def: Omit<ContainerOutputDef, "id" | "containerId">,
    existingId?: number,
  ) => Promise<void>;
  onDeleteOutput: (out: ContainerOutputDef) => Promise<void>;
}

export function ContainerSettingsView(props: ContainerSettingsViewProps) {
  const [titleDraft, setTitleDraft] = createSignal(props.container.title);
  const [tplNameDraft, setTplNameDraft] = createSignal("");

  // Local collection blocks inside this container (for targeting Inputs & Integrations!)
  const localCollections = () =>
    props.canvasBlocks
      .filter((b) => b.kind === "collection")
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        return {
          id: b.id,
          title: cfg.title || "Collection",
          tag: cfg.collection_tag || "",
          model: (cfg.models || cfg.model || "").split(",")[0]?.trim() || "",
        };
      });

  const isFullWidth = () =>
    props.container.props.full_width === true || props.container.props.full_width === "true";

  const [bulkText, setBulkText] = createSignal("");
  const [bulkTargetCol, setBulkTargetCol] = createSignal("");
  const [bulkTargetModel, setBulkTargetModel] = createSignal("");
  const [bulkStatus, setBulkStatus] = createSignal("");

  // --- Models tab state ---
  const [confirmDeleteModelId, setConfirmDeleteModelId] = createSignal<number | null>(null);

  // --- Outputs tab state ---
  const [creatingOutput, setCreatingOutput] = createSignal(false);
  const [editingOutputId, setEditingOutputId] = createSignal<number | null>(null);
  const [outName, setOutName] = createSignal("");
  const [outKind, setOutKind] = createSignal<ContainerOutputKind>("pdf");
  const [outEvent, setOutEvent] = createSignal<ContainerOutputEvent>("node.created");
  const [outSourceCol, setOutSourceCol] = createSignal("");
  const [outLayout, setOutLayout] = createSignal<OutputLayout>("table");
  const [outPageSize, setOutPageSize] = createSignal<OutputPageSize>("letter");
  const [outIncludeBody, setOutIncludeBody] = createSignal(true);
  const [outIncludeProps, setOutIncludeProps] = createSignal("");
  const [outHeaderText, setOutHeaderText] = createSignal("");
  const [outFooterText, setOutFooterText] = createSignal("");
  const [outFilterField, setOutFilterField] = createSignal("");
  const [outFilterEquals, setOutFilterEquals] = createSignal("");
  const [outUrl, setOutUrl] = createSignal("");
  const [outAuth, setOutAuth] = createSignal("");
  const [outPayloadTpl, setOutPayloadTpl] = createSignal("");
  const [outTestResult, setOutTestResult] = createSignal<Record<number, { ok: boolean; detail: string }>>({});
  const [studioModal, setStudioModal] = createSignal<{
    initial: ContainerOutputDef | null;
    blueprint?: OutputBlueprintId;
  } | null>(null);
  const [runOutputModal, setRunOutputModal] = createSignal<ContainerOutputDef | null>(null);
  const [exportFormat, setExportFormat] = createSignal<"json" | "csv" | "markdown">("json");
  const [exportCopied, setExportCopied] = createSignal(false);

  const resolvedAllBlocks = () => props.allBlocks ?? props.canvasBlocks;

  function startEditOutput(out: ContainerOutputDef) {
    if (isDocumentOutputKind(out.kind)) {
      setCreatingOutput(false);
      setStudioModal({ initial: out });
      return;
    }
    setEditingOutputId(out.id);
    setOutName(out.name);
    setOutKind(out.kind);
    setOutEvent(out.event);
    setOutSourceCol(out.sourceCollectionTag ?? "");
    setOutLayout(out.layout ?? "table");
    setOutPageSize(out.pageSize ?? "letter");
    setOutIncludeBody(out.includeBody !== false);
    setOutIncludeProps(out.includeProps ?? "");
    setOutHeaderText(out.headerText ?? "");
    setOutFooterText(out.footerText ?? "");
    setOutFilterField(out.filterField ?? "");
    setOutFilterEquals(out.filterEquals ?? "");
    setOutUrl(out.url ?? "");
    setOutAuth(out.authHeader ?? "");
    setOutPayloadTpl(out.payloadTemplate ?? "");
    setCreatingOutput(true);
  }

  function runDocOutput(out: ContainerOutputDef) {
    if (out.docSpec && out.docSpec.params.length > 0) {
      setRunOutputModal(out);
      return;
    }
    const res = executeDocumentOutput(out, props.container, props.allNodes, resolvedAllBlocks());
    setOutTestResult({ ...outTestResult(), [out.id]: res });
    if (res.ok) props.onNotify?.(res.detail);
  }

  const exportPreview = () =>
    buildContainerExport(props.container, props.allNodes, exportFormat());

  function downloadExport() {
    const ext = exportFormat() === "markdown" ? "md" : exportFormat();
    const blob = new Blob([exportPreview()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${props.container.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "container"}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copyExport() {
    try {
      await navigator.clipboard.writeText(exportPreview());
      setExportCopied(true);
      setTimeout(() => setExportCopied(false), 1800);
    } catch {
      // ignore clipboard denial
    }
  }

  async function runBulkImport() {
    setBulkStatus("");
    try {
      const entries = parseBulkImportText(bulkText());
      if (entries.length === 0) {
        setBulkStatus("No rows detected — paste a JSON array or CSV with a header row.");
        return;
      }
      await props.onBulkImport(entries, {
        targetCollectionTag: bulkTargetCol() || undefined,
        targetModel: bulkTargetModel() || undefined,
      });
      setBulkText("");
      setBulkStatus(`Imported ${entries.length} ${entries.length === 1 ? "entry" : "entries"}!`);
    } catch (e) {
      setBulkStatus(e instanceof Error ? e.message : String(e));
    }
  }

  const TABS: { id: ContainerSettingsTab; icon: string; label: string; count?: () => number }[] = [
    { id: "general", icon: "≡", label: "General" },
    { id: "models", icon: "❖", label: "Models", count: () => props.models.length },
    { id: "import", icon: "⇥", label: "Import" },
    { id: "outputs", icon: "⇤", label: "Outputs", count: () => props.outputs.length },
  ];

  function onSettingsKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (studioModal()) {
        e.preventDefault();
        setStudioModal(null);
        return;
      }
      if (runOutputModal()) {
        e.preventDefault();
        setRunOutputModal(null);
        return;
      }
      if (!document.querySelector(".modal-backdrop")) {
        const tEsc = e.target instanceof HTMLElement ? e.target : null;
        if (
          tEsc &&
          (tEsc.tagName === "INPUT" ||
            tEsc.tagName === "TEXTAREA" ||
            tEsc.tagName === "SELECT" ||
            tEsc.isContentEditable)
        ) {
          tEsc.blur();
          return;
        }
        e.preventDefault();
        props.onBackToContainer();
        return;
      }
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (
      t &&
      (t.tagName === "INPUT" ||
        t.tagName === "TEXTAREA" ||
        t.tagName === "SELECT" ||
        t.isContentEditable)
    ) {
      return;
    }
    if (document.querySelector(".modal-backdrop")) return;
    const idx = TABS.findIndex((x) => x.id === props.section);
    if (e.key === "ArrowRight") {
      e.preventDefault();
      props.onChangeSection(TABS[(idx + 1) % TABS.length].id);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      props.onChangeSection(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    }
  }
  onSettled(() => {
    window.addEventListener("keydown", onSettingsKeyDown);
    return () => window.removeEventListener("keydown", onSettingsKeyDown);
  });

  return (
    <div class="csettings-shell">
      {/* Top Header + Container Settings Tabs */}
      <div class="csettings-header">
        <div class="row" style="justify-content: space-between; width: 100%">
          <div class="row" style="gap: 10px">
            <button type="button" class="ghost-tool" onClick={props.onBackToContainer}>
              ← Back to {props.container.title}
            </button>
            <span class="muted">/</span>
            <strong style="font-size: 14px">Container Settings</strong>
          </div>
          <span class="subtle-tag">▣ {props.container.title}</span>
        </div>

        <div class="csettings-tabs">
          <For each={TABS}>
            {(t) => (
              <button
                type="button"
                class={props.section === t.id ? "csettings-tab active" : "csettings-tab"}
                onClick={() => props.onChangeSection(t.id)}
              >
                <span>{t.icon}</span>
                <span>{t.label}</span>
                <Show when={t.count && t.count() > 0}>
                  <span class="csettings-badge">{t.count!()}</span>
                </Show>
              </button>
            )}
          </For>
        </div>
      </div>

      {/* Body */}
      <div class="csettings-body">
        {/* ================= 1. GENERAL ================= */}
        <Show when={props.section === "general"}>
          <div class="csettings-stack">
            <div class="model-card">
              <strong>Container Details</strong>
              <div class="field">
                <label><span>Container Name</span></label>
                <div class="row">
                  <input
                    class="input"
                    style="flex: 1"
                    value={titleDraft()}
                    onInput={(e) => setTitleDraft(e.currentTarget.value)}
                  />
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => {
                      if (titleDraft().trim()) void props.onRenameContainer(titleDraft().trim());
                    }}
                  >
                    Save Name
                  </button>
                </div>
              </div>

              <label class="popover-check-row" style="padding: 4px 0">
                <input
                  type="checkbox"
                  checked={isFullWidth()}
                  onChange={(e) => props.onToggleFullWidth(e.currentTarget.checked)}
                />
                <span>Full-width page layout</span>
              </label>

              <div
                class="row"
                style="justify-content: space-between; padding-top: 10px; border-top: 1px solid var(--border); flex-wrap: wrap; gap: 8px"
              >
                <div class="row" style="gap: 8px">
                  <Show when={props.onMoveContainer}>
                    <button type="button" class="btn" onClick={() => props.onMoveContainer?.()}>
                      ⇄ Move to parent…
                    </button>
                  </Show>
                  <button type="button" class="btn" onClick={() => void props.onExportBlueprint()}>
                    Export workspace.dcf
                  </button>
                </div>
                <button type="button" class="btn danger" onClick={() => void props.onDeleteContainer()}>
                  Delete Container
                </button>
              </div>
            </div>

            <div class="model-card">
              <div class="row" style="justify-content: space-between">
                <strong>Container Layout Templates</strong>
                <span class="pill">{props.templates.length} saved</span>
              </div>
              <div class="muted" style="font-size: 12.5px">
                Save this container's entire layout ({props.canvasBlocks.length}{" "}
                {props.canvasBlocks.length === 1 ? "block" : "blocks"}) as a reusable blueprint.
              </div>
              <div class="row">
                <input
                  class="input"
                  style="flex: 1"
                  value={tplNameDraft()}
                  onInput={(e) => setTplNameDraft(e.currentTarget.value)}
                  placeholder={`Template name (e.g. ${props.container.title} Blueprint)...`}
                />
                <button
                  type="button"
                  class="btn primary"
                  onClick={() => {
                    const n = tplNameDraft().trim() || `${props.container.title} Template`;
                    setTplNameDraft("");
                    void props.onSaveLayoutTemplate(n);
                  }}
                >
                  ⊞ Save Layout as Template
                </button>
              </div>
              <Show when={props.templates.length > 0}>
                <div class="run-log-list" style="margin-top: 6px">
                  <For each={props.templates}>
                    {(tpl) => (
                      <div class="run-log-row">
                        <span class="pill accent">⊞</span>
                        <strong style="flex: 1">{tpl.name}</strong>
                        <span class="muted" style="font-size: 12px">
                          {tpl.blocks.length} {tpl.blocks.length === 1 ? "block" : "blocks"}
                        </span>
                        <button
                          type="button"
                          class="popover-ghost danger"
                          onClick={() => void props.onDeleteLayoutTemplate(tpl)}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </div>
        </Show>

        {/* ================= 2. MODELS ================= */}
        <Show when={props.section === "models"}>
          <div class="csettings-stack">
            <div class="row" style="justify-content: space-between; gap: 10px">
              <div class="muted" style="font-size: 13px">
                DCF schemas scoped to <strong>{props.container.title}</strong> (isolated to this
                hub so repeated workflows never collide) or shared workspace-wide.
              </div>
              <button type="button" class="btn primary" onClick={props.onNewModel}>
                + New Model
              </button>
            </div>

            <Show
              when={props.models.length > 0}
              fallback={
                <div class="empty-state">
                  <div>No models defined for {props.container.title} yet.</div>
                  <button type="button" class="btn primary" onClick={props.onNewModel}>
                    + Create Scoped Model
                  </button>
                </div>
              }
            >
              <div class="csettings-card-grid">
                <For each={props.models}>
                  {(m) => {
                    const form = () => props.formsByModel[m.name];
                    const scopeLabel = () => {
                      const sid = m.scope_node_id ?? null;
                      if (sid === null) return "Global";
                      if (sid === props.container.id) return "Scoped here";
                      return (
                        props.allNodes.find((n) => n.id === sid)?.title ?? `Node #${sid}`
                      );
                    };
                    const inContainerCount = () =>
                      props.allNodes.filter(
                        (n) => n.parent_id === props.container.id && n.models.includes(m.name),
                      ).length;
                    const totalCount = () =>
                      props.allNodes.filter((n) => n.models.includes(m.name)).length;
                    return (
                      <div class="model-card">
                        <div class="row" style="justify-content: space-between">
                          <div class="row" style="gap: 8px; flex-wrap: wrap">
                            <span class="pill accent">❖</span>
                            <strong>{m.name}</strong>
                            <span class="muted" style="font-size: 11.5px">
                              v{m.version}
                            </span>
                            <span
                              class={
                                m.scope_node_id === props.container.id
                                  ? "pill accent"
                                  : "subtle-tag"
                              }
                              style="font-size: 10.5px"
                            >
                              {scopeLabel()}
                            </span>
                          </div>
                          <span class="muted" style="font-size: 12px">
                            {inContainerCount()} here · {totalCount()} total
                          </span>
                        </div>
                        <div class="row" style="flex-wrap: wrap; gap: 4px">
                          <For each={form()?.fields ?? []}>
                            {(f) => (
                              <span class="subtle-tag">
                                {f.name}: {f.widget}
                              </span>
                            )}
                          </For>
                        </div>
                        <div class="row" style="justify-content: flex-end; gap: 6px; margin-top: 4px">
                          <button
                            type="button"
                            class="btn compact"
                            onClick={() => props.onBrowseModel(m.name)}
                          >
                            Browse All
                          </button>
                          <button
                            type="button"
                            class="btn compact"
                            onClick={() => props.onEditModel(m)}
                          >
                            Edit Schema
                          </button>
                          <Show when={props.onDeleteModel}>
                            <Show
                              when={confirmDeleteModelId() === m.id}
                              fallback={
                                <button
                                  type="button"
                                  class="btn compact danger-outline-btn"
                                  onClick={() => setConfirmDeleteModelId(m.id)}
                                >
                                  Delete
                                </button>
                              }
                            >
                              <button
                                type="button"
                                class="btn compact"
                                onClick={() => setConfirmDeleteModelId(null)}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                class="btn compact danger"
                                onClick={async () => {
                                  setConfirmDeleteModelId(null);
                                  await props.onDeleteModel?.(m);
                                }}
                              >
                                Confirm Delete
                              </button>
                            </Show>
                          </Show>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>

        {/* ================= 3. IMPORT ================= */}
        <Show when={props.section === "import"}>
          <div class="csettings-stack">
            <div class="muted" style="font-size: 13px">
              Paste rows to add them to <strong>{props.container.title}</strong>. For forms, webhooks and
              imports from other apps, use the Automations tab.
            </div>
            {/* Quick CSV / JSON Bulk Importer */}
            <div class="model-card">
              <div class="row" style="justify-content: space-between">
                <strong>Quick CSV / JSON Import</strong>
                <span class="muted" style="font-size: 12px">
                  Paste rows to import directly into {props.container.title}
                </span>
              </div>
              <div class="field-grid">
                <Show when={localCollections().length > 0}>
                  <div class="field">
                    <label><span>Into Collection</span></label>
                    <select
                      class="input compact"
                      value={bulkTargetCol()}
                      onChange={(e) => setBulkTargetCol(e.currentTarget.value)}
                    >
                      <option value="">Container root</option>
                      <For each={localCollections()}>
                        {(c) => <option value={c.tag}>⊞ {c.title}</option>}
                      </For>
                    </select>
                  </div>
                </Show>
                <Show when={props.models.length > 0}>
                  <div class="field">
                    <label><span>Attach Model (optional)</span></label>
                    <select
                      class="input compact"
                      value={bulkTargetModel()}
                      onChange={(e) => setBulkTargetModel(e.currentTarget.value)}
                    >
                      <option value="">None</option>
                      <For each={props.models}>
                        {(m) => <option value={m.name}>❖ {m.name}</option>}
                      </For>
                    </select>
                  </div>
                </Show>
              </div>
              <textarea
                class="input"
                rows={4}
                value={bulkText()}
                onInput={(e) => setBulkText(e.currentTarget.value)}
                placeholder={'title,Status,Priority\nShip v1,In Progress,High\nWrite docs,Todo,Medium'}
              />
              <div class="row" style="justify-content: space-between">
                <span class="muted" style="font-size: 12px">{bulkStatus()}</span>
                <button
                  type="button"
                  class="btn primary"
                  disabled={!bulkText().trim()}
                  onClick={() => void runBulkImport()}
                >
                  ⇥ Import into Container
                </button>
              </div>
            </div>
          </div>
        </Show>

        {/* ================= 4. OUTPUTS ================= */}
        <Show when={props.section === "outputs"}>
          <div class="csettings-stack">
            <div class="row" style="justify-content: space-between; flex-wrap: wrap; gap: 8px">
              <div class="muted" style="font-size: 13px">
                Build dynamic PDFs, invoices, HTML reports, Markdown digests, CSV/JSON exports
                with live tables, formulas &amp; equations. To post to Slack or a webhook, use Automations.
              </div>
              <div class="row" style="gap: 6px; flex-wrap: wrap">
                <button
                  type="button"
                  class="btn primary"
                  onClick={() => {
                    setCreatingOutput(false);
                    setStudioModal({ initial: null, blueprint: "invoice" });
                  }}
                >
                  + Document Studio
                </button>
              </div>
            </div>

            {/* 1-Click Starter Blueprints */}
            <div class="studio-starter-bar">
              <span class="muted" style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em">
                Quick Start
              </span>
              <button
                type="button"
                class="preset-pill"
                onClick={() => setStudioModal({ initial: null, blueprint: "invoice" })}
              >
                ▣ Customer Invoice
              </button>
              <button
                type="button"
                class="preset-pill"
                onClick={() => setStudioModal({ initial: null, blueprint: "timesheet" })}
              >
                ⊞ Period Work Log
              </button>
              <button
                type="button"
                class="preset-pill"
                onClick={() => setStudioModal({ initial: null, blueprint: "report" })}
              >
                Σ Executive Report
              </button>
              <button
                type="button"
                class="preset-pill"
                onClick={() => setStudioModal({ initial: null, blueprint: "blank" })}
              >
                ¶ Blank Studio
              </button>
            </div>

            <Show when={creatingOutput()}>
              {(() => {
                const isDoc = () => isDocumentOutputKind(outKind());
                const canSubmit = () =>
                  Boolean(outName().trim()) && (isDoc() || Boolean(outUrl().trim()));
                return (
                  <form
                    class="model-card"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!canSubmit()) return;
                      const docMode = isDoc();
                      await props.onSaveOutput(
                        {
                          name: outName().trim(),
                          kind: outKind(),
                          enabled: true,
                          event: docMode ? "manual" : outEvent(),
                          sourceCollectionTag: docMode
                            ? outSourceCol().trim() || undefined
                            : undefined,
                          layout: docMode ? outLayout() : undefined,
                          pageSize: outKind() === "pdf" ? outPageSize() : undefined,
                          includeBody: docMode ? outIncludeBody() : undefined,
                          includeProps: docMode ? outIncludeProps().trim() || undefined : undefined,
                          headerText: docMode ? outHeaderText().trim() || undefined : undefined,
                          footerText: docMode ? outFooterText().trim() || undefined : undefined,
                          filterField: outFilterField().trim() || undefined,
                          filterEquals: outFilterEquals().trim() || undefined,
                          url: docMode ? "" : outUrl().trim(),
                          authHeader: docMode ? undefined : outAuth().trim() || undefined,
                          payloadTemplate: docMode
                            ? undefined
                            : outPayloadTpl().trim() || undefined,
                        },
                        editingOutputId() ?? undefined,
                      );
                      setCreatingOutput(false);
                      setEditingOutputId(null);
                    }}
                  >
                    <strong>{editingOutputId() ? "Edit Output" : "Define Output"}</strong>

                    <div class="field">
                      <label><span>Output Type</span></label>
                      <div class="output-kind-grid">
                        <For
                          each={
                            [
                              "pdf",
                              "html",
                              "markdown",
                              "csv",
                              "json",
                              "webhook",
                              "discord",
                              "slack",
                            ] as ContainerOutputKind[]
                          }
                        >
                          {(k) => {
                            const meta = OUTPUT_KIND_META[k];
                            return (
                              <button
                                type="button"
                                class={
                                  outKind() === k ? "preset-pill active" : "preset-pill"
                                }
                                onClick={() => {
                                  setOutKind(k);
                                  if (!isDocumentOutputKind(k) && outEvent() === "manual") {
                                    setOutEvent("node.created");
                                  }
                                }}
                              >
                                <span>{meta.icon}</span>
                                <span>{meta.shortLabel}</span>
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </div>

                    <div class="field-grid">
                      <div class="field">
                        <label><span>Name</span></label>
                        <input
                          class="input"
                          value={outName()}
                          onInput={(e) => setOutName(e.currentTarget.value)}
                          placeholder={
                            isDoc()
                              ? "e.g. Weekly Status PDF, Client Summary..."
                              : "e.g. Notify Discord on Done..."
                          }
                        />
                      </div>

                      <Show when={isDoc() && localCollections().length > 0}>
                        <div class="field">
                          <label><span>Source</span></label>
                          <select
                            class="input"
                            value={outSourceCol()}
                            onChange={(e) => setOutSourceCol(e.currentTarget.value)}
                          >
                            <option value="">All entries in {props.container.title}</option>
                            <For each={localCollections()}>
                              {(c) => (
                                <option value={c.tag}>
                                  ⊞ {c.title}
                                </option>
                              )}
                            </For>
                          </select>
                        </div>
                      </Show>

                      <Show
                        when={
                          outKind() === "pdf" ||
                          outKind() === "html" ||
                          outKind() === "markdown"
                        }
                      >
                        <div class="field">
                          <label><span>Layout</span></label>
                          <select
                            class="input"
                            value={outLayout()}
                            onChange={(e) => setOutLayout(e.currentTarget.value as OutputLayout)}
                          >
                            <option value="table">⊞ Table</option>
                            <option value="cards">▣ Cards Grid</option>
                            <option value="document">¶ Full Document</option>
                          </select>
                        </div>
                      </Show>

                      <Show when={outKind() === "pdf"}>
                        <div class="field">
                          <label><span>Page Size</span></label>
                          <select
                            class="input"
                            value={outPageSize()}
                            onChange={(e) =>
                              setOutPageSize(e.currentTarget.value as OutputPageSize)
                            }
                          >
                            <option value="letter">US Letter</option>
                            <option value="a4">A4</option>
                          </select>
                        </div>
                      </Show>

                      <Show when={!isDoc()}>
                        <div class="field">
                          <label><span>Trigger Event</span></label>
                          <select
                            class="input"
                            value={outEvent()}
                            onChange={(e) =>
                              setOutEvent(e.currentTarget.value as ContainerOutputEvent)
                            }
                          >
                            <option value="node.created">When an entry is created</option>
                            <option value="prop.changed">When a property changes</option>
                            <option value="manual">Manual test only</option>
                          </select>
                        </div>
                      </Show>
                    </div>

                    {/* Document / File Generator Options */}
                    <Show when={isDoc()}>
                      <div class="field-grid">
                        <div class="field">
                          <label><span>Filter Property (optional)</span></label>
                          <input
                            class="input compact"
                            value={outFilterField()}
                            onInput={(e) => setOutFilterField(e.currentTarget.value)}
                            placeholder="e.g. Status"
                          />
                        </div>
                        <div class="field">
                          <label><span>Equals Value (optional)</span></label>
                          <input
                            class="input compact"
                            value={outFilterEquals()}
                            onInput={(e) => setOutFilterEquals(e.currentTarget.value)}
                            placeholder="e.g. Done (blank = any non-empty)"
                          />
                        </div>
                        <div class="field">
                          <label><span>Columns / Properties (optional)</span></label>
                          <input
                            class="input compact"
                            value={outIncludeProps()}
                            onInput={(e) => setOutIncludeProps(e.currentTarget.value)}
                            placeholder="Status, Priority, Due (blank = all)"
                          />
                        </div>
                      </div>

                      <Show
                        when={
                          outKind() === "pdf" ||
                          outKind() === "html" ||
                          outKind() === "markdown"
                        }
                      >
                        <div class="field-grid">
                          <div class="field">
                            <label>
                              <span>Header / Subtitle (optional)</span>
                            </label>
                            <input
                              class="input compact"
                              value={outHeaderText()}
                              onInput={(e) => setOutHeaderText(e.currentTarget.value)}
                              placeholder="e.g. Prepared on {{today}} ({{count}} items)"
                            />
                          </div>
                          <div class="field">
                            <label><span>Footer Text (optional)</span></label>
                            <input
                              class="input compact"
                              value={outFooterText()}
                              onInput={(e) => setOutFooterText(e.currentTarget.value)}
                              placeholder="e.g. {{container}} · Confidential"
                            />
                          </div>
                        </div>
                      </Show>

                      <label class="popover-check-row" style="padding: 2px 0">
                        <input
                          type="checkbox"
                          checked={outIncludeBody()}
                          onChange={(e) => setOutIncludeBody(e.currentTarget.checked)}
                        />
                        <span>Include item notes / Markdown body</span>
                      </label>
                    </Show>

                    {/* Webhook Options */}
                    <Show when={!isDoc()}>
                      <Show when={outEvent() === "prop.changed"}>
                        <div class="field-grid">
                          <div class="field">
                            <label><span>Property Name (optional)</span></label>
                            <input
                              class="input compact"
                              value={outFilterField()}
                              onInput={(e) => setOutFilterField(e.currentTarget.value)}
                              placeholder="e.g. Status"
                            />
                          </div>
                          <div class="field">
                            <label><span>Equals Value (optional)</span></label>
                            <input
                              class="input compact"
                              value={outFilterEquals()}
                              onInput={(e) => setOutFilterEquals(e.currentTarget.value)}
                              placeholder="e.g. Done"
                            />
                          </div>
                        </div>
                      </Show>

                      <div class="field-grid">
                        <div class="field">
                          <label><span>Destination URL</span></label>
                          <input
                            class="input"
                            value={outUrl()}
                            onInput={(e) => setOutUrl(e.currentTarget.value)}
                            placeholder="https://..."
                          />
                        </div>
                        <div class="field">
                          <label><span>Auth Header / Bearer Token (optional)</span></label>
                          <input
                            class="input"
                            value={outAuth()}
                            onInput={(e) => setOutAuth(e.currentTarget.value)}
                            placeholder="Bearer ... or X-API-Key: ..."
                          />
                        </div>
                      </div>

                      <div class="field">
                        <label>
                          <span>Custom JSON Payload Template (optional)</span>
                          <span class="muted">
                            supports {"{{trigger.title}}"}, {"{{today}}"}
                          </span>
                        </label>
                        <textarea
                          class="input compact"
                          rows={3}
                          value={outPayloadTpl()}
                          onInput={(e) => setOutPayloadTpl(e.currentTarget.value)}
                          placeholder='Leave blank for automatic format, or e.g. {"text": "New: {{trigger.title}}"}'
                        />
                      </div>
                    </Show>

                    <div class="row" style="justify-content: flex-end; gap: 6px">
                      <button
                        type="button"
                        class="btn"
                        onClick={() => {
                          setCreatingOutput(false);
                          setEditingOutputId(null);
                        }}
                      >
                        Cancel
                      </button>
                      <button type="submit" class="btn primary" disabled={!canSubmit()}>
                        {editingOutputId() ? "Update Output" : "Save Output"}
                      </button>
                    </div>
                  </form>
                );
              })()}
            </Show>

            {/* Saved Outputs */}
            <Show
              when={props.outputs.length > 0}
              fallback={
                <Show when={!creatingOutput()}>
                  <div class="empty-state">
                    <div>
                      No outputs defined yet. Open Document Studio to design an invoice,
                      work log, or report powered by your tables, formulas &amp; equations.
                    </div>
                    <button
                      type="button"
                      class="btn primary"
                      onClick={() => setStudioModal({ initial: null, blueprint: "invoice" })}
                    >
                      + Open Document Studio
                    </button>
                  </div>
                </Show>
              }
            >
              <div class="csettings-card-grid">
                <For each={props.outputs}>
                  {(out) => {
                    const testRes = () => outTestResult()[out.id];
                    const isDoc = () => isDocumentOutputKind(out.kind);
                    const meta = () => OUTPUT_KIND_META[out.kind];
                    const matchCount = () => {
                      if (!isDoc()) return 0;
                      if (out.docSpec?.version === 2) {
                        return renderOutputDocument(
                          out,
                          props.container,
                          props.allNodes,
                          resolvedAllBlocks(),
                        ).itemCount;
                      }
                      return filterNodesForOutput(out, props.container, props.allNodes).length;
                    };
                    return (
                      <div class="model-card">
                        <div class="row" style="justify-content: space-between; flex-wrap: wrap; gap: 8px">
                          <div class="row" style="gap: 8px; flex-wrap: wrap">
                            <Show when={!isDoc()}>
                              <input
                                type="checkbox"
                                checked={out.enabled}
                                title="Enable / pause webhook output"
                                onChange={() =>
                                  void props.onSaveOutput(
                                    {
                                      name: out.name,
                                      kind: out.kind,
                                      enabled: !out.enabled,
                                      event: out.event,
                                      filterField: out.filterField,
                                      filterEquals: out.filterEquals,
                                      url: out.url,
                                      authHeader: out.authHeader,
                                      payloadTemplate: out.payloadTemplate,
                                    },
                                    out.id,
                                  )
                                }
                              />
                            </Show>
                            <span class="pill accent">
                              {meta().icon} {meta().shortLabel}
                            </span>
                            <strong>{out.name}</strong>
                            <Show when={out.docSpec?.version === 2}>
                              <span class="subtle-tag">Studio</span>
                              <span class="subtle-tag">
                                {out.docSpec!.blocks.length} blocks
                              </span>
                              <Show when={out.docSpec!.params.length > 0}>
                                <span class="subtle-tag">
                                  {out.docSpec!.params.length} params
                                </span>
                              </Show>
                            </Show>
                            <Show when={!out.docSpec && isDoc() && out.layout && (out.kind === "pdf" || out.kind === "html" || out.kind === "markdown")}>
                              <span class="subtle-tag">{out.layout}</span>
                            </Show>
                            <Show when={!isDoc()}>
                              <span class="subtle-tag">{out.event}</span>
                            </Show>
                          </div>

                          <div class="row" style="gap: 6px">
                            <Show when={isDoc()}>
                              <button
                                type="button"
                                class="btn compact"
                                onClick={() => setRunOutputModal(out)}
                              >
                                {out.docSpec?.params.length ? "▶ Run / Preview" : "Preview"}
                              </button>
                              <button
                                type="button"
                                class="btn compact primary"
                                onClick={() => runDocOutput(out)}
                              >
                                {out.kind === "pdf" ? "↓ Generate PDF" : `↓ ${meta().shortLabel}`}
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => startEditOutput(out)}
                            >
                              {isDoc() ? "✎ Studio" : "Edit"}
                            </button>
                            <button
                              type="button"
                              class="icon-btn danger-hover"
                              title="Delete output"
                              onClick={() => void props.onDeleteOutput(out)}
                            >
                              ×
                            </button>
                          </div>
                        </div>

                        <Show
                          when={isDoc()}
                          fallback={
                            <div class="muted" style="font-size: 12px; word-break: break-all">
                              {out.url}
                              <Show when={out.filterField}>
                                {" "}· when <strong>{out.filterField}</strong>
                                {out.filterEquals ? ` = ${out.filterEquals}` : " changes"}
                              </Show>
                            </div>
                          }
                        >
                          <div class="muted" style="font-size: 12px">
                            {matchCount()} {matchCount() === 1 ? "row" : "rows"}
                            <Show when={out.docSpec?.version === 2}>
                              {" "}· theme: {out.docSpec!.style.theme}
                              <Show when={out.docSpec!.params.length > 0}>
                                {" "}· inputs: {out.docSpec!.params.map((p) => p.label).join(", ")}
                              </Show>
                            </Show>
                            <Show when={!out.docSpec && out.sourceCollectionTag}>
                              {" "}· collection filtered
                            </Show>
                            <Show when={!out.docSpec && out.filterField}>
                              {" "}· where <strong>{out.filterField}</strong>
                              {out.filterEquals ? ` = ${out.filterEquals}` : " is set"}
                            </Show>
                            <Show when={!out.docSpec && out.includeProps}>
                              {" "}· columns: {out.includeProps}
                            </Show>
                          </div>
                        </Show>

                        <Show when={testRes()}>
                          {(r) => (
                            <div
                              class={r().ok ? "csettings-status ok" : "csettings-status err"}
                            >
                              {r().ok ? "✓" : "✕"} {r().detail}
                            </div>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>

            {/* Quick Raw Container Export */}
            <div class="model-card">
              <div class="row" style="justify-content: space-between; flex-wrap: wrap; gap: 8px">
                <strong>Quick Raw Export</strong>
                <div class="row" style="gap: 6px">
                  <div class="doc-mode-pills">
                    <button
                      type="button"
                      class={exportFormat() === "json" ? "ghost-pill active" : "ghost-pill"}
                      onClick={() => setExportFormat("json")}
                    >
                      JSON
                    </button>
                    <button
                      type="button"
                      class={exportFormat() === "csv" ? "ghost-pill active" : "ghost-pill"}
                      onClick={() => setExportFormat("csv")}
                    >
                      CSV
                    </button>
                    <button
                      type="button"
                      class={exportFormat() === "markdown" ? "ghost-pill active" : "ghost-pill"}
                      onClick={() => setExportFormat("markdown")}
                    >
                      Markdown
                    </button>
                  </div>
                  <button type="button" class="btn compact" onClick={() => void copyExport()}>
                    {exportCopied() ? "✓ Copied" : "Copy"}
                  </button>
                  <button type="button" class="btn compact primary" onClick={downloadExport}>
                    ↓ Download
                  </button>
                </div>
              </div>
              <pre class="csettings-code">{exportPreview().slice(0, 1800)}</pre>
            </div>
          </div>
        </Show>

      </div>

      {/* Output Document Studio Modal */}
      <Show when={studioModal()}>
        {(st) => (
          <OutputStudioModal
            initial={st().initial}
            initialBlueprint={st().blueprint}
            container={props.container}
            allBlocks={resolvedAllBlocks()}
            allNodes={props.allNodes}
            formsByModel={props.formsByModel}
            onClose={() => setStudioModal(null)}
            onSave={props.onSaveOutput}
            onNotify={props.onNotify}
          />
        )}
      </Show>

      {/* Run / Live Preview Output Modal (supports runtime params & legacy docs) */}
      <Show when={runOutputModal()}>
        {(out) => (
          <RunOutputModal
            output={out()}
            container={props.container}
            allNodes={props.allNodes}
            allBlocks={resolvedAllBlocks()}
            onClose={() => setRunOutputModal(null)}
            onEditInStudio={() => setStudioModal({ initial: out() })}
            onNotify={props.onNotify}
          />
        )}
      </Show>
    </div>
  );
}
