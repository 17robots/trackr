// Local-only IndexedDB TrackrClient (`local://<id>`).
//
// Lets mobile PWAs and any browser create and use full Trackr vaults with ZERO
// server and ZERO account login. Reuses the complete IndexedDB TrackrClient
// implementation in RelayLocalClient with all network/relay sync disabled, plus
// one-click export/promotion to any Trackr Account server (`trackr serve`).

import { isTrashedNode, TrackrClient, type TrackrNode } from "../api";
import { serverCall } from "../servers";
import { loadLocalDeviceVaults, localVaultIdFromUrl, renameLocalDeviceVault } from "./localVaults";
import { RelayLocalClient } from "./relayLocalClient";
import {
  allocDeviceId,
  createEmptyLocalRelayState,
  listWorkspacesFromState,
  readLocalRelayState,
  writeLocalRelayState,
  type LocalRelayVaultState,
} from "./relayLocalStore";

export class LocalVaultClient extends RelayLocalClient {
  readonly localId: string;

  constructor(localUrl: string) {
    super(localUrl);
    this.localId = localVaultIdFromUrl(localUrl);
  }

  protected override async getState(): Promise<LocalRelayVaultState> {
    if (!this.statePromise) {
      this.statePromise = (async () => {
        const key = `local:${this.localId}`;
        const existing = await readLocalRelayState(key);
        if (existing) return existing;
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
        // Seed one clean root page so a new local phone vault opens immediately ready to write.
        const now = new Date().toISOString();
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
      version: "0.16.0",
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

/**
 * Uploads a pure local device vault (`local://<id>`) into a newly created vault
 * on any signed-in Trackr Account server (`trackr serve`), preserving models,
 * pages, hierarchy, text bodies, properties, and blocks.
 */
export async function promoteLocalVaultToAccount(
  localUrl: string,
  targetOrigin: string,
  vaultTitle: string,
  token: string,
): Promise<{ vaultUrl: string; title: string; migratedPages: number }> {
  const localClient = new LocalVaultClient(localUrl);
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

  const [modelsRes, nodesRes, blocksRes] = await Promise.all([
    localClient.listModels(srcWs.id),
    localClient.listNodes(srcWs.id),
    localClient.listAllBlocks(srcWs.id),
  ]);

  // 1. Copy models first
  for (const m of modelsRes.models) {
    try {
      await remoteClient.upsertModel(destWs.id, m.name, m.schema_dcf);
    } catch {
      // ignore duplicate or invalid legacy model
    }
  }

  // 2. Copy non-trashed pages top-down (parents before children)
  const liveNodes = nodesRes.nodes.filter((n) => !isTrashedNode(n));
  const nodeIdMap = new Map<number, number>();
  const pending: TrackrNode[] = [...liveNodes];
  let migratedPages = 0;

  for (let pass = 0; pass < liveNodes.length + 2 && pending.length > 0; pass++) {
    let progressed = false;
    for (let i = 0; i < pending.length; ) {
      const n = pending[i];
      if (n.parent_id !== null && !nodeIdMap.has(n.parent_id) && liveNodes.some((x) => x.id === n.parent_id)) {
        i += 1;
        continue;
      }
      pending.splice(i, 1);
      progressed = true;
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
      migratedPages += 1;
    }
    if (!progressed) break;
  }

  // 3. Copy container blocks onto mapped pages
  for (const b of blocksRes.blocks) {
    const mappedContainer = nodeIdMap.get(b.container_id);
    if (!mappedContainer) continue;
    try {
      await remoteClient.addBlock(destWs.id, mappedContainer, {
        kind: b.kind,
        config_dcf: b.config_dcf,
      });
    } catch {
      // skip non-essential block migration failure
    }
  }

  return { vaultUrl, title: createdVault.title || vaultTitle, migratedPages };
}
