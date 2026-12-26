import { createSignal, For, onSettled, Show } from "solid-js";
import type {
  AutomationRun,
  ConnectionInfo,
  ConnectionInputDef,
  ConnectionOutputDef,
  IntegrationPackInfo,
  SecretInfo,
  TrackrNode,
  UpsertConnectionInput,
} from "../api";
import { describeTrigger, runsByHand, STEP_META, TRIGGER_META, type Automation, type AutomationDraft, type StepKind } from "./model";
import { AUTOMATION_RECIPES, type AutomationRecipe } from "./recipes";
import { ConnectionsPanel } from "./ConnectionsPanel";
import { InputStudioView, OutputStudioView, type StudioActions } from "./ConnectionStudios";
import { findInputKind, findOutputKind } from "./providerCatalog";
import { canManageAutomation, canRunAutomation, formatRunPermLabel, resolveAutomationPerms } from "../app/access";
import { writeClipboardText } from "../clipboardText";
import { formatWhen } from "./fields";
import { IconPlay, renderUiIcon } from "../Icons";

export interface AutomationsPageProps {
  automations: Automation[];
  runs: AutomationRun[];
  secrets: SecretInfo[];
  connections?: ConnectionInfo[];
  connectionInputs?: ConnectionInputDef[];
  connectionOutputs?: ConnectionOutputDef[];
  integrationPacks?: IntegrationPackInfo[];
  studioActions?: StudioActions;
  onBrowseIntegrations?: () => void;
  allNodes?: TrackrNode[];
  containerId: number | null;
  defaultCollectionBlockId?: number;
  containerTitle: (id: number) => string | undefined;
  hookUrl: (a: Automation) => string;
  formUrl: (a: Automation) => string;
  /** The full URL of a file a run stored (run log `file.url`). */
  fileUrl: (url: string) => string;
  onMount: () => void;
  onNew: () => void;
  onInstallRecipe?: (drafts: AutomationDraft[], recipeTitle: string) => Promise<boolean>;
  onCustomizeRecipe?: (draft: AutomationDraft) => void;
  onEdit: (a: Automation) => void;
  onRun: (a: Automation) => void;
  onToggle: (a: Automation) => void;
  onDelete: (a: Automation) => void;
  onOpenForm: (a: Automation) => void;
  onOpenItem: (id: number) => void;
  /** A page's title, for the pages a run touched. */
  pageTitle: (id: number) => string | undefined;
  onSaveSecret: (name: string, value: string) => Promise<boolean>;
  onDeleteSecret: (name: string) => void;
  onSaveConnection?: (name: string, input: UpsertConnectionInput) => Promise<boolean>;
  onDeleteConnection?: (name: string) => void;
  onRefreshConnection?: (name: string) => void;
  onTestConnection?: (conn: ConnectionInfo) => Promise<{ ok: boolean; message?: string; error?: string }>;
  connectionOAuthUrl?: (name: string) => string;
  onNotify: (msg: string) => void;
}

type PageTab = "list" | "recipes" | "inputs" | "outputs" | "history" | "connections" | "secrets";

export function AutomationsPage(props: AutomationsPageProps) {
  const [tab, setTab] = createSignal<PageTab>("list");
  const [installingId, setInstallingId] = createSignal<string | null>(null);
  const [studioInput, setStudioInput] = createSignal<{ def: ConnectionInputDef | null; open: boolean }>({ def: null, open: false });
  const [studioOutput, setStudioOutput] = createSignal<{ def: ConnectionOutputDef | null; open: boolean }>({ def: null, open: false });
  onSettled(() => props.onMount());

  const here = () => props.automations.filter((a) => a.containerId === props.containerId);
  const elsewhere = () => props.automations.filter((a) => a.containerId !== props.containerId);
  const outlookConn = () =>
    (props.connections ?? []).find((c) => c.provider === "outlook" || c.name.toLowerCase().includes("outlook"));

  const recipeCtx = () => ({
    containerId: props.containerId ?? undefined,
    collectionBlockId: props.defaultCollectionBlockId,
    outlookConnection: outlookConn()?.name,
  });

  async function installRecipe(recipe: AutomationRecipe) {
    if (!props.onInstallRecipe || installingId()) return;
    setInstallingId(recipe.id);
    try {
      const ok = await props.onInstallRecipe(recipe.buildDrafts(recipeCtx()), recipe.title);
      if (ok) setTab("list");
    } finally {
      setInstallingId(null);
    }
  }

  function customizeRecipe(recipe: AutomationRecipe) {
    const drafts = recipe.buildDrafts(recipeCtx());
    if (drafts[0] && props.onCustomizeRecipe) {
      props.onCustomizeRecipe(drafts[0]);
    }
  }

  return (
    <div class="auto-page">
      <div class="auto-page-head">
        <div>
          <h2>Automations</h2>
          <div class="muted">When something happens, Trackr runs the steps on the server, even with this window closed.</div>
        </div>
        <button type="button" class="btn primary" onClick={props.onNew}>
          + New automation
        </button>
      </div>

      <div class="auto-tabs">
        <button type="button" class={tab() === "list" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("list")}>
          All <span class="muted">{props.automations.length}</span>
        </button>
        <Show when={props.onInstallRecipe || props.onCustomizeRecipe}>
          <button type="button" class={tab() === "recipes" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("recipes")}>
            Recipes <span class="muted">{AUTOMATION_RECIPES.length}</span>
          </button>
        </Show>
        <Show when={props.studioActions}>
          <button type="button" class={tab() === "inputs" ? "auto-tab active" : "auto-tab"} onClick={() => { setStudioInput({ def: null, open: false }); setTab("inputs"); }}>
            Inputs <span class="muted">{(props.connectionInputs ?? []).length}</span>
          </button>
          <button type="button" class={tab() === "outputs" ? "auto-tab active" : "auto-tab"} onClick={() => { setStudioOutput({ def: null, open: false }); setTab("outputs"); }}>
            Outputs <span class="muted">{(props.connectionOutputs ?? []).length}</span>
          </button>
        </Show>
        <button type="button" class={tab() === "history" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("history")}>
          History
        </button>
        <Show when={props.onSaveConnection}>
          <button type="button" class={tab() === "connections" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("connections")}>
            Connections <span class="muted">{(props.connections ?? []).length}</span>
          </button>
        </Show>
        <button type="button" class={tab() === "secrets" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("secrets")}>
          Secrets <span class="muted">{props.secrets.length}</span>
        </button>
      </div>

      <Show when={tab() === "list"}>
        <Show
          when={props.automations.length > 0}
          fallback={
            <div class="auto-empty-wrap">
              <div class="empty-state">
                <div>No automations yet.</div>
                <div class="muted">Start from a 1-click recipe below, or build one from scratch.</div>
                <button type="button" class="btn primary" onClick={props.onNew}>
                  + New automation
                </button>
              </div>
              <Show when={props.onInstallRecipe || props.onCustomizeRecipe}>
                <div class="auto-group-label">Starter recipes</div>
                <RecipeGallery
                  recipes={AUTOMATION_RECIPES.slice(0, 4)}
                  hasOutlookConnection={Boolean(outlookConn())}
                  installingId={installingId()}
                  onInstall={(r) => void installRecipe(r)}
                  onCustomize={props.onCustomizeRecipe ? customizeRecipe : undefined}
                  onOpenConnections={props.onSaveConnection ? () => setTab("connections") : undefined}
                />
              </Show>
            </div>
          }
        >
          <Show when={here().length > 0}>
            <div class="auto-group-label">In {props.containerId !== null ? (props.containerTitle(props.containerId) ?? "this page") : "this page"}</div>
            <div class="auto-list">
              <For each={here()}>{(a) => <AutomationRow a={a} {...props} />}</For>
            </div>
          </Show>
          <Show when={elsewhere().length > 0}>
            <div class="auto-group-label">Elsewhere in the vault</div>
            <div class="auto-list">
              <For each={elsewhere()}>{(a) => <AutomationRow a={a} {...props} showHome />}</For>
            </div>
          </Show>
        </Show>
      </Show>

      <Show when={tab() === "recipes"}>
        <RecipeGallery
          recipes={AUTOMATION_RECIPES}
          hasOutlookConnection={Boolean(outlookConn())}
          installingId={installingId()}
          onInstall={(r) => void installRecipe(r)}
          onCustomize={props.onCustomizeRecipe ? customizeRecipe : undefined}
          onOpenConnections={props.onSaveConnection ? () => setTab("connections") : undefined}
        />
      </Show>

      <Show when={tab() === "inputs" && props.studioActions}>
        <Show
          when={!studioInput().open}
          fallback={
            <InputStudioView
              initial={studioInput().def}
              connection={null}
              connections={props.connections ?? []}
              containerId={props.containerId ?? 0}
              actions={props.studioActions!}
              onBack={() => setStudioInput({ def: null, open: false })}
              onSaved={() => setStudioInput({ def: null, open: false })}
              onUseInAutomation={props.onCustomizeRecipe}
            />
          }
        >
          <div class="obs-studio">
            <div class="obs-sec-head" style="margin-top: 0">
              <div>
                <h4>Input Events <span class="muted">{(props.connectionInputs ?? []).length}</span></h4>
                <div class="muted" style="font-size: 12px">Reusable event sources (Outlook mail/calendar, GitHub issues/PRs, Google, Slack, or custom JSON polls) with pre-loaded variables.</div>
              </div>
              <button type="button" class="obs-btn accent" onClick={() => setStudioInput({ def: null, open: true })}>
                + New input
              </button>
            </div>
            <Show
              when={(props.connectionInputs ?? []).length > 0}
              fallback={
                <div class="obs-empty-line">
                  No inputs configured yet — click <b>+ New input</b> or open a connection under <b>Connections</b> to pick from its event kinds.
                </div>
              }
            >
              <div class="obs-list">
                <For each={props.connectionInputs ?? []}>
                  {(inp) => {
                    const spec = findInputKind(inp.event_kind);
                    return (
                      <div class="obs-list-row" onClick={() => setStudioInput({ def: inp, open: true })}>
                        <div class="obs-list-main">
                          <strong>{inp.name}</strong>
                          <Show when={inp.connection_name}><span class="obs-tag">{inp.connection_name}</span></Show>
                          <span class="obs-tag mono">{spec.shortLabel}</span>
                        </div>
                        <div class="obs-list-right" onClick={(e) => e.stopPropagation()}>
                          <span class="obs-tok">{spec.variables.length} vars</span>
                          <button type="button" class="obs-btn ghost" onClick={() => void props.studioActions!.deleteInput(inp.id)}>Delete</button>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </Show>

      <Show when={tab() === "outputs" && props.studioActions}>
        <Show
          when={!studioOutput().open}
          fallback={
            <OutputStudioView
              initial={studioOutput().def}
              connection={null}
              connections={props.connections ?? []}
              containerId={props.containerId ?? 0}
              actions={props.studioActions!}
              onBack={() => setStudioOutput({ def: null, open: false })}
              onSaved={() => setStudioOutput({ def: null, open: false })}
            />
          }
        >
          <div class="obs-studio">
            <div class="obs-sec-head" style="margin-top: 0">
              <div>
                <h4>Output Actions <span class="muted">{(props.connectionOutputs ?? []).length}</span></h4>
                <div class="muted" style="font-size: 12px">Reusable Outlook emails, calendar events, GitHub issues/comments, Slack messages, or custom API actions with live preview &amp; return variables.</div>
              </div>
              <button type="button" class="obs-btn accent" onClick={() => setStudioOutput({ def: null, open: true })}>
                + New output
              </button>
            </div>
            <Show
              when={(props.connectionOutputs ?? []).length > 0}
              fallback={
                <div class="obs-empty-line">
                  No outputs configured yet — click <b>+ New output</b> or open a connection under <b>Connections</b> to configure Email, Event, Issue, or API actions.
                </div>
              }
            >
              <div class="obs-list">
                <For each={props.connectionOutputs ?? []}>
                  {(out) => {
                    const spec = findOutputKind(out.action_kind);
                    return (
                      <div class="obs-list-row" onClick={() => setStudioOutput({ def: out, open: true })}>
                        <div class="obs-list-main">
                          <strong>{out.name}</strong>
                          <Show when={out.connection_name}><span class="obs-tag">{out.connection_name}</span></Show>
                          <span class="obs-tag mono">{spec.shortLabel}</span>
                        </div>
                        <div class="obs-list-right" onClick={(e) => e.stopPropagation()}>
                          <span class="obs-tag">Returns {spec.returns.length} vars</span>
                          <button type="button" class="obs-btn ghost" onClick={() => void props.studioActions!.deleteOutput(out.id)}>Delete</button>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </Show>

      <Show when={tab() === "history"}>
        <RunHistory runs={props.runs} automations={props.automations} fileUrl={props.fileUrl} onOpenItem={props.onOpenItem} pageTitle={props.pageTitle} />
      </Show>

      <Show when={tab() === "connections" && props.onSaveConnection}>
        <ConnectionsPanel
          connections={props.connections ?? []}
          connectionInputs={props.connectionInputs ?? []}
          connectionOutputs={props.connectionOutputs ?? []}
          integrationPacks={props.integrationPacks ?? []}
          containerId={props.containerId}
          studioActions={props.studioActions}
          onSave={props.onSaveConnection!}
          onDelete={(n) => props.onDeleteConnection?.(n)}
          onRefresh={(n) => props.onRefreshConnection?.(n)}
          onTest={props.onTestConnection}
          oauthUrl={(n) => props.connectionOAuthUrl?.(n) ?? ""}
          onUseInputInAutomation={props.onCustomizeRecipe}
          onInstallRecipe={props.onInstallRecipe}
          onBrowseIntegrations={props.onBrowseIntegrations}
        />
      </Show>

      <Show when={tab() === "secrets"}>
        <SecretsPanel secrets={props.secrets} onSave={props.onSaveSecret} onDelete={props.onDeleteSecret} />
      </Show>
    </div>
  );
}

/** Page settings → Automations: this page's automations, with a way to the full page. */
export function PageAutomations(props: AutomationsPageProps & { onOpenAll: () => void }) {
  onSettled(() => props.onMount());
  const here = () => props.automations.filter((a) => a.containerId === props.containerId);
  return (
    <div class="csettings-stack auto-settings">
      <div class="row" style="justify-content: space-between">
        <div class="muted" style="font-size: 13px">
          When something happens, Trackr runs these steps on the server, even with this window closed.
        </div>
        <button type="button" class="btn primary" onClick={props.onNew}>
          + New automation
        </button>
      </div>
      <Show when={here().length > 0} fallback={<div class="empty-state muted">No automations live in this page yet.</div>}>
        <div class="auto-list">
          <For each={here()}>{(a) => <AutomationRow a={a} {...props} />}</For>
        </div>
      </Show>
      <button type="button" class="ghost-tool auto-open-all" style="align-self: flex-start" onClick={props.onOpenAll}>
        All automations, history and secrets →
      </button>
    </div>
  );
}

function AutomationRow(props: AutomationsPageProps & { a: Automation; showHome?: boolean }) {
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [showUrl, setShowUrl] = createSignal(false);
  const a = () => props.a;
  const lastRun = () => props.runs.find((r) => r.automation_id === a().id);

  function copy(text: string, what: string) {
    void writeClipboardText(text).then((ok) => props.onNotify(ok ? `Copied ${what}` : "The browser blocked clipboard access"));
  }

  const tokenPlaceholder = () => `<${a().trigger.secret}>`;
  /** The form link; a form that requires a token carries it as ?token= (filled in by whoever shares it). */
  function formLink(): string {
    const url = props.formUrl(a());
    if (!a().trigger.secret) return url;
    const hash = url.indexOf("#");
    const base = hash < 0 ? url : url.slice(0, hash);
    return `${base}${base.includes("?") ? "&" : "?"}token=${tokenPlaceholder()}${hash < 0 ? "" : url.slice(hash)}`;
  }

  function curl(): string {
    const sample: Record<string, string> = {};
    for (const inp of a().inputs) sample[inp.id] = inp.default || inp.label || inp.id;
    if (Object.keys(sample).length === 0) sample.title = "Hello";
    const token = a().trigger.secret ? ` -H "X-Trackr-Token: <${a().trigger.secret}>"` : "";
    return `curl -X POST ${props.hookUrl(a())} -H "Content-Type: application/json"${token} -d '${JSON.stringify(sample)}'`;
  }

  return (
    <div class={a().enabled ? "auto-row" : "auto-row paused"}>
      <div class="auto-row-main">
        <span class="auto-row-icon" title={TRIGGER_META[a().trigger.kind].label}>
          {renderUiIcon(TRIGGER_META[a().trigger.kind].icon, 14)}
        </span>
        <div class="auto-row-text">
          <div class="auto-row-title">
            <strong>{a().name}</strong>
            <Show when={!a().enabled}>
              <span class="npill npill-gray">Paused</span>
            </Show>
            {(() => {
              const eff = resolveAutomationPerms(a(), props.allNodes);
              if (eff.source === "default" || eff.run === "editors") return null;
              const label = formatRunPermLabel(eff.run, eff.users);
              const tip =
                eff.source === "inherited" && eff.sourceNode
                  ? `Inherited from ${eff.sourceNode.title}`
                  : "Custom run permission";
              return (
                <span class="npill npill-purple" title={tip}>
                  {eff.source === "inherited" ? `↳ ${label}` : label}
                </span>
              );
            })()}
            <Show when={props.showHome}>
              <span class="subtle-tag">{props.containerTitle(a().containerId) ?? "?"}</span>
            </Show>
          </div>
          <div class="muted auto-row-desc">
            {describeTrigger(a().trigger, props.containerTitle)} → {a().steps.map((s) => STEP_META[s.kind].label.toLowerCase()).join(", then ")}
          </div>
          <Show when={lastRun()}>
            {(r) => (
              <div class={r().status === "error" ? "auto-row-last error" : "auto-row-last"}>
                {r().status === "error" ? "✕" : "✓"} {formatWhen(r().started_at)} · {r().summary}
              </div>
            )}
          </Show>
          <Show when={a().delta_last_error}>
            {(err) => (
              <div class="auto-row-last error" title="Connection delta-sync error">
                ⚠ Sync error: {err()}
              </div>
            )}
          </Show>
        </div>
        <div class="auto-row-actions">
          <Show when={a().trigger.kind === "form"}>
            <button type="button" class="btn compact" onClick={() => props.onOpenForm(a())}>
              Open form
            </button>
          </Show>
          <Show when={a().trigger.kind === "webhook" || a().trigger.kind === "form"}>
            <button type="button" class="btn compact" onClick={() => setShowUrl(!showUrl())}>
              {a().trigger.kind === "webhook" ? "URL" : "Links"}
            </button>
          </Show>
          <Show when={runsByHand(a())}>
            <button
              type="button"
              class="btn compact"
              onClick={() => props.onRun(a())}
              disabled={!a().enabled || !canRunAutomation(a(), undefined, props.allNodes)}
              title={canRunAutomation(a(), undefined, props.allNodes) ? "Run now" : "You don't have permission to run this automation"}
            >
              <IconPlay size={11} /> Run
            </button>
          </Show>
          <Show when={canManageAutomation(a(), props.allNodes)}>
            <button type="button" class="btn compact" onClick={() => props.onToggle(a())}>
              {a().enabled ? "Pause" : "Turn on"}
            </button>
            <button type="button" class="btn compact" onClick={() => props.onEdit(a())}>
              Edit
            </button>
            <Show
              when={confirmDelete()}
              fallback={
                <button type="button" class="btn compact" onClick={() => setConfirmDelete(true)} onBlur={() => setConfirmDelete(false)}>
                  Delete
                </button>
              }
            >
              <button type="button" class="btn compact danger" onClick={() => props.onDelete(a())} onBlur={() => setConfirmDelete(false)}>
                Confirm delete
              </button>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={showUrl()}>
        <div class="webhook-box">
          <Show when={a().trigger.kind === "form"}>
            <div class="webhook-url-row">
              <span class="subtle-tag">FORM</span>
              <code class="webhook-url">{formLink()}</code>
              <button type="button" class="ghost-tool" onClick={() => copy(formLink(), "the form link")}>
                Copy
              </button>
            </div>
            <Show when={a().trigger.secret}>
              <div class="muted auto-hint">Replace {tokenPlaceholder()} in the link with the secret's value; without it the form can't be sent.</div>
            </Show>
          </Show>
          <div class="webhook-url-row">
            <span class="subtle-tag">POST</span>
            <code class="webhook-url">{props.hookUrl(a())}</code>
            <button type="button" class="ghost-tool" onClick={() => copy(props.hookUrl(a()), "the webhook URL")}>
              Copy
            </button>
            <button type="button" class="ghost-tool" onClick={() => copy(curl(), "a curl command")}>
              Copy curl
            </button>
          </div>
          <div class="muted auto-hint">
            Send JSON; its fields become {"{{input.…}}"} values.
            {a().trigger.secret ? ` Include the “${a().trigger.secret}” secret as an X-Trackr-Token header.` : ""} The server listens on this computer only.
          </div>
        </div>
      </Show>
    </div>
  );
}

function RunHistory(props: {
  runs: AutomationRun[];
  automations: Automation[];
  fileUrl: (url: string) => string;
  onOpenItem: (id: number) => void;
  pageTitle: (id: number) => string | undefined;
}) {
  const [filter, setFilter] = createSignal("");
  const [open, setOpen] = createSignal<number | null>(null);
  const shown = () => (filter() ? props.runs.filter((r) => String(r.automation_id) === filter()) : props.runs);
  const triggerLabel: Record<string, string> = {
    manual: "run by hand",
    form: "form",
    webhook: "webhook",
    item_created: "page created",
    prop_changed: "property changed",
    schedule: "schedule",
    items_match: "pages matched",
    connection_event: "Connection event",
  };

  return (
    <div class="auto-history">
      <div class="row" style="justify-content: space-between">
        <span class="muted">The last 500 runs are kept.</span>
        <select class="input compact" style="max-width: 240px" value={filter()} onChange={(e) => setFilter(e.currentTarget.value)}>
          <option value="">All automations</option>
          <For each={props.automations}>{(a) => <option value={String(a.id)}>{a.name}</option>}</For>
        </select>
      </div>
      <Show when={shown().length > 0} fallback={<div class="empty-state muted">No runs yet.</div>}>
        <div class="run-log-list">
          <For each={shown()}>
            {(r) => (
              <div class="run-log-entry">
                <button type="button" class="run-log-row" onClick={() => setOpen(open() === r.id ? null : r.id)}>
                  <span class={r.status === "ok" ? "npill npill-green" : r.status === "capped" ? "npill npill-yellow" : "npill npill-red"}>
                    {r.status === "ok" ? "✓ OK" : r.status === "capped" ? "✓ Capped" : "✕ Failed"}
                  </span>
                  <strong>{r.automation_name}</strong>
                  <span class="muted">{triggerLabel[r.trigger] ?? r.trigger}</span>
                  <span class="run-log-summary">{r.summary}</span>
                  <span class="muted run-log-time">{formatWhen(r.started_at)}</span>
                </button>
                <Show when={open() === r.id}>
                  <div class="run-log-steps">
                    <For each={r.steps}>
                      {(st, i) => (
                        <div class={st.ok ? "run-log-step" : "run-log-step error"}>
                          <span>{st.ok ? "✓" : "✕"}</span>
                          <span class="muted">
                            {i() + 1}. {STEP_META[st.kind as StepKind]?.label ?? st.kind}
                          </span>
                          <span>{st.message}</span>
                          <Show when={st.items && st.items.length > 0}>
                            <span class="run-log-items" data-testid="run-log-items">
                              <For each={(st.items ?? []).slice(0, 12)}>
                                {(id) => (
                                  <button type="button" class="auto-var" title="Open" onClick={() => props.onOpenItem(id)}>
                                    {props.pageTitle(id) ?? `#${id}`}
                                  </button>
                                )}
                              </For>
                              <Show when={(st.items?.length ?? 0) > 12}>
                                <span class="muted">+{(st.items?.length ?? 0) - 12} more</span>
                              </Show>
                            </span>
                          </Show>
                          <Show when={st.file}>
                            {(f) => (
                              <span class="row" style="gap: 4px; margin-left: auto">
                                <a
                                  class="ghost-tool run-log-open"
                                  href={props.fileUrl(f().url)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Open ${f().filename}`}
                                >
                                  ↗ Open
                                </a>
                                <a
                                  class="ghost-tool run-log-file"
                                  href={props.fileUrl(f().url)}
                                  download={f().filename}
                                  title={`Download ${f().filename}`}
                                >
                                  ↓ Download
                                </a>
                              </span>
                            )}
                          </Show>
                        </div>
                      )}
                    </For>
                    <Show when={r.item_id}>
                      {(id) => (
                        <button type="button" class="ghost-tool" style="align-self: flex-start" onClick={() => props.onOpenItem(id())}>
                          Open the page that started it
                        </button>
                      )}
                    </Show>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function SecretsPanel(props: { secrets: SecretInfo[]; onSave: (name: string, value: string) => Promise<boolean>; onDelete: (name: string) => void }) {
  const [name, setName] = createSignal("");
  const [value, setValue] = createSignal("");
  const validName = () => /^[A-Za-z0-9_.-]{1,64}$/.test(name());

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (!validName() || !value()) return;
    if (await props.onSave(name(), value())) {
      setName("");
      setValue("");
    }
  }

  return (
    <div class="auto-secrets">
      <div class="muted">
        Tokens and webhook URLs live here, on the server, and never appear in pages or exports. Use them in a step as <code>{"{{secret.name}}"}</code>.
      </div>
      <Show when={props.secrets.length > 0}>
        <div class="run-log-list">
          <For each={props.secrets}>
            {(sec) => (
              <div class="run-log-row static">
                <code>secret.{sec.name}</code>
                <span class="muted run-log-summary">updated {formatWhen(sec.updated_at)}</span>
                <button type="button" class="btn compact" onClick={() => setName(sec.name)}>
                  Replace
                </button>
                <button type="button" class="btn compact" onClick={() => props.onDelete(sec.name)}>
                  Delete
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <form class="auto-secret-form" onSubmit={(e) => void submit(e)}>
        <input class="input compact mono-input" value={name()} placeholder="github_token" onInput={(e) => setName(e.currentTarget.value)} />
        <input class="input compact" type="password" autocomplete="off" value={value()} placeholder="Value" onInput={(e) => setValue(e.currentTarget.value)} />
        <button type="submit" class="btn compact primary" disabled={!validName() || !value()}>
          Save secret
        </button>
      </form>
      <Show when={name() && !validName()}>
        <div class="muted">Use letters, digits, _ . or - (up to 64).</div>
      </Show>
    </div>
  );
}

function RecipeGallery(props: {
  recipes: AutomationRecipe[];
  hasOutlookConnection: boolean;
  installingId: string | null;
  onInstall: (r: AutomationRecipe) => void;
  onCustomize?: (r: AutomationRecipe) => void;
  onOpenConnections?: () => void;
}) {
  return (
    <div class="auto-recipes-grid">
      <For each={props.recipes}>
        {(recipe) => {
          const draftCount = recipe.buildDrafts({}).length;
          const busy = () => props.installingId === recipe.id;
          const needsConn = () => recipe.requiresConnection === "outlook" && !props.hasOutlookConnection;
          return (
            <div class="auto-recipe-card">
              <div class="auto-recipe-head">
                <span class="subtle-tag">{recipe.category}</span>
                <Show when={draftCount > 1}>
                  <span class="npill npill-blue">{draftCount} automations</span>
                </Show>
              </div>
              <div class="auto-recipe-title">{recipe.title}</div>
              <div class="auto-recipe-summary muted">{recipe.summary}</div>
              <div class="auto-recipe-hint muted">{recipe.hint}</div>
              <Show when={needsConn() && props.onOpenConnections}>
                <button
                  type="button"
                  class="ghost-tool auto-recipe-conn-hint"
                  onClick={() => props.onOpenConnections?.()}
                >
                  Set up Outlook connection →
                </button>
              </Show>
              <div class="auto-recipe-actions">
                <button
                  type="button"
                  class="btn primary compact"
                  disabled={busy() || props.installingId !== null}
                  onClick={() => props.onInstall(recipe)}
                >
                  {busy() ? "Adding…" : draftCount > 1 ? `Add ${draftCount} automations` : "Add recipe"}
                </button>
                <Show when={props.onCustomize && draftCount === 1}>
                  <button
                    type="button"
                    class="btn compact"
                    disabled={props.installingId !== null}
                    onClick={() => props.onCustomize?.(recipe)}
                  >
                    Customize…
                  </button>
                </Show>
              </div>
            </div>
          );
        }}
      </For>
    </div>
  );
}
