import { createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import type { VaultConnection } from "../api";
import {
  isLocalVaultUrl,
  loadLocalDeviceVaults,
  setMobileOfflineMeta,
  subscribeLocalDeviceVaults,
  subscribeMobileOffline,
  type LocalDeviceVault,
} from "../app/localVaults";
import {
  clearOfflineAttachmentsFor,
  countOfflineAttachmentsFor,
  subscribeOfflineAttachments,
} from "../app/offlineAttachments";
import {
  countOfflineEditsFor,
  downloadVaultForOffline,
  subscribeOfflineEdits,
} from "../app/offlineEdits";
import { restoreLocalVaultFromJson } from "../app/localVaultClient";
import { exportLocalVaultJson, promoteLocalVaultToServer } from "../app/promoteLocalVault";
import { IconCloud, IconSmartphone } from "../Icons";
import {
  clearAllVaultSnapshots,
  deleteVaultSnapshotsForUrl,
  listVaultSnapshots,
  type VaultSnapshotSummary,
} from "../app/vaultSnapshotCache";
import { serverOrigin } from "../servers";

export interface OfflineStorageCardProps {
  activeUrl: string;
  vaults: VaultConnection[];
  onConnectTo: (url: string) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAgo(ts: number): string {
  if (!ts) return "never";
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (sec < 60) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

export function OfflineStorageCard(props: OfflineStorageCardProps) {
  const [snapshots, setSnapshots] = createSignal<VaultSnapshotSummary[]>([]);
  const [localVaults, setLocalVaults] = createSignal<LocalDeviceVault[]>(loadLocalDeviceVaults());
  const [tick, setTick] = createSignal(0);
  const [busyUrl, setBusyUrl] = createSignal("");
  const [statusMsg, setStatusMsg] = createSignal("");
  const [promoteId, setPromoteId] = createSignal<string | null>(null);
  const [promoteName, setPromoteName] = createSignal("");
  const [promoteOrigin, setPromoteOrigin] = createSignal("");
  const [promoting, setPromoting] = createSignal(false);
  const [restoring, setRestoring] = createSignal(false);
  let restoreInputEl: HTMLInputElement | undefined;

  async function reloadSnapshots() {
    setSnapshots(await listVaultSnapshots());
  }

  onSettled(() => {
    void reloadSnapshots();
  });
  onCleanup(subscribeLocalDeviceVaults(() => setLocalVaults(loadLocalDeviceVaults())));
  onCleanup(subscribeMobileOffline(() => void reloadSnapshots()));
  onCleanup(subscribeOfflineEdits(() => setTick((n) => n + 1)));
  onCleanup(subscribeOfflineAttachments(() => setTick((n) => n + 1)));

  const candidateOrigins = () => {
    const out = new Set<string>();
    const activeOrig = serverOrigin(props.activeUrl);
    if (activeOrig && !isLocalVaultUrl(props.activeUrl)) out.add(activeOrig);
    if (typeof window !== "undefined" && /^https?:$/i.test(window.location.protocol)) {
      out.add(window.location.origin);
    }
    for (const v of props.vaults) {
      if (isLocalVaultUrl(v.url) || v.url.startsWith("relay://")) continue;
      const o = serverOrigin(v.url);
      if (o) out.add(o);
    }
    return [...out];
  };

  const totalCacheBytes = () => snapshots().reduce((acc, s) => acc + s.approxBytes, 0);

  async function refreshSnapshot(s: VaultSnapshotSummary) {
    setBusyUrl(s.url);
    setStatusMsg("");
    try {
      const res = await downloadVaultForOffline(s.url, s.title, s.workspaceId);
      await reloadSnapshots();
      setStatusMsg(`Refreshed "${s.title}" (${res.nodeCount} pages cached).`);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Failed to refresh offline copy.");
    } finally {
      setBusyUrl("");
    }
  }

  async function clearSnapshot(s: VaultSnapshotSummary) {
    setBusyUrl(s.url);
    setStatusMsg("");
    try {
      await deleteVaultSnapshotsForUrl(s.url);
      await clearOfflineAttachmentsFor(s.url);
      setMobileOfflineMeta(s.url, null);
      await reloadSnapshots();
      setStatusMsg(`Cleared offline cache for "${s.title}".`);
    } finally {
      setBusyUrl("");
    }
  }

  async function runPromote(lv: LocalDeviceVault) {
    const origin = promoteOrigin().trim() || candidateOrigins()[0] || "";
    if (!origin) {
      setStatusMsg("Sign in to a Trackr server first to upload a local vault.");
      return;
    }
    setPromoting(true);
    setStatusMsg("Starting upload…");
    try {
      const res = await promoteLocalVaultToServer({
        localUrl: lv.url,
        serverOrigin: origin,
        vaultName: promoteName().trim() || lv.title,
        onProgress: (m) => setStatusMsg(m),
      });
      setPromoteId(null);
      setStatusMsg(
        `Uploaded "${res.vaultName}" (${res.nodeCount} pages, ${res.modelCount} models). Switching…`,
      );
      props.onConnectTo(res.vaultUrl);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Upload to server failed.");
    } finally {
      setPromoting(false);
    }
  }

  async function handleRestoreJsonFile(file: File) {
    setRestoring(true);
    setStatusMsg(`Restoring "${file.name}"…`);
    try {
      const text = await file.text();
      const res = await restoreLocalVaultFromJson(text);
      setLocalVaults(loadLocalDeviceVaults());
      setStatusMsg(
        `Restored "${res.title}" (${res.nodeCount} pages, ${res.modelCount} models). Opening…`,
      );
      props.onConnectTo(res.url);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Failed to restore local vault JSON backup.");
    } finally {
      setRestoring(false);
      if (restoreInputEl) restoreInputEl.value = "";
    }
  }

  return (
      <div class="field" style="margin-top: 10px">
        <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
          <span>Offline Storage &amp; Local Vaults</span>
          <span class="muted" style="font-size: 11px; font-weight: 400">
            {formatBytes(totalCacheBytes())} cached
          </span>
        </label>
        <input
          ref={restoreInputEl}
          type="file"
          accept=".json,.trackr.json,application/json"
          style="display: none"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            if (f) void handleRestoreJsonFile(f);
          }}
        />

        <Show when={snapshots().length > 0}>
          <div style="display: flex; flex-direction: column; gap: 5px; margin-top: 4px">
            <For each={snapshots()}>
              {(s) => {
                const pending = () => {
                  tick();
                  return countOfflineEditsFor(s.url) + countOfflineAttachmentsFor(s.url);
                };
                return (
                  <div class="surface-row">
                    <div style="min-width: 0; flex: 1">
                      <div style="font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                        {s.title}
                      </div>
                      <div class="muted" style="font-size: 11px">
                        {s.nodeCount} pages · {formatBytes(s.approxBytes)} · {formatAgo(s.savedAt)}
                        <Show when={pending() > 0}>
                          {" "}
                          · <strong>{pending()} pending</strong>
                        </Show>
                      </div>
                    </div>
                    <div class="row" style="gap: 4px; flex-shrink: 0">
                      <Show when={!isLocalVaultUrl(s.url)}>
                        <button
                          type="button"
                          class="btn compact"
                          disabled={busyUrl() === s.url}
                          title="Re-download latest full snapshot"
                          onClick={() => void refreshSnapshot(s)}
                        >
                          {busyUrl() === s.url ? "…" : "↻"}
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="btn compact"
                        disabled={busyUrl() === s.url}
                        title="Clear cached copy on this device"
                        onClick={() => void clearSnapshot(s)}
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
            <Show when={snapshots().length > 1}>
              <div style="display: flex; justify-content: flex-end">
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 11px"
                  onClick={() => {
                    void clearAllVaultSnapshots().then(() => {
                      void reloadSnapshots();
                      setStatusMsg("Cleared all cached offline snapshots.");
                    });
                  }}
                >
                  Clear all cached snapshots
                </button>
              </div>
            </Show>
          </div>
        </Show>

        <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 8px">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
            <span class="muted" style="font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em">
              On-device vaults (local://)
            </span>
            <button
              type="button"
              class="btn compact"
              disabled={restoring()}
              title="Restore a local vault from an exported .trackr.json backup"
              onClick={() => restoreInputEl?.click()}
            >
              {restoring() ? "Restoring…" : "⤒ Restore JSON backup"}
            </button>
          </div>
          <Show when={localVaults().length > 0}>
            <For each={localVaults()}>
              {(lv) => (
                <div class="surface-card" style="padding: 8px 10px; gap: 6px; font-size: 12px">
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
                    <span style="font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px">
                      <IconSmartphone size={13} /> {lv.title}
                    </span>
                    <div class="row" style="gap: 4px; flex-shrink: 0">
                      <button
                        type="button"
                        class="btn compact"
                        title="Download JSON backup of this local vault"
                        onClick={() => {
                          void exportLocalVaultJson(lv.url, lv.title).then(() =>
                            setStatusMsg(`Exported "${lv.title}" backup.`),
                          );
                        }}
                      >
                        ⤓ Export
                      </button>
                      <Show when={candidateOrigins().length > 0}>
                        <button
                          type="button"
                          class="btn compact primary"
                          onClick={() => {
                            if (promoteId() === lv.id) {
                              setPromoteId(null);
                            } else {
                              setPromoteId(lv.id);
                              setPromoteName(lv.title);
                              setPromoteOrigin(candidateOrigins()[0] ?? "");
                            }
                          }}
                        >
                          <IconCloud size={13} /> Upload to server
                        </button>
                      </Show>
                    </div>
                  </div>
                  <Show when={promoteId() === lv.id}>
                    <div style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--border)">
                      <input
                        class="input"
                        value={promoteName()}
                        onInput={(e) => setPromoteName(e.currentTarget.value)}
                        placeholder="New server vault name"
                      />
                      <Show when={candidateOrigins().length > 1}>
                        <select
                          class="input"
                          value={promoteOrigin()}
                          onChange={(e) => setPromoteOrigin(e.currentTarget.value)}
                        >
                          <For each={candidateOrigins()}>
                            {(o) => <option value={o}>{o}</option>}
                          </For>
                        </select>
                      </Show>
                      <div class="row" style="gap: 6px; justify-content: flex-end">
                        <button
                          type="button"
                          class="btn compact"
                          disabled={promoting()}
                          onClick={() => setPromoteId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          class="btn compact primary"
                          disabled={promoting()}
                          onClick={() => void runPromote(lv)}
                        >
                          {promoting() ? "Uploading…" : "Create & Upload"}
                        </button>
                      </div>
                    </div>
                  </Show>
                </div>
              )}
            </For>
          </Show>
        </div>

        <Show when={statusMsg()}>
          <div class="muted" style="font-size: 11.5px; margin-top: 5px">
            {statusMsg()}
          </div>
        </Show>
      </div>
  );
}
