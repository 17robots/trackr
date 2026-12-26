import "../styles/08-settings.css";
import { For, Show, createEffect, createSignal, createUniqueId, onSettled } from "solid-js";
import {
  formatFileSize,
  parseFlatDcf,
  type BackupInfo,
  type IntegrationPackInfo,
  type RelayConnectInput,
  type RelayDeviceInfo,
  type RelaySyncStatus,
  type RelayVaultOption,
  type VaultConnection,
  type Workspace,
} from "../api";
import { setVaultAccess } from "../app/access";
import {
  foreignBearerFor,
  isForeignUrl,
  loadServerTokens,
  otherServers,
  saveDesktopRemoteVault,
  saveServerToken,
  serverCall,
  serverLabel,
  serverOrigin,
  type ServerMeta,
  type ServerUser,
} from "../servers";
import {
  loadAppearancePrefs,
  loadDailyNotesEnabled,
  loadHoverPreviewMode,
  loadReadableLineLength,
  loadShowPageFooterLinks,
  loadSpellcheckEnabled,
  loadTypewriterScrollEnabled,
  READABLE_LINE_LENGTH_CHANGE_EVENT,
  saveAppearancePrefs,
  saveDailyNotesEnabled,
  saveHoverPreviewMode,
  saveReadableLineLength,
  saveShowPageFooterLinks,
  saveSpellcheckEnabled,
  saveTypewriterScrollEnabled,
  THEMES,
  type AppearancePrefs,
  type EditorFontId,
  type EditorLineHeightId,
  type HoverPreviewMode,
  type ScaleId,
  type ThemeId,
} from "../workspacePrefs";
import {
  effectiveCombo,
  findHotkeyConflicts,
  formatHotkeyDisplay,
  HOTKEY_ACTIONS,
  hotkeyHint,
  loadCustomHotkeys,
  saveCustomHotkeys,
  serializeHotkeyEvent,
  type CustomHotkeysMap,
  type HotkeyActionId,
} from "../hotkeys";
import { IconClock, IconKeyboard, IconLock, IconPencil, IconScissors, IconSmartphone, IconUnlock } from "../Icons";
import { loadRemindersEnabled, saveRemindersEnabled } from "../app/reminders";
import {
  checkLatestGithubRelease,
  currentClientVersion,
  reloadFreshApp,
  type GithubReleaseCheck,
} from "../app/versionWatcher";
import { isLocalVaultUrl } from "../app/localVaults";
import { clearAllOfflineAttachments, listOfflineAttachmentMeta } from "../app/offlineAttachments";
import { clearAllOfflineEdits, loadOfflineEdits, loadOfflineOps } from "../app/offlineEdits";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { purgeAuthCaches } from "../app/vaultSnapshotCache";
import { AddServerForm } from "./AddServerForm";
import { DesktopSharingPanel } from "./DesktopSharingPanel";
import { OfflineStorageCard } from "./OfflineStorageCard";
import { SettingsServerRow } from "./SettingsServerRow";
import { IntegrationsHub, type IntegrationsHubActions } from "../automations/IntegrationsHub";
import { PublishSettingsPanel, type PublishSettingsPanelProps } from "./PublishSettingsPanel";

export interface AppSettingsModalProps {
  initialSection?: "general" | "vaults" | "integrations" | "publish";
  integrationPacks?: IntegrationPackInfo[];
  integrationsHubActions?: IntegrationsHubActions;
  onRefreshIntegrations?: () => void;
  publishPanelProps?: PublishSettingsPanelProps;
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
  onSetMirrorGitAuto?: (enabled: boolean) => void;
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
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
}

export type SettingsCategoryId = "general" | "vaults" | "integrations" | "publish" | "sync" | "data" | "about";

const SETTINGS_CATEGORIES: Array<{ id: SettingsCategoryId; label: string; icon: string }> = [
  { id: "general", label: "Appearance", icon: "◐" },
  { id: "vaults", label: "Vaults & Servers", icon: "⊞" },
  { id: "integrations", label: "Integrations", icon: "⇄" },
  { id: "publish", label: "Publish", icon: "↗" },
  { id: "sync", label: "Sync & Mirror", icon: "⇅" },
  { id: "data", label: "Backup & Capture", icon: "⤓" },
  { id: "about", label: "About", icon: "?" },
];

export function AppSettingsModal(props: AppSettingsModalProps) {
  const [activeCat, setActiveCat] = createSignal<SettingsCategoryId>(
    props.initialSection === "vaults"
      ? "vaults"
      : props.initialSection === "integrations"
        ? "integrations"
        : props.initialSection === "publish"
          ? "publish"
          : "general",
  );
  createEffect(
    () => activeCat(),
    (cat) => {
      if (cat === "integrations") {
        props.onRefreshIntegrations?.();
      }
    },
  );
  const [settingsQuery, setSettingsQuery] = createSignal("");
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
  const [restoringBackup, setRestoringBackup] = createSignal<string | null>(null);
  const [backupRestoreMsg, setBackupRestoreMsg] = createSignal("");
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
  const activeMirrorGitAuto = () =>
    (parseFlatDcf(props.workspace?.settings_dcf || "").mirror_git_auto ?? "").trim() === "true";
  const dcfMirrorError = () =>
    (parseFlatDcf(props.workspace?.settings_dcf || "").mirror_last_error ?? "").trim();
  const dcfMirrorLastOk = () => {
    const raw = (parseFlatDcf(props.workspace?.settings_dcf || "").mirror_last_ok ?? "").trim();
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  };
  const [mirrorWatchStatus, setMirrorWatchStatus] = createSignal<{
    active?: boolean;
    dir?: string;
    last_ok?: number;
    last_error?: string;
    last_error_at?: number;
    status?: string;
  } | null>(null);
  const [mirrorDraft, setMirrorDraft] = createSignal(activeMirrorDir());
  createEffect(
    () => activeMirrorDir(),
    (saved) => {
      setMirrorDraft(saved);
    },
  );
  createEffect(
    () => [props.connected, props.activeUrl, props.workspace?.id ?? 0, activeMirrorDir()] as const,
    ([conn, url, wsId, dir]) => {
      setMirrorWatchStatus(null);
      if (!conn || !wsId || !dir) return;
      const cleanUrl = (url || "").trim().replace(/\/+$/, "");
      if (!cleanUrl || /^(local|relay):\/\//i.test(cleanUrl)) return;
      let cancelled = false;
      const fetchMirrorStatus = async () => {
        try {
          const foreign = isForeignUrl(cleanUrl);
          const token = foreign ? foreignBearerFor(cleanUrl) : "";
          const headers: Record<string, string> = {};
          if (token) headers.Authorization = `Bearer ${token}`;
          const res = await fetch(`${cleanUrl}/api/v1/sync/status`, {
            cache: "no-store",
            headers,
            ...(foreign ? { credentials: "omit" as RequestCredentials } : {}),
          });
          if (cancelled || !res.ok) return;
          const data = (await res.json()) as {
            mirrors?: Array<{
              workspace_id: number;
              dir_path: string;
              last_ok: number;
              last_error: string;
              last_error_at: number;
            }>;
          };
          const match = Array.isArray(data?.mirrors)
            ? data.mirrors.find((m) => m.workspace_id === wsId)
            : undefined;
          if (!cancelled && match) {
            setMirrorWatchStatus({
              active: true,
              dir: match.dir_path,
              last_ok: match.last_ok,
              last_error: match.last_error,
              last_error_at: match.last_error_at,
            });
          }
        } catch {
          // Server may not expose mirror status in /api/v1/sync/status yet; fall back cleanly.
        }
      };
      void fetchMirrorStatus();
      return () => {
        cancelled = true;
      };
    },
  );
  const effectiveMirrorError = () =>
    (mirrorWatchStatus()?.last_error ?? "").trim() || dcfMirrorError();
  const effectiveMirrorLastOk = () => {
    const fromApi = mirrorWatchStatus()?.last_ok ?? 0;
    return fromApi > 0 ? fromApi : dcfMirrorLastOk();
  };
  const mirrorStatusLabel = () => {
    if (!activeMirrorDir()) return "Off";
    if (effectiveMirrorError()) return "Error";
    const lastOk = effectiveMirrorLastOk();
    if (lastOk > 0) {
      const sec = Math.max(0, Math.round(Date.now() / 1000 - lastOk));
      const ago =
        sec < 60
          ? "just now"
          : sec < 3600
            ? `${Math.floor(sec / 60)}m ago`
            : `${Math.floor(sec / 3600)}h ago`;
      return `Active · synced ${ago}`;
    }
    const st = mirrorWatchStatus();
    if (st?.status) return st.status;
    if (st?.active === false) return "Paused";
    return "Configured (every 2s)";
  };

  async function handleRestoreServerBackup(filename: string) {
    const cleanUrl = (props.activeUrl || "").trim().replace(/\/+$/, "");
    if (!cleanUrl || /^(local|relay):\/\//i.test(cleanUrl)) return;
    if (props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Restore database snapshot?",
        message: `Restore "${filename}" into this vault? Current unsaved changes since that snapshot will be replaced.`,
        confirmLabel: "Restore snapshot",
        danger: true,
      });
      if (!ok) return;
    }
    setRestoringBackup(filename);
    setBackupRestoreMsg("");
    try {
      const foreign = isForeignUrl(cleanUrl);
      const token = foreign ? foreignBearerFor(cleanUrl) : "";
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${cleanUrl}/api/v1/backups/${encodeURIComponent(filename)}/restore`, {
        method: "POST",
        headers,
        ...(foreign ? { credentials: "omit" as RequestCredentials } : {}),
      });
      if (res.ok) {
        setBackupRestoreMsg(`Restored "${filename}". Reloading vault…`);
        props.onConnectTo(props.activeUrl);
      } else if (res.status === 404 || res.status === 405 || res.status === 501) {
        setBackupRestoreMsg(
          `In-place restore is not enabled on this server version. Download "${filename}" and replace your vault .trackr file while the server is stopped.`,
        );
      } else {
        const text = await res.text().catch(() => "");
        setBackupRestoreMsg(text || `Restore failed (HTTP ${res.status}).`);
      }
    } catch (e) {
      setBackupRestoreMsg(e instanceof Error ? e.message : "Failed to restore backup snapshot.");
    } finally {
      setRestoringBackup((cur) => (cur === filename ? null : cur));
    }
  }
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

  const titleId = createUniqueId();
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  async function logOutCurrentServer() {
    const pendingCount =
      loadOfflineEdits().length + loadOfflineOps().length + listOfflineAttachmentMeta().length;
    if (pendingCount > 0 && props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Unsynced offline changes",
        message: `You have ${pendingCount} unsynced offline change${pendingCount === 1 ? "" : "s"}. Signing out will permanently discard them. Sign out anyway?`,
        confirmLabel: "Discard & Sign out",
        danger: true,
      });
      if (!ok) return;
    }
    saveServerToken(window.location.origin, "");
    clearAllOfflineEdits();
    await Promise.allSettled([
      fetch("/api/v1/auth/logout", { method: "POST" }),
      purgeAuthCaches(),
      clearAllOfflineAttachments(),
    ]);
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

  const normalizedQuery = () => settingsQuery().trim().toLowerCase();
  const isSearching = () => normalizedQuery().length > 0;
  const showItem = (cat: SettingsCategoryId, keywords: string) => {
    const q = normalizedQuery();
    if (!q) return activeCat() === cat;
    return keywords.toLowerCase().includes(q);
  };
  const hasAnySearchMatch = () => {
    if (!isSearching()) return true;
    const allKeywords = [
      "theme appearance dark light color",
      "interface size scale compact normal large font",
      "editor keybindings vim mode keyboard",
      "event reminders notify notifications calendar alert",
      "servers vault url account admin login sign out add server",
      "workspaces vault create rename delete switch",
      "local storage upload account indexeddb promote",
      "install home screen mobile pwa safari",
      "desktop sharing network lan tailscale local server",
      "relay e2ee cloud zero knowledge encrypted sync devices",
      "live folder mirror markdown git obsidian auto commit",
      "backups snapshot export markdown zip portable",
      "offline storage browser cache pending edits",
      "web clipper bookmarklet cli capture ios shortcut",
      "import obsidian notion export blueprint dcf",
      "about version update release reload shortcuts guide help",
    ];
    const q = normalizedQuery();
    return allKeywords.some((k) => k.includes(q));
  };

  return (
    <div class="modal-backdrop" {...backdropCloser(() => props.onClose())}>
      <div
        ref={dialogRef}
        class="modal app-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style="max-width: 720px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div>
            <h3 id={titleId}>Trackr Settings</h3>
            <div class="muted" style="margin-top: 2px; font-size: 12px">
              Organized by area — or search any setting instantly ({hotkeyHint("appSettings")})
              <Show when={currentClientVersion()}>
                <span> · v{currentClientVersion()}</span>
              </Show>
            </div>
          </div>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close"
            onClick={() => props.onClose()}
          >
            ×
          </button>
        </div>

        <div class="settings-search-row">
          <input
            type="search"
            class="input compact settings-search-input"
            placeholder="Find a setting (e.g. theme, vim, mirror, backup, relay, clipper)…"
            value={settingsQuery()}
            onInput={(e) => setSettingsQuery(e.currentTarget.value)}
          />
          <Show when={isSearching()}>
            <button
              type="button"
              class="btn compact"
              onClick={() => setSettingsQuery("")}
            >
              Clear
            </button>
          </Show>
        </div>

        <div class="settings-layout">
          <nav class="settings-nav" aria-label="Settings categories">
            <For each={SETTINGS_CATEGORIES}>
              {(cat) => (
                <button
                  type="button"
                  class={!isSearching() && activeCat() === cat.id ? "settings-nav-btn active" : "settings-nav-btn"}
                  onClick={(e) => {
                    setSettingsQuery("");
                    setActiveCat(cat.id);
                    e.currentTarget.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
                    const pane = e.currentTarget.closest(".app-settings-modal");
                    if (pane) pane.scrollTop = 0;
                  }}
                >
                  <span class="settings-nav-ico">{cat.icon}</span>
                  <span>{cat.label}</span>
                </button>
              )}
            </For>
          </nav>

          <div class="settings-pane">
            <Show when={!hasAnySearchMatch()}>
              <div class="muted" style="padding: 18px 8px; text-align: center; font-size: 13px">
                No settings match "{settingsQuery()}".
              </div>
            </Show>

        <Show when={showItem("general", "theme appearance dark light color palette")}>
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
        </Show>

        <Show when={showItem("general", "interface size scale compact normal large font zoom")}>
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
        </Show>

        <Show when={showItem("general", "typography font serif mono line height custom css snippet appearance")}>
        {(() => {
          const [ap, setAp] = createSignal<AppearancePrefs>(loadAppearancePrefs());
          const patchAp = (patch: Partial<AppearancePrefs>) => {
            const next = { ...ap(), ...patch };
            setAp(next);
            saveAppearancePrefs(next);
          };
          return (
            <>
              <div class="field">
                <label>
                  <span>Editor Font</span>
                  <span class="muted">{ap().editorFont}</span>
                </label>
                <div class="segmented" style="width: 100%; justify-content: space-between">
                  {(
                    [
                      { id: "sans", label: "Sans" },
                      { id: "serif", label: "Serif" },
                      { id: "mono", label: "Mono" },
                    ] as Array<{ id: EditorFontId; label: string }>
                  ).map((opt) => (
                    <button
                      type="button"
                      style="flex: 1"
                      class={ap().editorFont === opt.id ? "active" : ""}
                      onClick={() => patchAp({ editorFont: opt.id })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div class="field">
                <label>
                  <span>Editor Line Spacing</span>
                  <span class="muted">{ap().lineHeight}</span>
                </label>
                <div class="segmented" style="width: 100%; justify-content: space-between">
                  {(
                    [
                      { id: "compact", label: "Compact" },
                      { id: "normal", label: "Normal" },
                      { id: "airy", label: "Airy" },
                    ] as Array<{ id: EditorLineHeightId; label: string }>
                  ).map((opt) => (
                    <button
                      type="button"
                      style="flex: 1"
                      class={ap().lineHeight === opt.id ? "active" : ""}
                      onClick={() => patchAp({ lineHeight: opt.id })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div class="field">
                <label>
                  <span>Custom CSS Snippet</span>
                  <button
                    type="button"
                    class={ap().customCssEnabled ? "btn compact primary" : "btn compact"}
                    onClick={() => patchAp({ customCssEnabled: !ap().customCssEnabled })}
                  >
                    {ap().customCssEnabled ? "Enabled" : "Disabled"}
                  </button>
                </label>
                <textarea
                  class="input settings-css-textarea"
                  rows={4}
                  placeholder="/* Example: .page-title-input { letter-spacing: -0.02em; } */"
                  value={ap().customCss}
                  onInput={(e) => patchAp({ customCss: e.currentTarget.value })}
                />
                <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                  Applied live to this workspace when enabled. Stored locally in your browser/desktop profile.
                </div>
              </div>
            </>
          );
        })()}
        </Show>

        <Show when={showItem("general", "hotkeys shortcuts keybindings rebind custom keyboard")}>
        {(() => {
          const [customMap, setCustomMap] = createSignal<CustomHotkeysMap>(loadCustomHotkeys());
          const [recordingId, setRecordingId] = createSignal<HotkeyActionId | null>(null);
          const [hkFilter, setHkFilter] = createSignal("");
          const conflicts = () => findHotkeyConflicts(customMap());
          const visibleActions = () => {
            const q = hkFilter().trim().toLowerCase();
            if (!q) return HOTKEY_ACTIONS;
            return HOTKEY_ACTIONS.filter(
              (a) => a.label.toLowerCase().includes(q) || a.keywords.includes(q),
            );
          };
          const updateHotkey = (id: HotkeyActionId, combo: string | null) => {
            const next = { ...customMap() };
            if (!combo) delete next[id];
            else next[id] = combo;
            saveCustomHotkeys(next);
            setCustomMap(loadCustomHotkeys());
          };
          return (
            <div class="field">
              <label>
                <span>Custom Hotkeys</span>
                <Show when={Object.keys(customMap()).length > 0}>
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => {
                      saveCustomHotkeys({});
                      setCustomMap({});
                      setRecordingId(null);
                    }}
                  >
                    Reset all
                  </button>
                </Show>
              </label>
              <input
                type="search"
                class="input compact"
                placeholder="Filter actions (e.g. split, sidebar, capture)…"
                value={hkFilter()}
                onInput={(e) => setHkFilter(e.currentTarget.value)}
                style="margin-bottom: 6px"
              />
              <div class="settings-hotkeys-list">
                <For each={visibleActions()}>
                  {(spec) => {
                    const combo = () => effectiveCombo(spec.id, customMap());
                    const isCustom = () => Boolean(customMap()[spec.id]);
                    const isRec = () => recordingId() === spec.id;
                    const hasConflict = () => (conflicts().get(combo())?.length ?? 0) > 1;
                    return (
                      <div class={hasConflict() ? "settings-hotkey-row is-conflict" : "settings-hotkey-row"}>
                        <span class="settings-hotkey-label">
                          {spec.label}
                          <Show when={hasConflict()}>
                            <span class="settings-hotkey-warn" title="Conflicts with another shortcut">
                              ⚠ conflict
                            </span>
                          </Show>
                        </span>
                        <div class="settings-hotkey-controls">
                          <button
                            type="button"
                            data-hotkey-recorder="true"
                            class={isRec() ? "settings-hotkey-btn recording" : isCustom() ? "settings-hotkey-btn custom" : "settings-hotkey-btn"}
                            title={isRec() ? "Press a modifier + key combo (Esc to cancel)" : "Click to rebind"}
                            onClick={() => setRecordingId(isRec() ? null : spec.id)}
                            onKeyDown={(e) => {
                              if (!isRec()) return;
                              e.preventDefault();
                              e.stopPropagation();
                              if (e.key === "Escape") {
                                setRecordingId(null);
                                return;
                              }
                              const serialized = serializeHotkeyEvent(e);
                              if (serialized) {
                                updateHotkey(spec.id, serialized);
                                setRecordingId(null);
                              }
                            }}
                          >
                            {isRec() ? "Press keys…" : formatHotkeyDisplay(combo())}
                          </button>
                          <Show when={isCustom()}>
                            <button
                              type="button"
                              class="icon-btn"
                              title={`Reset to ${formatHotkeyDisplay(spec.defaultCombo)}`}
                              onClick={() => updateHotkey(spec.id, null)}
                            >
                              ↺
                            </button>
                          </Show>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Click any shortcut, then press a modifier + key combination (e.g. Ctrl/⌘+Shift+S).
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("general", "editor keybindings vim mode keyboard standard")}>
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
              <IconKeyboard size={13} /> Vim Mode
            </button>
          </div>
          <div class="muted" style="font-size: 11.5px; margin-top: 4px">
            Applies universally across all pages and inline editors (<code>:w</code> saves).
          </div>
        </div>
        </Show>

        <Show when={showItem("general", "spellcheck spelling grammar autocorrect editor")}>
        {(() => {
          const [spellOn, setSpellOn] = createSignal(loadSpellcheckEnabled());
          const setSpell = (next: boolean) => {
            saveSpellcheckEnabled(next);
            setSpellOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Editor Spellcheck</span>
                <span class="muted">{spellOn() ? "Enabled" : "Off"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={spellOn() ? "active" : ""}
                  onClick={() => setSpell(true)}
                >
                  On
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!spellOn() ? "active" : ""}
                  onClick={() => setSpell(false)}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Uses your browser&apos;s native spellcheck and right-click suggestions inside the Markdown editor.
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("general", "readable line length width measure narrow wide editor layout")}>
        {(() => {
          const [readableOn, setReadableOn] = createSignal(loadReadableLineLength());
          onSettled(() => {
            const onChange = (ev: Event) => {
              const next = (ev as CustomEvent<boolean>).detail;
              setReadableOn(typeof next === "boolean" ? next : loadReadableLineLength());
            };
            window.addEventListener(READABLE_LINE_LENGTH_CHANGE_EVENT, onChange);
            return () => window.removeEventListener(READABLE_LINE_LENGTH_CHANGE_EVENT, onChange);
          });
          const setReadable = (next: boolean) => {
            saveReadableLineLength(next);
            setReadableOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Readable Line Length</span>
                <span class="muted">{readableOn() ? "Readable (~740px)" : "Full width"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={readableOn() ? "active" : ""}
                  onClick={() => setReadable(true)}
                >
                  Readable
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!readableOn() ? "active" : ""}
                  onClick={() => setReadable(false)}
                >
                  Full Width
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Constrains notes and reading views to a comfortable ~740px centered measure. Turn off to use the full width of the pane.
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("general", "typewriter scroll center writing focus editor")}>
        {(() => {
          const [twOn, setTwOn] = createSignal(loadTypewriterScrollEnabled());
          const setTw = (next: boolean) => {
            saveTypewriterScrollEnabled(next);
            setTwOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Typewriter Scroll</span>
                <span class="muted">{twOn() ? "Centered" : "Off"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={twOn() ? "active" : ""}
                  onClick={() => setTw(true)}
                >
                  On
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!twOn() ? "active" : ""}
                  onClick={() => setTw(false)}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Keeps the active line comfortably centered vertically while writing long notes.
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("general", "hover preview popover peek tooltip wikilink sidebar card")}>
        {(() => {
          const [hoverMode, setHoverMode] = createSignal<HoverPreviewMode>(loadHoverPreviewMode());
          const pickHover = (next: HoverPreviewMode) => {
            saveHoverPreviewMode(next);
            setHoverMode(next);
          };
          return (
            <div class="field">
              <label>
                <span>Hover Previews</span>
                <span class="muted">
                  {hoverMode() === "always" ? "On hover" : hoverMode() === "mod" ? "Hold Ctrl/⌘" : "Off"}
                </span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={hoverMode() === "always" ? "active" : ""}
                  onClick={() => pickHover("always")}
                >
                  Always
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={hoverMode() === "mod" ? "active" : ""}
                  onClick={() => pickHover("mod")}
                >
                  Hold ⌘/Ctrl
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={hoverMode() === "off" ? "active" : ""}
                  onClick={() => pickHover("off")}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Preview pages when hovering over [[wikilinks]], sidebar items, relation pills, tabs, and collection rows.
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("general", "backlinks footer links relations outgoing comments inspector sidebar")}>
        {(() => {
          const [footerOn, setFooterOn] = createSignal(loadShowPageFooterLinks());
          const setFooter = (next: boolean) => {
            saveShowPageFooterLinks(next);
            setFooterOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Page Footer Links &amp; Relations</span>
                <span class="muted">{footerOn() ? "Shown in page" : "Right Sidebar only"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={!footerOn() ? "active" : ""}
                  onClick={() => setFooter(false)}
                >
                  Sidebar only
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={footerOn() ? "active" : ""}
                  onClick={() => setFooter(true)}
                >
                  Show in page
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Keeps Backlinks, Outgoing Links, Unlinked Mentions, Linked Relations, and Comments in the Right Sidebar Inspector for cleaner, faster scrolling.
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("general", "daily notes journal periodic today shortcut disable")}>
        {(() => {
          const [dailyOn, setDailyOn] = createSignal(loadDailyNotesEnabled());
          const setDaily = (next: boolean) => {
            saveDailyNotesEnabled(next);
            setDailyOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Daily &amp; Periodic Notes</span>
                <span class="muted">{dailyOn() ? "Enabled" : "Disabled"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={dailyOn() ? "active" : ""}
                  onClick={() => setDaily(true)}
                >
                  On
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!dailyOn() ? "active" : ""}
                  onClick={() => setDaily(false)}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Turn off to disable Daily Note shortcuts ({hotkeyHint("dailyNote")}), command palette actions, and new-tab quick actions so you never create daily notes by accident.
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("general", "event reminders notify notifications calendar alert time")}>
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
                  <IconClock size={13} /> Notify before events
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Alerts you 15 minutes before today's scheduled items with a Time property.
              </div>
            </div>
          );
        })()}
        </Show>

        <Show when={showItem("vaults", "servers vault url account admin login sign out add server")}>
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
        </Show>

        <Show when={props.connected && showItem("vaults", "workspaces vault create rename delete switch")}>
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
                          <IconPencil size={13} />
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


        <Show when={props.connected && showItem("data", "web clipper bookmarklet cli capture ios shortcut")}>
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
                <IconScissors size={13} /> Clip to Trackr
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

        <Show when={isLocalVaultUrl(props.activeUrl) && showItem("vaults", "local storage upload account indexeddb promote")}>
          {(() => {
            const [targetOrigin, setTargetOrigin] = createSignal(otherServers(props.vaults, "")[0]?.origin ?? "");
            const [promoting, setPromoting] = createSignal(false);
            const [promoteMsg, setPromoteMsg] = createSignal("");
            const [promoteErr, setPromoteErr] = createSignal("");
            const accountOrigins = () => {
              const tokens = loadServerTokens();
              const out: Array<{ label: string; origin: string; token: string }> = [];
              const seen = new Set<string>();
              const curHost = typeof window !== "undefined" ? serverOrigin(window.location.origin) : "";
              if (curHost) {
                seen.add(curHost);
                out.push({ label: serverLabel(curHost), origin: curHost, token: tokens[curHost] ?? "" });
              }
              for (const s of otherServers(props.vaults, curHost)) {
                if (seen.has(s.origin)) continue;
                seen.add(s.origin);
                out.push({ label: s.label, origin: s.origin, token: tokens[s.origin] ?? "" });
              }
              return out;
            };
            return (
              <div
                class="field"
                style="margin-top: 10px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)"
              >
                <strong style="font-size: 13px">Stored Locally on This Device</strong>
                <div class="muted" style="font-size: 11.5px; margin-top: 2px; line-height: 1.45">
                  This vault lives only in this browser's IndexedDB storage (no account required). Export a Markdown backup periodically, or upload it to a signed-in Account to sync across devices.
                </div>
                <Show when={accountOrigins().length > 0}>
                  <div class="row" style="gap: 6px; margin-top: 8px; flex-wrap: wrap">
                    <select
                      class="input compact"
                      style="flex: 1"
                      value={targetOrigin() || accountOrigins()[0]?.origin || ""}
                      onChange={(e) => setTargetOrigin(e.currentTarget.value)}
                    >
                      <For each={accountOrigins()}>
                        {(a) => <option value={a.origin}>{a.label}</option>}
                      </For>
                    </select>
                    <button
                      type="button"
                      class="btn compact primary"
                      disabled={promoting()}
                      onClick={() => {
                        const chosenOrigin = targetOrigin() || accountOrigins()[0]?.origin;
                        const acc = accountOrigins().find((a) => a.origin === chosenOrigin);
                        if (!acc) return;
                        setPromoting(true);
                        setPromoteErr("");
                        setPromoteMsg("");
                        void (async () => {
                          try {
                            const { promoteLocalVaultToAccount } = await import("../app/localVaultClient");
                            const res = await promoteLocalVaultToAccount(
                              props.activeUrl,
                              acc.origin,
                              props.workspace?.name || "Personal",
                              acc.token,
                            );
                            setPromoteMsg(`Uploaded ${res.migratedPages} pages to "${res.title}" on ${acc.label}.`);
                          } catch (err) {
                            setPromoteErr(err instanceof Error ? err.message : String(err));
                          } finally {
                            setPromoting(false);
                          }
                        })();
                      }}
                    >
                      {promoting() ? "Uploading…" : "Upload to Account"}
                    </button>
                  </div>
                </Show>
                <Show when={promoteMsg()}>
                  <div style="font-size: 11.5px; color: var(--accent); margin-top: 6px">{promoteMsg()}</div>
                </Show>
                <Show when={promoteErr()}>
                  <div class="login-error" style="font-size: 11.5px; margin-top: 6px">{promoteErr()}</div>
                </Show>
              </div>
            );
          })()}
        </Show>

        <Show when={!isLocalVaultUrl(props.activeUrl) && showItem("sync", "desktop sharing network lan tailscale local server")}>
          <DesktopSharingPanel />
        </Show>

        <Show when={((props.connected && props.onConnectRelay) || props.onOpenDirectRelay) && showItem("sync", "relay e2ee cloud zero knowledge encrypted sync devices")}>
          <details class="field" style="margin-top: 10px" open={Boolean(relayStatus()?.enabled)}>
            <summary
              style="cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 500; list-style: none"
            >
              <span>Advanced: Zero-Knowledge E2EE Relay</span>
              <span class="muted" style="font-size: 11px; font-weight: 400">
                {relayStatus()?.enabled
                  ? `${props.activeUrl.startsWith("relay://") ? "Direct Offline-First" : "Active"} · Device #${relayStatus()!.device_id}`
                  : "Optional"}
              </span>
            </summary>
            <div style="margin-top: 8px">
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
                                  <span style="display: inline-flex; align-items: center; gap: 5px">
                                    {rv.unlocked ? <IconUnlock size={12} /> : <IconLock size={12} />}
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
          </details>
        </Show>

        <Show when={props.connected && props.workspace && props.onSetMirrorDir && showItem("sync", "live folder mirror markdown git obsidian auto commit")}>
          <div class="field" style="margin-top: 10px">
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <span>Live Folder Mirror</span>
              <span
                class={effectiveMirrorError() ? "login-error" : "muted"}
                style="font-size: 11px; font-weight: 500"
              >
                {mirrorStatusLabel()}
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
            <Show when={activeMirrorDir() && props.onSetMirrorGitAuto}>
              <label style="display: flex; align-items: center; gap: 7px; margin-top: 6px; font-size: 12px; font-weight: 400; cursor: pointer">
                <input
                  type="checkbox"
                  checked={activeMirrorGitAuto()}
                  onChange={(e) => props.onSetMirrorGitAuto?.(e.currentTarget.checked)}
                />
                <span>Auto-commit mirrored changes to Git (when folder has a <code>.git</code> repo)</span>
              </label>
            </Show>
            <Show when={effectiveMirrorError()}>
              <div class="login-error" style="font-size: 11px; margin-top: 6px">
                Mirror sync error: {effectiveMirrorError()}
              </div>
            </Show>
            <div class="muted" style="font-size: 11px; margin-top: 4px; line-height: 1.4">
              Mirrors this vault live on the server as clean <code>.md</code>, <code>.collection.dcf</code>,{" "}
              <code>.canvas</code>, and <code>assets/</code> files. Ready for Git, Obsidian, or any editor.
            </div>
          </div>
        </Show>

        <Show when={props.connected && (props.onCreateBackup || props.onExportMarkdownVault) && showItem("data", "backups snapshot export markdown zip portable")}>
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
                      <button
                        type="button"
                        class="ghost-tool"
                        style="font-size: 11px; padding: 1px 6px; flex-shrink: 0"
                        disabled={restoringBackup() === b.filename}
                        title={`Restore ${b.filename}`}
                        onClick={() => void handleRestoreServerBackup(b.filename)}
                      >
                        {restoringBackup() === b.filename ? "…" : "↺ Restore"}
                      </button>
                    </div>
                  )}
                </For>
                <Show when={backupRestoreMsg()}>
                  <div style="margin-top: 4px; color: var(--text-soft); line-height: 1.4">
                    {backupRestoreMsg()}
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        <Show when={showItem("data", "offline storage browser cache pending edits")}>
        <OfflineStorageCard
          activeUrl={props.activeUrl}
          vaults={props.vaults}
          onConnectTo={props.onConnectTo}
        />
        </Show>

        <Show when={showItem("data", "import obsidian notion export blueprint dcf")}>
          <div class="field" style="margin-top: 10px">
            <label><span>Import &amp; Blueprint</span></label>
            <div class="row" style="gap: 6px; flex-wrap: wrap">
              <Show when={props.onOpenImport}>
                <button
                  type="button"
                  class="btn compact"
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
                class="btn compact"
                onClick={() => {
                  props.onClose();
                  props.onExportBlueprint();
                }}
              >
                Export workspace.dcf
              </button>
            </div>
          </div>
        </Show>

        <Show when={showItem("vaults", "install home screen mobile pwa safari")}>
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
                <div style="font-size: 12.5px; font-weight: 600; margin-bottom: 3px; display: flex; align-items: center; gap: 6px">
                  <IconSmartphone size={14} /> Install Trackr on your Home Screen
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
        </Show>

        <Show when={showItem("about", "about version update release reload shortcuts guide help")}>
        <div
          class="field"
          style="margin-top: 4px; display: flex; flex-direction: column; gap: 6px"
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
        <div class="field" style="margin-top: 8px">
          <label><span>Help &amp; Keyboard Shortcuts</span></label>
          <div class="row" style="gap: 6px; flex-wrap: wrap">
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                props.onClose();
                props.onOpenShortcuts();
              }}
            >
              Shortcuts &amp; Views Guide (?)
            </button>
          </div>
        </div>
        </Show>

        <Show when={showItem("integrations", "integrations official community custom packs outlook github google slack linear discord todoist notion home assistant rss") && props.integrationsHubActions}>
          <div class="settings-section-title">Integrations Hub</div>
          <IntegrationsHub
            packs={props.integrationPacks ?? []}
            actions={props.integrationsHubActions!}
            onPacksChanged={() => props.onRefreshIntegrations?.()}
          />
        </Show>

        <Show when={showItem("publish", "publish share site wiki hosting custom domain password seo static html auto update obsidian") && props.publishPanelProps}>
          <div class="settings-section-title">Publish</div>
          <PublishSettingsPanel {...props.publishPanelProps!} />
        </Show>

          </div>
        </div>

        <div class="modal-footer" style="justify-content: flex-end">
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
