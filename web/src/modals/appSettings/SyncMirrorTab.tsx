import { For, Show, createEffect, createSignal, onSettled } from "solid-js";
import {
  formatFileSize,
  parseFlatDcf,
  type RelayConnectInput,
  type RelayDeviceInfo,
  type RelaySyncStatus,
  type RelayVaultOption,
  type Workspace,
} from "../../api";
import { IconLock, IconUnlock } from "../../Icons";
import { isLocalVaultUrl } from "../../app/localVaults";
import { foreignBearerFor, isForeignUrl, serverCall, serverOrigin } from "../../servers";
import { DesktopSharingPanel } from "../DesktopSharingPanel";
import type { ShowItemFn } from "./types";

export type SyncModeChoice = "device" | "server" | "cloud";

export function deriveSyncMode(activeUrl: string, relayEnabled: boolean): SyncModeChoice {
  const url = (activeUrl || "").trim();
  if (relayEnabled || /^relay:\/\//i.test(url)) return "cloud";
  if (isLocalVaultUrl(url)) return "device";
  return "server";
}

export interface SyncMirrorTabProps {
  activeUrl: string;
  connected: boolean;
  workspace: Workspace | null;
  focusMirror?: boolean;
  onSetMirrorDir?: (dir: string) => void;
  onSetMirrorGitAuto?: (enabled: boolean) => void;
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
  showItem: ShowItemFn;
}

export function SyncMirrorTab(props: SyncMirrorTabProps) {
  const [uidCopied, setUidCopied] = createSignal(false);
  const [relayStatus, setRelayStatus] = createSignal<RelaySyncStatus | null>(null);
  const [modeOverride, setModeOverride] = createSignal<SyncModeChoice | null>(null);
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

  const activeSyncMode = (): SyncModeChoice =>
    deriveSyncMode(props.activeUrl, Boolean(relayStatus()?.enabled));
  const selectedSyncMode = (): SyncModeChoice => modeOverride() ?? activeSyncMode();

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
  const [pickingMirror, setPickingMirror] = createSignal(false);
  const [mirrorPickError, setMirrorPickError] = createSignal("");
  let mirrorFieldRef: HTMLDivElement | undefined;
  let mirrorInputRef: HTMLInputElement | undefined;

  const mirrorServerOrigin = () => {
    const origin = serverOrigin(props.activeUrl);
    if (origin) return origin;
    if (typeof window !== "undefined" && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    return "";
  };
  const canBrowseMirrorFolder = () => {
    const origin = mirrorServerOrigin();
    return Boolean(origin) && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(origin) && !isForeignUrl(origin);
  };

  async function pickMirrorFolder() {
    const origin = mirrorServerOrigin();
    if (!origin || pickingMirror()) return;
    setPickingMirror(true);
    setMirrorPickError("");
    try {
      const res = await serverCall<{ path?: string; cancelled?: boolean; unsupported?: boolean }>(
        origin,
        "POST",
        "/api/v1/desktop/pick",
        { body: { kind: "folder" } },
      );
      if (res.path) {
        setMirrorDraft(res.path);
        mirrorInputRef?.focus();
      } else if (res.unsupported) {
        setMirrorPickError("No native folder picker found on this machine — paste a folder path above.");
      }
    } catch (err) {
      setMirrorPickError(err instanceof Error ? err.message : String(err));
    } finally {
      setPickingMirror(false);
    }
  }

  onSettled(() => {
    if (props.focusMirror) {
      queueMicrotask(() => {
        mirrorFieldRef?.scrollIntoView({ behavior: "smooth", block: "center" });
        mirrorInputRef?.focus();
      });
    }
  });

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

  function copyRelayUid(text: string) {
    navigator.clipboard?.writeText(text).then(() => {
      setUidCopied(true);
      window.setTimeout(() => setUidCopied(false), 1800);
    }).catch(() => undefined);
  }

  onSettled(() => {
    void refreshRelayStatus();
  });

  const canUseCloudRelay = () => Boolean((props.connected && props.onConnectRelay) || props.onOpenDirectRelay);

  const SYNC_MODES: { id: SyncModeChoice; title: string; subtitle: string }[] = [
    {
      id: "device",
      title: "This Device",
      subtitle: "Private notes stored locally on this computer.",
    },
    {
      id: "server",
      title: "Self-Hosted Server",
      subtitle: "Sync across devices using your own computer or server.",
    },
    {
      id: "cloud",
      title: "Encrypted Cloud Relay",
      subtitle: "End-to-end encrypted sync with no server to maintain.",
    },
  ];

  return (
    <>
      <Show when={props.showItem("sync", "sync mode this device self hosted server encrypted cloud relay desktop sharing network lan tailscale")}>
        <div class="field" style="margin-top: 6px">
          <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
            <span>Sync Mode</span>
            <span class="muted" style="font-size: 11px; font-weight: 400">
              Active:{" "}
              {activeSyncMode() === "cloud"
                ? "Encrypted Cloud Relay"
                : activeSyncMode() === "server"
                  ? "Self-Hosted Server"
                  : "This Device"}
            </span>
          </label>
          <div class="sync-mode-grid" role="radiogroup" aria-label="Sync mode">
            <For each={SYNC_MODES}>
              {(mode) => {
                const isSelected = () => selectedSyncMode() === mode.id;
                const isActive = () => activeSyncMode() === mode.id;
                return (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isSelected() ? "true" : "false"}
                    class={`sync-mode-card ${isSelected() ? "selected" : ""}`}
                    data-sync-mode={mode.id}
                    onClick={() => {
                      setModeOverride(mode.id);
                      if (mode.id === "cloud" && !relayStatus()?.enabled) {
                        setRelayFormOpen(true);
                      }
                    }}
                  >
                    <div class="sync-mode-card-head">
                      <strong>{mode.title}</strong>
                      <Show when={isActive()}>
                        <span class="subtle-tag">Active</span>
                      </Show>
                    </div>
                    <span class="muted sync-mode-card-desc">{mode.subtitle}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </Show>

      <Show when={selectedSyncMode() === "device" && props.showItem("sync", "this device local offline private")}>
        <div
          class="field"
          style="margin-top: 10px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)"
        >
          <strong style="font-size: 12.5px">Stored on This Device</strong>
          <div class="muted" style="font-size: 11.5px; margin-top: 3px; line-height: 1.45">
            {activeSyncMode() === "device"
              ? "Your current vault stays completely local on this device with no cloud account or network sharing required."
              : "To keep notes only on this device, switch to a local vault in the Vault Switcher or disconnect active sync."}
          </div>
        </div>
      </Show>

      <Show when={selectedSyncMode() === "server" && props.showItem("sync", "desktop sharing network lan tailscale local server self hosted")}>
        <Show
          when={!isLocalVaultUrl(props.activeUrl)}
          fallback={
            <div
              class="field"
              style="margin-top: 10px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)"
            >
              <strong style="font-size: 12.5px">Self-Hosted Server</strong>
              <div class="muted" style="font-size: 11.5px; margin-top: 3px; line-height: 1.45">
                You are currently viewing a local-only vault. Connect to your desktop app or self-hosted Trackr server under{" "}
                <strong>Vaults &amp; Servers</strong> to sync across devices.
              </div>
            </div>
          }
        >
          <DesktopSharingPanel />
        </Show>
      </Show>

      <Show when={selectedSyncMode() === "cloud" && canUseCloudRelay() && props.showItem("sync", "relay e2ee cloud encrypted sync passphrase devices")}>
        <div
          class="field"
          style="margin-top: 10px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)"
        >
          <div class="row" style="justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap">
            <div>
              <strong style="font-size: 12.5px">End-to-end encrypted sync</strong>
              <div class="muted" style="font-size: 11.5px; margin-top: 2px">
                Your notes are encrypted on your device before syncing — only people with your sync passphrase can read them.
              </div>
            </div>
            <Show when={relayStatus()?.enabled}>
              <span class="subtle-tag">
                Active · Device #{relayStatus()!.device_id}
              </span>
            </Show>
          </div>

          <div style="margin-top: 10px">
            <Show
              when={relayStatus()?.enabled}
              fallback={
                <div>
                  <Show
                    when={relayFormOpen()}
                    fallback={
                      <button
                        type="button"
                        class="btn compact primary"
                        onClick={() => {
                          setRelayError("");
                          setRelayFormOpen(true);
                        }}
                      >
                        Set up end-to-end encrypted sync…
                      </button>
                    }
                  >
                    <div style="display: flex; flex-direction: column; gap: 8px">
                      <div class="row" style="gap: 6px">
                        <button
                          type="button"
                          class={`btn compact ${relayMode() === "create" ? "primary" : ""}`}
                          onClick={() => setRelayMode("create")}
                        >
                          Create synced vault
                        </button>
                        <button
                          type="button"
                          class={`btn compact ${relayMode() === "join" ? "primary" : ""}`}
                          onClick={() => setRelayMode("join")}
                        >
                          Join existing vault
                        </button>
                      </div>
                      <div class="row" style="gap: 6px">
                        <input
                          type="email"
                          placeholder="Account email"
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
                        placeholder="Sync passphrase (never leaves this device)"
                        value={relayPassphrase()}
                        onInput={(e) => setRelayPassphrase(e.currentTarget.value)}
                        style="font-size: 12px"
                      />
                      <input
                        type="text"
                        placeholder="Device name (optional, e.g. Work Laptop or Desktop)"
                        value={relayDeviceName()}
                        onInput={(e) => setRelayDeviceName(e.currentTarget.value)}
                        style="font-size: 12px"
                      />
                      <Show when={relayMode() === "join"}>
                        <div class="row" style="gap: 6px; align-items: center; flex-wrap: wrap">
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
                                      const { DirectRelayClient } = await import("../../app/relayDirectClient");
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
                              Find my vaults
                            </button>
                          </Show>
                          <span class="muted" style="font-size: 11px">
                            Sign in above to pick an existing vault to sync with.
                          </span>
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
                                  <span class="muted" style="font-size: 10.5px; font-family: var(--font-mono)">
                                    {formatFileSize(rv.bytes_used)}
                                  </span>
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>
                      </Show>

                      <details class="sync-advanced-disclosure">
                        <summary>Advanced</summary>
                        <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 6px">
                          <label style="font-size: 11px; margin: 0">
                            <span class="muted">Relay URL</span>
                            <input
                              type="text"
                              placeholder="https://sync.yourdomain.com or http://127.0.0.1:7332"
                              value={relayUrl()}
                              onInput={(e) => setRelayUrl(e.currentTarget.value)}
                              style="font-family: var(--font-mono); font-size: 11.5px; margin-top: 3px"
                            />
                          </label>
                          <Show when={relayMode() === "join"}>
                            <label style="font-size: 11px; margin: 0">
                              <span class="muted">Vault UID (manual override)</span>
                              <input
                                type="text"
                                placeholder="Paste Vault UID"
                                value={relayVaultUid()}
                                onInput={(e) => setRelayVaultUid(e.currentTarget.value)}
                                style="font-family: var(--font-mono); font-size: 11.5px; margin-top: 3px"
                              />
                            </label>
                          </Show>
                          <div class="muted" style="font-size: 11px; line-height: 1.4">
                            Cipher details: client-side AES-256-GCM encryption derived from your sync passphrase.
                          </div>
                          <Show when={props.connected && props.onOpenDirectRelay}>
                            <div>
                              <button
                                type="button"
                                class="btn compact"
                                title="Sync directly in this browser using local browser storage without a desktop server"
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
                                {relayBusy() ? "Opening…" : "Open direct in browser (offline)"}
                              </button>
                            </div>
                          </Show>
                        </div>
                      </details>

                      <div class="row" style="justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap">
                        <label style="display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 400; margin: 0">
                          <input
                            type="checkbox"
                            checked={relayRegister()}
                            onChange={(e) => setRelayRegister(e.currentTarget.checked)}
                          />
                          Create new sync account
                        </label>
                        <div class="row" style="gap: 6px; flex-wrap: wrap">
                          <Show when={!props.connected && props.onOpenDirectRelay}>
                            <button
                              type="button"
                              class="btn compact primary"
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
                              {relayBusy() ? "Connecting…" : relayMode() === "join" ? "Join encrypted vault" : "Enable encrypted sync"}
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
                              {relayBusy() ? "Encrypting & connecting…" : relayMode() === "join" ? "Join encrypted vault" : "Enable encrypted sync"}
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
              <div style="display: flex; flex-direction: column; gap: 8px">
                <div class="row" style="justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap">
                  <div class="muted" style="font-size: 11.5px">
                    {relayStatus()!.pending === 0
                      ? "All changes synced"
                      : `${relayStatus()!.pending} pending change${relayStatus()!.pending === 1 ? "" : "s"}`}
                  </div>
                  <div class="row" style="gap: 6px; flex-wrap: wrap">
                    <button
                      type="button"
                      class="btn compact primary"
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
                  <div style="display: flex; flex-direction: column; gap: 4px; padding-top: 6px; border-top: 1px solid var(--border)">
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
                <Show when={relayStatus()!.last_error}>
                  <div class="login-error" style="font-size: 11px">
                    {relayStatus()!.last_error}
                  </div>
                </Show>
                <details class="sync-advanced-disclosure">
                  <summary>Advanced</summary>
                  <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 6px; font-size: 11.5px">
                    <div>
                      <span class="muted">Relay URL:</span>{" "}
                      <code style="font-size: 11px">{relayStatus()!.relay_url}</code>
                    </div>
                    <div class="row" style="align-items: center; gap: 6px; flex-wrap: wrap">
                      <span>
                        <span class="muted">Vault UID:</span>{" "}
                        <code style="font-size: 11px">{relayStatus()!.vault_uid}</code>
                      </span>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => copyRelayUid(relayStatus()!.vault_uid)}
                      >
                        {uidCopied() ? "Copied UID" : "Copy UID"}
                      </button>
                    </div>
                    <div class="muted" style="font-size: 11px">
                      Cipher: AES-256-GCM · Seq #{relayStatus()!.pulled_seq}
                    </div>
                    <Show when={props.onCompactRelay}>
                      <div>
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
                          Compact history
                        </button>
                      </div>
                    </Show>
                  </div>
                </details>
              </div>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={props.connected && props.workspace && props.onSetMirrorDir && props.showItem("sync", "live folder mirror markdown git auto commit browse advanced sync options")}>
        <details
          class="field sync-advanced-section"
          style="margin-top: 12px"
          open={Boolean(props.focusMirror || activeMirrorDir())}
        >
          <summary
            style="cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 500; list-style: none"
          >
            <span>Advanced Sync Options</span>
            <span
              class={effectiveMirrorError() ? "login-error" : "muted"}
              style="font-size: 11px; font-weight: 400"
            >
              Folder Mirror: {mirrorStatusLabel()}
            </span>
          </summary>
          <div
            ref={mirrorFieldRef}
            class={props.focusMirror ? "settings-mirror-highlight" : ""}
            style="margin-top: 8px"
          >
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
                ref={mirrorInputRef}
                type="text"
                placeholder="~/Notes/Personal"
                value={mirrorDraft()}
                onInput={(e) => {
                  setMirrorDraft(e.currentTarget.value);
                  if (mirrorPickError()) setMirrorPickError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    props.onSetMirrorDir?.(mirrorDraft());
                  }
                }}
                style="flex: 1; font-family: var(--font-mono); font-size: 12px"
              />
              <Show when={canBrowseMirrorFolder()}>
                <button
                  type="button"
                  class="btn compact"
                  disabled={pickingMirror()}
                  title="Choose a local folder using the native OS folder picker"
                  onClick={() => void pickMirrorFolder()}
                >
                  {pickingMirror() ? "Opening…" : "Browse…"}
                </button>
              </Show>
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
            <Show when={mirrorPickError()}>
              <div class="login-error" style="font-size: 11px; margin-top: 6px">
                {mirrorPickError()}
              </div>
            </Show>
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
              Mirrors this vault live on disk as clean <code>.md</code>, <code>.collection.dcf</code>,{" "}
              <code>.canvas</code>, and <code>assets/</code> files. Ready for Git or any Markdown editor.
            </div>
          </div>
        </details>
      </Show>
    </>
  );
}
