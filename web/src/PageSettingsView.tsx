import { createSignal, For, onSettled, Show } from "solid-js";
import {
  parseFlatDcf,
  type PageBlock,
  type PageBlocksTemplate,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "./api";
import { PageAutomations, type AutomationsPageProps } from "./AutomationsView";
import { ReportsPanel } from "./ReportsPanel";
import { pageViewOf } from "./pageView";
import {
  parseBulkImportText,
  type ReportDef,
  type ImportedEntry,
} from "./reports";

export type PageSettingsTab =
  | "general"
  | "models"
  | "import"
  | "automations"
  | "reports";

export interface PageSettingsViewProps {
  page: TrackrNode;
  workspaceId: number;
  apiBaseUrl: string;
  section: PageSettingsTab;
  onChangeSection: (s: PageSettingsTab) => void;
  onBackToPage: () => void;
  onNotify?: (msg: string) => void;

  // Container context
  canvasBlocks: PageBlock[];
  allBlocks?: PageBlock[];
  allNodes: TrackrNode[];
  templates: PageBlocksTemplate[];
  models: Model[];
  formsByModel: Record<string, ModelForm>;

  // General & Templates
  onRenamePage: (nextTitle: string) => Promise<void>;
  onToggleFullWidth: (fullWidth: boolean) => void;
  onMovePage?: () => void;
  onSaveBlocksTemplate: (name: string) => Promise<void>;
  onDeleteBlocksTemplate: (tpl: PageBlocksTemplate) => Promise<void>;
  onExportBlueprint: () => Promise<void>;
  onDeletePage: () => Promise<void>;

  // Models
  onNewModel: () => void;
  onEditModel: (m: Model) => void;
  onBrowseModel: (modelName: string) => void;
  onDeleteModel?: (m: Model) => Promise<void>;

  onBulkImport: (
    entries: ImportedEntry[],
    opts: { targetModel?: string; targetCollectionTag?: string },
  ) => Promise<void>;

  // Automations: the same rows as the Automations page, for this container.
  automationProps: AutomationsPageProps;
  onOpenAutomations: () => void;

  // Outputs
  reports: ReportDef[];
  onSaveReport: (
    def: Omit<ReportDef, "id" | "containerId">,
    existingId?: number,
  ) => Promise<void>;
  onDeleteReport: (out: ReportDef) => Promise<void>;
  /** Open this report in the Studio once the Reports section shows. */
  openStudioFor?: number | "new" | null;
  onStudioOpened?: () => void;
}

export function PageSettingsView(props: PageSettingsViewProps) {
  const [titleDraft, setTitleDraft] = createSignal(props.page.title);
  const [tplNameDraft, setTplNameDraft] = createSignal("");
  // A collection page saves a named block template; any other page a page template
  // that takes the page's own title (app/pageProps.ts).
  const savesBlockTemplate = () => pageViewOf(props.page) === "collection";
  const blockCount = () => `${props.canvasBlocks.length} ${props.canvasBlocks.length === 1 ? "block" : "blocks"}`;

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
    props.page.props.full_width === true || props.page.props.full_width === "true";

  const [bulkText, setBulkText] = createSignal("");
  const [bulkTargetCol, setBulkTargetCol] = createSignal("");
  const [bulkTargetModel, setBulkTargetModel] = createSignal("");
  const [bulkStatus, setBulkStatus] = createSignal("");

  // --- Models tab state ---
  const [confirmDeleteModelId, setConfirmDeleteModelId] = createSignal<number | null>(null);

  const resolvedAllBlocks = () => props.allBlocks ?? props.canvasBlocks;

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

  const TABS: { id: PageSettingsTab; icon: string; label: string; count?: () => number }[] = [
    { id: "general", icon: "≡", label: "General" },
    { id: "models", icon: "❖", label: "Models", count: () => props.models.length },
    { id: "import", icon: "⇥", label: "Import" },
    {
      id: "automations",
      icon: "▷",
      label: "Automations",
      count: () => props.automationProps.automations.filter((a) => a.containerId === props.page.id).length,
    },
    { id: "reports", icon: "▤", label: "Reports", count: () => props.reports.length },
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
        props.onBackToPage();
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
            <button type="button" class="ghost-tool" onClick={props.onBackToPage}>
              ← Back to {props.page.title}
            </button>
            <span class="muted">/</span>
            <strong style="font-size: 14px">Page settings</strong>
          </div>
          <span class="subtle-tag">▣ {props.page.title}</span>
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
              <strong>Page details</strong>
              <div class="field">
                <label><span>Page name</span></label>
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
                      if (titleDraft().trim()) void props.onRenamePage(titleDraft().trim());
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
                <span>Full-width page</span>
              </label>

              <div
                class="row"
                style="justify-content: space-between; padding-top: 10px; border-top: 1px solid var(--border); flex-wrap: wrap; gap: 8px"
              >
                <div class="row" style="gap: 8px">
                  <Show when={props.onMovePage}>
                    <button type="button" class="btn" onClick={() => props.onMovePage?.()}>
                      ⇄ Move to parent…
                    </button>
                  </Show>
                  <button type="button" class="btn" onClick={() => void props.onExportBlueprint()}>
                    Export workspace.dcf
                  </button>
                </div>
                <button type="button" class="btn danger" onClick={() => void props.onDeletePage()}>
                  Delete page
                </button>
              </div>
            </div>

            <div class="model-card">
              <div class="row" style="justify-content: space-between">
                <strong>Templates</strong>
              </div>
              <div class="muted" style="font-size: 12.5px">
                {savesBlockTemplate()
                  ? `Save this page's ${blockCount()} as a block template for new pages.`
                  : `Save this page, its text and its ${blockCount()}, as a page template.`}
              </div>
              <div class="row">
                <Show when={savesBlockTemplate()}>
                  <input
                    class="input"
                    style="flex: 1"
                    value={tplNameDraft()}
                    onInput={(e) => setTplNameDraft(e.currentTarget.value)}
                    placeholder={`Template name (e.g. ${props.page.title} Template)...`}
                  />
                </Show>
                <button
                  type="button"
                  class="btn primary"
                  onClick={() => {
                    const n = tplNameDraft().trim() || `${props.page.title} Template`;
                    setTplNameDraft("");
                    void props.onSaveBlocksTemplate(n);
                  }}
                >
                  ⊞ Save as template
                </button>
              </div>
              <Show when={props.templates.length > 0}>
                <div class="muted" style="font-size: 12px; margin-top: 6px">
                  Block templates ({props.templates.length})
                </div>
                <div class="run-log-list">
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
                          onClick={() => void props.onDeleteBlocksTemplate(tpl)}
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
                DCF schemas scoped to <strong>{props.page.title}</strong> (isolated to this
                page so repeated workflows never collide) or shared workspace-wide.
              </div>
              <button type="button" class="btn primary" onClick={props.onNewModel}>
                + New Model
              </button>
            </div>

            <Show
              when={props.models.length > 0}
              fallback={
                <div class="empty-state">
                  <div>No models defined for {props.page.title} yet.</div>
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
                      if (sid === props.page.id) return "Scoped here";
                      return (
                        props.allNodes.find((n) => n.id === sid)?.title ?? `Page #${sid}`
                      );
                    };
                    const inPageCount = () =>
                      props.allNodes.filter(
                        (n) => n.parent_id === props.page.id && n.models.includes(m.name),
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
                                m.scope_node_id === props.page.id
                                  ? "pill accent"
                                  : "subtle-tag"
                              }
                              style="font-size: 10.5px"
                            >
                              {scopeLabel()}
                            </span>
                          </div>
                          <span class="muted" style="font-size: 12px">
                            {inPageCount()} here · {totalCount()} total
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
              Paste rows to add them to <strong>{props.page.title}</strong>. For forms, webhooks and
              imports from other apps, use the Automations tab.
            </div>
            {/* Quick CSV / JSON Bulk Importer */}
            <div class="model-card">
              <div class="row" style="justify-content: space-between">
                <strong>Quick CSV / JSON Import</strong>
                <span class="muted" style="font-size: 12px">
                  Paste rows to import directly into {props.page.title}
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
                      <option value="">Page root</option>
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
                  ⇥ Import into page
                </button>
              </div>
            </div>
          </div>
        </Show>

        {/* ================= 4. AUTOMATIONS ================= */}
        <Show when={props.section === "automations"}>
          <PageAutomations {...props.automationProps} onOpenAll={props.onOpenAutomations} />
        </Show>

        {/* ================= 5. REPORTS ================= */}
        <Show when={props.section === "reports"}>
          <ReportsPanel
            container={props.page}
            reports={props.reports}
            allNodes={props.allNodes}
            allBlocks={resolvedAllBlocks()}
            formsByModel={props.formsByModel}
            onSave={props.onSaveReport}
            onDelete={props.onDeleteReport}
            onNotify={props.onNotify}
            openStudioFor={props.openStudioFor}
            onStudioOpened={props.onStudioOpened}
          />
          <p class="muted" style="margin-top: 18px; font-size: 13px">
            Need the raw data instead? Export a collection as CSV, Markdown, or JSON from its view menu,
            a page from its ⋯ menu, or the whole workspace from App Settings.
          </p>
        </Show>

      </div>

    </div>
  );
}
