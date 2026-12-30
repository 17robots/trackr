// Vault and workspace connections: the saved vault list, workspace create,
// rename and delete, reloading blocks and nodes, and connecting to a vault.

import { flush, type Accessor, type Setter } from "solid-js";
import {
  isAuthError,
  isLegacyTemplateNode,
  isTemplateNode,
  isTrashedNode,
  parseFlatDcf,
  setActiveTemplatesFolder,
  TrackrClient,
  type PageBlock,
  type Model,
  type ModelForm,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "../api";
import { parseNodeIdFromHash } from "../workspacePrefs";
import { isNarrowViewport } from "./mobile";
import {
  buildSavedServersPayload,
  isForeignUrl,
  persistDesktopState,
  persistLastVault,
  savedTokenFor,
  saveServerToken,
  serverOrigin,
} from "../servers";
import { reconcileBlocksById, reconcileNodesById } from "../reactive";
import {
  loadSavedTabsState,
  makeTabId,
  normalizeVaultUrl,
  reconcileSavedTabs,
  saveLastSession,
  VAULTS_STORAGE_KEY,
  type WorkspaceTab,
} from "../workspacePrefs";
import { idList, type WorkspaceSettingsPatch } from "./workspaceSettings";
import { loadSavedVimMode, saveVimMode, setStorageVault, takeLegacyIds } from "../workspacePrefs";
import { isLocalVaultUrl, isMobileOfflineEnabled, isRelayVaultUrl } from "./localVaults";
import { applyOfflineOpsToNodes, countOfflineEditsFor } from "./offlineEdits";
import { hasDirtyBodiesFor, isBodyDirtyFor, latestDirtyBodyFor } from "./pageBodies";
import {
  patchVaultSnapshotDelta,
  purgeAuthCaches,
  readVaultSnapshot,
  setSnapshotUserScope,
  writeVaultSnapshot,
} from "./vaultSnapshotCache";
import { mergeDeltaBlocks } from "./serverSync";
import { setKnownAttachmentNodeIds } from "./viewStateMemory";

export interface VaultConnectionDeps {
  setVaults: Setter<VaultConnection[]>;
  vaults: Accessor<VaultConnection[]>;
  setVaultOpen: Setter<boolean>;
  setAppSettingsOpen: Setter<boolean>;
  showToast: (msg: string, canUndo?: boolean) => void;
  activeUrl: Accessor<string>;
  setActiveUrl: Setter<string>;
  setConnected: Setter<boolean>;
  setWorkspace: Setter<Workspace | null>;
  setServerWorkspaces: Setter<Workspace[]>;
  setAllBlocks: Setter<PageBlock[]>;
  setModels: Setter<Model[]>;
  setFormsByModelId: Setter<Record<number, ModelForm>>;
  setTabs: Setter<WorkspaceTab[]>;
  setActiveTabId: Setter<string>;
  connected: Accessor<boolean>;
  client: () => TrackrClient;
  workspace: Accessor<Workspace | null>;
  serverWorkspaces: Accessor<Workspace[]>;
  setRawNodes: Setter<TrackrNode[]>;
  setConnecting: Setter<boolean>;
  setGlobalError: Setter<string>;
  setServerVersion: Setter<string>;
  setBlocksLoaded: Setter<boolean>;
  setPinnedIdsRaw: Setter<number[]>;
  loadRecent: () => void;
  setDefaultPageTemplateIdRaw: Setter<string>;
  setTemplatesNodeIdRaw: Setter<number | null>;
  setSidebarOrderRaw: Setter<number[]>;
  setVimMode: Setter<boolean>;
  persistWorkspaceSettings: (patch: WorkspaceSettingsPatch) => void;
  drainEventCursor: (c: TrackrClient, wsId: number, startSeq: number) => Promise<number>;
  nodes: Accessor<TrackrNode[]>;
  recentIds: Accessor<number[]>;
  pinnedIds: Accessor<number[]>;
  pruneNodeIdsFromHistory: (removedIds: Set<number>) => void;
  allBlocks: Accessor<PageBlock[]>;
  setSplitTabId: Setter<string | null>;
  setSplitRatio: Setter<number>;
  setActivePane: Setter<"primary" | "split">;
  openNode: (n: TrackrNode) => void;
  getCachedClient: () => TrackrClient;
  setCachedClient: (c: TrackrClient) => void;
  setEventCursorReady: (ready: boolean) => void;
  setLastSyncedEventSeq: (seq: number) => void;
  setSuppressHashPush: (on: boolean) => void;
  catchUpViaDelta?: () => Promise<"ok" | "fallback">;
  isBodyDirty?: (nodeId: number) => boolean;
  bodyOf?: (nodeId: number) => string | undefined;
}

/** Disposes an active client (cleaning up BroadcastChannel, storage listener, and object URLs). */
export function disposeClientIfNeeded(prev: TrackrClient | null | undefined): void {
  if (!prev) return;
  const disposable = prev as unknown as {
    dispose?: () => void;
    revokeObjectUrls?: () => void;
  };
  if (typeof disposable.dispose === "function") {
    try {
      disposable.dispose();
    } catch {
      // ignore dispose errors
    }
    return;
  }
  if (typeof disposable.revokeObjectUrls === "function") {
    try {
      disposable.revokeObjectUrls();
    } catch {
      // ignore revoke errors
    }
  }
}

export function createVaultConnectionActions(deps: VaultConnectionDeps) {
  const {
    setVaults, vaults, setVaultOpen, setAppSettingsOpen, showToast, activeUrl, setActiveUrl,
    setConnected, setWorkspace, setServerWorkspaces, setAllBlocks, setModels,
    setFormsByModelId, setTabs, setActiveTabId, connected, client, workspace, serverWorkspaces,
    setRawNodes, setConnecting, setGlobalError, setServerVersion, setBlocksLoaded, setPinnedIdsRaw, loadRecent,
    setDefaultPageTemplateIdRaw, setTemplatesNodeIdRaw, setSidebarOrderRaw, setVimMode, persistWorkspaceSettings,
    drainEventCursor, nodes, recentIds, pinnedIds, pruneNodeIdsFromHistory, allBlocks,
    setSplitTabId, setSplitRatio, setActivePane, openNode, getCachedClient,
    setCachedClient, setEventCursorReady, setLastSyncedEventSeq, setSuppressHashPush,
    catchUpViaDelta, isBodyDirty, bodyOf,
  } = deps;

  function saveVaults(list: VaultConnection[]) {
    setVaults(list);
    try {
      localStorage.setItem(VAULTS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }

  /** Adds a server to the switcher's list without leaving the open vault. */
  function addServer(label: string, url: string) {
    const norm = normalizeVaultUrl(url);
    if (!norm) return;
    const next = [...vaults().filter((v) => normalizeVaultUrl(v.url) !== norm), { label: label.trim() || norm, url: norm }];
    saveVaults(next);
    void persistDesktopState({ servers: buildSavedServersPayload(next) });
  }

  /** Drops every saved address on origin from the server list, and this browser's sign-in there. */
  function removeServer(origin: string) {
    const next = vaults().filter((v) => serverOrigin(v.url) !== origin);
    saveVaults(next);
    saveServerToken(origin, "");
    void persistDesktopState({ servers: buildSavedServersPayload(next) });
  }

  async function handleCreateWorkspace(rawName: string) {
    const clean = rawName.trim();
    if (!clean || !connected()) return;
    try {
      const created = await client().createWorkspace(clean);
      setServerWorkspaces((prev) => [...prev, created]);
      setVaultOpen(false);
      setAppSettingsOpen(false);
      await connectTo(activeUrl(), created.id);
      showToast(`Created workspace "${created.name}"`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(
        msg.toLowerCase().includes("not found") || msg.includes("404")
          ? `${msg} — restart ./build/trackr serve to enable workspace management`
          : msg,
      );
    }
  }

  async function handleRenameWorkspace(ws: Workspace, rawName: string) {
    const clean = rawName.trim();
    if (!clean || clean === ws.name) return;
    try {
      const updated = await client().renameWorkspace(ws.id, clean);
      setServerWorkspaces(
        (prev) => prev.map((w) => (w.id === updated.id ? updated : w)),
      );
      if (workspace()?.id === updated.id) setWorkspace(updated);
      showToast(`Renamed workspace to "${updated.name}"`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(
        msg.toLowerCase().includes("not found") || msg.includes("404")
          ? `${msg} — restart ./build/trackr serve to enable workspace management`
          : msg,
      );
    }
  }

  async function handleDeleteWorkspace(ws: Workspace) {
    try {
      await client().deleteWorkspace(ws.id);
      const remaining = serverWorkspaces().filter((w) => w.id !== ws.id);
      setServerWorkspaces(remaining);
      if (workspace()?.id === ws.id && remaining.length > 0) {
        await connectTo(activeUrl(), remaining[0].id);
      }
      showToast(`Deleted workspace "${ws.name}"`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(
        msg.toLowerCase().includes("not found") || msg.includes("404")
          ? `${msg} — restart ./build/trackr serve to enable workspace management`
          : msg,
      );
    }
  }

  async function refreshPageBlocks(wsId: number, containerId: number) {
    try {
      const res = await client().listBlocks(wsId, containerId);
      setAllBlocks((prev) => [
        ...prev.filter((b) => b.container_id !== containerId),
        ...res.blocks,
      ]);
    } catch {
      // ignore
    }
  }

  /** Reloads nodes and blocks after something outside this tab (e.g. an automation run) changed them. */
  async function reloadWorkspaceData() {
    const ws = workspace();
    if (!ws) return;
    if (catchUpViaDelta) {
      const res = await catchUpViaDelta();
      if (res === "ok") return;
    }
    try {
      const [nRes, bRes] = await Promise.all([
        client().listNodes(ws.id, { includeBodies: "auto" }),
        client().listAllBlocks(ws.id),
      ]);
      const baseKey = activeUrl().replace(/\/+$/, "");
      setRawNodes((prev) => {
        const prevById = new Map(prev.map((n) => [n.id, n]));
        const merged = nRes.nodes.map((n) => {
          const old = prevById.get(n.id);
          if (old && isBodyDirtyFor(baseKey, ws.id, n.id)) {
            return { ...n, body_md: latestDirtyBodyFor(baseKey, ws.id, n.id) ?? old.body_md, body_omitted: false };
          }
          if (n.body_omitted && old && !old.body_omitted && old.updated_at === n.updated_at) {
            return { ...n, body_md: old.body_md, body_omitted: false };
          }
          return n;
        });
        return reconcileNodesById(prev, merged);
      });
      setAllBlocks((prev) => reconcileBlocksById(prev, bRes.blocks));
    } catch {
      // The regular event sync catches up.
    }
  }

  async function tryAdoptSavedSession(normUrl: string): Promise<boolean> {
    if (typeof window === "undefined" || isForeignUrl(normUrl)) return false;
    const saved = savedTokenFor(window.location.origin);
    if (!saved || !saved.startsWith("trs_")) return false;
    try {
      const res = await fetch("/api/v1/auth/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${saved}` },
      });
      if (res.ok) return true;
      if (res.status === 401) saveServerToken(window.location.origin, "");
    } catch {
      // network error — caller will retry later
    }
    return false;
  }

  let connectGen = 0;
  let activeCacheTimer: number | undefined;

  function clearActiveCacheTimer() {
    if (activeCacheTimer !== undefined) {
      window.clearTimeout(activeCacheTimer);
      activeCacheTimer = undefined;
    }
  }

  function clearVaultMemoryOnAuthFailure() {
    setServerWorkspaces([]);
    setWorkspace(null);
    setModels([]);
    setRawNodes([]);
    setAllBlocks([]);
    setFormsByModelId({});
    setTabs([]);
    setActiveTabId("");
    setSplitTabId(null);
    setBlocksLoaded(false);
    setKnownAttachmentNodeIds(null);
  }

  async function connectTo(
    url: string,
    preferredWsId?: number,
    preferredPageId?: number,
    opts?: { silent?: boolean; preserveView?: boolean },
  ) {
    const myGen = ++connectGen;
    const isStale = () => myGen !== connectGen;
    clearActiveCacheTimer();

    const silent = !!opts?.silent;
    const prevWsId = workspace()?.id ?? null;
    const hadLoadedView = !!opts?.preserveView && prevWsId !== null && nodes().length > 0;
    const normUrl = normalizeVaultUrl(url);
    if (!normUrl) {
      disposeClientIfNeeded(getCachedClient());
      setCachedClient(new TrackrClient(""));
      setActiveUrl("");
      setWorkspace(null);
      setServerWorkspaces([]);
      setRawNodes([]);
      setAllBlocks([]);
      setModels([]);
      setFormsByModelId({});
      setSplitTabId(null);
      persistLastVault("");
      setConnecting(false);
      setConnected(false);
      return;
    }
    setActiveUrl(normUrl);
    let nextClient: TrackrClient;
    if (isRelayVaultUrl(normUrl)) {
      const { RelayLocalClient } = await import("./relayLocalClient");
      if (isStale()) return;
      nextClient = new RelayLocalClient(normUrl);
    } else if (isLocalVaultUrl(normUrl)) {
      const { LocalVaultClient } = await import("./localVaultClient");
      if (isStale()) return;
      nextClient = new LocalVaultClient(normUrl);
    } else {
      nextClient = new TrackrClient(normUrl);
    }
    if (isStale()) {
      disposeClientIfNeeded(nextClient);
      return;
    }
    disposeClientIfNeeded(getCachedClient());
    setCachedClient(nextClient);
    if (!silent) setConnecting(true);
    setGlobalError("");

    let hydratedFromCache = hadLoadedView;
    let networkDone = false;
    const c = nextClient;
    const initialHashNodeId = parseNodeIdFromHash(window.location.hash);
    // `loadSavedTabsState` consumes & deletes the legacy `trackr.tabs.v1` key on first read,
    // so cache it per `wsId` across cached-preview -> delta/bootstrap reconciliation in one `connectTo`.
    const savedTabsByWs = new Map<number, ReturnType<typeof loadSavedTabsState>>();
    const readSavedTabsOnce = (wsId: number) => {
      if (savedTabsByWs.has(wsId)) return savedTabsByWs.get(wsId) ?? null;
      const loaded = loadSavedTabsState(normUrl, wsId);
      savedTabsByWs.set(wsId, loaded);
      return loaded;
    };

    const applySnapshot = (
      snap: Awaited<ReturnType<typeof readVaultSnapshot>>,
      opts?: { allowPartialTabs?: boolean },
    ) => {
      if (isStale() || !snap || networkDone || !snap.workspace || snap.nodes.length === 0) return;
      if (preferredWsId !== undefined && snap.workspace.id !== preferredWsId) return;
      const overlaidNodes = applyOfflineOpsToNodes(normUrl, snap.workspace.id, snap.nodes);
      const liveIds = new Set(overlaidNodes.map((n) => n.id));
      // If the URL or saved tabs ask for a specific page that isn't in the cached snapshot yet,
      // wait for live/delta data so we never overwrite saved tabs with a stale fallback.
      if (!opts?.allowPartialTabs) {
        if (initialHashNodeId !== null && !liveIds.has(initialHashNodeId)) return;
        if (preferredPageId !== undefined && !liveIds.has(preferredPageId)) return;
      }
      const savedTabs = readSavedTabsOnce(snap.workspace.id);
      if (!opts?.allowPartialTabs && savedTabs && savedTabs.tabs.length > 0) {
        const missingSavedTarget = savedTabs.tabs.some(
          (t) =>
            (t.containerId > 0 && !liveIds.has(t.containerId)) ||
            (t.openNodeId !== null && t.openNodeId > 0 && !liveIds.has(t.openNodeId)),
        );
        if (missingSavedTarget) return;
      }

      hydratedFromCache = true;
      setSuppressHashPush(true);
      try {
        setServerWorkspaces(snap.serverWorkspaces ?? [snap.workspace]);
        setWorkspace(snap.workspace);
        setServerVersion(snap.version || "");
        setStorageVault(normUrl, snap.workspace.id);
        loadRecent();
        setModels(snap.models ?? []);
        setRawNodes(overlaidNodes);
        setAllBlocks(snap.blocks ?? []);
        setFormsByModelId(snap.formsByModelId ?? {});
        setBlocksLoaded(true);
        const wsPrefs = parseFlatDcf(snap.workspace.settings_dcf || "");
        if (wsPrefs.pinned !== undefined) setPinnedIdsRaw(idList(wsPrefs.pinned));
        if (wsPrefs.sidebar_order !== undefined) setSidebarOrderRaw(idList(wsPrefs.sidebar_order));
        setDefaultPageTemplateIdRaw((wsPrefs.default_page_template ?? "").trim());
        const snapTplId = Number((wsPrefs.templates_node_id ?? "").trim());
        const validSnapTplId = Number.isFinite(snapTplId) && snapTplId > 0 ? snapTplId : null;
        setTemplatesNodeIdRaw(validSnapTplId);
        setActiveTemplatesFolder(validSnapTplId, overlaidNodes);

        const rootPage =
          (initialHashNodeId !== null && liveIds.has(initialHashNodeId)
            ? overlaidNodes.find((n) => n.id === initialHashNodeId)
            : undefined) ??
          (preferredPageId !== undefined && liveIds.has(preferredPageId)
            ? overlaidNodes.find((n) => n.id === preferredPageId)
            : undefined) ??
          overlaidNodes.find((n) => n.parent_id === null && liveIds.has(n.id) && !isTemplateNode(n)) ??
          overlaidNodes[0] ??
          null;
        if (rootPage) {
          const restored =
            savedTabs &&
            reconcileSavedTabs(
              savedTabs,
              liveIds,
              new Map(overlaidNodes.map((n) => [n.id, n.parent_id])),
              new Map((snap.blocks ?? []).map((b) => [b.id, b.container_id])),
              rootPage.id,
            );
          if (restored) {
            setTabs(restored.tabs);
            setActiveTabId(restored.activeTabId);
            setSplitTabId(restored.splitTabId);
            setSplitRatio(restored.splitRatio);
            setActivePane("primary");
          } else {
            const id = makeTabId();
            setTabs([
              { id, containerId: rootPage.id, containerTab: "page", expandedBlockId: null, openNodeId: null },
            ]);
            setActiveTabId(id);
            setSplitTabId(null);
          }
        }
        setConnecting(false);
        flush();
      } finally {
        setSuppressHashPush(false);
      }
    };

    // Hydrate from IndexedDB immediately (0ms) so returning users paint at frame 0
    // instead of blocking behind full `/api/v1/bootstrap` downloads.
    const bootMeta =
      typeof window !== "undefined" ? (window.__trackrBootMeta ?? null) : null;
    if (bootMeta?.user?.username && typeof window !== "undefined" && window.location?.origin) {
      setSnapshotUserScope(window.location.origin, bootMeta.user.username);
    } else if (bootMeta?.user?.username) {
      setSnapshotUserScope(bootMeta.user.username);
    }
    const preBoot =
      typeof window !== "undefined" ? window.__trackrBootBootstrap : undefined;
    const snapPromise = hadLoadedView
      ? Promise.resolve(null)
      : readVaultSnapshot(normUrl, preferredWsId).catch(() => null);
    if (!hadLoadedView && !preBoot) {
      void snapPromise.then((snap) => applySnapshot(snap));
    }

    try {
      // Single-request bootstrap collapses meta + models + forms + nodes + blocks + event cursor
      // into 1 gzipped round-trip. On narrow mobile viewports (without full-offline mode), omit
      // bodies up front ("0") so initial load is 10-30x smaller and only the open page hydrates.
      const mobileBootstrapMode = isMobileOfflineEnabled(normUrl)
        ? "1"
        : isNarrowViewport()
          ? "0"
          : "auto";

      // Delta-on-Boot fast path: when IndexedDB already hydrated a snapshot with a valid
      // event cursor `snap.seq`, ask the server for only the delta since `snap.seq` instead
      // of re-downloading the entire workspace via `/api/v1/bootstrap`.
      let hasLegacyBrowserPrefs = false;
      try {
        if (typeof localStorage !== "undefined") {
          hasLegacyBrowserPrefs =
            localStorage.getItem("trackr.pinned.v1") !== null ||
            localStorage.getItem("trackr.sidebarOrder.v1") !== null;
        }
      } catch {
        // ignore storage errors
      }
      if (
        !hadLoadedView &&
        !preBoot &&
        !hasLegacyBrowserPrefs &&
        !isRelayVaultUrl(normUrl) &&
        !isLocalVaultUrl(normUrl) &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        const snap = await snapPromise;
        if (isStale()) return;
        if (snap && !hydratedFromCache) applySnapshot(snap);
        if (
          snap &&
          snap.workspace &&
          snap.nodes.length > 0 &&
          typeof snap.seq === "number" &&
          snap.seq > 0 &&
          (preferredWsId === undefined || snap.workspace.id === preferredWsId)
        ) {
          let delta: Awaited<ReturnType<TrackrClient["eventsDelta"]>> | null = null;
          let deltaUnsupported = false;
          try {
            delta = await c.eventsDelta(snap.workspace.id, snap.seq);
          } catch (err) {
            if (isStale()) return;
            if (isAuthError(err)) {
              if (await tryAdoptSavedSession(normUrl)) {
                if (isStale()) return;
                delta = await c.eventsDelta(snap.workspace.id, snap.seq);
              } else {
                throw err;
              }
            } else {
              const msg = err instanceof Error ? err.message : String(err);
              if (msg.includes("404")) {
                deltaUnsupported = true;
              } else {
                throw err;
              }
            }
          }
          if (isStale()) return;
          if (
            !deltaUnsupported &&
            delta &&
            (delta.mode === "delta" || delta.mode === "noop") &&
            Boolean(snap.metaSig && delta.meta_sig && snap.metaSig === delta.meta_sig)
          ) {
            const deltaNodes = delta.nodes ?? [];
            const deltaDeleted = delta.deleted_ids ?? [];
            const deltaBlocks = delta.updated_blocks ?? [];
            const deltaDeletedBlocks = delta.deleted_block_ids ?? [];

            const mergeNodesList = (base: TrackrNode[]): TrackrNode[] => {
              if (deltaNodes.length === 0 && deltaDeleted.length === 0) return base;
              const delSet = new Set(deltaDeleted);
              const changedById = new Map(deltaNodes.map((n) => [n.id, n]));
              const seen = new Set<number>();
              const next: TrackrNode[] = [];
              for (const existing of base) {
                if (delSet.has(existing.id)) continue;
                const upd = changedById.get(existing.id);
                if (upd) {
                  seen.add(existing.id);
                  const dirty =
                    isBodyDirtyFor(normUrl, snap.workspace.id, existing.id) ||
                    (isBodyDirty ? isBodyDirty(existing.id) : false);
                  next.push(dirty ? { ...upd, body_md: existing.body_md, body_omitted: false } : upd);
                } else {
                  next.push(existing);
                }
              }
              for (const upd of deltaNodes) {
                if (!seen.has(upd.id) && !delSet.has(upd.id)) next.push(upd);
              }
              return next;
            };

            const mergedNodesList = mergeNodesList(hydratedFromCache ? nodes() : snap.nodes);
            const mergedBlocksList =
              deltaBlocks.length > 0 || deltaDeletedBlocks.length > 0
                ? mergeDeltaBlocks(hydratedFromCache ? allBlocks() : (snap.blocks ?? []), deltaBlocks, deltaDeletedBlocks)
                : (hydratedFromCache ? allBlocks() : (snap.blocks ?? []));

            // Self-healing guard: if a deep-link hash points at a node not present even after
            // delta merge (e.g., DB reset on the same origin), fall through to full `/bootstrap`.
            const postDeltaIds = new Set(mergedNodesList.map((n) => n.id));
            const missingDeepLink =
              initialHashNodeId !== null && !postDeltaIds.has(initialHashNodeId);
            if (!missingDeepLink) {
              if (!hydratedFromCache) {
                const mergedSnap = {
                  ...snap,
                  nodes: mergedNodesList,
                  blocks: mergedBlocksList,
                  seq: typeof delta.seq === "number" ? delta.seq : snap.seq,
                };
                applySnapshot(mergedSnap, { allowPartialTabs: true });
              } else {
                if (deltaNodes.length > 0 || deltaDeleted.length > 0) {
                  setRawNodes((prev) =>
                    reconcileNodesById(prev, applyOfflineOpsToNodes(normUrl, snap.workspace.id, mergedNodesList)),
                  );
                }
                if (deltaBlocks.length > 0 || deltaDeletedBlocks.length > 0) {
                  setAllBlocks((prev) => reconcileBlocksById(prev, mergedBlocksList));
                }
              }
              networkDone = true;
              void patchVaultSnapshotDelta(normUrl, undefined, snap.workspace.id, {
                changedNodes: deltaNodes,
                deletedNodeIds: deltaDeleted,
                changedBlocks: deltaBlocks,
                deletedBlockIds: deltaDeletedBlocks,
                seq: delta.seq,
              });
              setKnownAttachmentNodeIds(snap.attachmentNodeIds ?? null);
              setLastSyncedEventSeq(typeof delta.seq === "number" ? delta.seq : snap.seq);
              setEventCursorReady(true);
              setConnected(true);
              persistLastVault(normUrl);
              saveLastSession({ url: normUrl, workspaceId: snap.workspace.id });
              flush();
              if (initialHashNodeId !== null) {
                const target = nodes().find((n) => n.id === initialHashNodeId);
                if (target) {
                  setSuppressHashPush(true);
                  try {
                    openNode(target);
                  } finally {
                    setSuppressHashPush(false);
                  }
                }
              }
              return;
            }
          }
        }
      }
      const fetchInitial = async () => {
        let boot: Awaited<ReturnType<TrackrClient["bootstrap"]>> | null = null;
        if (!isRelayVaultUrl(normUrl) && !isLocalVaultUrl(normUrl)) {
          const cachedBoot =
            typeof window !== "undefined" ? window.__trackrBootBootstrap : undefined;
          if (
            cachedBoot &&
            cachedBoot.url === normUrl &&
            cachedBoot.includeBodies === mobileBootstrapMode &&
            (cachedBoot.wsId === preferredWsId ||
              (preferredWsId === undefined && cachedBoot.wsId === undefined))
          ) {
            window.__trackrBootBootstrap = undefined;
            boot = cachedBoot.data;
          } else {
            try {
              boot = await c.bootstrap(preferredWsId, {
                includeBodies: mobileBootstrapMode,
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (!msg.includes("404")) throw err;
            }
          }
        }
        const meta = boot
          ? { version: boot.version, workspaces: boot.workspaces ?? [] }
          : await c.meta();
        return { boot, meta };
      };

      let initial: Awaited<ReturnType<typeof fetchInitial>>;
      try {
        initial = await fetchInitial();
      } catch (err) {
        if (isStale()) return;
        if (isAuthError(err) && (await tryAdoptSavedSession(normUrl))) {
          if (isStale()) return;
          initial = await fetchInitial();
        } else {
          throw err;
        }
      }
      if (isStale()) return;
      const { boot, meta } = initial;
      const targetOrigin = serverOrigin(normUrl);
      const authedUsername =
        (meta as { user?: { username?: string } | null }).user?.username ??
        (boot as { user?: { username?: string } | null } | null)?.user?.username ??
        (typeof window !== "undefined" && targetOrigin && targetOrigin === window.location?.origin
          ? bootMeta?.user?.username
          : undefined);
      if (targetOrigin && authedUsername) {
        setSnapshotUserScope(targetOrigin, authedUsername);
      } else if (targetOrigin && (meta as { user?: unknown }).user === null) {
        setSnapshotUserScope(targetOrigin, "");
      }
      networkDone = true;
      setKnownAttachmentNodeIds(boot?.attachment_node_ids ?? null);
      setServerWorkspaces(meta.workspaces ?? []);
      const ws =
        (preferredWsId !== undefined
          ? meta.workspaces.find((w) => w.id === preferredWsId)
          : undefined) ??
        (boot?.workspace_id ? meta.workspaces.find((w) => w.id === boot.workspace_id) : undefined) ??
        meta.workspaces[0] ??
        null;
      setWorkspace(ws);
      setServerVersion(meta.version);
      setConnected(true);
      persistLastVault(normUrl);
      if (ws) {
        if (!hydratedFromCache) setBlocksLoaded(false);
        saveLastSession({ url: normUrl, workspaceId: ws.id });
        setStorageVault(normUrl, ws.id);
        loadRecent();
        const useBoot = !!boot && boot.workspace_id === ws.id;
        const [mRes, nRes] = useBoot
          ? [{ models: boot!.models ?? [] }, { nodes: boot!.nodes ?? [] }]
          : await Promise.all([
              c.listModels(ws.id),
              c.listNodes(ws.id, { includeBodies: mobileBootstrapMode }),
            ]);
        if (isStale()) return;
        setModels(mRes.models);
        // Preserve any queued offline ops and in-flight/dirty local bodies so reconnect never
        // clobbers unsaved local edits with stale server data.
        const overlaidNodes = applyOfflineOpsToNodes(normUrl, ws.id, nRes.nodes);
        const preserveDirtyBodies = (prev: TrackrNode[], incoming: TrackrNode[]): TrackrNode[] => {
          const prevById = new Map(prev.map((n) => [n.id, n]));
          return incoming.map((n) => {
            const dirty = isBodyDirtyFor(normUrl, ws.id, n.id) || (isBodyDirty ? isBodyDirty(n.id) : false);
            if (!dirty) return n;
            const localBody =
              latestDirtyBodyFor(normUrl, ws.id, n.id) ??
              bodyOf?.(n.id) ??
              prevById.get(n.id)?.body_md;
            return localBody !== undefined ? { ...n, body_md: localBody, body_omitted: false } : n;
          });
        };
        let effectiveNodes: TrackrNode[] = overlaidNodes;
        setRawNodes((prev) => {
          const merged = preserveDirtyBodies(prev, overlaidNodes);
          effectiveNodes = merged;
          return hydratedFromCache ? reconcileNodesById(prev, merged) : merged;
        });

        // The vault's settings hold its pinned pages, sidebar order and default
        // page template. Ids once kept in browser storage are taken once, by
        // the first vault opened without them, and the browser keys removed.
        const wsPrefs = parseFlatDcf(ws.settings_dcf || "");
        const nodeIds = new Set(effectiveNodes.map((n) => n.id));
        const legacyPinned = takeLegacyIds("trackr.pinned.v1");
        const legacyOrder = takeLegacyIds("trackr.sidebarOrder.v1");
        const prefPatch: WorkspaceSettingsPatch = {};
        if (wsPrefs.pinned !== undefined) {
          setPinnedIdsRaw(idList(wsPrefs.pinned));
        } else {
          const imported = (legacyPinned ?? []).filter((id) => nodeIds.has(id));
          setPinnedIdsRaw(imported);
          if (imported.length > 0) prefPatch.pinned = imported;
        }
        setDefaultPageTemplateIdRaw((wsPrefs.default_page_template ?? "").trim());
        const liveTplId = Number((wsPrefs.templates_node_id ?? "").trim());
        let validLiveTplId = Number.isFinite(liveTplId) && liveTplId > 0 && nodeIds.has(liveTplId) ? liveTplId : null;
        setTemplatesNodeIdRaw(validLiveTplId);
        setActiveTemplatesFolder(validLiveTplId, effectiveNodes);

        // One-time safe migration: promote any legacy scoped models to global (with
        // namespace qualification on collision) and move legacy `_page_template`
        // pages into the root `Templates` folder.
        const hasLegacyScoped = mRes.models.some((m) => m.scope_node_id != null);
        const legacyTemplates = effectiveNodes.filter((n) => isLegacyTemplateNode(n) && !isTrashedNode(n));
        if (hasLegacyScoped || legacyTemplates.length > 0) {
          void (async () => {
            try {
              if (hasLegacyScoped) {
                const res = await c.promoteModelsGlobal(ws.id);
                if (!isStale() && res.promoted > 0) {
                  const freshModels = (await c.listModels(ws.id)).models;
                  if (!isStale()) setModels(freshModels);
                }
              }
              if (legacyTemplates.length > 0 && !isStale()) {
                let folderId = validLiveTplId;
                if (!folderId) {
                  const existingFolder = effectiveNodes.find(
                    (n) =>
                      n.parent_id === null &&
                      !isTrashedNode(n) &&
                      !isLegacyTemplateNode(n) &&
                      n.title.trim().toLowerCase() === "templates",
                  );
                  if (existingFolder) {
                    folderId = existingFolder.id;
                  } else {
                    const createdFolder = await c.createNode(ws.id, {
                      title: "Templates",
                      parent_id: null,
                      body_md: "",
                      view_mode: "text",
                    });
                    if (isStale()) return;
                    folderId = createdFolder.id;
                    setRawNodes((prev) =>
                      prev.some((x) => x.id === createdFolder.id) ? prev : [...prev, createdFolder],
                    );
                  }
                  validLiveTplId = folderId;
                  setTemplatesNodeIdRaw(folderId);
                  persistWorkspaceSettings({ templatesNodeId: folderId });
                }
                for (const lt of legacyTemplates) {
                  if (isStale()) return;
                  if (lt.id === folderId) continue;
                  const updated = await c.updateNode(ws.id, lt.id, {
                    parent_id: folderId,
                    props: { _page_template: null, _template_collection: null },
                  });
                  if (!isStale()) {
                    setRawNodes((prev) => prev.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)));
                  }
                }
              }
            } catch {
              // Read-only / offline vault: leave legacy items readable as-is.
            }
          })();
        }
        if (wsPrefs.sidebar_order !== undefined) {
          setSidebarOrderRaw(idList(wsPrefs.sidebar_order));
        } else {
          const imported = (legacyOrder ?? []).filter((id) => nodeIds.has(id));
          setSidebarOrderRaw(imported);
          if (imported.length > 0) prefPatch.sidebarOrder = imported;
        }
        // Vim mode lives on the device. A vault that still holds it hands it
        // to a device that has not chosen yet, then forgets it.
        if (wsPrefs.vim_mode !== undefined) {
          if (loadSavedVimMode() === null) {
            const v = wsPrefs.vim_mode.trim().toLowerCase();
            const on = v === "true" || v === "1";
            setVimMode(on);
            saveVimMode(on);
          }
          prefPatch.dropVimMode = true;
        }
        // Snapshot latest event cursor for live multi-tab / external sync
        if (useBoot && typeof boot!.event_seq === "number") {
          setLastSyncedEventSeq(boot!.event_seq);
          setEventCursorReady(true);
        } else {
          setEventCursorReady(false);
          void drainEventCursor(c, ws.id, 0)
            .then((latestSeq) => {
              if (isStale()) return;
              setLastSyncedEventSeq(latestSeq);
              setEventCursorReady(true);
            })
            .catch(() => {
              if (isStale()) return;
              setEventCursorReady(true);
            });
        }

        const loadedById: Record<number, ModelForm> = {};
        let loadedBlocks: PageBlock[];
        if (useBoot) {
          loadedBlocks = boot!.blocks ?? [];
          for (const [k, v] of Object.entries(boot!.forms_by_model_id ?? {})) {
            const id = Number(k);
            if (Number.isFinite(id) && v) loadedById[id] = v;
          }
        } else {
          const [bRes, formEntries] = await Promise.all([
            c.listAllBlocks(ws.id),
            Promise.all(
              mRes.models.map(async (m) => {
                try {
                  return [m.id, await c.getModelForm(ws.id, m.name, m.scope_node_id)] as const;
                } catch {
                  return null;
                }
              }),
            ),
          ]);
          if (isStale()) return;
          loadedBlocks = bRes.blocks;
          for (const entry of formEntries) {
            if (entry) loadedById[entry[0]] = entry[1];
          }
        }
        setAllBlocks((prev) => (hydratedFromCache ? reconcileBlocksById(prev, loadedBlocks) : loadedBlocks));
        setBlocksLoaded(true);
        setFormsByModelId(loadedById);
        // With single-request bootstrap there is no await between setWorkspace/setRawNodes
        // and reading workspace()/nodes(); flush so memos and persistWorkspaceSettings see them.
        flush();
        if (Object.keys(prefPatch).length > 0) persistWorkspaceSettings(prefPatch);
        const liveIds = new Set(nodes().map((n) => n.id));
        const staleIds = new Set(
          [...recentIds(), ...pinnedIds()].filter((id) => !liveIds.has(id)),
        );
        pruneNodeIdsFromHistory(staleIds);

        const hasPendingOffline = countOfflineEditsFor(normUrl, ws.id) > 0 || hasDirtyBodiesFor(normUrl, ws.id);
        if (!hasPendingOffline) {
          void writeVaultSnapshot({
            url: normUrl,
            workspaceId: ws.id,
            version: meta.version,
            workspace: ws,
            serverWorkspaces: meta.workspaces ?? [ws],
            models: mRes.models,
            nodes: nRes.nodes,
            blocks: loadedBlocks,
            formsByModelId: loadedById,
            seq: useBoot && typeof boot?.event_seq === "number" ? boot.event_seq : undefined,
            metaSig: useBoot ? boot?.meta_sig : undefined,
            attachmentNodeIds: useBoot ? boot?.attachment_node_ids : undefined,
          });
        }

        // When silently reconnecting to the same already-open workspace, preserve the user's
        // open tabs and scroll position instead of resetting them.
        if (!(hadLoadedView && prevWsId === ws.id)) {
          // The page open last, else the first top-level page.
          const rootPage =
            (preferredPageId !== undefined && liveIds.has(preferredPageId)
              ? effectiveNodes.find((n) => n.id === preferredPageId)
              : undefined) ??
            effectiveNodes.find((n) => n.parent_id === null && liveIds.has(n.id) && !isTemplateNode(n)) ??
            effectiveNodes[0] ??
            null;

          if (rootPage) {
            const savedTabs = readSavedTabsOnce(ws.id);
            const restored =
              savedTabs &&
              reconcileSavedTabs(
                savedTabs,
                liveIds,
                new Map(effectiveNodes.map((n) => [n.id, n.parent_id])),
                new Map(allBlocks().map((b) => [b.id, b.container_id])),
                rootPage.id,
              );
            if (restored) {
              setTabs(restored.tabs);
              setActiveTabId(restored.activeTabId);
              setSplitTabId(restored.splitTabId);
              setSplitRatio(restored.splitRatio);
              setActivePane("primary");
            } else {
              const id = makeTabId();
              setTabs([
                {
                  id,
                  containerId: rootPage.id,
                  containerTab: "page",
                  expandedBlockId: null,
                  openNodeId: null,
                },
              ]);
              setActiveTabId(id);
              setSplitTabId(null);
            }
            // Honor direct URL deep-link (#node/<id>) if present on initial load.
            // Read the hash first: flushing runs the title/hash sync effect, which rewrites it.
            // Solid batches writes, so flush before openNode reads the nodes and tabs set above.
            const hashNodeId = initialHashNodeId ?? parseNodeIdFromHash(window.location.hash);
            if (hashNodeId !== null) setSuppressHashPush(true);
            try {
              flush();
            } finally {
              setSuppressHashPush(false);
            }
            if (hashNodeId !== null && liveIds.has(hashNodeId)) {
              const hashTarget = effectiveNodes.find((n) => n.id === hashNodeId);
              if (hashTarget) {
                setSuppressHashPush(true);
                try {
                  openNode(hashTarget);
                } finally {
                  setSuppressHashPush(false);
                }
              }
            }
          } else {
            setTabs([]);
            setActiveTabId("");
            setSplitTabId(null);
          }
        }
      }
    } catch (e) {
      if (isStale()) return;
      networkDone = true;
      setConnected(false);
      if (isAuthError(e)) {
        // Never hydrate from cached snapshots on 401; wipe any cached view already hydrated & purge caches.
        if (hydratedFromCache) {
          clearVaultMemoryOnAuthFailure();
        }
        void purgeAuthCaches();
        setGlobalError("Session expired — reload to sign in.");
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("trackr:auth-required", { detail: { url: normUrl } }));
        }
      } else {
        if (!hydratedFromCache) {
          const snap = await snapPromise;
          if (isStale()) return;
          applySnapshot(snap, { allowPartialTabs: true });
        }
        if (hydratedFromCache) {
          if (!silent) showToast("Offline — showing cached vault");
        } else {
          setGlobalError(e instanceof Error ? e.message : String(e));
        }
      }
    } finally {
      if (!isStale() && !silent) setConnecting(false);
    }
  }

  let probing = false;
  async function probeAndReconnect(opts?: { silent?: boolean }): Promise<"connected" | "auth" | "offline"> {
    if (probing) return connected() ? "connected" : "offline";
    const normUrl = normalizeVaultUrl(activeUrl());
    if (!normUrl || isLocalVaultUrl(normUrl) || isRelayVaultUrl(normUrl)) {
      return connected() ? "connected" : "offline";
    }
    probing = true;
    try {
      const c = client();
      try {
        await c.probeMeta();
      } catch (err) {
        if (isAuthError(err)) {
          if (await tryAdoptSavedSession(normUrl)) {
            await c.probeMeta();
          } else {
            setGlobalError("Session expired — reload to sign in.");
            return "auth";
          }
        } else {
          return "offline";
        }
      }
      // Fast path: when the workspace is already loaded, catch up via eventsDelta
      // instead of re-downloading the entire vault bootstrap after a brief drop.
      if (workspace() !== null && nodes().length > 0 && catchUpViaDelta) {
        const deltaRes = await catchUpViaDelta();
        if (deltaRes === "ok") {
          setConnected(true);
          setGlobalError("");
          return "connected";
        }
      }
      await connectTo(normUrl, workspace()?.id, undefined, {
        silent: opts?.silent ?? true,
        preserveView: workspace() !== null && nodes().length > 0,
      });
      return connected() ? "connected" : "offline";
    } catch (err) {
      if (isAuthError(err)) {
        setGlobalError("Session expired — reload to sign in.");
        return "auth";
      }
      return "offline";
    } finally {
      probing = false;
    }
  }

  return {
    addServer, removeServer, handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, refreshPageBlocks, reloadWorkspaceData, connectTo, probeAndReconnect,
  };
}
