import { createSignal, For, onSettled, Show } from "solid-js";
import {
  parseFlatDcf,
  type ContainerBlock,
  type ContainerTemplate,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "./api";
import { ReportsPanel } from "./ReportsPanel";
import {
  buildContainerExport,
  parseBulkImportText,
  type ContainerOutputDef,
  type ImportedEntry,
} from "./reports";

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
  /** Open this report in the Studio once the Reports section shows. */
  openStudioFor?: number | null;
  onStudioOpened?: () => void;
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

  const [exportFormat, setExportFormat] = createSignal<"json" | "csv" | "markdown">("json");
  const [exportCopied, setExportCopied] = createSignal(false);

  const resolvedAllBlocks = () => props.allBlocks ?? props.canvasBlocks;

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
    { id: "outputs", icon: "▤", label: "Reports", count: () => props.outputs.length },
  ];

  function onSettingsKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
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

        {/* ================= 4. REPORTS ================= */}
        <Show when={props.section === "outputs"}>
          <ReportsPanel
            container={props.container}
            reports={props.outputs}
            allNodes={props.allNodes}
            allBlocks={resolvedAllBlocks()}
            formsByModel={props.formsByModel}
            onSave={props.onSaveOutput}
            onDelete={props.onDeleteOutput}
            onNotify={props.onNotify}
            openStudioFor={props.openStudioFor}
            onStudioOpened={props.onStudioOpened}
          />
          <div class="csettings-stack" style="margin-top: 22px">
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

    </div>
  );
}
