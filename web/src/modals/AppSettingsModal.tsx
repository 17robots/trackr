import { For, Show, createEffect, createSignal, onSettled } from "solid-js";
import {
  formatFileSize,
  parseFlatDcf,
  type BackupInfo,
  type RelayConnectInput,
  type RelayDeviceInfo,
  type RelaySyncStatus,
  type RelayVaultOption,
  type VaultConnection,
  type Workspace,
} from "../api";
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
import { loadRemindersEnabled, saveRemindersEnabled } from "../app/reminders";
import {
  checkLatestGithubRelease,
  currentClientVersion,
  reloadFreshApp,
  type GithubReleaseCheck,
} from "../app/versionWatcher";
import { AddServerForm } from "./AddServerForm";
import { ServerAuthForms, type InlineAuthMode } from "./ServerAuthForms";

type SettingsServerState = "loading" | "ready" | "token" | "unreachable" | "blocked";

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
  const [authMode, setAuthMode] = createSignal<InlineAuthMode>("none");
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
        if (next.mode === "vaults" && next.setup_needed) setAuthMode("setup");
        else if (next.mode === "vaults" && next.accounts && !next.user) setAuthMode("sign-in");
      }
    } catch (err) {
      if (err instanceof ServerCallError && err.status === 401) {
        if (token) setToken("");
        setState("token");
        if (autoOpen) setAuthMode("token");
        return;
      }
      setState("unreachable");
    }
  }

  onSettled(() => {
    void load(!!props.autoPrompt);
  });

  const activeAuthMode = (): InlineAuthMode => {
    const m = authMode();
    if (m === "setup" && needsSetup()) return "setup";
    if (m === "sign-in" && needsSignIn()) return "sign-in";
    if (m === "register" && canRegister()) return "register";
    if (m === "token" && state() === "token") return "token";
    return "none";
  };

  async function onAuthenticated(nextToken: string) {
    if (nextToken) setToken(nextToken);
    setAuthMode("none");
    await load(false);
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
              setAuthMode(activeAuthMode() === "setup" ? "none" : "setup");
            }}
          >
            {activeAuthMode() === "setup" ? "Cancel" : "Set up…"}
          </button>
        </Show>
        <Show when={needsSignIn()}>
          <button
            type="button"
            class="btn compact primary settings-sign-in"
            onClick={() => {
              setError("");
              setAuthMode(activeAuthMode() === "sign-in" ? "none" : "sign-in");
            }}
          >
            {activeAuthMode() === "sign-in" ? "Cancel" : "Sign in…"}
          </button>
        </Show>
        <Show when={canRegister()}>
          <button
            type="button"
            class="btn compact settings-register-btn"
            onClick={() => {
              setError("");
              setAuthMode(activeAuthMode() === "register" ? "none" : "register");
            }}
          >
            {activeAuthMode() === "register" ? "Cancel" : "Register"}
          </button>
        </Show>
        <Show when={state() === "token"}>
          <button
            type="button"
            class="btn compact primary settings-token-btn"
            onClick={() => {
              setError("");
              setAuthMode(activeAuthMode() === "token" ? "none" : "token");
            }}
          >
            {activeAuthMode() === "token" ? "Cancel" : "Enter token…"}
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

      <ServerAuthForms
        origin={props.origin}
        prefix="settings"
        mode={activeAuthMode()}
        registrationMode={registrationMode()}
        onAuthenticated={onAuthenticated}
        onError={setError}
      />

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
  onSetMirrorDir?: (dir: string) => void;
  onConnectTo: (url: string, workspaceId?: number) => void;
  /** The same server list the vault switcher uses (servers.ts). */
  onAddServer: (label: string, url: string) => void;
  onRemoveServer: (origin: string) => void;
  onOpenAdminPortal?: (origin: string, isAdmin: boolean) => void;
  onCreateWorkspace: (name: string) => Promise<void> | void;
  onRenameWorkspace: (ws: Workspace, name: string) => Promise<void> | void;
  onDeleteWorkspace: (ws: Workspace) => Promise<void> | void;
  onExportBlueprint: () => void;
  onExportMarkdownVault?: () => void;
  onListBackups?: () => Promise<{ directory: string; backups: BackupInfo[] }>;
  onGetRelayStatus?: () => Promise<RelaySyncStatus>;
  onConnectRelay?: (input: RelayConnectInput) => Promise<RelaySyncStatus>;
  onSyncRelayNow?: () => Promise<RelaySyncStatus>;
  onDisconnectRelay?: () => Promise<RelaySyncStatus>;
  onListRelayVaults?: (input: {
    relay_url: string;
    email: string;
    password: string;
    passphrase?: string;
  }) => Promise<RelayVaultOption[]>;
  onListRelayDevices?: () => Promise<RelayDeviceInfo[]>;
  onRevokeRelayDevice?: (deviceId: number) => Promise<void>;
  onCompactRelay?: () => Promise<{ through_seq: number; pruned: number }>;
  onOpenDirectRelay?: (input: RelayConnectInput) => Promise<void>;
  onCreateBackup?: () => Promise<BackupInfo | null>;
  onDownloadBackup?: (filename: string) => Promise<void>;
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
  const [downloadingBackup, setDownloadingBackup] = createSignal<string | null>(null);
  const [checkingRelease, setCheckingRelease] = createSignal(false);
  const [releaseInfo, setReleaseInfo] = createSignal<GithubReleaseCheck | "error" | null>(null);
  const [clipCopied, setClipCopied] = createSignal<"" | "bookmarklet" | "cli" | "ios" | "mise" | "relay_uid">("");
  const [relayStatus, setRelayStatus] = createSignal<RelaySyncStatus | null>(null);
  const [relayFormOpen, setRelayFormOpen] = createSignal(false);
  const [relayMode, setRelayMode] = createSignal<"create" | "join">("create");
  const [relayUrl, setRelayUrl] = createSignal("http://127.0.0.1:7332");
  const [relayEmail, setRelayEmail] = createSignal("");
  const [relayPassword, setRelayPassword] = createSignal("");
  const [relayPassphrase, setRelayPassphrase] = createSignal("");
  const [relayVaultUid, setRelayVaultUid] = createSignal("");
  const [relayDeviceName, setRelayDeviceName] = createSignal("");
  const [relayVaultList, setRelayVaultList] = createSignal<RelayVaultOption[]>([]);
  const [relayDevices, setRelayDevices] = createSignal<RelayDeviceInfo[]>([]);
  const [relayDevicesOpen, setRelayDevicesOpen] = createSignal(false);
  const [relayRegister, setRelayRegister] = createSignal(false);
  const [relayBusy, setRelayBusy] = createSignal(false);
  const [relayError, setRelayError] = createSignal("");
  const activeMirrorDir = () => (parseFlatDcf(props.workspace?.settings_dcf || "").mirror_dir ?? "").trim();
  const [mirrorDraft, setMirrorDraft] = createSignal(activeMirrorDir());
  createEffect(
    () => activeMirrorDir(),
    (saved) => {
      setMirrorDraft(saved);
    },
  );
  let vaultsSectionEl: HTMLDivElement | undefined;
  const [, setTokenTick] = createSignal(0);
  const [currentUser, setCurrentUser] = createSignal<ServerUser | null>(null);
  const currentOrigin = () =>
    (typeof window !== "undefined" ? serverOrigin(window.location.origin) : "") || serverOrigin(props.activeUrl);
  const others = () => otherServers(props.vaults, currentOrigin());

  const clipBaseUrl = () => {
    const raw = (props.activeUrl || "").trim().replace(/\/+$/, "");
    if (/^https?:\/\//i.test(raw)) return raw;
    if (typeof window !== "undefined") {
      return `${window.location.origin}${window.location.pathname.replace(/\/+$/, "")}`;
    }
    return "http://127.0.0.1:7331";
  };
  const clipBookmarkletHref = () => {
    const base = JSON.stringify(`${clipBaseUrl()}/#capture?`);
    return `javascript:(()=>{const u=new URLSearchParams({title:document.title,url:location.href,body:String(getSelection()||"").trim()});window.open(${base}+u.toString(),"_blank");})();`;
  };
  const clipCliSnippet = () => {
    const base = clipBaseUrl();
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(base);
    return isLocal
      ? `trackr capture "Quick note" --url "https://example.com"`
      : `trackr capture "Quick note" --server ${base} --token YOUR_API_KEY`;
  };
  const clipIosShortcutUrl = () =>
    `${clipBaseUrl()}/#capture?title=REPLACE_WITH_SHORTCUT_INPUT`;
  function copyClipText(kind: "bookmarklet" | "cli" | "ios" | "mise" | "relay_uid", text: string) {
    navigator.clipboard?.writeText(text).then(() => {
      setClipCopied(kind);
      window.setTimeout(() => setClipCopied((cur) => (cur === kind ? "" : cur)), 1800);
    }).catch(() => undefined);
  }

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

  async function refreshRelayStatus() {
    if (!props.connected || !props.onGetRelayStatus) return;
    try {
      const st = await props.onGetRelayStatus();
      setRelayStatus(st);
      if (st.relay_url) setRelayUrl(st.relay_url);
    } catch {
      // older server without /api/v1/relay/status
    }
  }

  onSettled(() => {
    void refreshBackups();
    void refreshRelayStatus();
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
              <Show when={currentClientVersion()}>
                <span> · v{currentClientVersion()}</span>
              </Show>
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

        {(() => {
          const [remOn, setRemOn] = createSignal(loadRemindersEnabled());
          const toggleReminders = async (next: boolean) => {
            if (next && typeof Notification !== "undefined" && Notification.permission === "default") {
              try {
                await Notification.requestPermission();
              } catch {
                // ignore
              }
            }
            saveRemindersEnabled(next);
            setRemOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Event Reminders</span>
                <span class="muted">{remOn() ? "15 min before start" : "Off"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={!remOn() ? "active" : ""}
                  onClick={() => void toggleReminders(false)}
                >
                  Off
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={remOn() ? "active" : ""}
                  onClick={() => void toggleReminders(true)}
                >
                  ⏰ Notify before events
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Alerts you 15 minutes before today's scheduled items with a Time property.
              </div>
            </div>
          );
        })()}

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
                    <Show when={props.onOpenAdminPortal}>
                      <button
                        type="button"
                        class="btn compact primary"
                        onClick={() => {
                          props.onClose();
                          props.onOpenAdminPortal?.(origin(), !!currentUser()?.is_admin);
                        }}
                      >
                        {currentUser()?.is_admin ? "Admin Portal" : "Account"}
                      </button>
                    </Show>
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


        <Show when={props.connected}>
          <div class="field" style="margin-top: 10px">
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <span>Web Clipper &amp; CLI Capture</span>
              <span class="muted" style="font-size: 11px; font-weight: 400">
                Drag button to bookmarks bar
              </span>
            </label>
            <div class="row" style="gap: 6px; flex-wrap: wrap; align-items: center">
              <a
                class="btn compact primary web-clipper-bookmarklet"
                href={clipBookmarkletHref()}
                onClick={(e) => {
                  e.preventDefault();
                  copyClipText("bookmarklet", clipBookmarkletHref());
                }}
                title="Drag to your browser bookmarks bar (or click to copy)"
              >
                ✂ Clip to Trackr
              </a>
              <button
                type="button"
                class="btn compact"
                onClick={() => copyClipText("bookmarklet", clipBookmarkletHref())}
              >
                {clipCopied() === "bookmarklet" ? "Copied bookmarklet" : "Copy bookmarklet"}
              </button>
              <button
                type="button"
                class="btn compact"
                onClick={() => copyClipText("cli", clipCliSnippet())}
              >
                {clipCopied() === "cli" ? "Copied CLI command" : "Copy CLI capture"}
              </button>
              <button
                type="button"
                class="btn compact"
                title="Copy URL template for an Apple iOS Shortcut (Open URLs action)"
                onClick={() => copyClipText("ios", clipIosShortcutUrl())}
              >
                {clipCopied() === "ios" ? "Copied iOS URL" : "Copy iOS Shortcut URL"}
              </button>
            </div>
            <div
              class="muted"
              style="font-size: 11px; font-family: var(--mono); margin-top: 5px; padding: 4px 7px; border-radius: 5px; background: var(--subtle-bg); overflow-x: auto; white-space: nowrap"
            >
              {clipCliSnippet()}
            </div>
          </div>
        </Show>

        <Show when={(props.connected && props.onConnectRelay) || props.onOpenDirectRelay}>
          <div class="field" style="margin-top: 10px">
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <span>Encrypted Cloud Sync (E2EE Relay)</span>
              <span class="muted" style="font-size: 11px; font-weight: 400">
                {relayStatus()?.enabled
                  ? `${props.activeUrl.startsWith("relay://") ? "Direct Offline-First" : "Active"} · Device #${relayStatus()!.device_id}`
                  : "Off"}
              </span>
            </label>
            <Show
              when={relayStatus()?.enabled}
              fallback={
                <div>
                  <div class="row" style="gap: 6px; align-items: center; flex-wrap: wrap">
                    <button
                      type="button"
                      class="btn compact"
                      onClick={() => {
                        setRelayError("");
                        setRelayFormOpen((v) => !v);
                      }}
                    >
                      {relayFormOpen() ? "Cancel" : "Set up E2EE Relay Sync…"}
                    </button>
                    <span class="muted" style="font-size: 11px">
                      Zero-knowledge AES-256-GCM sync — no Tailscale required
                    </span>
                  </div>
                  <Show when={relayFormOpen()}>
                    <div
                      style="margin-top: 8px; padding: 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg); display: flex; flex-direction: column; gap: 7px"
                    >
                      <div class="row" style="gap: 6px">
                        <button
                          type="button"
                          class={`btn compact ${relayMode() === "create" ? "primary" : ""}`}
                          onClick={() => setRelayMode("create")}
                        >
                          Create encrypted vault
                        </button>
                        <button
                          type="button"
                          class={`btn compact ${relayMode() === "join" ? "primary" : ""}`}
                          onClick={() => setRelayMode("join")}
                        >
                          Join existing Vault UID
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="Relay URL (e.g. https://sync.yourdomain.com or http://127.0.0.1:7332)"
                        value={relayUrl()}
                        onInput={(e) => setRelayUrl(e.currentTarget.value)}
                        style="font-family: var(--mono); font-size: 12px"
                      />
                      <div class="row" style="gap: 6px">
                        <input
                          type="email"
                          placeholder="Relay account email"
                          value={relayEmail()}
                          onInput={(e) => setRelayEmail(e.currentTarget.value)}
                          style="flex: 1; font-size: 12px"
                        />
                        <input
                          type="password"
                          placeholder="Account password"
                          value={relayPassword()}
                          onInput={(e) => setRelayPassword(e.currentTarget.value)}
                          style="flex: 1; font-size: 12px"
                        />
                      </div>
                      <input
                        type="password"
                        placeholder="Vault Encryption Passphrase (never leaves your device)"
                        value={relayPassphrase()}
                        onInput={(e) => setRelayPassphrase(e.currentTarget.value)}
                        style="font-size: 12px"
                      />
                      <input
                        type="text"
                        placeholder="Device name (optional, e.g. Arch Desktop or MacBook)"
                        value={relayDeviceName()}
                        onInput={(e) => setRelayDeviceName(e.currentTarget.value)}
                        style="font-size: 12px"
                      />
                      <Show when={relayMode() === "join"}>
                        <div class="row" style="gap: 6px; align-items: center">
                          <input
                            type="text"
                            placeholder="Vault UID to join (or click Load vaults)"
                            value={relayVaultUid()}
                            onInput={(e) => setRelayVaultUid(e.currentTarget.value)}
                            style="flex: 1; font-family: var(--mono); font-size: 12px"
                          />
                          <Show when={props.onListRelayVaults || props.onOpenDirectRelay}>
                            <button
                              type="button"
                              class="btn compact"
                              disabled={relayBusy()}
                              onClick={() => {
                                void (async () => {
                                  setRelayBusy(true);
                                  setRelayError("");
                                  try {
                                    let list: RelayVaultOption[];
                                    if (props.connected && props.onListRelayVaults) {
                                      list = await props.onListRelayVaults({
                                        relay_url: relayUrl().trim(),
                                        email: relayEmail().trim(),
                                        password: relayPassword(),
                                        passphrase: relayPassphrase(),
                                      });
                                    } else {
                                      const { DirectRelayClient } = await import("../app/relayDirectClient");
                                      const dc = new DirectRelayClient(relayUrl().trim());
                                      await dc.login(relayEmail().trim(), relayPassword());
                                      list = await dc.listVaults(relayPassphrase());
                                    }
                                    setRelayVaultList(list);
                                    if (list.length === 0) setRelayError("No encrypted vaults found on this account.");
                                  } catch (e) {
                                    setRelayError(e instanceof Error ? e.message : String(e));
                                  } finally {
                                    setRelayBusy(false);
                                  }
                                })();
                              }}
                            >
                              Load vaults
                            </button>
                          </Show>
                        </div>
                        <Show when={relayVaultList().length > 0}>
                          <div style="display: flex; flex-direction: column; gap: 4px">
                            <For each={relayVaultList()}>
                              {(rv) => (
                                <button
                                  type="button"
                                  class={`btn compact ${relayVaultUid() === rv.uid ? "primary" : ""}`}
                                  style="justify-content: space-between; text-align: left"
                                  onClick={() => setRelayVaultUid(rv.uid)}
                                >
                                  <span>
                                    {rv.unlocked ? "🔓 " : "🔒 "}
                                    {rv.name || rv.uid.slice(0, 12)}
                                  </span>
                                  <span class="muted" style="font-size: 10.5px; font-family: var(--mono)">
                                    {formatFileSize(rv.bytes_used)}
                                  </span>
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>
                      </Show>
                      <div class="row" style="justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap">
                        <label style="display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 400; margin: 0">
                          <input
                            type="checkbox"
                            checked={relayRegister()}
                            onChange={(e) => setRelayRegister(e.currentTarget.checked)}
                          />
                          Create new Relay account
                        </label>
                        <div class="row" style="gap: 6px; flex-wrap: wrap">
                          <Show when={props.onOpenDirectRelay}>
                            <button
                              type="button"
                              class={`btn compact ${!props.connected ? "primary" : ""}`}
                              title="Open & sync directly in this browser/phone with IndexedDB (no desktop server needed)"
                              disabled={relayBusy()}
                              onClick={() => {
                                void (async () => {
                                  setRelayBusy(true);
                                  setRelayError("");
                                  try {
                                    await props.onOpenDirectRelay!({
                                      relay_url: relayUrl().trim(),
                                      email: relayEmail().trim(),
                                      password: relayPassword(),
                                      passphrase: relayPassphrase(),
                                      mode: relayMode(),
                                      vault_uid: relayMode() === "join" ? relayVaultUid().trim() : undefined,
                                      device_name: relayDeviceName().trim() || undefined,
                                      register: relayRegister(),
                                    });
                                    setRelayPassword("");
                                    setRelayPassphrase("");
                                    setRelayFormOpen(false);
                                  } catch (e) {
                                    setRelayError(e instanceof Error ? e.message : String(e));
                                  } finally {
                                    setRelayBusy(false);
                                  }
                                })();
                              }}
                            >
                              {relayBusy() ? "Opening…" : "Open Direct (Mobile/Offline)"}
                            </button>
                          </Show>
                          <Show when={props.connected && props.onConnectRelay}>
                            <button
                              type="button"
                              class="btn compact primary"
                              disabled={relayBusy()}
                              onClick={() => {
                                void (async () => {
                                  setRelayBusy(true);
                                  setRelayError("");
                                  try {
                                    const st = await props.onConnectRelay!({
                                      relay_url: relayUrl().trim(),
                                      email: relayEmail().trim(),
                                      password: relayPassword(),
                                      passphrase: relayPassphrase(),
                                      mode: relayMode(),
                                      vault_uid: relayMode() === "join" ? relayVaultUid().trim() : undefined,
                                      device_name: relayDeviceName().trim() || undefined,
                                      register: relayRegister(),
                                    });
                                    setRelayStatus(st);
                                    setRelayPassword("");
                                    setRelayPassphrase("");
                                    setRelayFormOpen(false);
                                  } catch (e) {
                                    setRelayError(e instanceof Error ? e.message : String(e));
                                  } finally {
                                    setRelayBusy(false);
                                  }
                                })();
                              }}
                            >
                              {relayBusy() ? "Encrypting & connecting…" : relayMode() === "join" ? "Join on Server" : "Enable on Server"}
                            </button>
                          </Show>
                        </div>
                      </div>
                      <Show when={relayError()}>
                        <div class="login-error" style="font-size: 11.5px">
                          {relayError()}
                        </div>
                      </Show>
                    </div>
                  </Show>
                </div>
              }
            >
              <div
                style="padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg); display: flex; flex-direction: column; gap: 6px"
              >
                <div class="row" style="justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap">
                  <div style="font-size: 11.5px; display: flex; flex-direction: column; gap: 2px">
                    <div>
                      <strong>Relay:</strong>{" "}
                      <code style="font-size: 11px">{relayStatus()!.relay_url}</code>
                    </div>
                    <div>
                      <strong>Vault UID:</strong>{" "}
                      <code style="font-size: 11px">{relayStatus()!.vault_uid}</code>
                    </div>
                  </div>
                  <div class="row" style="gap: 6px">
                    <button
                      type="button"
                      class="btn compact"
                      onClick={() => copyClipText("relay_uid", relayStatus()!.vault_uid)}
                    >
                      {clipCopied() === "relay_uid" ? "Copied UID" : "Copy UID"}
                    </button>
                    <button
                      type="button"
                      class="btn compact"
                      disabled={relayBusy()}
                      onClick={() => {
                        void (async () => {
                          setRelayBusy(true);
                          try {
                            const st = await props.onSyncRelayNow?.();
                            if (st) setRelayStatus(st);
                          } finally {
                            setRelayBusy(false);
                          }
                        })();
                      }}
                    >
                      {relayBusy() ? "Syncing…" : "Sync now"}
                    </button>
                    <Show when={props.onCompactRelay}>
                      <button
                        type="button"
                        class="btn compact"
                        title="Upload an encrypted checkpoint snapshot and prune older deltas to save space"
                        disabled={relayBusy()}
                        onClick={() => {
                          void (async () => {
                            setRelayBusy(true);
                            try {
                              await props.onCompactRelay?.();
                              await refreshRelayStatus();
                            } finally {
                              setRelayBusy(false);
                            }
                          })();
                        }}
                      >
                        Compact
                      </button>
                    </Show>
                    <Show when={props.onListRelayDevices}>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => {
                          const next = !relayDevicesOpen();
                          setRelayDevicesOpen(next);
                          if (next) {
                            void props.onListRelayDevices?.().then((d) => setRelayDevices(d)).catch(() => undefined);
                          }
                        }}
                      >
                        {relayDevicesOpen() ? "Hide devices" : "Devices"}
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="btn compact"
                      disabled={relayBusy()}
                      onClick={() => {
                        void (async () => {
                          setRelayBusy(true);
                          try {
                            const st = await props.onDisconnectRelay?.();
                            if (st) setRelayStatus(st);
                            setRelayDevicesOpen(false);
                          } finally {
                            setRelayBusy(false);
                          }
                        })();
                      }}
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
                <Show when={relayDevicesOpen()}>
                  <div style="display: flex; flex-direction: column; gap: 4px; margin-top: 4px; padding-top: 6px; border-top: 1px solid var(--border)">
                    <For each={relayDevices()}>
                      {(dev) => (
                        <div class="row" style="justify-content: space-between; align-items: center; font-size: 11px">
                          <span>
                            #{dev.device_id} {dev.name}
                            {dev.device_id === relayStatus()!.device_id ? " (this device)" : ""}
                            {dev.revoked ? " · revoked" : ""}
                          </span>
                          <Show when={!dev.revoked && dev.device_id !== relayStatus()!.device_id && props.onRevokeRelayDevice}>
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => {
                                void props.onRevokeRelayDevice!(dev.device_id).then(() =>
                                  props.onListRelayDevices?.().then((d) => setRelayDevices(d)),
                                );
                              }}
                            >
                              Revoke
                            </button>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
                <div class="muted" style="font-size: 11px">
                  Seq #{relayStatus()!.pulled_seq} · {relayStatus()!.pending} pending change
                  {relayStatus()!.pending === 1 ? "" : "s"}
                </div>
                <Show when={relayStatus()!.last_error}>
                  <div class="login-error" style="font-size: 11px">
                    {relayStatus()!.last_error}
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        <Show when={props.connected && props.workspace && props.onSetMirrorDir}>
          <div class="field" style="margin-top: 10px">
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <span>Live Folder Mirror</span>
              <span class="muted" style="font-size: 11px; font-weight: 400">
                {activeMirrorDir() ? "Active (syncs every 2s)" : "Off"}
              </span>
            </label>
            <div class="row" style="gap: 6px; align-items: center">
              <input
                type="text"
                placeholder="~/Notes/Personal"
                value={mirrorDraft()}
                onInput={(e) => setMirrorDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    props.onSetMirrorDir?.(mirrorDraft());
                  }
                }}
                style="flex: 1; font-family: var(--mono); font-size: 12px"
              />
              <button
                type="button"
                class="btn compact primary"
                disabled={mirrorDraft().trim() === activeMirrorDir()}
                onClick={() => props.onSetMirrorDir?.(mirrorDraft())}
              >
                {activeMirrorDir() ? "Save" : "Enable"}
              </button>
              <Show when={activeMirrorDir()}>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => {
                    setMirrorDraft("");
                    props.onSetMirrorDir?.("");
                  }}
                >
                  Disable
                </button>
              </Show>
            </div>
            <div class="muted" style="font-size: 11px; margin-top: 4px; line-height: 1.4">
              Mirrors this vault live on the server as clean <code>.md</code>, <code>.collection.dcf</code>,{" "}
              <code>.canvas</code>, and <code>assets/</code> files. Ready for Git, Obsidian, or any editor.
            </div>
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
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 6px; border-radius: 5px; background: var(--subtle-bg)">
                      <span style="font-family: var(--mono); font-size: 11px; overflow: hidden; text-overflow: ellipsis; flex: 1">
                        {b.filename}
                      </span>
                      <span style="flex-shrink: 0">{formatFileSize(b.size_bytes)}</span>
                      <Show when={props.onDownloadBackup}>
                        <button
                          type="button"
                          class="ghost-tool"
                          style="font-size: 11px; padding: 1px 6px; flex-shrink: 0"
                          disabled={downloadingBackup() === b.filename}
                          title={`Download ${b.filename}`}
                          onClick={() => {
                            setDownloadingBackup(b.filename);
                            void props.onDownloadBackup!(b.filename).finally(() =>
                              setDownloadingBackup((cur) => (cur === b.filename ? null : cur)),
                            );
                          }}
                        >
                          {downloadingBackup() === b.filename ? "…" : "⤓"}
                        </button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>

        {(() => {
          const isStandalone =
            typeof window !== "undefined" &&
            (window.matchMedia?.("(display-mode: standalone)").matches ||
              Boolean((navigator as { standalone?: boolean }).standalone) ||
              "__TAURI__" in window);
          const isMobileUa =
            typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
          const isIos =
            typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
          return (
            <Show when={!isStandalone && isMobileUa}>
              <div
                class="field"
                style="margin-top: 10px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)"
              >
                <div style="font-size: 12.5px; font-weight: 600; margin-bottom: 3px">
                  📱 Install Trackr on your Home Screen
                </div>
                <div class="muted" style="font-size: 12px; line-height: 1.45">
                  {isIos
                    ? "Tap Safari's Share button (□↑) → \"Add to Home Screen\" to hide the browser URL bar and get full-screen keyboard room."
                    : "Open your browser menu (⋮) → \"Add to Home screen\" / \"Install app\" for a full-screen app experience."}
                </div>
              </div>
            </Show>
          );
        })()}

        <div
          class="field"
          style="margin-top: 10px; display: flex; flex-direction: column; gap: 6px"
        >
          <div class="row" style="justify-content: space-between; align-items: center; gap: 8px">
            <span class="muted" style="font-size: 12px">
              Trackr {currentClientVersion() ? `v${currentClientVersion()}` : ""}
            </span>
            <div class="row" style="gap: 6px">
              <button
                type="button"
                class="btn compact"
                disabled={checkingRelease()}
                onClick={() => {
                  setCheckingRelease(true);
                  void checkLatestGithubRelease()
                    .then((res) => setReleaseInfo(res ?? "error"))
                    .finally(() => setCheckingRelease(false));
                }}
              >
                {checkingRelease() ? "Checking…" : "Check for updates"}
              </button>
              <button
                type="button"
                class="btn compact"
                title="Clear cached assets and reload the latest version from the server"
                onClick={() => void reloadFreshApp()}
              >
                ↻ Reload latest
              </button>
            </div>
          </div>
          <Show when={releaseInfo()}>
            {(info) => {
              const r = info();
              if (r === "error") {
                return (
                  <div class="muted" style="font-size: 11.5px">
                    Could not reach GitHub Releases right now.
                  </div>
                );
              }
              if (!r.newer) {
                return (
                  <div class="muted" style="font-size: 11.5px">
                    ✓ You are up to date (latest release: v{r.version}).
                  </div>
                );
              }
              const miseCmd = `mise use -g github:17robots/trackr@${r.version}`;
              return (
                <div style="font-size: 12px; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--accent); background: var(--subtle-bg); display: flex; flex-direction: column; gap: 4px">
                  <div class="row" style="justify-content: space-between; gap: 6px">
                    <strong>New release available: v{r.version}</strong>
                    <a href={r.url} target="_blank" rel="noreferrer" style="color: var(--accent)">
                      Release notes ↗
                    </a>
                  </div>
                  <div class="row" style="gap: 6px; align-items: center">
                    <code style="font-size: 11px; flex: 1; overflow-x: auto">{miseCmd}</code>
                    <button
                      type="button"
                      class="btn compact"
                      onClick={() => copyClipText("mise", miseCmd)}
                    >
                      {clipCopied() === "mise" ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
              );
            }}
          </Show>
        </div>

        <div class="modal-footer" style="justify-content: space-between">
          <div class="row" style="gap: 6px; flex-wrap: wrap">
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
