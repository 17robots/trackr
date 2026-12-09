import { For, Show, createSignal, onSettled } from "solid-js";
import { formatFileSize, type BackupInfo, type VaultConnection, type Workspace } from "../api";
import {
  THEMES,
  normalizeVaultUrl,
  type ScaleId,
  type ThemeId,
} from "../workspacePrefs";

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
  onRenameVault: (url: string, nextLabel: string) => void;
  onRemoveVault: (url: string) => void;
  onAddAndConnectVault: (label: string, url: string) => void;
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
  const [editingVaultUrl, setEditingVaultUrl] = createSignal<string | null>(null);
  const [editingVaultLabel, setEditingVaultLabel] = createSignal("");
  const [editingWsId, setEditingWsId] = createSignal<number | null>(null);
  const [editingWsName, setEditingWsName] = createSignal("");
  const [confirmDeleteWsId, setConfirmDeleteWsId] = createSignal<number | null>(null);
  const [newWorkspaceName, setNewWorkspaceName] = createSignal("");
  const [newVaultLabel, setNewVaultLabel] = createSignal("");
  const [newVaultUrl, setNewVaultUrl] = createSignal("");
  const [highlightVaults, setHighlightVaults] = createSignal(props.initialSection === "vaults");
  const [backups, setBackups] = createSignal<BackupInfo[]>([]);
  const [backupDir, setBackupDir] = createSignal("");
  const [backingUp, setBackingUp] = createSignal(false);
  let vaultsSectionEl: HTMLDivElement | undefined;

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
              Appearance, editor, workspaces &amp; backups (Ctrl+Shift+,)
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
            Applies universally across all pages, layout pages, and inline editors (<code>:w</code> saves).
          </div>
        </div>

        <div
          ref={(el) => {
            vaultsSectionEl = el;
          }}
          class={highlightVaults() ? "field settings-section-highlight" : "field"}
        >
          <label>
            <span>Workspaces &amp; Servers</span>
            <span class="muted">{props.vaults.length} saved</span>
          </label>
          <Show
            when={props.vaults.length > 0}
            fallback={
              <div class="muted" style="font-size: 12.5px; padding: 6px 0">
                No saved servers yet. Add a server URL below to connect.
              </div>
            }
          >
            <div style="display: flex; flex-direction: column; gap: 4px">
              <For each={props.vaults}>
                {(v) => {
                  const isActive = () =>
                    normalizeVaultUrl(props.activeUrl) === normalizeVaultUrl(v.url);
                  const isEditing = () => editingVaultUrl() === v.url;
                  return (
                    <div class="vault-server-row">
                      <Show
                        when={!isEditing()}
                        fallback={
                          <form
                            style="display: flex; gap: 6px; flex: 1"
                            onSubmit={(e) => {
                              e.preventDefault();
                              props.onRenameVault(v.url, editingVaultLabel());
                              setEditingVaultUrl(null);
                            }}
                          >
                            <input
                              class="input compact"
                              style="flex: 1"
                              autofocus
                              value={editingVaultLabel()}
                              onInput={(e) => setEditingVaultLabel(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setEditingVaultUrl(null);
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
                          class={isActive() ? "tree-item active" : "tree-item"}
                          style="flex: 1; min-width: 0"
                          onClick={() => {
                            props.onClose();
                            props.onConnectTo(v.url);
                          }}
                        >
                          <span
                            class={
                              isActive() && props.connected
                                ? "status-dot online"
                                : "status-dot"
                            }
                          />
                          <span class="tree-label">{v.label}</span>
                          <span class="muted" style="font-size: 11.5px; margin-left: auto">
                            {v.url.replace(/^https?:\/\//, "")}
                          </span>
                        </button>
                        <Show when={isActive()}>
                          <button
                            type="button"
                            class="icon-btn"
                            title="Reconnect to server"
                            onClick={() => props.onConnectTo(v.url, props.workspace?.id)}
                          >
                            ↻
                          </button>
                        </Show>
                        <button
                          type="button"
                          class="icon-btn"
                          title={`Rename ${v.label}`}
                          onClick={() => {
                            setEditingVaultUrl(v.url);
                            setEditingVaultLabel(v.label);
                          }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          class="icon-btn danger-hover"
                          title={`Remove ${v.label}`}
                          onClick={() => {
                            if (editingVaultUrl() === v.url) setEditingVaultUrl(null);
                            props.onRemoveVault(v.url);
                          }}
                        >
                          ×
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>

        <Show when={props.connected}>
          <div class="field">
            <label>
              <span>Workspaces on Current Server</span>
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
                          class="icon-btn"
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
                                class="icon-btn danger-hover"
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
              class="row"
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

        <form
          class="field"
          onSubmit={(e) => {
            e.preventDefault();
            props.onAddAndConnectVault(newVaultLabel(), newVaultUrl());
            setNewVaultLabel("");
            setNewVaultUrl("");
          }}
        >
          <label><span>Add / Connect Server</span></label>
          <div class="field-grid">
            <input
              class="input compact"
              placeholder="Vault name (e.g. Homelab)"
              value={newVaultLabel()}
              onInput={(e) => setNewVaultLabel(e.currentTarget.value)}
            />
            <input
              class="input compact"
              placeholder="http://127.0.0.1:7331"
              value={newVaultUrl()}
              onInput={(e) => setNewVaultUrl(e.currentTarget.value)}
            />
          </div>
          <div class="row" style="justify-content: flex-end; margin-top: 4px">
            <button
              type="submit"
              class="btn compact primary"
              disabled={!newVaultUrl().trim()}
            >
              Connect
            </button>
          </div>
        </form>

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
