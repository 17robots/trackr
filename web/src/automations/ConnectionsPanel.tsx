import { createSignal, For, Show } from "solid-js";
import type { ConnectionAuthKind, ConnectionInfo, ConnectionProvider, UpsertConnectionInput } from "../api";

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
    scopes: "offline_access User.Read Mail.Read Calendars.ReadWrite",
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
  onSave: (name: string, input: UpsertConnectionInput) => Promise<boolean>;
  onDelete: (name: string) => void;
  onRefresh: (name: string) => void;
  oauthUrl: (name: string) => string;
}

export function ConnectionsPanel(props: ConnectionsPanelProps) {
  const [formOpen, setFormOpen] = createSignal(false);
  const [name, setName] = createSignal("Outlook");
  const [provider, setProvider] = createSignal<ConnectionProvider>("outlook");
  const [authKind, setAuthKind] = createSignal<ConnectionAuthKind>("oauth2");
  const [clientId, setClientId] = createSignal("");
  const [clientSecret, setClientSecret] = createSignal("");
  const [authorizeUrl, setAuthorizeUrl] = createSignal(PROVIDER_PRESETS[0].authorize_url);
  const [tokenUrl, setTokenUrl] = createSignal(PROVIDER_PRESETS[0].token_url);
  const [scopes, setScopes] = createSignal(PROVIDER_PRESETS[0].scopes);
  const [accessToken, setAccessToken] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");

  function applyPreset(id: ConnectionProvider) {
    const p = PROVIDER_PRESETS.find((x) => x.id === id) ?? PROVIDER_PRESETS[0];
    setProvider(p.id);
    if (!name().trim() || PROVIDER_PRESETS.some((x) => x.defaultName === name().trim())) {
      setName(p.defaultName);
    }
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
    if (authKind() === "bearer" && !accessToken().trim() && !props.connections.some((c) => c.name === n && c.has_token)) {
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
      setClientSecret("");
      setAccessToken("");
      setFormOpen(false);
    }
  }

  const callbackUrl = () =>
    typeof window !== "undefined" ? `${window.location.origin}/api/v1/connections/oauth/callback` : "/api/v1/connections/oauth/callback";

  return (
    <div class="auto-secrets">
      <div class="row" style="justify-content: space-between; align-items: flex-start; gap: 10px">
        <div class="muted" style="font-size: 13px; line-height: 1.45">
          Managed connections stay on your home server and auto-refresh OAuth2 tokens so automations can sync Outlook, Google, GitHub, or custom APIs without exposing tokens to client devices.
        </div>
        <button
          type="button"
          class="btn primary compact"
          style="flex-shrink: 0"
          onClick={() => {
            if (!formOpen()) applyPreset("outlook");
            setFormOpen(!formOpen());
          }}
        >
          {formOpen() ? "Close" : "+ Add connection"}
        </button>
      </div>

      <Show when={formOpen()}>
        <form class="auto-secret-form" style="flex-direction: column; align-items: stretch; gap: 10px" onSubmit={(e) => void submit(e)}>
          <div class="field-grid">
            <div class="field">
              <label><span>Provider</span></label>
              <select
                class="input compact"
                value={provider()}
                onChange={(e) => applyPreset(e.currentTarget.value as ConnectionProvider)}
              >
                <For each={PROVIDER_PRESETS}>
                  {(p) => <option value={p.id}>{p.label}</option>}
                </For>
              </select>
            </div>
            <div class="field">
              <label><span>Connection name</span></label>
              <input
                class="input compact"
                value={name()}
                placeholder="Outlook"
                onInput={(e) => setName(e.currentTarget.value)}
              />
            </div>
            <div class="field">
              <label><span>Auth type</span></label>
              <select
                class="input compact"
                value={authKind()}
                onChange={(e) => setAuthKind(e.currentTarget.value as ConnectionAuthKind)}
              >
                <option value="oauth2">OAuth2 (auto-refresh)</option>
                <option value="bearer">Personal Access Token / Bearer</option>
              </select>
            </div>
          </div>

          <Show
            when={authKind() === "oauth2"}
            fallback={
              <div class="field">
                <label><span>Bearer / API Token</span></label>
                <input
                  type="password"
                  class="input compact"
                  value={accessToken()}
                  placeholder="Paste token (kept server-side only)"
                  onInput={(e) => setAccessToken(e.currentTarget.value)}
                />
              </div>
            }
          >
            <div class="field-grid">
              <div class="field">
                <label><span>Client ID</span></label>
                <input
                  class="input compact"
                  value={clientId()}
                  placeholder="App registration client ID"
                  onInput={(e) => setClientId(e.currentTarget.value)}
                />
              </div>
              <div class="field">
                <label><span>Client Secret</span><span class="muted">optional for PKCE</span></label>
                <input
                  type="password"
                  class="input compact"
                  value={clientSecret()}
                  placeholder="Leave blank to keep existing"
                  onInput={(e) => setClientSecret(e.currentTarget.value)}
                />
              </div>
            </div>
            <div class="field-grid">
              <div class="field">
                <label><span>Authorize URL</span></label>
                <input
                  class="input compact mono"
                  value={authorizeUrl()}
                  onInput={(e) => setAuthorizeUrl(e.currentTarget.value)}
                />
              </div>
              <div class="field">
                <label><span>Token URL</span></label>
                <input
                  class="input compact mono"
                  value={tokenUrl()}
                  onInput={(e) => setTokenUrl(e.currentTarget.value)}
                />
              </div>
            </div>
            <div class="field">
              <label><span>Scopes</span></label>
              <input
                class="input compact mono"
                value={scopes()}
                onInput={(e) => setScopes(e.currentTarget.value)}
              />
            </div>
            <div class="muted" style="font-size: 11.5px">
              Register this redirect URI in your OAuth app (Microsoft Entra / Google Cloud / GitHub):{" "}
              <code>{callbackUrl()}</code>
            </div>
          </Show>

          <Show when={error()}>
            <div class="error-banner">{error()}</div>
          </Show>
          <div class="row" style="justify-content: flex-end; gap: 6px">
            <button type="button" class="btn compact" onClick={() => setFormOpen(false)}>
              Cancel
            </button>
            <button type="submit" class="btn primary compact" disabled={saving()}>
              {saving() ? "Saving…" : "Save connection"}
            </button>
          </div>
        </form>
      </Show>

      <Show
        when={props.connections.length > 0}
        fallback={
          <div class="empty-state muted">
            No connections yet — add Outlook, Google, GitHub, or Slack above to unlock delta-sync triggers and two-way API actions.
          </div>
        }
      >
        <div class="auto-list">
          <For each={props.connections}>
            {(c) => (
              <div class="auto-row">
                <div class="auto-row-main">
                  <span class="auto-row-icon">⇄</span>
                  <div class="auto-row-text">
                    <div class="auto-row-title">
                      <strong>{c.name}</strong>
                      <span class="subtle-tag">{c.provider}</span>
                      <span
                        class={
                          c.status === "connected"
                            ? "npill npill-green"
                            : c.status === "error"
                              ? "npill npill-red"
                              : "npill npill-gray"
                        }
                      >
                        {c.status}
                      </span>
                      <Show when={c.account_label}>
                        <span class="muted" style="font-size: 12px">{c.account_label}</span>
                      </Show>
                    </div>
                    <Show when={c.last_error}>
                      <div class="auto-row-last error">{c.last_error}</div>
                    </Show>
                  </div>
                  <div class="row" style="gap: 6px; flex-shrink: 0">
                    <Show when={c.auth_kind === "oauth2" && c.client_id && c.authorize_url}>
                      <a
                        class="btn primary compact"
                        href={props.oauthUrl(c.name)}
                      >
                        {c.has_token ? "Reconnect" : "Connect OAuth"}
                      </a>
                    </Show>
                    <Show when={c.has_refresh_token}>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => props.onRefresh(c.name)}
                      >
                        Refresh
                      </button>
                    </Show>
                    <button type="button" class="btn compact" onClick={() => editExisting(c)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      class="btn compact danger-outline-btn"
                      onClick={() => props.onDelete(c.name)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
