import "./styles/08-settings.css";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import {
  parseFlatDcf,
  splitModelName,
  type PageBlock,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "./api";
import { PageAutomations, type AutomationsPageProps } from "./AutomationsView";
import { PagePermissionsPanel } from "./PagePermissionsPanel";
import { IconLock } from "./Icons";
import { ReportsPanel } from "./ReportsPanel";
import { canEdit, parsePagePolicy } from "./app/access";
import { isCollectionPage } from "./pageView";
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
  | "reports"
  | "permissions";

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
  /** The workspace's saved templates: template pages. */
  templates: TrackrNode[];
  models: Model[];
  formsByModel: Record<string, ModelForm>;

  // General & Templates
  onRenamePage: (nextTitle: string) => Promise<void>;
  onToggleFullWidth: (fullWidth: boolean) => void;
  onToggleHideTitle?: (hideTitle: boolean) => void;
  onMovePage?: () => void;
  onSaveAsTemplate: () => Promise<void>;
  onOpenTemplate: (tpl: TrackrNode) => void;
  onDeleteTemplate: (tpl: TrackrNode) => Promise<void>;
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

  // Permissions
  onSavePagePolicy?: (encodedJson: string) => Promise<void>;
  onEditBlock?: (block: PageBlock) => void;
}

export function PageSettingsView(props: PageSettingsViewProps) {
  const [titleDraft, setTitleDraft] = createSignal(props.page.title);
  createEffect(
    () => [props.page.id, props.page.title] as const,
    ([, nextTitle]) => {
      setTitleDraft(nextTitle);
    },
  );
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

  const isFullWidth = () => {
    const raw = props.page.props.full_width;
    if (raw === true || raw === "true") return true;
    if (raw === false || raw === "false") return false;
    if (isCollectionPage(props.page)) {
      const db = props.canvasBlocks.find((b) => b.kind === "collection");
      if (db) return parseFlatDcf(db.config_dcf).item_width === "full";
    }
    return false;
  };
  const isTitleHidden = () =>
    props.page.props._hide_title === true || props.page.props._hide_title === "true";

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

  const TABS: { id: PageSettingsTab; icon: string | (() => JSX.Element); label: string; count?: () => number }[] = [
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
    {
      id: "permissions",
      icon: () => <IconLock size={13} />,
      label: "Permissions",
      count: () => {
        const pol = parsePagePolicy(props.page);
        if (!pol) return 0;
        return (pol.row.enabled ? 1 : 0) + (pol.automation.enabled ? 1 : 0);
      },
    },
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
                <span>{typeof t.icon === "function" ? t.icon() : t.icon}</span>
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
                    readonly={!canEdit()}
                    value={titleDraft()}
                    onInput={(e) => setTitleDraft(e.currentTarget.value)}
                  />
                  <Show when={canEdit()}>
                    <button
                      type="button"
                      class="btn primary"
                      onClick={() => {
                        if (titleDraft().trim()) void props.onRenamePage(titleDraft().trim());
                      }}
                    >
                      Save Name
                    </button>
                  </Show>
                </div>
              </div>

              <label class="popover-check-row" style="padding: 4px 0">
                <input
                  type="checkbox"
                  disabled={!canEdit()}
                  checked={isFullWidth()}
                  onChange={(e) => {
                    if (canEdit()) props.onToggleFullWidth(e.currentTarget.checked);
                  }}
                />
                <span>Full-width page</span>
              </label>

              <Show when={props.onToggleHideTitle}>
                <label class="popover-check-row" style="padding: 4px 0">
                  <input
                    type="checkbox"
                    disabled={!canEdit()}
                    checked={isTitleHidden()}
                    onChange={(e) => {
                      if (canEdit()) props.onToggleHideTitle?.(e.currentTarget.checked);
                    }}
                  />
                  <span>Hide page title</span>
                </label>
              </Show>

              <div
                class="row"
                style="justify-content: space-between; padding-top: 10px; border-top: 1px solid var(--border); flex-wrap: wrap; gap: 8px"
              >
                <div class="row" style="gap: 8px">
                  <Show when={props.onMovePage && canEdit()}>
                    <button type="button" class="btn" onClick={() => props.onMovePage?.()}>
                      ⇄ Move to parent…
                    </button>
                  </Show>
                  <button type="button" class="btn" onClick={() => void props.onExportBlueprint()}>
                    Export workspace.dcf
                  </button>
                </div>
                <Show when={canEdit()}>
                  <button type="button" class="btn danger" onClick={() => void props.onDeletePage()}>
                    Delete page
                  </button>
                </Show>
              </div>
            </div>

            <div class="model-card">
              <div class="row" style="justify-content: space-between">
                <strong>Templates</strong>
              </div>
              <div class="muted" style="font-size: 12.5px">
                {`Save this page, its text, its view and its ${blockCount()}, as a template for new pages.`}
              </div>
              <Show when={canEdit()}>
                <div class="row">
                  <button
                    type="button"
                    class="btn primary page-settings-save-template"
                    onClick={() => void props.onSaveAsTemplate()}
                  >
                    ⊞ Save as template
                  </button>
                </div>
              </Show>
              <Show when={props.templates.length > 0}>
                <div class="muted" style="font-size: 12px; margin-top: 6px">
                  Templates ({props.templates.length}) — one-time starter outlines (how a page starts).
                </div>
                <div class="run-log-list page-settings-templates">
                  <For each={props.templates}>
                    {(tpl) => (
                      <div class="run-log-row" data-template-id={tpl.id}>
                        <span class="pill accent">
                          {typeof tpl.props.icon === "string" && tpl.props.icon.trim() ? tpl.props.icon.trim() : "⊞"}
                        </span>
                        <strong style="flex: 1">{tpl.title}</strong>
                        <Show when={canEdit()}>
                          <button type="button" class="popover-ghost" onClick={() => props.onOpenTemplate(tpl)}>
                            Edit
                          </button>
                          <button
                            type="button"
                            class="popover-ghost danger"
                            onClick={() => void props.onDeleteTemplate(tpl)}
                          >
                            Delete
                          </button>
                        </Show>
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
                Workspace-global field schemas (<em>what a page is</em>) — edit a Model once and every page with it updates.
                Use a <code>/</code> prefix (like <code>work/task</code>) to organize multiple models with the same short name.
              </div>
              <Show when={canEdit()}>
                <button type="button" class="btn primary" onClick={props.onNewModel}>
                  + New Model
                </button>
              </Show>
            </div>

            <Show
              when={props.models.length > 0}
              fallback={
                <div class="empty-state">
                  <div>No models defined in this workspace yet.</div>
                  <Show when={canEdit()}>
                    <button type="button" class="btn primary" onClick={props.onNewModel}>
                      + Create Model
                    </button>
                  </Show>
                </div>
              }
            >
              <div class="csettings-card-grid">
                <For each={props.models}>
                  {(m) => {
                    const form = () => props.formsByModel[m.name];
                    const { namespace, shortName } = splitModelName(m.name);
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
                            <Show when={namespace}>
                              <span class="muted" style="font-size: 12px">
                                {namespace} /
                              </span>
                            </Show>
                            <strong>{shortName}</strong>
                            <span class="muted" style="font-size: 11.5px">
                              v{m.version}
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
                          <Show when={canEdit()}>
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
                  disabled={!canEdit() || !bulkText().trim()}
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

        {/* ================= 6. PERMISSIONS ================= */}
        <Show when={props.section === "permissions"}>
          <PagePermissionsPanel
            page={props.page}
            workspaceId={props.workspaceId}
            apiBaseUrl={props.apiBaseUrl}
            allNodes={props.allNodes}
            canvasBlocks={props.canvasBlocks}
            automations={props.automationProps.automations}
            onSavePolicy={async (encoded) => {
              await props.onSavePagePolicy?.(encoded);
            }}
            onEditBlock={props.onEditBlock}
            onEditAutomation={props.automationProps.onEdit}
            onNotify={props.onNotify}
          />
        </Show>

      </div>

    </div>
  );
}
