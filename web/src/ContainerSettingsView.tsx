import { createSignal, For, onSettled, Show } from "solid-js";
import {
  parseFlatDcf,
  type ContainerBlock,
  type ContainerTemplate,
  type Model,
  type ModelForm,
  type PropValue,
  type TrackrNode,
} from "./api";
import type { AutomationDef, AutomationRunLog } from "./automations";
import { AutomationsTab } from "./AutomationsView";
import {
  buildContainerExport,
  INTEGRATION_PRESETS,
  isDocumentOutputKind,
  OUTPUT_KIND_META,
  parseBulkImportText,
  type ContainerInputDef,
  type ContainerInputKind,
  type ContainerIntegrationDef,
  type ContainerOutputDef,
  type ContainerOutputEvent,
  type ContainerOutputKind,
  type ImportedEntry,
  type InputFieldSpec,
  type IntegrationDirection,
  type IntegrationProvider,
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
  | "inputs"
  | "outputs"
  | "automations"
  | "integrations";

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

  // Inputs
  inputs: ContainerInputDef[];
  onSaveInput: (
    def: Omit<ContainerInputDef, "id" | "containerId">,
    existingId?: number,
  ) => Promise<void>;
  onDeleteInput: (inp: ContainerInputDef) => Promise<void>;
  onRunInputSubmission: (
    inp: ContainerInputDef,
    payload: { title: string; body_md: string; props: Record<string, PropValue> },
  ) => Promise<void>;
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
  onTestOutput: (out: ContainerOutputDef) => Promise<{ ok: boolean; detail: string }>;

  // Automations
  automations: AutomationDef[];
  runLogs: AutomationRunLog[];
  onNewAutomation: () => void;
  onEditAutomation: (a: AutomationDef) => void;
  onRunAutomation: (a: AutomationDef) => void;
  onOpenIntakeForm: (a: AutomationDef) => void;
  onToggleAutomation: (a: AutomationDef) => void;
  onDeleteAutomation: (a: AutomationDef) => void;
  onOpenNode: (n: TrackrNode) => void;

  // Integrations
  integrations: ContainerIntegrationDef[];
  onSaveIntegration: (
    def: Omit<ContainerIntegrationDef, "id" | "containerId">,
    existingId?: number,
  ) => Promise<void>;
  onDeleteIntegration: (integ: ContainerIntegrationDef) => Promise<void>;
  onSyncIntegration: (integ: ContainerIntegrationDef) => Promise<void>;
}

function makeFieldId(): string {
  return `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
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

  // --- Inputs tab state ---
  const [creatingInput, setCreatingInput] = createSignal(false);
  const [inpName, setInpName] = createSignal("");
  const [inpKind, setInpKind] = createSignal<ContainerInputKind>("intake_form");
  const [inpDesc, setInpDesc] = createSignal("");
  const [inpTargetCol, setInpTargetCol] = createSignal("");
  const [inpTargetModel, setInpTargetModel] = createSignal("");
  const [inpFields, setInpFields] = createSignal<InputFieldSpec[]>([
    { id: makeFieldId(), name: "title", label: "Title", type: "text" },
    { id: makeFieldId(), name: "Status", label: "Status", type: "select", choices: "Todo, In Progress, Done" },
  ]);
  const [activeFormInput, setActiveFormInput] = createSignal<ContainerInputDef | null>(null);
  const [formVals, setFormVals] = createSignal<Record<string, string>>({});
  const [webhookSimInput, setWebhookSimInput] = createSignal<ContainerInputDef | null>(null);
  const [webhookPayloadDraft, setWebhookPayloadDraft] = createSignal(
    '{\n  "title": "New incoming item",\n  "Status": "Todo",\n  "body": "Sent via inbound webhook"\n}',
  );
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

  function resetOutputForm(defaultKind: ContainerOutputKind = "webhook") {
    setEditingOutputId(null);
    setOutName("");
    setOutKind(defaultKind);
    setOutEvent(isDocumentOutputKind(defaultKind) ? "manual" : "node.created");
    setOutSourceCol("");
    setOutLayout("table");
    setOutPageSize("letter");
    setOutIncludeBody(true);
    setOutIncludeProps("");
    setOutHeaderText("");
    setOutFooterText("");
    setOutFilterField("");
    setOutFilterEquals("");
    setOutUrl("");
    setOutAuth("");
    setOutPayloadTpl("");
  }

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

  // --- Integrations tab state ---
  const [creatingInteg, setCreatingInteg] = createSignal(false);
  const [integProvider, setIntegProvider] = createSignal<IntegrationProvider>("github");
  const [integName, setIntegName] = createSignal("GitHub Issues");
  const [integDir, setIntegDir] = createSignal<IntegrationDirection>("input");
  const [integEndpoint, setIntegEndpoint] = createSignal("");
  const [integToken, setIntegToken] = createSignal("");
  const [integTargetCol, setIntegTargetCol] = createSignal("");
  const [integTargetModel, setIntegTargetModel] = createSignal("");
  const [syncingId, setSyncingId] = createSignal<number | null>(null);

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

  function openInputForm(inp: ContainerInputDef) {
    const init: Record<string, string> = {};
    for (const f of inp.fields) {
      init[f.name] = f.type === "select" ? (f.choices?.split(",")[0]?.trim() ?? "") : "";
    }
    setFormVals(init);
    setActiveFormInput(inp);
  }

  async function submitInputForm(ev: SubmitEvent) {
    ev.preventDefault();
    const inp = activeFormInput();
    if (!inp) return;
    const vals = formVals();
    const titleKey = inp.titleField || inp.fields[0]?.name || "title";
    const title = (vals[titleKey] || vals.title || "").trim() || `${inp.name} entry`;
    const body_md = vals.body || vals.notes || "";
    const propsOut: Record<string, PropValue> = {};
    for (const [k, v] of Object.entries(vals)) {
      if (k === titleKey || k === "body" || k === "notes" || !v.trim()) continue;
      propsOut[k] = v.trim();
    }
    await props.onRunInputSubmission(inp, { title, body_md, props: propsOut });
    setActiveFormInput(null);
  }

  async function submitSimulatedWebhook(ev: SubmitEvent) {
    ev.preventDefault();
    const inp = webhookSimInput();
    if (!inp) return;
    try {
      const parsed = JSON.parse(webhookPayloadDraft()) as Record<string, unknown>;
      const titleKey = inp.titleField || "title";
      const bodyKey = inp.bodyField || "body";
      const title = String(parsed[titleKey] ?? parsed.title ?? parsed.name ?? "Webhook Entry").trim();
      const body_md = String(parsed[bodyKey] ?? parsed.body_md ?? parsed.body ?? "");
      const propsOut: Record<string, PropValue> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (k === titleKey || k === bodyKey || k === "body_md") continue;
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          propsOut[k] = v;
        }
      }
      await props.onRunInputSubmission(inp, { title, body_md, props: propsOut });
      setWebhookSimInput(null);
    } catch (e) {
      setBulkStatus(e instanceof Error ? `Invalid JSON: ${e.message}` : "Invalid JSON");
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
    { id: "inputs", icon: "⇥", label: "Inputs", count: () => props.inputs.length },
    { id: "outputs", icon: "⇤", label: "Outputs", count: () => props.outputs.length },
    { id: "automations", icon: "▷", label: "Automations", count: () => props.automations.length },
    { id: "integrations", icon: "⇄", label: "Integrations", count: () => props.integrations.length },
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

  const webhookCurlFor = (inp: ContainerInputDef) => {
    const bodyObj: Record<string, unknown> = {
      title: "Example Entry",
      kind: "item",
      parent_id: props.container.id,
      ...(inp.targetModel ? { models: [inp.targetModel] } : {}),
      props: {
        ...(inp.targetCollectionTag ? { _collection: inp.targetCollectionTag } : {}),
        Status: "Todo",
      },
      body_md: "Created via inbound webhook",
    };
    return `curl -X POST "${props.apiBaseUrl}/api/v1/workspaces/${props.workspaceId}/nodes" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(bodyObj)}'`;
  };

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

        {/* ================= 3. INPUTS ================= */}
        <Show when={props.section === "inputs"}>
          <div class="csettings-stack">
            <div class="row" style="justify-content: space-between">
              <div class="muted" style="font-size: 13px">
                Configure Intake Forms, Inbound Webhooks, and CSV/JSON imports feeding into{" "}
                <strong>{props.container.title}</strong>.
              </div>
              <button
                type="button"
                class="btn primary"
                onClick={() => {
                  setCreatingInput(!creatingInput());
                  setInpName("");
                  setInpDesc("");
                }}
              >
                {creatingInput() ? "Cancel" : "+ New Input"}
              </button>
            </div>

            <Show when={creatingInput()}>
              <form
                class="model-card"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!inpName().trim()) return;
                  await props.onSaveInput({
                    name: inpName().trim(),
                    kind: inpKind(),
                    enabled: true,
                    description: inpDesc().trim(),
                    targetCollectionTag: inpTargetCol() || undefined,
                    targetModel: inpTargetModel() || undefined,
                    fields: inpFields(),
                    titleField: inpFields()[0]?.name || "title",
                    bodyField: "body",
                  });
                  setCreatingInput(false);
                }}
              >
                <strong>New Container Input</strong>
                <div class="field-grid">
                  <div class="field">
                    <label><span>Name</span></label>
                    <input
                      class="input"
                      value={inpName()}
                      onInput={(e) => setInpName(e.currentTarget.value)}
                      placeholder="e.g. Bug Intake Form, Zapier Webhook..."
                    />
                  </div>
                  <div class="field">
                    <label><span>Input Type</span></label>
                    <select
                      class="input"
                      value={inpKind()}
                      onChange={(e) => setInpKind(e.currentTarget.value as ContainerInputKind)}
                    >
                      <option value="intake_form">¶ Intake Form (guided entry)</option>
                      <option value="webhook_in">⇥ Inbound Webhook (HTTP POST JSON)</option>
                    </select>
                  </div>
                </div>

                <div class="field-grid">
                  <Show when={localCollections().length > 0}>
                    <div class="field">
                      <label><span>Target Collection</span></label>
                      <select
                        class="input"
                        value={inpTargetCol()}
                        onChange={(e) => setInpTargetCol(e.currentTarget.value)}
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
                        class="input"
                        value={inpTargetModel()}
                        onChange={(e) => setInpTargetModel(e.currentTarget.value)}
                      >
                        <option value="">None</option>
                        <For each={props.models}>
                          {(m) => <option value={m.name}>❖ {m.name}</option>}
                        </For>
                      </select>
                    </div>
                  </Show>
                </div>

                <Show when={inpKind() === "intake_form"}>
                  <div class="field">
                    <label>
                      <span>Form Fields</span>
                      <button
                        type="button"
                        class="popover-ghost accent"
                        onClick={() =>
                          setInpFields([
                            ...inpFields(),
                            { id: makeFieldId(), name: "Notes", label: "Notes", type: "text" },
                          ])
                        }
                      >
                        + Add field
                      </button>
                    </label>
                    <div class="csettings-field-rows">
                      <For each={inpFields()}>
                        {(f) => (
                          <div class="row" style="gap: 6px">
                            <input
                              class="input compact"
                              style="width: 130px"
                              value={f.name}
                              placeholder="Property key"
                              onInput={(e) =>
                                setInpFields(
                                  inpFields().map((x) =>
                                    x.id === f.id
                                      ? { ...x, name: e.currentTarget.value, label: e.currentTarget.value }
                                      : x,
                                  ),
                                )
                              }
                            />
                            <select
                              class="input compact"
                              value={f.type}
                              onChange={(e) =>
                                setInpFields(
                                  inpFields().map((x) =>
                                    x.id === f.id
                                      ? { ...x, type: e.currentTarget.value as InputFieldSpec["type"] }
                                      : x,
                                  ),
                                )
                              }
                            >
                              <option value="text">Text</option>
                              <option value="number">Number</option>
                              <option value="date">Date</option>
                              <option value="select">Select</option>
                            </select>
                            <Show when={f.type === "select"}>
                              <input
                                class="input compact"
                                style="flex: 1"
                                value={f.choices ?? ""}
                                placeholder="Option 1, Option 2..."
                                onInput={(e) =>
                                  setInpFields(
                                    inpFields().map((x) =>
                                      x.id === f.id ? { ...x, choices: e.currentTarget.value } : x,
                                    ),
                                  )
                                }
                              />
                            </Show>
                            <button
                              type="button"
                              class="icon-btn danger-hover"
                              onClick={() => setInpFields(inpFields().filter((x) => x.id !== f.id))}
                            >
                              ×
                            </button>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                <div class="row" style="justify-content: flex-end; gap: 6px">
                  <button type="button" class="btn" onClick={() => setCreatingInput(false)}>
                    Cancel
                  </button>
                  <button type="submit" class="btn primary" disabled={!inpName().trim()}>
                    Save Input
                  </button>
                </div>
              </form>
            </Show>

            {/* Saved Inputs List */}
            <Show when={props.inputs.length > 0}>
              <div class="csettings-card-grid">
                <For each={props.inputs}>
                  {(inp) => (
                    <div class="model-card">
                      <div class="row" style="justify-content: space-between">
                        <div class="row" style="gap: 8px">
                          <span class="pill accent">
                            {inp.kind === "intake_form" ? "¶ Form" : "⇥ Webhook"}
                          </span>
                          <strong>{inp.name}</strong>
                        </div>
                        <div class="row" style="gap: 6px">
                          <Show
                            when={inp.kind === "intake_form"}
                            fallback={
                              <button
                                type="button"
                                class="btn compact primary"
                                onClick={() => setWebhookSimInput(inp)}
                              >
                                ▶ Test / Simulate
                              </button>
                            }
                          >
                            <button
                              type="button"
                              class="btn compact primary"
                              onClick={() => openInputForm(inp)}
                            >
                              ▶ Open Form
                            </button>
                          </Show>
                          <button
                            type="button"
                            class="icon-btn danger-hover"
                            title="Delete input"
                            onClick={() => void props.onDeleteInput(inp)}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      <Show when={inp.kind === "webhook_in"}>
                        <pre class="csettings-code">{webhookCurlFor(inp)}</pre>
                      </Show>
                      <Show when={inp.kind === "intake_form" && inp.fields.length > 0}>
                        <div class="row" style="flex-wrap: wrap; gap: 4px">
                          <For each={inp.fields}>
                            {(f) => <span class="subtle-tag">{f.label || f.name}</span>}
                          </For>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>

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
                with live tables, formulas &amp; equations — or send webhooks.
              </div>
              <div class="row" style="gap: 6px; flex-wrap: wrap">
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    if (creatingOutput()) {
                      setCreatingOutput(false);
                      setEditingOutputId(null);
                    } else {
                      resetOutputForm("webhook");
                      setCreatingOutput(true);
                    }
                  }}
                >
                  {creatingOutput() ? "Cancel Webhook" : "+ Webhook"}
                </button>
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
                            <Show
                              when={isDoc()}
                              fallback={
                                <button
                                  type="button"
                                  class="btn compact"
                                  onClick={async () => {
                                    const r = await props.onTestOutput(out);
                                    setOutTestResult({ ...outTestResult(), [out.id]: r });
                                  }}
                                >
                                  ▶ Test Send
                                </button>
                              }
                            >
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

        {/* ================= 5. AUTOMATIONS ================= */}
        <Show when={props.section === "automations"}>
          <AutomationsTab
            automations={props.automations}
            runLogs={props.runLogs}
            serverBaseUrl={props.apiBaseUrl}
            workspaceId={props.workspaceId}
            onNotify={props.onNotify}
            onCreateNew={props.onNewAutomation}
            onEdit={props.onEditAutomation}
            onRun={props.onRunAutomation}
            onOpenIntakeForm={props.onOpenIntakeForm}
            onToggleEnabled={props.onToggleAutomation}
            onDelete={props.onDeleteAutomation}
            onOpenNode={props.onOpenNode}
          />
        </Show>

        {/* ================= 6. INTEGRATIONS ================= */}
        <Show when={props.section === "integrations"}>
          <div class="csettings-stack">
            <div class="row" style="justify-content: space-between">
              <div class="muted" style="font-size: 13px">
                Connect external apps &amp; APIs directly to <strong>{props.container.title}</strong>.
              </div>
              <button
                type="button"
                class="btn primary"
                onClick={() => setCreatingInteg(!creatingInteg())}
              >
                {creatingInteg() ? "Cancel" : "+ Add Integration"}
              </button>
            </div>

            {/* 1-Click Connector Presets */}
            <Show when={creatingInteg() || props.integrations.length === 0}>
              <div class="model-card">
                <strong>Choose Connector</strong>
                <div class="preset-grid">
                  <For each={INTEGRATION_PRESETS}>
                    {(p) => (
                      <button
                        type="button"
                        class={integProvider() === p.provider ? "preset-pill active" : "preset-pill"}
                        title={p.hint}
                        onClick={() => {
                          setCreatingInteg(true);
                          setIntegProvider(p.provider);
                          setIntegName(p.label);
                          setIntegDir(p.direction);
                          setIntegEndpoint(p.placeholderUrl);
                        }}
                      >
                        <span>{p.icon}</span>
                        <span>{p.label}</span>
                      </button>
                    )}
                  </For>
                </div>

                <Show when={creatingInteg()}>
                  <form
                    class="csettings-stack"
                    style="margin-top: 8px; gap: 10px"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!integName().trim() || !integEndpoint().trim()) return;
                      await props.onSaveIntegration({
                        name: integName().trim(),
                        provider: integProvider(),
                        direction: integDir(),
                        enabled: true,
                        endpoint: integEndpoint().trim(),
                        authToken: integToken().trim() || undefined,
                        targetCollectionTag: integTargetCol() || undefined,
                        targetModel: integTargetModel() || undefined,
                      });
                      setCreatingInteg(false);
                    }}
                  >
                    <div class="field-grid">
                      <div class="field">
                        <label><span>Connection Name</span></label>
                        <input
                          class="input"
                          value={integName()}
                          onInput={(e) => setIntegName(e.currentTarget.value)}
                          placeholder="e.g. Trackr GitHub Issues"
                        />
                      </div>
                      <div class="field">
                        <label><span>Direction</span></label>
                        <select
                          class="input"
                          value={integDir()}
                          onChange={(e) => setIntegDir(e.currentTarget.value as IntegrationDirection)}
                        >
                          <option value="input">⇥ Input (pull into container)</option>
                          <option value="output">⇤ Output (push from container)</option>
                          <option value="two_way">⇄ Two-way</option>
                        </select>
                      </div>
                    </div>

                    <div class="field">
                      <label><span>Endpoint / Webhook URL</span></label>
                      <input
                        class="input"
                        value={integEndpoint()}
                        onInput={(e) => setIntegEndpoint(e.currentTarget.value)}
                        placeholder="https://api.github.com/repos/owner/repo/issues"
                      />
                    </div>

                    <div class="field-grid">
                      <div class="field">
                        <label><span>API Token / Auth (optional)</span></label>
                        <input
                          class="input"
                          type="password"
                          value={integToken()}
                          onInput={(e) => setIntegToken(e.currentTarget.value)}
                          placeholder="ghp_... or Bearer token"
                        />
                      </div>
                      <Show when={localCollections().length > 0}>
                        <div class="field">
                          <label><span>Target Collection (optional)</span></label>
                          <select
                            class="input"
                            value={integTargetCol()}
                            onChange={(e) => setIntegTargetCol(e.currentTarget.value)}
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
                            class="input"
                            value={integTargetModel()}
                            onChange={(e) => setIntegTargetModel(e.currentTarget.value)}
                          >
                            <option value="">None</option>
                            <For each={props.models}>
                              {(m) => <option value={m.name}>❖ {m.name}</option>}
                            </For>
                          </select>
                        </div>
                      </Show>
                    </div>

                    <div class="row" style="justify-content: flex-end; gap: 6px">
                      <button type="button" class="btn" onClick={() => setCreatingInteg(false)}>
                        Cancel
                      </button>
                      <button
                        type="submit"
                        class="btn primary"
                        disabled={!integName().trim() || !integEndpoint().trim()}
                      >
                        Save Integration
                      </button>
                    </div>
                  </form>
                </Show>
              </div>
            </Show>

            {/* Active Integrations List */}
            <Show when={props.integrations.length > 0}>
              <div class="csettings-card-grid">
                <For each={props.integrations}>
                  {(integ) => {
                    const preset = () =>
                      INTEGRATION_PRESETS.find((p) => p.provider === integ.provider);
                    return (
                      <div class="model-card">
                        <div class="row" style="justify-content: space-between">
                          <div class="row" style="gap: 8px">
                            <input
                              type="checkbox"
                              checked={integ.enabled}
                              onChange={() =>
                                void props.onSaveIntegration(
                                  {
                                    name: integ.name,
                                    provider: integ.provider,
                                    direction: integ.direction,
                                    enabled: !integ.enabled,
                                    endpoint: integ.endpoint,
                                    authToken: integ.authToken,
                                    targetModel: integ.targetModel,
                                    targetCollectionTag: integ.targetCollectionTag,
                                    lastSyncAt: integ.lastSyncAt,
                                    lastStatus: integ.lastStatus,
                                  },
                                  integ.id,
                                )
                              }
                            />
                            <span>{preset()?.icon ?? "⇄"}</span>
                            <strong>{integ.name}</strong>
                            <span class="subtle-tag">
                              {integ.direction === "input"
                                ? "⇥ Input"
                                : integ.direction === "output"
                                  ? "⇤ Output"
                                  : "⇄ Two-way"}
                            </span>
                          </div>
                          <div class="row" style="gap: 6px">
                            <button
                              type="button"
                              class="btn compact primary"
                              disabled={syncingId() === integ.id}
                              onClick={async () => {
                                setSyncingId(integ.id);
                                try {
                                  await props.onSyncIntegration(integ);
                                } finally {
                                  setSyncingId(null);
                                }
                              }}
                            >
                              {syncingId() === integ.id
                                ? "Syncing..."
                                : integ.direction === "output"
                                  ? "▶ Test Ping"
                                  : "↻ Sync Now"}
                            </button>
                            <button
                              type="button"
                              class="icon-btn danger-hover"
                              onClick={() => void props.onDeleteIntegration(integ)}
                            >
                              ×
                            </button>
                          </div>
                        </div>
                        <div class="muted" style="font-size: 12px; word-break: break-all">
                          {integ.endpoint}
                        </div>
                        <Show when={integ.lastStatus}>
                          <div class="csettings-status ok">
                            {integ.lastStatus}
                            {integ.lastSyncAt ? ` · ${new Date(integ.lastSyncAt).toLocaleTimeString()}` : ""}
                          </div>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>

      {/* Live Intake Form Modal (for Container Inputs) */}
      <Show when={activeFormInput()}>
        {(inp) => (
          <div class="modal-backdrop" onClick={() => setActiveFormInput(null)}>
            <form
              class="modal"
              style="max-width: 460px"
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => void submitInputForm(e)}
            >
              <div class="modal-head">
                <h3>¶ {inp().name}</h3>
                <button type="button" class="icon-btn" onClick={() => setActiveFormInput(null)}>
                  ×
                </button>
              </div>
              <For each={inp().fields}>
                {(f, idx) => (
                  <div class="field">
                    <label><span>{f.label || f.name}</span></label>
                    <Show
                      when={f.type === "select"}
                      fallback={
                        <input
                          class="input"
                          autofocus={idx() === 0}
                          type={f.type === "date" ? "date" : f.type === "number" ? "number" : "text"}
                          value={formVals()[f.name] ?? ""}
                          onInput={(e) =>
                            setFormVals({ ...formVals(), [f.name]: e.currentTarget.value })
                          }
                        />
                      }
                    >
                      <select
                        class="input"
                        value={formVals()[f.name] ?? ""}
                        onChange={(e) =>
                          setFormVals({ ...formVals(), [f.name]: e.currentTarget.value })
                        }
                      >
                        <For
                          each={(f.choices ?? "")
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)}
                        >
                          {(opt) => <option value={opt}>{opt}</option>}
                        </For>
                      </select>
                    </Show>
                  </div>
                )}
              </For>
              <div class="row" style="justify-content: flex-end; gap: 8px">
                <button type="button" class="btn" onClick={() => setActiveFormInput(null)}>
                  Cancel
                </button>
                <button type="submit" class="btn primary">
                  Submit to {props.container.title}
                </button>
              </div>
            </form>
          </div>
        )}
      </Show>

      {/* Simulate Inbound Webhook Payload Modal */}
      <Show when={webhookSimInput()}>
        {(inp) => (
          <div class="modal-backdrop" onClick={() => setWebhookSimInput(null)}>
            <form
              class="modal"
              style="max-width: 500px"
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => void submitSimulatedWebhook(e)}
            >
              <div class="modal-head">
                <h3>⇥ Simulate "{inp().name}"</h3>
                <button type="button" class="icon-btn" onClick={() => setWebhookSimInput(null)}>
                  ×
                </button>
              </div>
              <div class="field">
                <label><span>JSON Payload</span></label>
                <textarea
                  class="input"
                  rows={6}
                  value={webhookPayloadDraft()}
                  onInput={(e) => setWebhookPayloadDraft(e.currentTarget.value)}
                />
              </div>
              <div class="row" style="justify-content: flex-end; gap: 8px">
                <button type="button" class="btn" onClick={() => setWebhookSimInput(null)}>
                  Cancel
                </button>
                <button type="submit" class="btn primary">
                  ▶ Send Payload
                </button>
              </div>
            </form>
          </div>
        )}
      </Show>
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
