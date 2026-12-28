// Local-only IndexedDB TrackrClient (`local://<id>`).
//
// Lets mobile PWAs and any browser create and use full Trackr vaults with ZERO
// server and ZERO account login. Reuses the complete IndexedDB TrackrClient
// implementation in RelayLocalClient with all network/relay sync disabled, plus
// one-click export/promotion to any Trackr Account server (`trackr serve`).

import { isTrashedNode, TrackrClient, type Model, type PageBlock, type PropValue, type TrackrNode } from "../api";
import { serverCall } from "../servers";
import {
  createLocalDeviceVault,
  loadLocalDeviceVaults,
  localVaultIdFromUrl,
  renameLocalDeviceVault,
} from "./localVaults";
import { RelayLocalClient } from "./relayLocalClient";
import {
  allocDeviceId,
  apiValueToPropRow,
  createEmptyLocalRelayState,
  getLocalRelayBlob,
  getStoredRelayStateRev,
  listWorkspacesFromState,
  readLocalRelayState,
  relayBlobUrl,
  writeLocalRelayState,
  type LocalRelayVaultState,
} from "./relayLocalStore";

export class LocalVaultClient extends RelayLocalClient {
  readonly localId: string;

  constructor(localUrl: string) {
    super(localUrl);
    this.localId = localVaultIdFromUrl(localUrl);
  }

  protected override get storageVaultUid(): string {
    return `local:${this.localId || localVaultIdFromUrl(this.baseUrl)}`;
  }

  protected override async getState(): Promise<LocalRelayVaultState> {
    const key = this.storageVaultUid;
    const storedRev = getStoredRelayStateRev(key);
    if (storedRev > 0 && storedRev > this.stateRevLoaded) {
      this.statePromise = null;
    }
    if (!this.statePromise) {
      this.statePromise = (async () => {
        const existing = await readLocalRelayState(key);
        if (existing) {
          if (Object.keys(existing.workspaces).length === 0) {
            const entry = loadLocalDeviceVaults().find((v) => v.id === this.localId);
            const title = existing.profile.name || entry?.title || "Personal";
            existing.workspaces["1"] = {
              id: 1,
              slug: "personal",
              name: title,
              settings_dcf: "",
              created_at: new Date().toISOString(),
            };
            await writeLocalRelayState(existing);
          }
          this.stateRevLoaded = Math.max(existing.rev ?? 0, getStoredRelayStateRev(key));
          return existing;
        }
        const entry = loadLocalDeviceVaults().find((v) => v.id === this.localId);
        const title = entry?.title || "Personal";
        const fresh = createEmptyLocalRelayState({
          vaultUid: key,
          name: title,
          relayUrl: "",
          token: "",
          deviceId: 1,
          saltHex: "",
          keyCheckHex: "",
          masterKeyHex: "",
        });
        // Seed default workspace and one clean root page so a new local vault opens ready to write.
        const now = new Date().toISOString();
        fresh.workspaces["1"] = {
          id: 1,
          slug: "personal",
          name: title,
          settings_dcf: "",
          created_at: now,
        };
        const rootId = allocDeviceId(fresh);
        fresh.nodes[String(rootId)] = {
          id: rootId,
          workspace_id: 1,
          parent_id: null,
          kind: "page",
          title,
          view_mode: "text",
          body_md: "",
          updated_at: now,
        };
        await writeLocalRelayState(fresh);
        this.stateRevLoaded = fresh.rev ?? 0;
        return fresh;
      })();
    }
    return this.statePromise;
  }

  protected override scheduleSync(_state: LocalRelayVaultState): void {
    // Pure local device vault: no network sync.
  }

  override async meta(): ReturnType<TrackrClient["meta"]> {
    const state = await this.getState();
    return {
      name: "trackr-local-device",
      version: typeof __TRACKR_APP_VERSION__ === "string" ? __TRACKR_APP_VERSION__ : "0.0.0",
      protocol: "local-v1",
      auth: "none",
      workspaces: listWorkspacesFromState(state),
    };
  }

  override async renameWorkspace(wsId: number, name: string) {
    const updated = await super.renameWorkspace(wsId, name);
    if (wsId === 1) renameLocalDeviceVault(this.localId, updated.name);
    return updated;
  }

  override async listBackups() {
    return { directory: "This device (browser storage)", backups: [] };
  }
}

function orderNodesTopologically(nodes: TrackrNode[]): TrackrNode[] {
  const byId = new Map<number, TrackrNode>();
  for (const n of nodes) byId.set(n.id, n);
  const visited = new Set<number>();
  const ordered: TrackrNode[] = [];

  const visit = (n: TrackrNode) => {
    if (visited.has(n.id)) return;
    visited.add(n.id);
    if (n.parent_id !== null) {
      const parent = byId.get(n.parent_id);
      if (parent) visit(parent);
    }
    ordered.push(n);
  };

  for (const n of nodes) visit(n);
  return ordered;
}

function remapBlockConfigDcf(configDcf: string, nodeIdMap: Map<number, number>): string {
  if (!configDcf) return configDcf;
  return configDcf.replace(
    /^(\s*(?:source_id|target_id|node_id|parent_id)\s*:\s*)(\d+)\s*$/gm,
    (full, prefix: string, rawId: string) => {
      const mapped = nodeIdMap.get(Number(rawId));
      return mapped !== undefined ? `${prefix}${mapped}` : full;
    },
  );
}

function remapBodyBlockEmbeds(body: string, blockIdMap: Map<number, number>): string {
  if (!body || blockIdMap.size === 0) return body;
  let out = body.replace(/^([ \t]*:::trackr-embed\s+)(\d+)(:::[ \t]*)$/gm, (full, pre: string, idStr: string, post: string) => {
    const mapped = blockIdMap.get(Number(idStr));
    return mapped !== undefined ? `${pre}${mapped}${post}` : full;
  });
  out = out.replace(/^([ \t]*:::trackr-row\s+)(.+?)(\s*:::?[ \t]*)$/gm, (_full, pre: string, spec: string, post: string) => {
    const remappedSpec = spec.replace(/(\d+:)([0-9,a-zA-Z_-]+)/g, (_m, wPre: string, items: string) => {
      const parts = items.split(",").map((tok) => {
        if (/^\d+$/.test(tok)) {
          const mapped = blockIdMap.get(Number(tok));
          return mapped !== undefined ? String(mapped) : tok;
        }
        return tok;
      });
      return `${wPre}${parts.join(",")}`;
    });
    return `${pre}${remappedSpec}${post}`;
  });
  return out;
}

/**
 * Uploads a pure local device vault (`local://<id>`) into a newly created vault
 * on any signed-in Trackr Account server (`trackr serve`), preserving models,
 * pages, hierarchy, text bodies, properties, blocks, and local blobs.
 */
export async function promoteLocalVaultToAccount(
  localUrl: string,
  targetOrigin: string,
  vaultTitle: string,
  token: string,
): Promise<{ vaultUrl: string; title: string; migratedPages: number }> {
  const localClient = new LocalVaultClient(localUrl);
  try {
  const meta = await localClient.meta();
  const srcWs = meta.workspaces?.[0];
  if (!srcWs) throw new Error("Local vault has no workspace to migrate.");

  const createdVault = await serverCall<{ name: string; title: string; path: string }>(
    targetOrigin,
    "POST",
    "/api/v1/vaults",
    { token: token || undefined, body: { name: vaultTitle.trim() || srcWs.name || "Personal" } },
  );
  const vaultUrl = `${targetOrigin.replace(/\/+$/, "")}${createdVault.path}`;
  const remoteClient = new TrackrClient(vaultUrl);
  const remoteMeta = await remoteClient.meta();
  const destWs = remoteMeta.workspaces?.[0];
  if (!destWs) throw new Error("Could not initialize target vault workspace.");

  const [modelsRes, nodesRes, blocksRes, attachmentsRes] = await Promise.all([
    localClient.listModels(srcWs.id),
    localClient.listNodes(srcWs.id),
    localClient.listAllBlocks(srcWs.id),
    localClient.listAttachments(srcWs.id),
  ]);

  // 1. Copy models first
  for (const m of modelsRes.models) {
    try {
      await remoteClient.upsertModel(destWs.id, m.name, m.schema_dcf);
    } catch {
      // ignore duplicate or invalid legacy model
    }
  }

  // 2. Copy non-trashed pages in O(N) topological parent-first order
  const liveNodes = orderNodesTopologically(nodesRes.nodes.filter((n) => !isTrashedNode(n)));
  const nodeIdMap = new Map<number, number>();
  const migratedBodies = new Map<number, string>();
  const migratedProps = new Map<number, Record<string, PropValue>>();
  let migratedPages = 0;

  for (const n of liveNodes) {
    const mappedParent = n.parent_id !== null ? (nodeIdMap.get(n.parent_id) ?? null) : null;
    const made = await remoteClient.createNode(destWs.id, {
      title: n.title,
      parent_id: mappedParent,
      view_mode: n.view_mode,
      body_md: n.body_md,
      props: n.props,
      models: n.models,
    });
    nodeIdMap.set(n.id, made.id);
    migratedBodies.set(made.id, n.body_md);
    if (n.props && Object.keys(n.props).length > 0) {
      migratedProps.set(made.id, n.props);
    }
    migratedPages += 1;
  }

  // 3. Migrate local blobs if present and collect URL rewrites
  const blobUrlRewrites = new Map<string, string>();
  const localVaultKey = `local:${localClient.localId}`;
  for (const att of attachmentsRes.attachments) {
    try {
      const bytes = await getLocalRelayBlob(localVaultKey, att.hash);
      if (!bytes) continue;
      const mappedNodeId = att.node_id !== null ? (nodeIdMap.get(att.node_id) ?? null) : null;
      const blob = new Blob([bytes as BlobPart], { type: att.mime_type || "application/octet-stream" });
      const uploaded = await remoteClient.uploadBlob(destWs.id, blob, att.filename, mappedNodeId);
      if (uploaded.attachment?.url) {
        if (att.url) blobUrlRewrites.set(att.url, uploaded.attachment.url);
        blobUrlRewrites.set(relayBlobUrl(localVaultKey, att.hash), uploaded.attachment.url);
        blobUrlRewrites.set(relayBlobUrl(localClient.localId, att.hash), uploaded.attachment.url);
      }
    } catch {
      // Best-effort blob migration
    }
  }

  // 4. Copy container blocks onto mapped pages and track old->new block IDs
  const blockIdMap = new Map<number, number>();
  for (const b of blocksRes.blocks) {
    const mappedContainer = nodeIdMap.get(b.container_id);
    if (!mappedContainer) continue;
    try {
      const added = await remoteClient.addBlock(destWs.id, mappedContainer, {
        kind: b.kind,
        config_dcf: remapBlockConfigDcf(b.config_dcf ?? "", nodeIdMap),
      });
      if (added.block?.id) {
        blockIdMap.set(b.id, added.block.id);
      }
    } catch {
      // skip non-essential block migration failure
    }
  }

  // 5. Remap `:::trackr-embed` / `:::trackr-row` block IDs and migrated `relay-blob://` URLs
  if (blockIdMap.size > 0 || blobUrlRewrites.size > 0) {
    for (const [newNodeId, originalBody] of migratedBodies.entries()) {
      let nextBody = remapBodyBlockEmbeds(originalBody, blockIdMap);
      for (const [oldUrl, newUrl] of blobUrlRewrites.entries()) {
        if (nextBody.includes(oldUrl)) {
          nextBody = nextBody.split(oldUrl).join(newUrl);
        }
      }
      const origProps = migratedProps.get(newNodeId);
      const patchedProps: Record<string, PropValue> = {};
      if (origProps && blobUrlRewrites.size > 0) {
        for (const [k, v] of Object.entries(origProps)) {
          if (typeof v !== "string") continue;
          let nextVal = v;
          for (const [oldUrl, newUrl] of blobUrlRewrites.entries()) {
            if (nextVal.includes(oldUrl)) {
              nextVal = nextVal.split(oldUrl).join(newUrl);
            }
          }
          if (nextVal !== v) patchedProps[k] = nextVal;
        }
      }
      const hasPropPatch = Object.keys(patchedProps).length > 0;
      if (nextBody !== originalBody || hasPropPatch) {
        try {
          await remoteClient.updateNode(destWs.id, newNodeId, {
            ...(nextBody !== originalBody ? { body_md: nextBody } : {}),
            ...(hasPropPatch ? { props: patchedProps } : {}),
          });
        } catch {
          // Best-effort body/prop remap
        }
      }
    }
  }

  return { vaultUrl, title: createdVault.title || vaultTitle, migratedPages };
  } finally {
    localClient.dispose();
  }
}

export interface RestoreLocalVaultJsonResult {
  id: string;
  url: string;
  title: string;
  nodeCount: number;
  modelCount: number;
  blockCount: number;
}

/**
 * Restores a portable JSON backup produced by `exportLocalVaultJson` (`trackr-local-vault-v1`)
 * into a new on-device `local://` vault in IndexedDB, preserving models, page hierarchy,
 * bodies, properties, and blocks without overwriting any existing vault.
 */
export async function restoreLocalVaultFromJson(
  jsonText: string,
  opts?: { title?: string },
): Promise<RestoreLocalVaultJsonResult> {
  let parsed: {
    format?: string;
    workspace?: { id?: number; slug?: string; name?: string; settings_dcf?: string; created_at?: string } | null;
    models?: Model[];
    nodes?: TrackrNode[];
    blocks?: PageBlock[];
  };
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Invalid backup file — expected a valid Trackr JSON backup (.trackr.json).");
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.nodes)) {
    throw new Error("Unrecognized backup format — missing pages list.");
  }
  if (parsed.format && parsed.format !== "trackr-local-vault-v1") {
    throw new Error(`Unsupported backup format "${parsed.format}".`);
  }

  const baseTitle = (opts?.title || parsed.workspace?.name || "Restored Vault").trim() || "Restored Vault";
  const created = createLocalDeviceVault(baseTitle);
  const key = `local:${created.id}`;
  const now = new Date().toISOString();

  const state = createEmptyLocalRelayState({
    vaultUid: key,
    name: created.title,
    relayUrl: "",
    token: "",
    deviceId: 1,
    saltHex: "",
    keyCheckHex: "",
    masterKeyHex: "",
  });

  const wsId = 1;
  state.workspaces[String(wsId)] = {
    id: wsId,
    slug: parsed.workspace?.slug || "personal",
    name: created.title,
    settings_dcf: typeof parsed.workspace?.settings_dcf === "string" ? parsed.workspace.settings_dcf : "",
    created_at: typeof parsed.workspace?.created_at === "string" ? parsed.workspace.created_at : now,
  };

  // Restore models
  const modelIdByName = new Map<string, number>();
  let modelCount = 0;
  for (const m of Array.isArray(parsed.models) ? parsed.models : []) {
    if (!m || typeof m.name !== "string" || !m.name.trim()) continue;
    const mid = allocDeviceId(state);
    state.models[String(mid)] = {
      id: mid,
      workspace_id: wsId,
      scope_node_id: null,
      name: m.name.trim(),
      schema_dcf: typeof m.schema_dcf === "string" ? m.schema_dcf : "",
      version: typeof m.version === "number" ? m.version : 1,
      updated_at: typeof m.updated_at === "string" ? m.updated_at : now,
    };
    modelIdByName.set(m.name.trim(), mid);
    modelCount += 1;
  }

  // Restore pages in topological parent-first order with fresh disjoint IDs
  const orderedNodes = orderNodesTopologically(
    parsed.nodes.filter((n): n is TrackrNode => Boolean(n) && typeof n.id === "number"),
  );
  const nodeIdMap = new Map<number, number>();
  let nodeCount = 0;
  for (const n of orderedNodes) {
    const nid = allocDeviceId(state);
    nodeIdMap.set(n.id, nid);
    const mappedParent = n.parent_id !== null && n.parent_id !== undefined ? (nodeIdMap.get(n.parent_id) ?? null) : null;
    state.nodes[String(nid)] = {
      id: nid,
      workspace_id: wsId,
      parent_id: mappedParent,
      kind: n.kind || "page",
      title: typeof n.title === "string" ? n.title : "Untitled",
      body_md: typeof n.body_md === "string" ? n.body_md : "",
      view_mode: typeof n.view_mode === "string" && n.view_mode ? n.view_mode : "text",
      updated_at: typeof n.updated_at === "string" ? n.updated_at : now,
    };
    if (Array.isArray(n.models)) {
      for (const mName of n.models) {
        const mid = modelIdByName.get(mName);
        if (mid !== undefined) {
          state.node_models[`${nid}:${mid}`] = { node_id: nid, model_id: mid };
        }
      }
    }
    if (n.props && typeof n.props === "object") {
      for (const [k, v] of Object.entries(n.props)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (v === null || v === undefined) continue;
        state.node_props[`${nid}:${k}`] = apiValueToPropRow(wsId, nid, k, v);
      }
    }
    nodeCount += 1;
  }

  // Restore blocks and remap block embed IDs inside page bodies
  const blockIdMap = new Map<number, number>();
  let blockCount = 0;
  for (const b of Array.isArray(parsed.blocks) ? parsed.blocks : []) {
    if (!b || typeof b.container_id !== "number") continue;
    const mappedContainer = nodeIdMap.get(b.container_id);
    if (mappedContainer === undefined) continue;
    const bid = allocDeviceId(state);
    blockIdMap.set(b.id, bid);
    state.container_blocks[String(bid)] = {
      id: bid,
      workspace_id: wsId,
      container_id: mappedContainer,
      kind: typeof b.kind === "string" ? b.kind : "collection",
      config_dcf: remapBlockConfigDcf(typeof b.config_dcf === "string" ? b.config_dcf : "", nodeIdMap),
      x: 0,
      y: 0,
      w: 12,
      h: 6,
      trashed: "",
      trash_before: "",
      trash_after: "",
    };
    blockCount += 1;
  }

  if (blockIdMap.size > 0) {
    for (const raw of Object.values(state.nodes)) {
      raw.body_md = remapBodyBlockEmbeds(raw.body_md, blockIdMap);
    }
  }

  await writeLocalRelayState(state);
  return {
    id: created.id,
    url: created.url,
    title: created.title,
    nodeCount,
    modelCount,
    blockCount,
  };
}
