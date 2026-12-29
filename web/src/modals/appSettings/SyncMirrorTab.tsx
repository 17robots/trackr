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

  return (
    <>
      <Show when={!isLocalVaultUrl(props.activeUrl) && props.showItem("sync", "desktop sharing network lan tailscale local server")}>
        <DesktopSharingPanel />
      </Show>

      <Show when={((props.connected && props.onConnectRelay) || props.onOpenDirectRelay) && props.showItem("sync", "relay e2ee cloud zero knowledge encrypted sync devices")}>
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
                        style="font-family: var(--font-mono); font-size: 12px"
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
                            style="flex: 1; font-family: var(--font-mono); font-size: 12px"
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
                                  <span class="muted" style="font-size: 10.5px; font-family: var(--font-mono)">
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
                      onClick={() => copyRelayUid(relayStatus()!.vault_uid)}
                    >
                      {uidCopied() ? "Copied UID" : "Copy UID"}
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

      <Show when={props.connected && props.workspace && props.onSetMirrorDir && props.showItem("sync", "live folder mirror markdown git auto commit browse")}>
        <div
          ref={mirrorFieldRef}
          class={props.focusMirror ? "field settings-mirror-highlight" : "field"}
          style="margin-top: 10px"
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
            Mirrors this vault live on the server as clean <code>.md</code>, <code>.collection.dcf</code>,{" "}
            <code>.canvas</code>, and <code>assets/</code> files. Ready for Git or any Markdown editor.
          </div>
        </div>
      </Show>
    </>
  );
}
