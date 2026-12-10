// Vault and workspace connections: the saved vault list, workspace create,
// rename and delete, reloading blocks and nodes, and connecting to a vault.

import { flush, type Accessor, type Setter } from "solid-js";
import {
  isTemplateNode,
  parseFlatDcf,
  TrackrClient,
  type PageBlock,
  type Model,
  type ModelForm,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "../api";
import { parseNodeIdFromHash } from "../paletteHelpers";
import { serverOrigin } from "../servers";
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
import { type NodesUpdate } from "./workspaceHelpers";
import type { WorkspaceSettingsPatch } from "./workspaceSettings";
import { loadSavedVimMode, saveVimMode, setStorageVault, takeLegacyIds } from "../workspacePrefs";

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
  setNodes: (next: NodesUpdate) => void;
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
}

export function createVaultConnectionActions(deps: VaultConnectionDeps) {
  const {
    setVaults, vaults, setVaultOpen, setAppSettingsOpen, showToast, activeUrl, setActiveUrl,
    setConnected, setWorkspace, setServerWorkspaces, setNodes, setAllBlocks, setModels,
    setFormsByModelId, setTabs, setActiveTabId, connected, client, workspace, serverWorkspaces,
    setRawNodes, setConnecting, setGlobalError, setServerVersion, setBlocksLoaded, setPinnedIdsRaw, loadRecent,
    setDefaultPageTemplateIdRaw, setSidebarOrderRaw, setVimMode, persistWorkspaceSettings,
    drainEventCursor, nodes, recentIds, pinnedIds, pruneNodeIdsFromHistory, allBlocks,
    setSplitTabId, setSplitRatio, setActivePane, openNode, getCachedClient,
    setCachedClient, setEventCursorReady, setLastSyncedEventSeq, setSuppressHashPush,
  } = deps;

  function saveVaults(list: VaultConnection[]) {
    setVaults(list);
    try {
      localStorage.setItem(VAULTS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }

  function addAndConnectVault(rawLabel: string, rawUrl: string, closePopover = true) {
    const url = normalizeVaultUrl(rawUrl);
    if (!url) return;
    const label = rawLabel.trim() || url.replace(/^https?:\/\//i, "");
    const next = [
      ...vaults().filter((v) => normalizeVaultUrl(v.url) !== url),
      { label, url },
    ];
    saveVaults(next);
    if (closePopover) {
      setVaultOpen(false);
      setAppSettingsOpen(false);
    }
    void connectTo(url);
  }

  /** Adds a server to the switcher's list without leaving the open vault. */
  function addServer(label: string, url: string) {
    const norm = normalizeVaultUrl(url);
    if (!norm) return;
    saveVaults([...vaults().filter((v) => normalizeVaultUrl(v.url) !== norm), { label: label.trim() || norm, url: norm }]);
  }

  /** Drops every saved address on origin from the switcher's list. */
  function removeServer(origin: string) {
    saveVaults(vaults().filter((v) => serverOrigin(v.url) !== origin));
  }

  function renameVault(url: string, nextLabel: string) {
    const clean = nextLabel.trim();
    if (!clean) return;
    const norm = normalizeVaultUrl(url);
    saveVaults(
      vaults().map((v) =>
        normalizeVaultUrl(v.url) === norm ? { ...v, label: clean } : v,
      ),
    );
    showToast(`Renamed server to "${clean}"`);
  }

  function removeVault(url: string) {
    const norm = normalizeVaultUrl(url);
    const removed = vaults().find((v) => normalizeVaultUrl(v.url) === norm);
    const next = vaults().filter((v) => normalizeVaultUrl(v.url) !== norm);
    saveVaults(next);

    if (normalizeVaultUrl(activeUrl()) === norm) {
      if (next.length > 0) {
        void connectTo(next[0].url);
      } else {
        setActiveUrl("");
        setConnected(false);
        setWorkspace(null);
        setServerWorkspaces([]);
        setNodes([]);
        setAllBlocks([]);
        setModels([]);
        setFormsByModelId({});
        setTabs([]);
        setActiveTabId("");
      }
    }
    showToast(`Removed "${removed?.label || url}"`);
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
    try {
      const [nRes, bRes] = await Promise.all([client().listNodes(ws.id), client().listAllBlocks(ws.id)]);
      setRawNodes((prev) => reconcileNodesById(prev, nRes.nodes));
      setAllBlocks((prev) => reconcileBlocksById(prev, bRes.blocks));
    } catch {
      // The regular event sync catches up.
    }
  }

  async function loadAllWorkspaceBlocks(c: TrackrClient, wsId: number) {
    const res = await c.listAllBlocks(wsId);
    setAllBlocks(res.blocks);
  }

  async function connectTo(url: string, preferredWsId?: number, preferredPageId?: number) {
    const normUrl = normalizeVaultUrl(url);
    if (!normUrl) {
      setConnecting(false);
      setConnected(false);
      return;
    }
    setActiveUrl(normUrl);
    setCachedClient(new TrackrClient(normUrl));
    setConnecting(true);
    setGlobalError("");
    try {
      const c = getCachedClient();
      const meta = await c.meta();
      setServerWorkspaces(meta.workspaces ?? []);
      const ws =
        (preferredWsId !== undefined
          ? meta.workspaces.find((w) => w.id === preferredWsId)
          : undefined) ??
        meta.workspaces[0] ??
        null;
      setWorkspace(ws);
      setServerVersion(meta.version);
      setConnected(true);
      if (ws) {
        setBlocksLoaded(false);
        saveLastSession({ url: normUrl, workspaceId: ws.id });
        setStorageVault(normUrl, ws.id);
        loadRecent();
        const [mRes, nRes] = await Promise.all([c.listModels(ws.id), c.listNodes(ws.id)]);
        setModels(mRes.models);
        setRawNodes(nRes.nodes);

        // The vault's settings hold its pinned pages, sidebar order and default
        // page template. Ids once kept in browser storage are taken once, by
        // the first vault opened without them, and the browser keys removed.
        const wsPrefs = parseFlatDcf(ws.settings_dcf || "");
        const nodeIds = new Set(nRes.nodes.map((n) => n.id));
        const idList = (raw: string) =>
          raw
            .split(",")
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isFinite(n) && n > 0);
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
        if (Object.keys(prefPatch).length > 0) persistWorkspaceSettings(prefPatch);
        // Snapshot latest event cursor for live multi-tab / external sync
        setEventCursorReady(false);
        void drainEventCursor(c, ws.id, 0)
          .then((latestSeq) => {
            setLastSyncedEventSeq(latestSeq);
            setEventCursorReady(true);
          })
          .catch(() => {
            setEventCursorReady(true);
          });

        const loadedById: Record<number, ModelForm> = {};
        const [, formEntries] = await Promise.all([
          loadAllWorkspaceBlocks(c, ws.id),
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
        setBlocksLoaded(true);
        const liveIds = new Set(nodes().map((n) => n.id));
        const staleIds = new Set(
          [...recentIds(), ...pinnedIds()].filter((id) => !liveIds.has(id)),
        );
        pruneNodeIdsFromHistory(staleIds);
        for (const entry of formEntries) {
          if (entry) loadedById[entry[0]] = entry[1];
        }
        setFormsByModelId(loadedById);

        // The page open last, else the first top-level page.
        const rootPage =
          (preferredPageId !== undefined && liveIds.has(preferredPageId)
            ? nRes.nodes.find((n) => n.id === preferredPageId)
            : undefined) ??
          nRes.nodes.find((n) => n.parent_id === null && liveIds.has(n.id) && !isTemplateNode(n)) ??
          nRes.nodes[0] ??
          null;

        if (rootPage) {
          const savedTabs = loadSavedTabsState(normUrl, ws.id);
          const restored =
            savedTabs &&
            reconcileSavedTabs(
              savedTabs,
              liveIds,
              new Map(nRes.nodes.map((n) => [n.id, n.parent_id])),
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
                browseBaseModel: "",
              },
            ]);
            setActiveTabId(id);
            setSplitTabId(null);
          }
          // Honor direct URL deep-link (#node/<id>) if present on initial load.
          // Read the hash first: flushing runs the title/hash sync effect, which rewrites it.
          // Solid batches writes, so flush before openNode reads the nodes and tabs set above.
          const hashNodeId = parseNodeIdFromHash(window.location.hash);
          if (hashNodeId !== null) setSuppressHashPush(true);
          try {
            flush();
          } finally {
            setSuppressHashPush(false);
          }
          if (hashNodeId !== null && liveIds.has(hashNodeId)) {
            const hashTarget = nRes.nodes.find((n) => n.id === hashNodeId);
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
    } catch (e) {
      setConnected(false);
      setGlobalError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  }

  return {
    addAndConnectVault, addServer, removeServer, renameVault, removeVault, handleCreateWorkspace, handleRenameWorkspace,
    handleDeleteWorkspace, refreshPageBlocks, reloadWorkspaceData, connectTo,
  };
}
