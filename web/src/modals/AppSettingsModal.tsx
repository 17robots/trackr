import { For, Show, createSignal, onSettled } from "solid-js";
import { formatFileSize, type BackupInfo, type VaultConnection, type Workspace } from "../api";
import { setVaultAccess } from "../app/access";
import {
  blockedByMixedContent,
  loadServerTokens,
  otherServers,
  saveDesktopRemoteVault,
  saveServerToken,
  serverCall,
  ServerCallError,
  serverLabel,
  serverOrigin,
  type ServerMeta,
  type ServerUser,
} from "../servers";
import { THEMES, type ScaleId, type ThemeId } from "../workspacePrefs";
import { AddServerForm } from "./AddServerForm";

type SettingsServerState = "loading" | "ready" | "token" | "unreachable" | "blocked";

function setInput(setter: (v: string) => void) {
  return (e: InputEvent & { currentTarget: HTMLInputElement }) => setter(e.currentTarget.value);
}

interface SettingsServerRowProps {
  origin: string;
  label: string;
  autoPrompt?: boolean;
  onRemove: () => void;
  onTokenChanged: () => void;
  onLoggedOut?: () => void;
}

function SettingsServerRow(props: SettingsServerRowProps) {
  const [state, setState] = createSignal<SettingsServerState>("loading");
  const [meta, setMeta] = createSignal<ServerMeta | null>(null);
  let token = loadServerTokens()[props.origin] ?? "";
  const [hasToken, setHasToken] = createSignal(!!token);
  const setToken = (t: string) => {
    token = t;
    setHasToken(!!t);
    saveServerToken(props.origin, t);
    props.onTokenChanged();
  };
  const [signingIn, setSigningIn] = createSignal(false);
  const [registering, setRegistering] = createSignal(false);
  const [inviteCode, setInviteCode] = createSignal("");
  const [settingUp, setSettingUp] = createSignal(false);
  const [enteringToken, setEnteringToken] = createSignal(false);
  const [setupCode, setSetupCode] = createSignal("");
  const [accessToken, setAccessToken] = createSignal("");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  const user = (): ServerUser | null => meta()?.user ?? null;
  const vaultsMode = () => meta()?.mode === "vaults";
  const needsSetup = () => vaultsMode() && !!meta()?.setup_needed;
  const needsSignIn = () => vaultsMode() && !!meta()?.accounts && !user();
  const registrationMode = () => meta()?.registration ?? "closed";
  const canRegister = () => needsSignIn() && (registrationMode() === "open" || registrationMode() === "invite");
  const host = () => props.origin.replace(/^https?:\/\//, "");

  async function load(autoOpen = false) {
    setState("loading");
    if (blockedByMixedContent(window.location.protocol, props.origin)) {
      setState("blocked");
      return;
    }
    try {
      const next = await Promise.race([
        serverCall<ServerMeta>(props.origin, "GET", "/api/v1/meta", { token: token || undefined }),
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 4000)),
      ]);
      if (token && next.accounts && !next.user) setToken("");
      setMeta(next);
      setState("ready");
      if (autoOpen) {
        if (next.mode === "vaults" && next.setup_needed) setSettingUp(true);
        else if (next.mode === "vaults" && next.accounts && !next.user) setSigningIn(true);
      }
    } catch (err) {
      if (err instanceof ServerCallError && err.status === 401) {
        if (token) setToken("");
        setState("token");
        if (autoOpen) setEnteringToken(true);
        return;
      }
      setState("unreachable");
    }
  }

  onSettled(() => {
    void load(!!props.autoPrompt);
  });

  async function signIn(e: Event) {
    e.preventDefault();
    if (busy() || !username().trim() || !password()) return;
    setBusy(true);
    setError("");
    try {
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/auth/login", {
        body: { username: username().trim(), password: password() },
      });
      setToken(res.token);
      setPassword("");
      setSigningIn(false);
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function registerAccount(e: Event) {
    e.preventDefault();
    const needsCode = registrationMode() === "invite";
    if (busy() || !username().trim() || !password() || (needsCode && !inviteCode().trim())) return;
    setBusy(true);
    setError("");
    try {
      const body: Record<string, string> = { username: username().trim(), password: password() };
      if (inviteCode().trim()) body.invite = inviteCode().trim();
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/auth/register", { body });
      setToken(res.token);
      setPassword("");
      setInviteCode("");
      setRegistering(false);
      setSigningIn(false);
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function setupAdmin(e: Event) {
    e.preventDefault();
    if (busy() || !setupCode().trim() || !username().trim() || !password()) return;
    setBusy(true);
    setError("");
    try {
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/setup", {
        body: { code: setupCode().trim(), username: username().trim(), password: password() },
      });
      if (res.token) setToken(res.token);
      setSetupCode("");
      setPassword("");
      setSettingUp(false);
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function submitAccessToken(e: Event) {
    e.preventDefault();
    const tok = accessToken().trim();
    if (busy() || !tok) return;
    setBusy(true);
    setError("");
    try {
      await serverCall<ServerMeta>(props.origin, "GET", "/api/v1/meta", { token: tok });
      setToken(tok);
      setAccessToken("");
      setEnteringToken(false);
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function signOut() {
    setBusy(true);
    setError("");
    if (token) {
      await serverCall(props.origin, "POST", "/api/v1/auth/logout", { token }).catch(() => undefined);
    }
    setToken("");
    props.onLoggedOut?.();
    await load(false);
    setBusy(false);
  }

  const statusText = () => {
    const u = user();
    if (u) {
      const count = meta()?.vaults?.length ?? 0;
      return count > 0 ? `signed in as ${u.username} · ${count} ${count === 1 ? "vault" : "vaults"}` : `signed in as ${u.username}`;
    }
    if (state() === "loading") return hasToken() ? "signed in · checking…" : "checking…";
    if (state() === "unreachable") return "can't reach server";
    if (state() === "blocked") return "blocked (http from https)";
    if (state() === "token") return "token required";
    if (needsSetup()) return "setup needed";
    if (needsSignIn()) return "not signed in";
    if (hasToken()) return "signed in";
    return "connected";
  };

  return (
    <div class="settings-server-item">
      <div class="vault-server-row settings-server-row" data-server={props.origin}>
        <span class={state() === "ready" && !needsSignIn() && !needsSetup() ? "status-dot online" : "status-dot"} />
        <span class="tree-label">{props.label}</span>
        <span class="muted settings-server-origin">
          {host()} · {statusText()}
        </span>
        <Show when={user() || (hasToken() && state() === "ready")}>
          <button
            type="button"
            class="btn compact settings-sign-out"
            disabled={busy()}
            onClick={() => void signOut()}
          >
            Log out
          </button>
        </Show>
        <Show when={needsSetup()}>
          <button
            type="button"
            class="btn compact primary settings-setup-btn"
            onClick={() => {
              setError("");
              setSettingUp(!settingUp());
            }}
          >
            {settingUp() ? "Cancel" : "Set up…"}
          </button>
        </Show>
        <Show when={needsSignIn()}>
          <button
            type="button"
            class="btn compact primary settings-sign-in"
            onClick={() => {
              setError("");
              setRegistering(false);
              setSigningIn(!signingIn());
            }}
          >
            {signingIn() ? "Cancel" : "Sign in…"}
          </button>
        </Show>
        <Show when={canRegister()}>
          <button
            type="button"
            class="btn compact settings-register-btn"
            onClick={() => {
              setError("");
              setSigningIn(false);
              setRegistering(!registering());
            }}
          >
            {registering() ? "Cancel" : "Register"}
          </button>
        </Show>
        <Show when={state() === "token"}>
          <button
            type="button"
            class="btn compact primary settings-token-btn"
            onClick={() => {
              setError("");
              setEnteringToken(!enteringToken());
            }}
          >
            {enteringToken() ? "Cancel" : "Enter token…"}
          </button>
        </Show>
        <Show when={state() === "unreachable"}>
          <button type="button" class="btn compact" onClick={() => void load(false)}>
            Retry
          </button>
        </Show>
        <button
          type="button"
          class="icon-btn danger-hover settings-remove-server"
          title={`Remove ${props.label} (and sign out there)`}
          onClick={() => props.onRemove()}
        >
          ×
        </button>
      </div>

      <Show when={settingUp() && needsSetup()}>
        <form class="vault-inline-form settings-setup-form" onSubmit={setupAdmin}>
          <input class="input compact settings-setup-code" placeholder="Setup code" value={setupCode()} onInput={setInput(setSetupCode)} autofocus />
          <input class="input compact settings-setup-user" placeholder="Admin username" autocomplete="username" value={username()} onInput={setInput(setUsername)} />
          <input class="input compact settings-setup-password" type="password" placeholder="Password (8+ chars)" autocomplete="new-password" value={password()} onInput={setInput(setPassword)} />
          <button type="submit" class="btn compact primary" disabled={busy() || !setupCode().trim() || !username().trim() || !password()}>
            {busy() ? "Setting up…" : "Create admin"}
          </button>
        </form>
      </Show>

      <Show when={signingIn() && needsSignIn()}>
        <form class="vault-inline-form settings-sign-in-form" onSubmit={signIn}>
          <input class="input compact settings-sign-in-user" placeholder="Username" autocomplete="username" value={username()} onInput={setInput(setUsername)} autofocus />
          <input class="input compact settings-sign-in-password" type="password" placeholder="Password" autocomplete="current-password" value={password()} onInput={setInput(setPassword)} />
          <button type="submit" class="btn compact primary" disabled={busy() || !username().trim() || !password()}>
            {busy() ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </Show>

      <Show when={registering() && canRegister()}>
        <form class="vault-inline-form settings-register-form" onSubmit={registerAccount}>
          <Show when={registrationMode() === "invite"}>
            <input class="input compact settings-register-invite" placeholder="Invite code" value={inviteCode()} onInput={setInput(setInviteCode)} autofocus />
          </Show>
          <input
            class="input compact settings-register-user"
            placeholder="Username"
            autocomplete="username"
            value={username()}
            onInput={setInput(setUsername)}
            autofocus={registrationMode() === "open"}
          />
          <input class="input compact settings-register-password" type="password" placeholder="Password (8+ chars)" autocomplete="new-password" value={password()} onInput={setInput(setPassword)} />
          <button
            type="submit"
            class="btn compact primary"
            disabled={busy() || !username().trim() || !password() || (registrationMode() === "invite" && !inviteCode().trim())}
          >
            {busy() ? "Creating…" : "Create account"}
          </button>
        </form>
      </Show>

      <Show when={enteringToken() && state() === "token"}>
        <form class="vault-inline-form settings-token-form" onSubmit={submitAccessToken}>
          <input class="input compact settings-token-input" type="password" placeholder="Access token (trk_…)" value={accessToken()} onInput={setInput(setAccessToken)} autofocus />
          <button type="submit" class="btn compact primary" disabled={busy() || !accessToken().trim()}>
            {busy() ? "Checking…" : "Connect"}
          </button>
        </form>
      </Show>

      <Show when={error()}>
        <div class="vault-server-note login-error">{error()}</div>
      </Show>
    </div>
  );
}

export interface AppSettingsModalProps {
  initialSection?: "general" | "vaults";
  theme: ThemeId;
  scale: ScaleId;
  vimMode: boolean;
  vaults: VaultConnection[];
  activeUrl: string;
  connected: boolean;
  workspace: Workspace | null;
  serverWorkspaces: Workspace[];
  onClose: () => void;
  onSelectTheme: (id: ThemeId) => void;
  onSelectScale: (scale: ScaleId) => void;
  onSetVimMode: (enabled: boolean) => void;
  onConnectTo: (url: string, workspaceId?: number) => void;
  /** The same server list the vault switcher uses (servers.ts). */
  onAddServer: (label: string, url: string) => void;
  onRemoveServer: (origin: string) => void;
  onCreateWorkspace: (name: string) => Promise<void> | void;
  onRenameWorkspace: (ws: Workspace, name: string) => Promise<void> | void;
  onDeleteWorkspace: (ws: Workspace) => Promise<void> | void;
  onExportBlueprint: () => void;
  onExportMarkdownVault?: () => void;
  onListBackups?: () => Promise<{ directory: string; backups: BackupInfo[] }>;
  onCreateBackup?: () => Promise<BackupInfo | null>;
  onOpenImport?: (source?: "obsidian" | "notion") => void;
  onOpenShortcuts: () => void;
}

export function AppSettingsModal(props: AppSettingsModalProps) {
  const [addingServer, setAddingServer] = createSignal(false);
  const [justAddedOrigin, setJustAddedOrigin] = createSignal("");
  const [editingWsId, setEditingWsId] = createSignal<number | null>(null);
  const [editingWsName, setEditingWsName] = createSignal("");
  const [confirmDeleteWsId, setConfirmDeleteWsId] = createSignal<number | null>(null);
  const [newWorkspaceName, setNewWorkspaceName] = createSignal("");
  const [highlightVaults, setHighlightVaults] = createSignal(props.initialSection === "vaults");
  const [backups, setBackups] = createSignal<BackupInfo[]>([]);
  const [backupDir, setBackupDir] = createSignal("");
  const [backingUp, setBackingUp] = createSignal(false);
  let vaultsSectionEl: HTMLDivElement | undefined;
  const [, setTokenTick] = createSignal(0);
  const [currentUser, setCurrentUser] = createSignal<ServerUser | null>(null);
  const currentOrigin = () =>
    (typeof window !== "undefined" ? serverOrigin(window.location.origin) : "") || serverOrigin(props.activeUrl);
  const others = () => otherServers(props.vaults, currentOrigin());

  async function loadCurrentServerUser() {
    const origin = currentOrigin();
    if (!origin) return;
    try {
      const meta = await serverCall<ServerMeta>(origin, "GET", "/api/v1/meta");
      setCurrentUser(meta.user ?? null);
    } catch {
      // ignore
    }
  }

  async function logOutCurrentServer() {
    await fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.reload();
  }

  async function refreshBackups() {
    if (!props.connected || !props.onListBackups) return;
    try {
      const res = await props.onListBackups();
      setBackupDir(res.directory || "");
      setBackups(res.backups ?? []);
    } catch {
      // older server without /api/v1/backups
    }
  }

  onSettled(() => {
    void refreshBackups();
    void loadCurrentServerUser();
    if (props.initialSection !== "vaults") return;
    requestAnimationFrame(() => {
      vaultsSectionEl?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    const timer = window.setTimeout(() => setHighlightVaults(false), 1600);
    return () => window.clearTimeout(timer);
  });

  return (
    <div class="modal-backdrop" onClick={() => props.onClose()}>
      <div
        class="modal"
        style="max-width: 520px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div>
            <h3>Trackr Settings</h3>
            <div class="muted" style="margin-top: 2px; font-size: 12px">
              Appearance, editor, servers &amp; backups (Ctrl+Shift+,)
            </div>
          </div>
          <button
            type="button"
            class="icon-btn"
            onClick={() => props.onClose()}
          >
            ×
          </button>
        </div>

        <div class="field">
          <label><span>Theme</span></label>
          <div class="theme-grid">
            <For each={THEMES}>
              {(t) => (
                <button
                  type="button"
                  class={props.theme === t.id ? "theme-swatch active" : "theme-swatch"}
                  onClick={() => props.onSelectTheme(t.id)}
                >
                  <span
                    class="theme-dot"
                    style={{
                      background: `linear-gradient(135deg, ${t.bg} 50%, ${t.accent} 50%)`,
                    }}
                  />
                  <span>{t.label}</span>
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="field">
          <label><span>Interface Size</span></label>
          <div class="segmented" style="width: 100%; justify-content: space-between">
            <button
              type="button"
              style="flex: 1"
              class={props.scale === "compact" ? "active" : ""}
              onClick={() => props.onSelectScale("compact")}
            >
              Compact
            </button>
            <button
              type="button"
              style="flex: 1"
              class={props.scale === "comfortable" ? "active" : ""}
              onClick={() => props.onSelectScale("comfortable")}
            >
              Normal
            </button>
            <button
              type="button"
              style="flex: 1"
              class={props.scale === "spacious" ? "active" : ""}
              onClick={() => props.onSelectScale("spacious")}
            >
              Large
            </button>
          </div>
        </div>

        <div class="field">
          <label>
            <span>Editor Keybindings</span>
            <span class="muted">{props.vimMode ? "Vim active globally" : "Standard"}</span>
          </label>
          <div class="segmented" style="width: 100%; justify-content: space-between">
            <button
              type="button"
              style="flex: 1"
              class={!props.vimMode ? "active" : ""}
              onClick={() => props.onSetVimMode(false)}
            >
              Standard
            </button>
            <button
              type="button"
              style="flex: 1"
              class={props.vimMode ? "active" : ""}
              onClick={() => props.onSetVimMode(true)}
            >
              ⌨ Vim Mode
            </button>
          </div>
          <div class="muted" style="font-size: 11.5px; margin-top: 4px">
            Applies universally across all pages and inline editors (<code>:w</code> saves).
          </div>
        </div>

        <div
          ref={(el) => {
            vaultsSectionEl = el;
          }}
          class={highlightVaults() ? "field settings-section-highlight" : "field"}
        >
          <label>
            <span>Servers</span>
            <span class="muted">{1 + others().length} in the vault menu</span>
          </label>
          <div class="settings-server-list">
            <Show when={currentOrigin()}>
              {(origin) => (
                <div class="vault-server-row settings-server-row" data-server={origin()}>
                  <span class={props.connected ? "status-dot online" : "status-dot"} />
                  <span class="tree-label">{serverLabel(origin())}</span>
                  <span class="muted settings-server-origin">
                    {origin().replace(/^https?:\/\//, "")}
                    {currentUser() ? ` · signed in as ${currentUser()!.username}` : " · this page's server"}
                  </span>
                  <Show when={currentUser()}>
                    <button
                      type="button"
                      class="btn compact settings-sign-out"
                      onClick={() => void logOutCurrentServer()}
                    >
                      Log out
                    </button>
                  </Show>
                </div>
              )}
            </Show>
            <For each={others()}>
              {(srv) => (
                <SettingsServerRow
                  origin={srv.origin}
                  label={srv.label}
                  autoPrompt={justAddedOrigin() === srv.origin}
                  onRemove={() => {
                    if (justAddedOrigin() === srv.origin) setJustAddedOrigin("");
                    if (serverOrigin(props.activeUrl) === srv.origin && currentOrigin()) {
                      saveDesktopRemoteVault("");
                      setVaultAccess("");
                      window.history.replaceState(null, "", "/");
                      props.onConnectTo(currentOrigin());
                    }
                    props.onRemoveServer(srv.origin);
                    setTokenTick((n) => n + 1);
                  }}
                  onLoggedOut={() => {
                    if (serverOrigin(props.activeUrl) === srv.origin && currentOrigin()) {
                      saveDesktopRemoteVault("");
                      setVaultAccess("");
                      window.history.replaceState(null, "", "/");
                      props.onConnectTo(currentOrigin());
                    }
                  }}
                  onTokenChanged={() => setTokenTick((n) => n + 1)}
                />
              )}
            </For>
          </div>
          <Show
            when={addingServer()}
            fallback={
              <button type="button" class="btn compact settings-add-server" style="margin-top: 6px" onClick={() => setAddingServer(true)}>
                + Add server
              </button>
            }
          >
            <AddServerForm
              known={[currentOrigin(), ...others().map((o) => o.origin)]}
              onAdd={(label, origin) => {
                setJustAddedOrigin(origin);
                props.onAddServer(label, origin);
              }}
              onDone={() => setAddingServer(false)}
            />
          </Show>
          <div class="muted" style="font-size: 12px; margin-top: 6px">
            Open or keep offline copies of a server's vaults from the vault menu at the bottom of the sidebar.
          </div>
        </div>

        <Show when={props.connected}>
          <div class="field">
            <label>
              <span>Workspaces in this vault</span>
              <span class="muted">{props.serverWorkspaces.length} total</span>
            </label>
            <div style="display: flex; flex-direction: column; gap: 4px">
              <For each={props.serverWorkspaces}>
                {(w) => {
                  const isCur = () => props.workspace?.id === w.id;
                  const isEditing = () => editingWsId() === w.id;
                  const isConfirmingDel = () => confirmDeleteWsId() === w.id;
                  return (
                    <div class="vault-server-row">
                      <Show
                        when={!isEditing()}
                        fallback={
                          <form
                            style="display: flex; gap: 6px; flex: 1"
                            onSubmit={(e) => {
                              e.preventDefault();
                              setEditingWsId(null);
                              void props.onRenameWorkspace(w, editingWsName());
                            }}
                          >
                            <input
                              class="input compact"
                              style="flex: 1"
                              autofocus
                              value={editingWsName()}
                              onInput={(e) => setEditingWsName(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setEditingWsId(null);
                                }
                              }}
                            />
                            <button type="submit" class="btn compact primary">
                              Save
                            </button>
                          </form>
                        }
                      >
                        <button
                          type="button"
                          class={isCur() ? "tree-item active" : "tree-item"}
                          style="flex: 1; min-width: 0"
                          onClick={() => {
                            if (!isCur()) {
                              props.onClose();
                              props.onConnectTo(props.activeUrl, w.id);
                            }
                          }}
                        >
                          <span
                            class={isCur() ? "status-dot online" : "status-dot"}
                          />
                          <span class="tree-label">{w.name}</span>
                          <span class="muted" style="font-size: 11.5px; margin-left: auto">
                            {w.slug}
                          </span>
                        </button>
                        <button
                          type="button"
                          class="icon-btn edit-only"
                          title={`Rename ${w.name}`}
                          onClick={() => {
                            setConfirmDeleteWsId(null);
                            setEditingWsId(w.id);
                            setEditingWsName(w.name);
                          }}
                        >
                          ✎
                        </button>
                        <Show when={props.serverWorkspaces.length > 1}>
                          <Show
                            when={isConfirmingDel()}
                            fallback={
                              <button
                                type="button"
                                class="icon-btn danger-hover edit-only"
                                title={`Delete ${w.name}`}
                                onClick={() => setConfirmDeleteWsId(w.id)}
                              >
                                ×
                              </button>
                            }
                          >
                            <button
                              type="button"
                              class="btn compact danger"
                              onClick={() => {
                                setConfirmDeleteWsId(null);
                                void props.onDeleteWorkspace(w);
                              }}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => setConfirmDeleteWsId(null)}
                            >
                              Keep
                            </button>
                          </Show>
                        </Show>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
            <form
              class="row edit-only"
              style="gap: 6px; margin-top: 6px"
              onSubmit={(e) => {
                e.preventDefault();
                const name = newWorkspaceName();
                setNewWorkspaceName("");
                void props.onCreateWorkspace(name);
              }}
            >
              <input
                class="input compact"
                style="flex: 1"
                placeholder="New workspace name (e.g. Work, Personal)..."
                value={newWorkspaceName()}
                onInput={(e) => setNewWorkspaceName(e.currentTarget.value)}
              />
              <button
                type="submit"
                class="btn compact primary"
                disabled={!newWorkspaceName().trim()}
              >
                + Create Workspace
              </button>
            </form>
          </div>
        </Show>


        <Show when={props.connected && (props.onCreateBackup || props.onExportMarkdownVault)}>
          <div class="field" style="margin-top: 10px">
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <span>Backups &amp; Portable Export</span>
              <span class="muted" style="font-size: 11px; font-weight: 400">
                Auto-snapshots daily (keeps 7)
              </span>
            </label>
            <div class="row" style="gap: 6px; flex-wrap: wrap">
              <Show when={props.onCreateBackup}>
                <button
                  type="button"
                  class="btn compact"
                  disabled={backingUp()}
                  onClick={() => {
                    void (async () => {
                      setBackingUp(true);
                      try {
                        await props.onCreateBackup?.();
                        await refreshBackups();
                      } finally {
                        setBackingUp(false);
                      }
                    })();
                  }}
                >
                  {backingUp() ? "Snapshotting…" : "◎ Create DB Snapshot"}
                </button>
              </Show>
              <Show when={props.onExportMarkdownVault}>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => props.onExportMarkdownVault?.()}
                >
                  ⤓ Export Markdown Vault (.zip)
                </button>
              </Show>
            </div>
            <Show when={backups().length > 0}>
              <div
                class="muted"
                style="font-size: 11px; margin-top: 6px; display: flex; flex-direction: column; gap: 3px"
              >
                <Show when={backupDir()}>
                  <div style="opacity: 0.72; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                    Folder: {backupDir()}
                  </div>
                </Show>
                <For each={backups().slice(0, 4)}>
                  {(b) => (
                    <div style="display: flex; justify-content: space-between; gap: 8px; padding: 3px 6px; border-radius: 5px; background: var(--subtle-bg)">
                      <span style="font-family: var(--mono); font-size: 11px; overflow: hidden; text-overflow: ellipsis">
                        {b.filename}
                      </span>
                      <span style="flex-shrink: 0">{formatFileSize(b.size_bytes)}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>

        <div class="modal-footer" style="justify-content: space-between">
          <div class="row" style="gap: 6px">
            <Show when={props.onOpenImport}>
              <button
                type="button"
                class="btn"
                onClick={() => {
                  props.onClose();
                  props.onOpenImport?.("obsidian");
                }}
              >
                Import Obsidian / Notion…
              </button>
            </Show>
            <button
              type="button"
              class="btn"
              onClick={() => {
                props.onClose();
                props.onExportBlueprint();
              }}
            >
              Export workspace.dcf
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => {
                props.onClose();
                props.onOpenShortcuts();
              }}
            >
              Shortcuts (?)
            </button>
          </div>
          <button
            type="button"
            class="btn primary"
            onClick={() => props.onClose()}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
