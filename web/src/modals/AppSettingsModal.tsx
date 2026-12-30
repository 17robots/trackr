import "../styles/02-vault-switcher.css";
import "../styles/02-login-screen.css";
import "../styles/08-settings.css";
import { For, Show, createEffect, createSignal, createUniqueId } from "solid-js";
import type {
  BackupInfo,
  IntegrationPackInfo,
  RelayConnectInput,
  RelayDeviceInfo,
  RelaySyncStatus,
  RelayVaultOption,
  VaultConnection,
  Workspace,
} from "../api";
import type { AppSettingsSection } from "../app/overlayState";
import { currentClientVersion } from "../app/versionWatcher";
import { IntegrationsHub, type IntegrationsHubActions } from "../automations/IntegrationsHub";
import { hotkeyHint } from "../hotkeys";
import type { ScaleId, ThemeId } from "../workspacePrefs";
import { AboutTab } from "./appSettings/AboutTab";
import { AppearanceTab } from "./appSettings/AppearanceTab";
import { BackupCaptureTab } from "./appSettings/BackupCaptureTab";
import { SyncMirrorTab } from "./appSettings/SyncMirrorTab";
import type { SettingsCategoryId } from "./appSettings/types";
import { VaultsServersTab } from "./appSettings/VaultsServersTab";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { PublishSettingsPanel, type PublishSettingsPanelProps } from "./PublishSettingsPanel";
import { IconX } from "../Icons";

export type { SettingsCategoryId };

export interface AppSettingsModalProps {
  initialSection?: AppSettingsSection;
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

const SETTINGS_CATEGORIES: Array<{ id: SettingsCategoryId; label: string; icon: string }> = [
  { id: "general", label: "Appearance", icon: "◐" },
  { id: "vaults", label: "Vaults & Servers", icon: "⊞" },
  { id: "integrations", label: "Integrations", icon: "⇄" },
  { id: "publish", label: "Publish", icon: "↗" },
  { id: "sync", label: "Sync & Mirror", icon: "⇅" },
  { id: "data", label: "Backup & Capture", icon: "⤓" },
  { id: "about", label: "About", icon: "?" },
];

const SEARCH_ALL_KEYWORDS = [
  "theme appearance dark light color",
  "interface size scale compact normal large font",
  "editor keybindings vim mode keyboard keymap preset default command-k hotkeys shortcuts",
  "event reminders notify notifications calendar alert",
  "servers vault url account admin login sign out add server",
  "workspaces vault create rename delete switch",
  "local storage upload account indexeddb promote",
  "install home screen mobile pwa safari",
  "desktop sharing network lan tailscale local server",
  "relay e2ee cloud zero knowledge encrypted sync devices",
  "live folder mirror markdown git auto commit browse",
  "connect ai agents mcp claude cursor codex duet stdio json install doctor",
  "backups snapshot export markdown zip portable",
  "offline storage browser cache pending edits",
  "web clipper bookmarklet cli capture ios shortcut",
  "import obsidian notion export blueprint dcf",
  "about version update release reload shortcuts guide help",
];

export function AppSettingsModal(props: AppSettingsModalProps) {
  const [activeCat, setActiveCat] = createSignal<SettingsCategoryId>(
    props.initialSection === "vaults"
      ? "vaults"
      : props.initialSection === "integrations"
        ? "integrations"
        : props.initialSection === "publish"
          ? "publish"
          : props.initialSection === "sync" || props.initialSection === "mirror"
            ? "sync"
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

  const titleId = createUniqueId();
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  const normalizedQuery = () => settingsQuery().trim().toLowerCase();
  const isSearching = () => normalizedQuery().length > 0;
  const showItem = (cat: SettingsCategoryId, keywords: string) => {
    const q = normalizedQuery();
    if (!q) return activeCat() === cat;
    return keywords.toLowerCase().includes(q);
  };
  const hasAnySearchMatch = () => {
    if (!isSearching()) return true;
    const q = normalizedQuery();
    return SEARCH_ALL_KEYWORDS.some((k) => k.includes(q));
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
          ><IconX size={14} /></button>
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
                    const modal = e.currentTarget.closest(".app-settings-modal");
                    if (modal) modal.scrollTop = 0;
                    const layout = modal?.querySelector(".settings-layout");
                    if (layout) layout.scrollTop = 0;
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

            <Show when={activeCat() === "general" || isSearching()}>
              <AppearanceTab
                theme={props.theme}
                scale={props.scale}
                vimMode={props.vimMode}
                onSelectTheme={props.onSelectTheme}
                onSelectScale={props.onSelectScale}
                onSetVimMode={props.onSetVimMode}
                showItem={showItem}
              />
            </Show>

            <Show when={activeCat() === "vaults" || isSearching()}>
              <VaultsServersTab
                initialHighlight={props.initialSection === "vaults"}
                vaults={props.vaults}
                activeUrl={props.activeUrl}
                connected={props.connected}
                workspace={props.workspace}
                serverWorkspaces={props.serverWorkspaces}
                onClose={props.onClose}
                onConnectTo={props.onConnectTo}
                onAddServer={props.onAddServer}
                onRemoveServer={props.onRemoveServer}
                onOpenAdminPortal={props.onOpenAdminPortal}
                onCreateWorkspace={props.onCreateWorkspace}
                onRenameWorkspace={props.onRenameWorkspace}
                onDeleteWorkspace={props.onDeleteWorkspace}
                askConfirm={props.askConfirm}
                showItem={showItem}
              />
            </Show>

            <Show when={activeCat() === "sync" || isSearching()}>
              <SyncMirrorTab
                activeUrl={props.activeUrl}
                connected={props.connected}
                workspace={props.workspace}
                focusMirror={props.initialSection === "mirror"}
                onSetMirrorDir={props.onSetMirrorDir}
                onSetMirrorGitAuto={props.onSetMirrorGitAuto}
                onGetRelayStatus={props.onGetRelayStatus}
                onConnectRelay={props.onConnectRelay}
                onSyncRelayNow={props.onSyncRelayNow}
                onDisconnectRelay={props.onDisconnectRelay}
                onListRelayVaults={props.onListRelayVaults}
                onListRelayDevices={props.onListRelayDevices}
                onRevokeRelayDevice={props.onRevokeRelayDevice}
                onCompactRelay={props.onCompactRelay}
                onOpenDirectRelay={props.onOpenDirectRelay}
                showItem={showItem}
              />
            </Show>

            <Show when={activeCat() === "data" || isSearching()}>
              <BackupCaptureTab
                vaults={props.vaults}
                activeUrl={props.activeUrl}
                connected={props.connected}
                onClose={props.onClose}
                onConnectTo={props.onConnectTo}
                onExportBlueprint={props.onExportBlueprint}
                onExportMarkdownVault={props.onExportMarkdownVault}
                onListBackups={props.onListBackups}
                onCreateBackup={props.onCreateBackup}
                onDownloadBackup={props.onDownloadBackup}
                onOpenImport={props.onOpenImport}
                askConfirm={props.askConfirm}
                showItem={showItem}
              />
            </Show>

            <Show when={activeCat() === "about" || isSearching()}>
              <AboutTab
                onClose={props.onClose}
                onOpenShortcuts={props.onOpenShortcuts}
                showItem={showItem}
              />
            </Show>

            <Show when={showItem("integrations", "integrations official community custom packs outlook github google slack linear discord todoist notion home assistant rss") && props.integrationsHubActions}>
              <div class="settings-section-title">Integrations Hub</div>
              <IntegrationsHub
                packs={props.integrationPacks ?? []}
                actions={props.integrationsHubActions!}
                onPacksChanged={() => props.onRefreshIntegrations?.()}
              />
            </Show>

            <Show when={showItem("publish", "publish share site wiki hosting custom domain password seo static html auto update") && props.publishPanelProps}>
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
