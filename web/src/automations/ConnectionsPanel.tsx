import { createMemo, createSignal, For, Show } from "solid-js";
import {
  TrackrClient,
  type ConnectionAuthKind,
  type ConnectionInfo,
  type ConnectionInputDef,
  type ConnectionOutputDef,
  type ConnectionProvider,
  type IntegrationPackInfo,
  type UpsertConnectionInput,
} from "../api";
import type { AutomationDraft } from "./model";
import { ConnectionDetailStudio, type StudioActions } from "./ConnectionStudios";
import { getStarterRecipesForConnection, type StarterRecipeItem } from "./starterRecipes";

function parseWorkspaceTargetFromOAuthUrl(oauthUrl: string): { baseUrl: string; wsId: number } | null {
  const m = oauthUrl.match(/^(.*?)\/api\/v1\/workspaces\/(\d+)\/connections\//);
  if (!m) return null;
  const wsId = Number(m[2]);
  if (!Number.isInteger(wsId) || wsId <= 0) return null;
  return { baseUrl: m[1] || "", wsId };
}

const PROVIDER_PRESETS: {
  id: ConnectionProvider;
  label: string;
  hint: string;
  defaultName: string;
  authorize_url: string;
  token_url: string;
  scopes: string;
}[] = [
  {
    id: "outlook",
    label: "Outlook / Microsoft 365",
    hint: "Microsoft Graph Mail & Calendar (delta-sync + two-way events)",
    defaultName: "Outlook",
    authorize_url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token_url: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: "offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite",
  },
  {
    id: "google",
    label: "Google Workspace",
    hint: "Google Calendar & Gmail",
    defaultName: "Google",
    authorize_url: "https://accounts.google.com/o/oauth2/v2/auth",
    token_url: "https://oauth2.googleapis.com/token",
    scopes: "openid email https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/gmail.readonly",
  },
  {
    id: "github",
    label: "GitHub",
    hint: "Issues, PRs, and repositories",
    defaultName: "GitHub",
    authorize_url: "https://github.com/login/oauth/authorize",
    token_url: "https://github.com/login/oauth/access_token",
    scopes: "repo read:user",
  },
  {
    id: "slack",
    label: "Slack",
    hint: "Channels and messages",
    defaultName: "Slack",
    authorize_url: "https://slack.com/oauth/v2/authorize",
    token_url: "https://slack.com/api/oauth.v2.access",
    scopes: "channels:read chat:write",
  },
  {
    id: "custom",
    label: "Custom OAuth2 / API",
    hint: "Any OAuth2 app or Bearer token service",
    defaultName: "CustomAPI",
    authorize_url: "",
    token_url: "",
    scopes: "",
  },
];

export interface ConnectionsPanelProps {
  connections: ConnectionInfo[];
  connectionInputs?: ConnectionInputDef[];
  connectionOutputs?: ConnectionOutputDef[];
  integrationPacks?: IntegrationPackInfo[];
  containerId?: number | null;
  studioActions?: StudioActions;
  onSave: (name: string, input: UpsertConnectionInput) => Promise<boolean>;
  onDelete: (name: string) => void;
  onRefresh: (name: string) => void;
  onTest?: (conn: ConnectionInfo) => Promise<{ ok: boolean; message?: string; error?: string }>;
  oauthUrl: (name: string) => string;
  onUseInputInAutomation?: (draft: AutomationDraft) => void;
  onInstallRecipe?: (drafts: AutomationDraft[], title: string) => Promise<boolean>;
  onBrowseIntegrations?: () => void;
}

export function ConnectionsPanel(props: ConnectionsPanelProps) {
  const [openedName, setOpenedName] = createSignal<string | null>(null);
  const openedConn = createMemo(() => {
    const nm = openedName();
    return nm ? (props.connections.find((c) => c.name === nm) ?? null) : null;
  });
  const [formOpen, setFormOpen] = createSignal(false);
  const [name, setName] = createSignal("Outlook");
  const [provider, setProvider] = createSignal<string>("outlook");
  const [authKind, setAuthKind] = createSignal<ConnectionAuthKind>("oauth2");
  const [clientId, setClientId] = createSignal("");
  const [clientSecret, setClientSecret] = createSignal("");
  const [authorizeUrl, setAuthorizeUrl] = createSignal(PROVIDER_PRESETS[0].authorize_url);
  const [tokenUrl, setTokenUrl] = createSignal(PROVIDER_PRESETS[0].token_url);
  const [scopes, setScopes] = createSignal(PROVIDER_PRESETS[0].scopes);
  const [accessToken, setAccessToken] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");
  const [starterTarget, setStarterTarget] = createSignal<{ name: string; provider: string } | null>(null);
  const [enablingRecipeId, setEnablingRecipeId] = createSignal<string | null>(null);
  const [enabledRecipeIds, setEnabledRecipeIds] = createSignal<Set<string>>(new Set());
  const [confirmDeleteName, setConfirmDeleteName] = createSignal<string | null>(null);
  const [testingName, setTestingName] = createSignal<string | null>(null);
  const [testFeedback, setTestFeedback] = createSignal<Record<string, { ok: boolean; text: string }>>({});

  const editingConn = createMemo(() => props.connections.find((c) => c.name === name().trim()) ?? null);

  async function runTestConnection(c: ConnectionInfo) {
    if (testingName()) return;
    setTestingName(c.name);
    setTestFeedback((prev) => {
      const next = { ...prev };
      delete next[c.name];
      return next;
    });
    try {
      let res: { ok: boolean; message?: string; error?: string; status?: string };
      if (props.onTest) {
        res = await props.onTest(c);
      } else {
        const target = parseWorkspaceTargetFromOAuthUrl(props.oauthUrl(c.name));
        if (!target) {
          throw new Error("Workspace connection URL unavailable");
        }
        const api = new TrackrClient(target.baseUrl);
        try {
          res = await api.testConnection(target.wsId, c.id > 0 ? c.id : c.name);
        } catch (err) {
          // Graceful fallback if the server routes /connections/:name/test instead of :id
          if (c.id > 0) {
            res = await api.testConnection(target.wsId, c.name);
          } else {
            throw err;
          }
        }
      }
      setTestFeedback((prev) => ({
        ...prev,
        [c.name]: res.ok
          ? { ok: true, text: res.message || "Connected" }
          : { ok: false, text: res.error || res.message || "Connection check failed" },
      }));
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [c.name]: {
          ok: false,
          text: err instanceof Error ? err.message : "Connection test failed",
        },
      }));
    } finally {
      setTestingName(null);
    }
  }

  const starterRecipes = createMemo<StarterRecipeItem[]>(() => {
    const t = starterTarget();
    if (!t) return [];
    const pack = (props.integrationPacks ?? []).find((p) => p.id === t.provider);
    return getStarterRecipesForConnection(t.name, t.provider, pack, props.connectionInputs);
  });

  async function enableStarterRecipe(r: StarterRecipeItem) {
    if (!props.onInstallRecipe) {
      props.onUseInputInAutomation?.(r.draft);
      return;
    }
    setEnablingRecipeId(r.id);
    let draftToInstall = r.draft;
    if (
      draftToInstall.trigger.kind === "connection_event" &&
      !draftToInstall.trigger.inputId &&
      draftToInstall.trigger.connection &&
      draftToInstall.trigger.providerEvent &&
      draftToInstall.trigger.providerEvent !== "custom_poll" &&
      props.studioActions?.saveInput
    ) {
      try {
        const savedInput = await props.studioActions.saveInput(null, {
          connection_name: draftToInstall.trigger.connection,
          container_id: props.containerId ?? 0,
          name: r.name,
          event_kind: draftToInstall.trigger.providerEvent,
          config: {
            pollInterval: draftToInstall.trigger.pollInterval ?? 15,
            ...(draftToInstall.trigger.pollUrl ? { pollUrl: draftToInstall.trigger.pollUrl } : {}),
          },
        });
        if (savedInput?.id) {
          draftToInstall = {
            ...draftToInstall,
            trigger: { ...draftToInstall.trigger, inputId: savedInput.id },
          };
        }
      } catch {
        // Keep providerEvent / pollUrl fallback if saving an Input Studio record fails
      }
    }
    const ok = await props.onInstallRecipe([draftToInstall], r.name);
    setEnablingRecipeId(null);
    if (ok) {
      setEnabledRecipeIds((prev) => new Set([...prev, r.id]));
    }
  }

  const availablePresets = createMemo(() => {
    const packs = props.integrationPacks ?? [];
    if (packs.length === 0) {
      return PROVIDER_PRESETS.map((p) => ({ ...p, defaultAuth: "oauth2" as ConnectionAuthKind, isAi: false }));
    }
    const enabled = packs.filter((p) => (p.tier === "official" ? p.enabled : p.installed));
    const list = enabled.map((p) => {
      const builtin = PROVIDER_PRESETS.find((x) => x.id === p.id);
      const auth = p.manifest?.auth;
      const defaultAuth: ConnectionAuthKind =
        auth?.default_kind === "bearer" || auth?.default_kind === "api_key" || auth?.default_kind === "none"
          ? auth.default_kind
          : "oauth2";
      const aiMeta = p.manifest?.ai;
      return {
        id: p.id,
        label: p.tier === "official" ? p.name : `${p.name} (${p.tier})`,
        hint: p.description || builtin?.hint || "",
        defaultName: p.name.replace(/[^A-Za-z0-9_.-]+/g, "") || p.id,
        authorize_url: auth?.authorize_url || builtin?.authorize_url || "",
        token_url: auth?.token_url || aiMeta?.default_base_url || builtin?.token_url || "",
        scopes: auth?.scopes || aiMeta?.default_model || builtin?.scopes || "",
        defaultAuth,
        isAi: Boolean(aiMeta || p.manifest?.category === "AI"),
      };
    });
    list.push({
      id: "custom",
      label: "Custom OAuth2 / API",
      hint: "Any OAuth2 app or Bearer token service",
      defaultName: "CustomAPI",
      authorize_url: "",
      token_url: "",
      scopes: "",
      defaultAuth: "bearer",
      isAi: false,
    });
    return list;
  });

  const selectedPreset = createMemo(() => availablePresets().find((x) => x.id === provider()));

  function applyPreset(id: string) {
    const presets = availablePresets();
    const p = presets.find((x) => x.id === id) ?? presets[0];
    if (!p) return;
    setProvider(p.id);
    if (!name().trim() || presets.some((x) => x.defaultName === name().trim())) {
      setName(p.defaultName);
    }
    setAuthKind(p.defaultAuth);
    setAuthorizeUrl(p.authorize_url);
    setTokenUrl(p.token_url);
    setScopes(p.scopes);
  }

  function editExisting(c: ConnectionInfo) {
    setName(c.name);
    setProvider((c.provider as ConnectionProvider) || "custom");
    setAuthKind((c.auth_kind as ConnectionAuthKind) || "oauth2");
    setClientId(c.client_id || "");
    setClientSecret("");
    setAuthorizeUrl(c.authorize_url || "");
    setTokenUrl(c.token_url || "");
    setScopes(c.scopes || "");
    setAccessToken("");
    setError("");
    setFormOpen(true);
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const n = name().trim();
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(n)) {
      setError("Name uses letters, digits, _ - and . only.");
      return;
    }
    if ((authKind() === "bearer" || authKind() === "api_key") && provider() !== "ollama" && !accessToken().trim() && !props.connections.some((c) => c.name === n && c.has_token)) {
      setError("Enter a personal access token / API key.");
      return;
    }
    setError("");
    setSaving(true);
    const ok = await props.onSave(n, {
      provider: provider(),
      auth_kind: authKind(),
      client_id: clientId().trim(),
      client_secret: clientSecret().trim(),
      authorize_url: authorizeUrl().trim(),
      token_url: tokenUrl().trim(),
      scopes: scopes().trim(),
      access_token: accessToken().trim(),
    });
    setSaving(false);
    if (ok) {
      const savedProvider = provider();
      setClientSecret("");
      setAccessToken("");
      setFormOpen(false);
      setStarterTarget({ name: n, provider: savedProvider });
    }
  }

  const callbackUrl = () =>
    typeof window !== "undefined" ? `${window.location.origin}/api/v1/connections/oauth/callback` : "/api/v1/connections/oauth/callback";

  return (
    <Show
      when={!openedConn() || !props.studioActions}
      fallback={
        <ConnectionDetailStudio
          connection={openedConn()!}
          connections={props.connections}
          inputs={props.connectionInputs ?? []}
          outputs={props.connectionOutputs ?? []}
          containerId={props.containerId ?? 0}
          actions={props.studioActions!}
          onBack={() => setOpenedName(null)}
          onEditAuth={(c) => {
            setOpenedName(null);
            editExisting(c);
          }}
          onOAuthStart={props.oauthUrl}
          onUseInputInAutomation={props.onUseInputInAutomation}
        />
      }
    >
      <div class="auto-secrets">
        <div class="row" style="justify-content: space-between; align-items: flex-start; gap: 10px">
          <div class="muted" style="font-size: 13px; line-height: 1.45">
            Open any connection to load its live account variables (folders, calendars, repos, channels) and configure reusable Input Events &amp; Output Actions.
          </div>
          <div class="obs-studio-actions" style="flex-shrink: 0">
            <Show when={props.onBrowseIntegrations}>
              <button
                type="button"
                class="obs-btn"
                onClick={() => props.onBrowseIntegrations?.()}
              >
                + Browse integrations…
              </button>
            </Show>
            <button
              type="button"
              class="btn primary compact"
              onClick={() => {
                if (!formOpen()) {
                  setName("");
                  setClientId("");
                  setClientSecret("");
                  setAccessToken("");
                  setError("");
                  applyPreset(availablePresets()[0]?.id ?? "outlook");
                }
                setFormOpen(!formOpen());
              }}
            >
              {formOpen() ? "Close" : "+ Add connection"}
            </button>
          </div>
        </div>

        <Show when={formOpen()}>
          <form class="obs-studio" style="margin-top: 6px" onSubmit={(e) => void submit(e)}>
            <div class="obs-props">
              <div class="obs-props-head">
                <span>Connection Properties</span>
                <span class="muted">tokens stay strictly on home server</span>
              </div>
              <div class="obs-prop-row">
                <div class="obs-prop-key"><span class="obs-prop-ico">⇄</span><span>provider</span></div>
                <div class="obs-prop-val">
                  <select class="obs-inline-select" value={provider()} onChange={(e) => applyPreset(e.currentTarget.value)}>
                    <For each={availablePresets()}>{(p) => <option value={p.id}>{p.label}</option>}</For>
                  </select>
                </div>
              </div>
              <div class="obs-prop-row">
                <div class="obs-prop-key"><span class="obs-prop-ico">T</span><span>name</span></div>
                <div class="obs-prop-val">
                  <input class="obs-inline-input" value={name()} placeholder="Outlook" onInput={(e) => setName(e.currentTarget.value)} />
                </div>
              </div>
              <div class="obs-prop-row">
                <div class="obs-prop-key"><span class="obs-prop-ico">⚿</span><span>auth_type</span></div>
                <div class="obs-prop-val">
                  <select class="obs-inline-select" value={authKind()} onChange={(e) => setAuthKind(e.currentTarget.value as ConnectionAuthKind)}>
                    <option value="oauth2">OAuth2 (auto-refresh)</option>
                    <option value="bearer">Personal Access Token / Bearer</option>
                    <option value="api_key">API Key (BYOK)</option>
                    <option value="none">No Auth (Local Ollama / LM Studio)</option>
                  </select>
                </div>
              </div>

              <Show
                when={authKind() === "oauth2"}
                fallback={
                  <>
                    <Show when={authKind() !== "none"}>
                      <div class="obs-prop-row">
                        <div class="obs-prop-key"><span class="obs-prop-ico">●</span><span>{authKind() === "api_key" ? "api_key" : "token"}</span></div>
                        <div class="obs-prop-val" style="flex-direction: column; align-items: stretch; gap: 3px">
                          <input
                            type="password"
                            class="obs-inline-input"
                            value={accessToken()}
                            placeholder={
                              editingConn()?.has_token
                                ? (authKind() === "api_key"
                                    ? "API key saved — leave blank to keep existing"
                                    : "Token saved — leave blank to keep existing")
                                : "Paste API key / token (kept server-side only)"
                            }
                            onInput={(e) => setAccessToken(e.currentTarget.value)}
                          />
                          <Show when={editingConn()?.has_token}>
                            <span class="muted" style="font-size: 11px">
                              ✓ {authKind() === "api_key" ? "API key" : "Token"} saved — leave blank to keep existing
                              {tokenUrl().trim() !== (editingConn()?.token_url || "").trim()
                                ? " (re-enter key if changing endpoint URL)"
                                : ""}
                            </span>
                          </Show>
                        </div>
                      </div>
                    </Show>
                    <Show when={selectedPreset()?.isAi || provider() === "ollama" || provider() === "anthropic" || provider() === "openai" || provider() === "gemini"}>
                      <div class="obs-prop-row">
                        <div class="obs-prop-key"><span class="obs-prop-ico">↗</span><span>endpoint_url</span></div>
                        <div class="obs-prop-val">
                          <input class="obs-inline-input mono" value={tokenUrl()} placeholder="http://127.0.0.1:11434/v1 (or LM Studio :1234/v1)" onInput={(e) => setTokenUrl(e.currentTarget.value)} />
                        </div>
                      </div>
                      <div class="obs-prop-row">
                        <div class="obs-prop-key"><span class="obs-prop-ico">✦</span><span>default_model</span></div>
                        <div class="obs-prop-val">
                          <input class="obs-inline-input mono" value={scopes()} placeholder="e.g. llama3.2, claude-sonnet-4-5, gpt-4o-mini, gemini-2.5-flash" onInput={(e) => setScopes(e.currentTarget.value)} />
                        </div>
                      </div>
                    </Show>
                  </>
                }
              >
                <div class="obs-prop-row">
                  <div class="obs-prop-key"><span class="obs-prop-ico">#</span><span>client_id</span></div>
                  <div class="obs-prop-val">
                    <input class="obs-inline-input" value={clientId()} placeholder="App registration client ID" onInput={(e) => setClientId(e.currentTarget.value)} />
                  </div>
                </div>
                <div class="obs-prop-row">
                  <div class="obs-prop-key"><span class="obs-prop-ico">●</span><span>client_secret</span></div>
                  <div class="obs-prop-val" style="flex-direction: column; align-items: stretch; gap: 3px">
                    <input
                      type="password"
                      class="obs-inline-input"
                      value={clientSecret()}
                      placeholder={
                        editingConn()?.has_client_secret
                          ? "Client secret saved — leave blank to keep existing"
                          : "Optional for PKCE (blank keeps existing)"
                      }
                      onInput={(e) => setClientSecret(e.currentTarget.value)}
                    />
                    <Show when={editingConn()?.has_client_secret}>
                      <span class="muted" style="font-size: 11px">
                        ✓ Client secret saved — leave blank to keep existing
                      </span>
                    </Show>
                  </div>
                </div>
                <div class="obs-prop-row">
                  <div class="obs-prop-key"><span class="obs-prop-ico">↗</span><span>authorize_url</span></div>
                  <div class="obs-prop-val">
                    <input class="obs-inline-input mono" value={authorizeUrl()} onInput={(e) => setAuthorizeUrl(e.currentTarget.value)} />
                  </div>
                </div>
                <div class="obs-prop-row">
                  <div class="obs-prop-key"><span class="obs-prop-ico">↗</span><span>token_url</span></div>
                  <div class="obs-prop-val">
                    <input class="obs-inline-input mono" value={tokenUrl()} onInput={(e) => setTokenUrl(e.currentTarget.value)} />
                  </div>
                </div>
                <div class="obs-prop-row">
                  <div class="obs-prop-key"><span class="obs-prop-ico">◎</span><span>scopes</span></div>
                  <div class="obs-prop-val">
                    <input class="obs-inline-input mono" value={scopes()} onInput={(e) => setScopes(e.currentTarget.value)} />
                  </div>
                </div>
              </Show>
            </div>
            <Show when={authKind() === "oauth2"}>
              <div class="muted" style="font-size: 11.5px; margin-top: 6px">
                Redirect URI: <code>{callbackUrl()}</code>
              </div>
            </Show>
            <Show when={error()}>
              <div class="error-banner" style="margin-top: 8px">{error()}</div>
            </Show>
            <div class="row" style="justify-content: flex-end; gap: 6px; margin-top: 10px">
              <button type="button" class="obs-btn ghost" onClick={() => setFormOpen(false)}>Cancel</button>
              <button type="submit" class="obs-btn accent" disabled={saving()}>{saving() ? "Saving…" : "Save connection"}</button>
            </div>
          </form>
        </Show>

        <Show when={starterTarget() && starterRecipes().length > 0}>
          <div
            class="obs-studio"
            style={{
              "margin-top": "8px",
              padding: "12px 14px",
              border: "1px solid var(--accent)",
              "border-radius": "10px",
              background: "var(--surface-raised)",
            }}
          >
            <div class="row" style={{ "justify-content": "space-between", "align-items": "center", "margin-bottom": "8px" }}>
              <div>
                <strong style={{ "font-size": "13px" }}>
                  ✦ 1-Click Starter Recipes for {starterTarget()!.name}
                </strong>
                <div class="muted" style={{ "font-size": "11.5px" }}>
                  Ready to run with your new connection — enable immediately or customize first.
                </div>
              </div>
              <button type="button" class="obs-btn ghost" onClick={() => setStarterTarget(null)}>
                Dismiss
              </button>
            </div>
            <div style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
              <For each={starterRecipes()}>
                {(rec) => {
                  const isDone = () => enabledRecipeIds().has(rec.id);
                  return (
                    <div
                      class="obs-list-row"
                      style={{
                        background: "var(--bg)",
                        padding: "8px 10px",
                        "border-radius": "8px",
                        border: "1px solid var(--border)",
                        cursor: "default",
                      }}
                    >
                      <div class="obs-list-main" style={{ "flex-direction": "column", "align-items": "flex-start", gap: "2px" }}>
                        <strong style={{ "font-size": "12.5px" }}>{rec.name}</strong>
                        <span class="muted" style={{ "font-size": "11.5px" }}>{rec.description}</span>
                      </div>
                      <div class="obs-list-right" style={{ gap: "6px", "flex-shrink": 0 }}>
                        <Show when={props.onUseInputInAutomation}>
                          <button
                            type="button"
                            class="obs-btn ghost"
                            onClick={() => props.onUseInputInAutomation?.(rec.draft)}
                          >
                            Customize
                          </button>
                        </Show>
                        <button
                          type="button"
                          class={isDone() ? "obs-btn" : "obs-btn accent"}
                          disabled={enablingRecipeId() === rec.id || isDone()}
                          onClick={() => void enableStarterRecipe(rec)}
                        >
                          {isDone() ? "✓ Enabled" : enablingRecipeId() === rec.id ? "Enabling…" : "Enable in 1 click"}
                        </button>
                      </div>
                    </div>
                  );
                }}
              </For>
            </div>
          </div>
        </Show>

        <Show
          when={props.connections.length > 0}
          fallback={
            <div class="empty-state muted">
              No connections yet — add Outlook, Google, GitHub, or Slack above to unlock live account variables, Input Events, and Output Studios.
            </div>
          }
        >
          <div class="obs-list">
            <For each={props.connections}>
              {(c) => {
                const inCount = () => (props.connectionInputs ?? []).filter((i) => i.connection_name === c.name).length;
                const outCount = () => (props.connectionOutputs ?? []).filter((o) => o.connection_name === c.name).length;
                return (
                  <div
                    class="obs-list-row"
                    onClick={() => {
                      if (props.studioActions) setOpenedName(c.name);
                      else editExisting(c);
                    }}
                  >
                    <div class="obs-list-main">
                      <strong>{c.name}</strong>
                      <span class="obs-tag mono">{c.provider}</span>
                      <span class={`obs-status-dot ${c.status === "connected" ? "ok" : ""}`}>{c.status}</span>
                      <Show when={c.account_label}>
                        <span class="muted" style="font-size: 12px">{c.account_label}</span>
                      </Show>
                      <Show when={c.last_error}>
                        <span class="auto-row-last error">{c.last_error}</span>
                      </Show>
                      <Show when={testFeedback()[c.name]}>
                        {(fb) => (
                          <span
                            class={fb().ok ? "npill npill-green" : "auto-row-last error"}
                            style={{ "font-size": "11.5px" }}
                          >
                            {fb().ok ? `✓ ${fb().text}` : `✕ ${fb().text}`}
                          </span>
                        )}
                      </Show>
                    </div>
                    <div class="obs-list-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        class="obs-btn ghost"
                        disabled={testingName() === c.name}
                        title="Verify credentials and endpoint connectivity"
                        onClick={() => void runTestConnection(c)}
                      >
                        {testingName() === c.name ? "Testing…" : "Test"}
                      </button>
                      <button
                        type="button"
                        class="obs-btn ghost"
                        title="Browse 1-click starter automation recipes for this connection"
                        onClick={() => setStarterTarget({ name: c.name, provider: c.provider })}
                      >
                        ✦ Recipes
                      </button>
                      <Show when={props.studioActions}>
                        <span class="obs-tag">{inCount()} in · {outCount()} out</span>
                        <button type="button" class="obs-btn" onClick={() => setOpenedName(c.name)}>
                          Open →
                        </button>
                      </Show>
                      <Show when={c.auth_kind === "oauth2" && c.client_id && c.authorize_url && !c.has_token}>
                        <a class="obs-btn accent" href={props.oauthUrl(c.name)}>Connect OAuth</a>
                      </Show>
                      <Show when={c.has_refresh_token}>
                        <button type="button" class="obs-btn ghost" onClick={() => props.onRefresh(c.name)}>↻</button>
                      </Show>
                      <button type="button" class="obs-btn ghost" onClick={() => editExisting(c)}>Auth</button>
                      <Show
                        when={confirmDeleteName() === c.name}
                        fallback={
                          <button
                            type="button"
                            class="obs-btn ghost"
                            onClick={() => setConfirmDeleteName(c.name)}
                          >
                            Delete
                          </button>
                        }
                      >
                        <button
                          type="button"
                          class="obs-btn"
                          style={{ color: "var(--danger, #dc2626)", "border-color": "var(--danger, #dc2626)" }}
                          onClick={() => {
                            setConfirmDeleteName(null);
                            props.onDelete(c.name);
                          }}
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          class="obs-btn ghost"
                          onClick={() => setConfirmDeleteName(null)}
                        >
                          Cancel
                        </button>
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
  );
}
