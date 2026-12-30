import { For, Show, createSignal, onSettled } from "solid-js";
import type { VaultConnection, Workspace } from "../../api";
import { IconPencil, IconSmartphone, IconX } from "../../Icons";
import { setVaultAccess } from "../../app/access";
import { isLocalVaultUrl } from "../../app/localVaults";
import { clearAllOfflineAttachments, listOfflineAttachmentMeta } from "../../app/offlineAttachments";
import { clearAllOfflineEdits, loadOfflineEdits, loadOfflineOps } from "../../app/offlineEdits";
import { purgeAuthCaches } from "../../app/vaultSnapshotCache";
import {
  loadServerTokens,
  otherServers,
  saveDesktopRemoteVault,
  saveServerToken,
  serverCall,
  serverLabel,
  serverOrigin,
  type ServerMeta,
  type ServerUser,
} from "../../servers";
import { AddServerForm } from "../AddServerForm";
import { SettingsServerRow } from "../SettingsServerRow";
import type { ShowItemFn } from "./types";

export interface VaultsServersTabProps {
  initialHighlight?: boolean;
  vaults: VaultConnection[];
  activeUrl: string;
  connected: boolean;
  workspace: Workspace | null;
  serverWorkspaces: Workspace[];
  onClose: () => void;
  onConnectTo: (url: string, workspaceId?: number) => void;
  onAddServer: (label: string, url: string) => void;
  onRemoveServer: (origin: string) => void;
  onOpenAdminPortal?: (origin: string, isAdmin: boolean) => void;
  onCreateWorkspace: (name: string) => Promise<void> | void;
  onRenameWorkspace: (ws: Workspace, name: string) => Promise<void> | void;
  onDeleteWorkspace: (ws: Workspace) => Promise<void> | void;
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  showItem: ShowItemFn;
}

export function VaultsServersTab(props: VaultsServersTabProps) {
  const [addingServer, setAddingServer] = createSignal(false);
  const [justAddedOrigin, setJustAddedOrigin] = createSignal("");
  const [editingWsId, setEditingWsId] = createSignal<number | null>(null);
  const [editingWsName, setEditingWsName] = createSignal("");
  const [confirmDeleteWsId, setConfirmDeleteWsId] = createSignal<number | null>(null);
  const [newWorkspaceName, setNewWorkspaceName] = createSignal("");
  const [highlightVaults, setHighlightVaults] = createSignal(Boolean(props.initialHighlight));
  const [, setTokenTick] = createSignal(0);
  const [currentUser, setCurrentUser] = createSignal<ServerUser | null>(null);
  let vaultsSectionEl: HTMLDivElement | undefined;

  const currentOrigin = () =>
    (typeof window !== "undefined" ? serverOrigin(window.location.origin) : "") ||
    serverOrigin(props.activeUrl);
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

  onSettled(() => {
    void loadCurrentServerUser();
    if (!props.initialHighlight) return;
    requestAnimationFrame(() => {
      vaultsSectionEl?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    const timer = window.setTimeout(() => setHighlightVaults(false), 1600);
    return () => window.clearTimeout(timer);
  });

  return (
    <>
      <Show when={props.showItem("vaults", "servers vault url account admin login sign out add server")}>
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
              <button
                type="button"
                class="btn compact settings-add-server"
                style="margin-top: 6px"
                onClick={() => setAddingServer(true)}
              >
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

      <Show when={props.connected && props.showItem("vaults", "workspaces partitions spaces vault create rename delete switch")}>
        <div class="field">
          <label>
            <span>Vault Partitions</span>
            <span class="muted">{props.serverWorkspaces.length} total</span>
          </label>
          <div class="muted" style="font-size: 11.5px; margin-bottom: 6px">
            Separate partitions inside this vault, each with its own pages and collections.
          </div>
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
                        <span class={isCur() ? "status-dot online" : "status-dot"} />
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
                            ><IconX size={14} /></button>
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
              placeholder="New partition name (e.g. Work, Personal)..."
              value={newWorkspaceName()}
              onInput={(e) => setNewWorkspaceName(e.currentTarget.value)}
            />
            <button
              type="submit"
              class="btn compact primary"
              disabled={!newWorkspaceName().trim()}
            >
              + Create Partition
            </button>
          </form>
        </div>
      </Show>

      <Show when={isLocalVaultUrl(props.activeUrl) && props.showItem("vaults", "local storage upload account indexeddb promote")}>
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
                          const { promoteLocalVaultToAccount } = await import("../../app/localVaultClient");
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

      <Show when={props.showItem("vaults", "install home screen mobile pwa safari")}>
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
    </>
  );
}
