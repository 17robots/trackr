// Direct-to-Relay offline-first TrackrClient subclass.
//
// Lets the entire Trackr SolidJS UI (mobile PWA, Capacitor iOS/Android, or any
// browser tab) open a `relay://<vault_uid>` vault directly with ZERO desktop
// server: every read/write runs instantly against IndexedDB (`relayLocalStore.ts`)
// and syncs encrypted deltas & blobs with `trackr relay` via WebCrypto.

import {
  TrackrClient,
  type MadePage,
  type NewPageInput,
  type TrashedBlock,
  type TrashStep,
  type TrashRestored,
} from "../api/client";
import type {
  Attachment,
  Model,
  ModelForm,
  PageBlock,
  PropValue,
  RelayDeviceInfo,
  RelaySyncStatus,
  TrackrNode,
  Workspace,
  WorkspaceBootstrapResponse,
} from "../api/types";
import { DirectRelayClient } from "./relayDirectClient";
import { sealEnvelopeB64 } from "./relayCrypto";
import {
  allocDeviceId,
  apiValueToPropRow,
  cacheRelayBlobObjectUrl,
  createEmptyLocalRelayState,
  deleteLocalRelayVaultData,
  exportFullStateBatchJson,
  getIdbRevStorageKey,
  getStoredRelayStateRev,
  hydrateNode,
  hydrateNodes,
  hydrateRelayBlobUrls,
  listAttachmentsFromState,
  listBlocksFromState,
  listModelsFromState,
  listWorkspacesFromState,
  loadRelayProfiles,
  putLocalRelayBlob,
  putLocalRelayKeys,
  readLocalRelayState,
  recordPendingChange,
  relayBlobUrl,
  removeRelayProfile,
  resolveLocalRelayKeys,
  saveRelayProfile,
  sha256Hex,
  syncLocalRelayState,
  uncacheRelayBlobObjectUrl,
  vaultUidFromRelayUrl,
  writeLocalRelayState,
  type LocalRelayVaultState,
  type RawAttachmentRow,
  type RawBlockRow,
  type RawModelRow,
  type RawNodeRow,
  type RawWorkspaceRow,
} from "./relayLocalStore";

const MAX_OBJECT_URLS = 100;

export class RelayLocalClient extends TrackrClient {
  readonly vaultUid: string;
  protected statePromise: Promise<LocalRelayVaultState> | null = null;
  protected stateRevLoaded = 0;
  private stateDirty = false;
  private syncInFlight: Promise<void> | null = null;
  private lastHeadPollMs = 0;
  private objectUrls = new Map<string, string>();
  private readonly tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  private syncChannel: BroadcastChannel | null = null;
  private storageListener: ((ev: StorageEvent) => void) | null = null;

  constructor(relayVaultUrl: string) {
    super(relayVaultUrl);
    this.vaultUid = vaultUidFromRelayUrl(relayVaultUrl);
    this.attachCrossTabSync();
  }

  protected get storageVaultUid(): string {
    return this.vaultUid;
  }

  private attachCrossTabSync(): void {
    if (typeof BroadcastChannel !== "undefined") {
      try {
        const ch = new BroadcastChannel("trackr-live-sync");
        ch.addEventListener("message", (ev: MessageEvent) => {
          const msg = ev.data as {
            type?: string;
            vaultUid?: string;
            url?: string;
            sender?: string;
          } | null;
          if (!msg || msg.sender === this.tabId) return;
          if (
            msg.vaultUid === this.storageVaultUid ||
            (msg.url && msg.url.replace(/\/+$/, "") === this.baseUrl)
          ) {
            this.invalidateStateCache();
          }
        });
        this.syncChannel = ch;
      } catch {
        this.syncChannel = null;
      }
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const onStorage = (ev: StorageEvent) => {
        if (ev.key === getIdbRevStorageKey(this.storageVaultUid)) {
          this.invalidateStateCache();
        }
      };
      window.addEventListener("storage", onStorage);
      this.storageListener = onStorage;
    }
  }

  /** Invalidates the in-memory vault cache so the next read/write reloads fresh IndexedDB state. */
  invalidateStateCache(): void {
    this.stateDirty = true;
    this.statePromise = null;
  }

  dispose(): void {
    this.revokeObjectUrls();
    if (this.syncChannel) {
      try {
        this.syncChannel.close();
      } catch {
        // ignore close errors
      }
      this.syncChannel = null;
    }
    if (this.storageListener && typeof window !== "undefined") {
      window.removeEventListener("storage", this.storageListener);
      this.storageListener = null;
    }
  }

  private broadcastStateUpdate(state: LocalRelayVaultState): void {
    if (!this.syncChannel) return;
    try {
      this.syncChannel.postMessage({
        type: "relay-state-updated",
        vaultUid: state.profile.vaultUid,
        url: this.baseUrl,
        rev: state.rev ?? 0,
        sender: this.tabId,
      });
    } catch {
      // ignore closed channel
    }
  }

  private createTrackedObjectUrl(key: string, blob: Blob, hash?: string, vaultUid?: string): string {
    const existing = this.objectUrls.get(key);
    if (existing) {
      this.objectUrls.delete(key);
      this.objectUrls.set(key, existing);
      if (hash && vaultUid) cacheRelayBlobObjectUrl(vaultUid, hash, existing);
      return existing;
    }
    const url = URL.createObjectURL(blob);
    this.objectUrls.set(key, url);
    if (hash && vaultUid) cacheRelayBlobObjectUrl(vaultUid, hash, url);
    while (this.objectUrls.size > MAX_OBJECT_URLS) {
      const oldest = this.objectUrls.entries().next().value as [string, string] | undefined;
      if (!oldest) break;
      this.objectUrls.delete(oldest[0]);
      const oldestHash = oldest[0].split(":")[0];
      if (oldestHash) uncacheRelayBlobObjectUrl(this.storageVaultUid, oldestHash);
      try {
        URL.revokeObjectURL(oldest[1]);
      } catch {
        // ignore revoke errors
      }
    }
    return url;
  }

  revokeObjectUrls(): void {
    for (const url of this.objectUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore revoke errors
      }
    }
    this.objectUrls.clear();
    uncacheRelayBlobObjectUrl(this.storageVaultUid);
  }

  protected async getState(): Promise<LocalRelayVaultState> {
    const storedRev = getStoredRelayStateRev(this.storageVaultUid);
    if (this.stateDirty || (storedRev > 0 && storedRev > this.stateRevLoaded)) {
      this.stateDirty = false;
      this.statePromise = null;
    }
    if (!this.statePromise) {
      this.statePromise = (async () => {
        const existing = await readLocalRelayState(this.vaultUid);
        if (existing) {
          this.stateRevLoaded = Math.max(existing.rev ?? 0, getStoredRelayStateRev(this.storageVaultUid));
          return existing;
        }
        const prof = loadRelayProfiles().find((p) => p.vaultUid === this.vaultUid);
        if (!prof) {
          throw new Error(`No local E2EE Relay profile found for vault ${this.vaultUid}`);
        }
        const fresh = createEmptyLocalRelayState(prof);
        await writeLocalRelayState(fresh);
        this.stateRevLoaded = fresh.rev ?? 0;
        return fresh;
      })();
    }
    return this.statePromise;
  }

  protected scheduleSync(state: LocalRelayVaultState): void {
    if (this.syncInFlight) return;
    this.syncInFlight = syncLocalRelayState(state)
      .then(() => {
        this.stateRevLoaded = Math.max(this.stateRevLoaded, state.rev ?? 0);
        this.broadcastStateUpdate(state);
      })
      .catch(() => undefined)
      .finally(() => {
        this.syncInFlight = null;
      });
  }

  private async persistAndSync(state: LocalRelayVaultState): Promise<void> {
    await writeLocalRelayState(state);
    this.stateRevLoaded = state.rev ?? this.stateRevLoaded;
    this.broadcastStateUpdate(state);
    this.scheduleSync(state);
  }

  override async meta(): ReturnType<TrackrClient["meta"]> {
    const state = await this.getState();
    // Run an initial sync when online so a freshly joined mobile device hydrates immediately.
    await syncLocalRelayState(state);
    return {
      name: "trackr-direct-relay",
      version: typeof __TRACKR_APP_VERSION__ === "string" ? __TRACKR_APP_VERSION__ : "0.0.0",
      protocol: "relay-e2ee-v1",
      auth: "none",
      workspaces: listWorkspacesFromState(state),
    };
  }

  override async bootstrap(
    wsId?: number,
    _opts?: { includeBodies?: "1" | "0" | "auto" },
  ): Promise<WorkspaceBootstrapResponse> {
    const metaRes = await this.meta();
    const state = await this.getState();
    void hydrateRelayBlobUrls(state);
    const targetWs =
      (wsId !== undefined && wsId > 0
        ? metaRes.workspaces.find((w) => w.id === wsId)
        : undefined) ?? metaRes.workspaces[0];
    const activeWsId = targetWs?.id ?? 0;
    const models = activeWsId ? listModelsFromState(state, activeWsId) : [];
    const nodes = activeWsId ? (await this.listNodes(activeWsId)).nodes : [];
    const blocks = activeWsId ? listBlocksFromState(state, activeWsId) : [];
    return {
      name: metaRes.name,
      version: metaRes.version,
      protocol: metaRes.protocol,
      auth: metaRes.auth,
      workspace_id: activeWsId,
      event_seq: state.eventSeq,
      bodies_included: true,
      workspaces: metaRes.workspaces,
      models,
      forms_by_model_id: {},
      nodes,
      blocks,
    };
  }

  override async listNodes(wsId: number): Promise<{ nodes: TrackrNode[] }> {
    const state = await this.getState();
    const rawList = Object.values(state.nodes).filter((n) => n.workspace_id === wsId);
    const nodes = hydrateNodes(state, rawList).sort((a, b) => a.id - b.id);
    return { nodes };
  }

  override async getNode(wsId: number, id: number): Promise<TrackrNode> {
    const state = await this.getState();
    const raw = state.nodes[String(id)];
    if (!raw || raw.workspace_id !== wsId) throw new Error("page not found");
    return hydrateNode(state, raw);
  }

  override async createPage(wsId: number, input: NewPageInput): Promise<MadePage> {
    const state = await this.getState();
    const now = new Date().toISOString();
    const id = allocDeviceId(state);
    const view = input.view_mode || "text";
    let body = input.body_md ?? "";
    if (view === "canvas" && !body.trim()) {
      body = '{\n\t"nodes": [],\n\t"edges": []\n}';
    }
    const raw: RawNodeRow = {
      id,
      workspace_id: wsId,
      parent_id: input.parent_id ?? null,
      kind: "container",
      title: input.title.trim() || "Untitled",
      body_md: body,
      view_mode: view,
      updated_at: now,
    };
    state.nodes[String(id)] = raw;
    recordPendingChange(state, "nodes", [id], raw, null, true);

    const madeBlocks: PageBlock[] = [];
    if (view === "collection" && !input.own_blocks) {
      const bid = allocDeviceId(state);
      const blk: RawBlockRow = {
        id: bid,
        workspace_id: wsId,
        container_id: id,
        kind: "collection",
        config_dcf: 'view = "table"\nscope = "local"\n',
        x: 0,
        y: 0,
        w: 12,
        h: 8,
        trashed: "",
        trash_before: "",
        trash_after: "",
      };
      state.container_blocks[String(bid)] = blk;
      recordPendingChange(state, "container_blocks", [bid], blk, null, true);
      madeBlocks.push({
        id: blk.id,
        workspace_id: blk.workspace_id,
        container_id: blk.container_id,
        kind: blk.kind,
        config_dcf: blk.config_dcf,
      });
    }

    if (input.models) {
      for (const mName of input.models) {
        const hit = Object.values(state.models).find(
          (m) => m.workspace_id === wsId && m.name === mName,
        );
        if (hit) {
          const nm = { node_id: id, model_id: hit.id };
          state.node_models[`${id}:${hit.id}`] = nm;
          recordPendingChange(state, "node_models", [id, hit.id], nm, null, true);
        }
      }
    }

    if (input.props) {
      for (const [k, v] of Object.entries(input.props)) {
        if (v === null || v === undefined) continue;
        const pr = apiValueToPropRow(wsId, id, k, v);
        state.node_props[`${id}:${k}`] = pr;
        recordPendingChange(state, "node_props", [id, k], pr, null, true);
      }
    }

    await this.persistAndSync(state);
    return { node: hydrateNode(state, raw), blocks: madeBlocks, pages: [] };
  }

  override async updateNode(
    wsId: number,
    id: number,
    patch: {
      title?: string;
      body_md?: string;
      view_mode?: string;
      parent_id?: number | null;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
  ): Promise<TrackrNode> {
    const state = await this.getState();
    const cur = state.nodes[String(id)];
    if (!cur || cur.workspace_id !== wsId) throw new Error("page not found");
    const before = { ...cur };
    const next: RawNodeRow = {
      ...cur,
      title: patch.title !== undefined ? patch.title : cur.title,
      body_md: patch.body_md !== undefined ? patch.body_md : cur.body_md,
      view_mode: patch.view_mode !== undefined ? patch.view_mode : cur.view_mode,
      parent_id: patch.parent_id !== undefined ? patch.parent_id : cur.parent_id,
      updated_at: new Date().toISOString(),
    };
    state.nodes[String(id)] = next;
    recordPendingChange(
      state,
      "nodes",
      [id],
      next,
      before,
      false,
    );

    if (patch.models !== undefined) {
      const wantedIds = new Set<number>();
      for (const mName of patch.models) {
        const hit = Object.values(state.models).find(
          (m) => m.workspace_id === wsId && m.name === mName,
        );
        if (hit) wantedIds.add(hit.id);
      }
      for (const [k, nm] of Object.entries(state.node_models)) {
        if (nm.node_id === id && !wantedIds.has(nm.model_id)) {
          delete state.node_models[k];
          recordPendingChange(state, "node_models", [id, nm.model_id], null, nm, false);
        }
      }
      for (const mid of wantedIds) {
        const k = `${id}:${mid}`;
        if (!state.node_models[k]) {
          const nm = { node_id: id, model_id: mid };
          state.node_models[k] = nm;
          recordPendingChange(state, "node_models", [id, mid], nm, null, true);
        }
      }
    }

    if (patch.props !== undefined) {
      for (const [key, val] of Object.entries(patch.props)) {
        const k = `${id}:${key}`;
        const prev = state.node_props[k] ?? null;
        if (val === null) {
          if (prev) {
            delete state.node_props[k];
            recordPendingChange(state, "node_props", [id, key], null, prev, false);
          }
        } else {
          const pr = apiValueToPropRow(wsId, id, key, val);
          state.node_props[k] = pr;
          recordPendingChange(
            state,
            "node_props",
            [id, key],
            pr,
            prev,
            prev === null,
          );
        }
      }
    }

    await this.persistAndSync(state);
    return hydrateNode(state, next);
  }

  override async trashItems(wsId: number, items: { nodeIds?: number[]; blockIds?: number[] }): Promise<TrashStep> {
    const state = await this.getState();
    const stamp = new Date().toISOString();
    const trashedNodes: TrackrNode[] = [];
    const trashedBlockIds: number[] = [];

    const childrenByParent = new Map<number, RawNodeRow[]>();
    for (const n of Object.values(state.nodes)) {
      if (n.workspace_id !== wsId || n.parent_id === null) continue;
      let list = childrenByParent.get(n.parent_id);
      if (!list) {
        list = [];
        childrenByParent.set(n.parent_id, list);
      }
      list.push(n);
    }
    const visited = new Set<number>();

    const markNode = (nid: number) => {
      if (visited.has(nid)) return;
      visited.add(nid);
      const raw = state.nodes[String(nid)];
      if (!raw || raw.workspace_id !== wsId) return;
      for (const [key, val] of [
        ["_trashed", "true"],
        ["_trashed_at", stamp],
      ] as const) {
        const k = `${nid}:${key}`;
        const prev = state.node_props[k] ?? null;
        const pr = apiValueToPropRow(wsId, nid, key, val);
        state.node_props[k] = pr;
        recordPendingChange(state, "node_props", [nid, key], pr, prev, prev === null);
      }
      trashedNodes.push(hydrateNode(state, raw));
      const children = childrenByParent.get(nid);
      if (children) {
        for (const child of children) markNode(child.id);
      }
    };

    for (const nid of items.nodeIds ?? []) markNode(nid);
    for (const bid of items.blockIds ?? []) {
      const blk = state.container_blocks[String(bid)];
      if (!blk || blk.workspace_id !== wsId) continue;
      const before = { ...blk };
      blk.trashed = stamp;
      recordPendingChange(state, "container_blocks", [bid], blk, before, false);
      trashedBlockIds.push(bid);
    }

    await this.persistAndSync(state);
    return { stamp, blocks: trashedBlockIds, hosts: [], nodes: trashedNodes };
  }

  override async restoreTrash(
    wsId: number,
    what: { stamp: string } | { nodeId: number } | { blockId: number },
  ): Promise<TrashRestored> {
    const state = await this.getState();
    const restoredNodes: TrackrNode[] = [];
    const restoredBlocks: PageBlock[] = [];

    const unmarkNode = (nid: number) => {
      const raw = state.nodes[String(nid)];
      if (!raw || raw.workspace_id !== wsId) return;
      for (const key of ["_trashed", "_trashed_at"]) {
        const k = `${nid}:${key}`;
        const prev = state.node_props[k];
        if (prev) {
          delete state.node_props[k];
          recordPendingChange(state, "node_props", [nid, key], null, prev, false);
        }
      }
      restoredNodes.push(hydrateNode(state, raw));
    };

    if ("nodeId" in what) {
      unmarkNode(what.nodeId);
    } else if ("stamp" in what) {
      for (const p of Object.values(state.node_props)) {
        if (p.key === "_trashed_at" && p.val_text === what.stamp) {
          unmarkNode(p.node_id);
        }
      }
      for (const b of Object.values(state.container_blocks)) {
        if (b.trashed === what.stamp) {
          const before = { ...b };
          b.trashed = "";
          recordPendingChange(state, "container_blocks", [b.id], b, before, false);
          restoredBlocks.push({
            id: b.id, workspace_id: b.workspace_id, container_id: b.container_id,
            kind: b.kind, config_dcf: b.config_dcf,
          });
        }
      }
    } else if ("blockId" in what) {
      const b = state.container_blocks[String(what.blockId)];
      if (b) {
        const before = { ...b };
        b.trashed = "";
        recordPendingChange(state, "container_blocks", [b.id], b, before, false);
        restoredBlocks.push({
          id: b.id, workspace_id: b.workspace_id, container_id: b.container_id,
          kind: b.kind, config_dcf: b.config_dcf,
        });
      }
    }

    await this.persistAndSync(state);
    return { hosts: [], nodes: restoredNodes, blocks: restoredBlocks };
  }

  override async listTrash(wsId: number): Promise<{ blocks: TrashedBlock[] }> {
    const state = await this.getState();
    const blocks: TrashedBlock[] = Object.values(state.container_blocks)
      .filter((b) => b.workspace_id === wsId && b.trashed)
      .map((b) => ({
        id: b.id,
        workspace_id: b.workspace_id,
        container_id: b.container_id,
        kind: b.kind,
        config_dcf: b.config_dcf,
        trashed_at: b.trashed,
        host_title: state.nodes[String(b.container_id)]?.title ?? "Page",
        host_trashed: state.node_props[`${b.container_id}:_trashed`]?.val_text === "true",
      }));
    return { blocks };
  }

  override async purgeTrash(wsId: number, items: { nodeIds?: number[]; blockIds?: number[] }): Promise<{ deleted: number }> {
    const state = await this.getState();
    let deleted = 0;
    for (const nid of items.nodeIds ?? []) {
      const prev = state.nodes[String(nid)];
      if (prev && prev.workspace_id === wsId) {
        delete state.nodes[String(nid)];
        recordPendingChange(state, "nodes", [nid], null, prev, false);
        deleted++;
      }
    }
    for (const bid of items.blockIds ?? []) {
      const prev = state.container_blocks[String(bid)];
      if (prev && prev.workspace_id === wsId) {
        delete state.container_blocks[String(bid)];
        recordPendingChange(state, "container_blocks", [bid], null, prev, false);
        deleted++;
      }
    }
    await this.persistAndSync(state);
    return { deleted };
  }

  override async emptyTrash(wsId: number): Promise<{ deleted: number }> {
    const state = await this.getState();
    const nodeIds = Object.values(state.node_props)
      .filter((p) => p.workspace_id === wsId && p.key === "_trashed" && p.val_text === "true")
      .map((p) => p.node_id);
    const blockIds = Object.values(state.container_blocks)
      .filter((b) => b.workspace_id === wsId && b.trashed)
      .map((b) => b.id);
    return this.purgeTrash(wsId, { nodeIds, blockIds });
  }

  override async searchNodes(wsId: number, q: string, limit = 50): Promise<{ nodes: TrackrNode[] }> {
    const state = await this.getState();
    const needle = q.trim().toLowerCase();
    const matchedRaw = Object.values(state.nodes)
      .filter(
        (n) =>
          n.workspace_id === wsId &&
          (!needle ||
            n.title.toLowerCase().includes(needle) ||
            n.body_md.toLowerCase().includes(needle)),
      )
      .sort((a, b) => a.id - b.id)
      .slice(0, limit);
    return { nodes: hydrateNodes(state, matchedRaw) };
  }

  override async listAllBlocks(wsId: number): Promise<{ blocks: PageBlock[] }> {
    const state = await this.getState();
    return { blocks: listBlocksFromState(state, wsId) };
  }

  override async listBlocks(wsId: number, pageId: number): Promise<{ blocks: PageBlock[] }> {
    const state = await this.getState();
    return { blocks: listBlocksFromState(state, wsId).filter((b) => b.container_id === pageId) };
  }

  override async addBlock(
    wsId: number,
    pageId: number,
    block: { kind: string; config_dcf: string },
  ): Promise<{ block: PageBlock; page: TrackrNode }> {
    const state = await this.getState();
    const pageRaw = state.nodes[String(pageId)];
    if (!pageRaw) throw new Error("page not found");
    const bid = allocDeviceId(state);
    const raw: RawBlockRow = {
      id: bid,
      workspace_id: wsId,
      container_id: pageId,
      kind: block.kind,
      config_dcf: block.config_dcf,
      x: 0,
      y: 0,
      w: 12,
      h: 6,
      trashed: "",
      trash_before: "",
      trash_after: "",
    };
    state.container_blocks[String(bid)] = raw;
    recordPendingChange(state, "container_blocks", [bid], raw, null, true);
    await this.persistAndSync(state);
    return {
      block: {
        id: raw.id, workspace_id: raw.workspace_id, container_id: raw.container_id,
        kind: raw.kind, config_dcf: raw.config_dcf,
      },
      page: hydrateNode(state, pageRaw),
    };
  }

  override async saveBlock(
    wsId: number,
    pageId: number,
    block: { id: number; kind: string; config_dcf: string },
  ): Promise<PageBlock> {
    const state = await this.getState();
    const cur = state.container_blocks[String(block.id)];
    const before = cur ? { ...cur } : null;
    const raw: RawBlockRow = cur
      ? { ...cur, kind: block.kind, config_dcf: block.config_dcf }
      : {
          id: block.id || allocDeviceId(state),
          workspace_id: wsId,
          container_id: pageId,
          kind: block.kind,
          config_dcf: block.config_dcf,
          x: 0,
          y: 0,
          w: 12,
          h: 6,
          trashed: "",
          trash_before: "",
          trash_after: "",
        };
    state.container_blocks[String(raw.id)] = raw;
    recordPendingChange(
      state,
      "container_blocks",
      [raw.id],
      raw,
      before,
      before === null,
    );
    await this.persistAndSync(state);
    return {
      id: raw.id, workspace_id: raw.workspace_id, container_id: raw.container_id,
      kind: raw.kind, config_dcf: raw.config_dcf,
    };
  }

  override async listModels(wsId: number): Promise<{ models: Model[] }> {
    const state = await this.getState();
    return { models: listModelsFromState(state, wsId) };
  }

  override async upsertModel(
    wsId: number,
    name: string,
    schema_dcf: string,
    scope_node_id?: number | null,
  ): Promise<Model> {
    const state = await this.getState();
    const existing = Object.values(state.models).find(
      (m) => m.workspace_id === wsId && m.name === name && (m.scope_node_id ?? null) === (scope_node_id ?? null),
    );
    const before = existing ? { ...existing } : null;
    const raw: RawModelRow = existing
      ? { ...existing, schema_dcf, version: existing.version + 1, updated_at: new Date().toISOString() }
      : {
          id: allocDeviceId(state),
          workspace_id: wsId,
          scope_node_id: scope_node_id ?? null,
          name,
          schema_dcf,
          version: 1,
          updated_at: new Date().toISOString(),
        };
    state.models[String(raw.id)] = raw;
    recordPendingChange(
      state,
      "models",
      [raw.id],
      raw,
      before,
      before === null,
    );
    await this.persistAndSync(state);
    return raw;
  }

  override async getModelForm(_wsId: number, name: string): Promise<ModelForm> {
    return { model: name, fields: [] } as unknown as ModelForm;
  }

  override async renameModelField(
    wsId: number,
    model: string,
    old_key: string,
    new_key: string,
  ): Promise<{ migrated: number }> {
    const state = await this.getState();
    const m = Object.values(state.models).find((x) => x.workspace_id === wsId && x.name === model);
    if (!m) return { migrated: 0 };
    const attached = new Set<number>();
    for (const nm of Object.values(state.node_models)) {
      if (nm.model_id === m.id) attached.add(nm.node_id);
    }
    let migrated = 0;
    for (const nid of attached) {
      const oldPk = `${nid}:${old_key}`;
      const newPk = `${nid}:${new_key}`;
      const existingOld = state.node_props[oldPk];
      if (!existingOld || state.node_props[newPk]) continue;
      delete state.node_props[oldPk];
      const moved = { ...existingOld, key: new_key };
      state.node_props[newPk] = moved;
      recordPendingChange(state, "node_props", [nid, old_key], null, existingOld, false);
      recordPendingChange(state, "node_props", [nid, new_key], moved, null, true);
      migrated += 1;
    }
    if (migrated > 0) await this.persistAndSync(state);
    return { migrated };
  }

  override async promoteModelsGlobal(wsId: number): Promise<{ promoted: number }> {
    const state = await this.getState();
    let promoted = 0;
    for (const m of Object.values(state.models)) {
      if (m.workspace_id !== wsId || m.scope_node_id == null) continue;
      const before = { ...m };
      const parentTitle = state.nodes[String(m.scope_node_id)]?.title || "scoped";
      const slug = parentTitle.toLowerCase().replace(/[^a-z0-9_]+/g, "-").replace(/^-+|-+$/g, "") || "scoped";
      const hasGlobal = Object.values(state.models).some(
        (x) => x.workspace_id === wsId && x.scope_node_id == null && x.name === m.name,
      );
      const nextName = hasGlobal ? `${slug}/${m.name}` : m.name;
      const updated = { ...m, scope_node_id: null, name: nextName, updated_at: new Date().toISOString() };
      state.models[String(m.id)] = updated;
      recordPendingChange(state, "models", [m.id], updated, before, false);
      promoted += 1;
    }
    if (promoted > 0) await this.persistAndSync(state);
    return { promoted };
  }

  override async createWorkspace(name: string, slug?: string): Promise<Workspace> {
    const state = await this.getState();
    const id = allocDeviceId(state);
    const raw: RawWorkspaceRow = {
      id,
      slug: (slug || name).toLowerCase().replace(/[^a-z0-9]+/g, "-") || `ws-${id}`,
      name,
      settings_dcf: "",
      created_at: new Date().toISOString(),
    };
    state.workspaces[String(id)] = raw;
    recordPendingChange(state, "workspaces", [id], raw, null, true);
    await this.persistAndSync(state);
    return raw;
  }

  override async renameWorkspace(wsId: number, name: string): Promise<Workspace> {
    const state = await this.getState();
    const cur = state.workspaces[String(wsId)];
    if (!cur) throw new Error("workspace not found");
    const before = { ...cur };
    cur.name = name;
    recordPendingChange(state, "workspaces", [wsId], cur, before, false);
    await this.persistAndSync(state);
    return cur;
  }

  override async updateWorkspaceSettings(wsId: number, settings_dcf: string): Promise<Workspace> {
    const state = await this.getState();
    const cur = state.workspaces[String(wsId)];
    if (!cur) throw new Error("workspace not found");
    const before = { ...cur };
    cur.settings_dcf = settings_dcf;
    recordPendingChange(state, "workspaces", [wsId], cur, before, false);
    await this.persistAndSync(state);
    return cur;
  }

  override async eventsHead(): Promise<{ seq: number }> {
    const state = await this.getState();
    const now = Date.now();
    if (now - this.lastHeadPollMs >= 2000) {
      this.lastHeadPollMs = now;
      this.scheduleSync(state);
    }
    return { seq: state.eventSeq };
  }

  override async eventsDelta(wsId: number, since: number): Promise<{
    seq: number;
    mode: "full" | "noop" | "delta";
    nodes?: TrackrNode[];
    deleted_ids?: number[];
  }> {
    const state = await this.getState();
    const now = Date.now();
    if (now - this.lastHeadPollMs >= 2000) {
      this.lastHeadPollMs = now;
      this.scheduleSync(state);
    }
    if (state.eventSeq <= since) {
      return { seq: state.eventSeq, mode: "noop" };
    }
    return {
      seq: state.eventSeq,
      mode: "full",
      nodes: (await this.listNodes(wsId)).nodes,
      deleted_ids: [],
    };
  }

  override async listEvents() {
    return { events: [] };
  }

  override async uploadBlob(
    wsId: number,
    file: File | Blob,
    filename?: string,
    nodeId?: number | null,
  ): Promise<{ attachment: Attachment }> {
    const state = await this.getState();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = await sha256Hex(bytes);
    const fname = filename || (file instanceof File && file.name ? file.name : "pasted-image.png");
    const mime = file.type || "application/octet-stream";
    await putLocalRelayBlob(state.profile.vaultUid, hash, bytes);
    if (!state.pendingBlobHashes.includes(hash)) state.pendingBlobHashes.push(hash);

    const id = allocDeviceId(state);
    const raw: RawAttachmentRow = {
      id,
      workspace_id: wsId,
      node_id: nodeId ?? null,
      hash,
      filename: fname,
      mime_type: mime,
      size_bytes: bytes.byteLength,
      created_at: new Date().toISOString(),
    };
    state.attachments[String(id)] = raw;
    recordPendingChange(state, "attachments", [id], raw, null, true);
    await this.persistAndSync(state);
    // Warm the tracked browser Object URL cache for instant render while returning the
    // stable `relay-blob://<uid>/<hash>` URL so Markdown survives reloads, sync, and promotion.
    this.createTrackedObjectUrl(`${hash}:${mime}`, new Blob([bytes], { type: mime }), hash, state.profile.vaultUid);
    return { attachment: { ...raw, url: relayBlobUrl(state.profile.vaultUid, hash) } };
  }

  override async listAttachments(wsId: number, nodeId?: number | null): Promise<{ attachments: Attachment[] }> {
    const state = await this.getState();
    void hydrateRelayBlobUrls(state);
    return { attachments: listAttachmentsFromState(state, wsId, nodeId) };
  }

  override async getRelayStatus(): Promise<RelaySyncStatus> {
    const state = await this.getState();
    return {
      enabled: true,
      relay_url: state.profile.relayUrl,
      vault_uid: state.profile.vaultUid,
      device_id: state.profile.deviceId,
      pulled_seq: state.pulledSeq,
      pending: state.pendingChanges.length,
      last_ok: state.lastOk,
      last_error: state.lastError,
    };
  }

  override async syncRelayNow(): Promise<RelaySyncStatus> {
    const state = await this.getState();
    await syncLocalRelayState(state);
    return this.getRelayStatus();
  }

  override async disconnectRelay(): Promise<RelaySyncStatus> {
    this.dispose();
    this.statePromise = null;
    removeRelayProfile(this.vaultUid);
    await deleteLocalRelayVaultData(this.vaultUid);
    return {
      enabled: false,
      relay_url: "",
      vault_uid: this.vaultUid,
      device_id: 0,
      pulled_seq: 0,
      pending: 0,
      last_ok: 0,
      last_error: "",
    };
  }

  override async listRelayDevices(): Promise<{ devices: RelayDeviceInfo[] }> {
    const state = await this.getState();
    const res = await fetch(
      `${state.profile.relayUrl}/relay/v1/vaults/${encodeURIComponent(state.profile.vaultUid)}/devices`,
      { headers: { Authorization: `Bearer ${state.profile.token}` } },
    );
    if (!res.ok) return { devices: [] };
    return (await res.json()) as { devices: RelayDeviceInfo[] };
  }

  override async revokeRelayDevice(deviceId: number): Promise<{ revoked: boolean }> {
    const state = await this.getState();
    const res = await fetch(
      `${state.profile.relayUrl}/relay/v1/vaults/${encodeURIComponent(state.profile.vaultUid)}/devices/${deviceId}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${state.profile.token}` } },
    );
    if (!res.ok) throw new Error(`Revoke failed (HTTP ${res.status})`);
    return (await res.json()) as { revoked: boolean };
  }

  override async compactRelaySnapshot(): Promise<{ through_seq: number; pruned: number }> {
    const state = await this.getState();
    await syncLocalRelayState(state);
    const keys = await resolveLocalRelayKeys(state.profile);
    const snapJson = exportFullStateBatchJson(state);
    const envelope_b64 = await sealEnvelopeB64(keys, state.profile.vaultUid, state.profile.deviceId, snapJson);
    const res = await fetch(
      `${state.profile.relayUrl}/relay/v1/vaults/${encodeURIComponent(state.profile.vaultUid)}/snapshot`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.profile.token}`,
        },
        body: JSON.stringify({
          device_id: state.profile.deviceId,
          through_seq: state.pulledSeq,
          envelope_b64,
        }),
      },
    );
    if (!res.ok) throw new Error(`Compact failed (HTTP ${res.status})`);
    return (await res.json()) as { through_seq: number; pruned: number };
  }

  override async listBackups() {
    return { directory: "IndexedDB (Direct E2EE Relay)", backups: [] };
  }
}

/**
 * Authenticates directly with a Relay server from browser/mobile (no desktop
 * server needed), saves the local E2EE profile, and returns its `relay://<uid>` URL
 * so `connectTo(url)` opens it immediately offline-first.
 */
export async function connectDirectRelayFromBrowser(input: {
  relay_url: string;
  email: string;
  password: string;
  passphrase: string;
  mode: "create" | "join";
  vault_uid?: string;
  vault_name?: string;
  device_name?: string;
  register?: boolean;
}): Promise<{ url: string; label: string; vaultUid: string }> {
  const relay = new DirectRelayClient(input.relay_url);
  if (input.register) {
    await relay.register(input.email, input.password);
  } else {
    await relay.login(input.email, input.password);
  }
  const devName =
    input.device_name?.trim() ||
    (typeof navigator !== "undefined" && /iPhone|iPad|Android/i.test(navigator.userAgent)
      ? "Mobile Browser"
      : "Web Browser");

  if (input.mode === "create") {
    const created = await relay.createEncryptedVault(
      input.vault_name?.trim() || "Personal",
      input.passphrase,
      devName,
    );
    const persistedInIdb = await putLocalRelayKeys(created.uid, created.keys);
    if (!persistedInIdb) {
      console.warn(
        "[Trackr Relay] IndexedDB key storage unavailable; E2EE keys kept in memory for this session only.",
      );
    }
    const profile = {
      vaultUid: created.uid,
      name: input.vault_name?.trim() || "Personal",
      relayUrl: relay.baseUrl,
      token: relay.token,
      deviceId: created.deviceId,
      saltHex: created.keys.saltHex,
      keyCheckHex: created.keys.keyCheckHex,
      masterKeyHex: "",
    };
    saveRelayProfile(profile);
    const state = createEmptyLocalRelayState(profile);
    await writeLocalRelayState(state);
    await syncLocalRelayState(state);
    return { url: `relay://${created.uid}`, label: profile.name, vaultUid: created.uid };
  }

  if (!input.vault_uid?.trim()) {
    throw new Error("Choose or enter a Vault UID to join");
  }
  const joined = await relay.joinEncryptedVault(input.vault_uid.trim(), input.passphrase, devName);
  const persistedInIdb = await putLocalRelayKeys(joined.uid, joined.keys);
  if (!persistedInIdb) {
    console.warn(
      "[Trackr Relay] IndexedDB key storage unavailable; E2EE keys kept in memory for this session only.",
    );
  }
  const profile = {
    vaultUid: joined.uid,
    name: joined.name || joined.uid.slice(0, 10),
    relayUrl: relay.baseUrl,
    token: relay.token,
    deviceId: joined.deviceId,
    saltHex: joined.keys.saltHex,
    keyCheckHex: joined.keys.keyCheckHex,
    masterKeyHex: "",
  };
  saveRelayProfile(profile);
  const state = createEmptyLocalRelayState(profile);
  await writeLocalRelayState(state);
  await syncLocalRelayState(state);
  return { url: `relay://${joined.uid}`, label: profile.name, vaultUid: joined.uid };
}
