// Export a pure local-only (`local://`) vault as a portable JSON backup, or
// promote/upload it onto a signed-in Trackr server vault preserving models,
// page hierarchy, properties, bodies, and page blocks.

import { TrackrClient, type PageBlock, type TrackrNode } from "../api";
import { serverCall, vaultAddress, type ServerVault } from "../servers";
import { LocalVaultClient } from "./localVaultClient";

function sortNodesTopologically(nodes: TrackrNode[]): TrackrNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const visited = new Set<number>();
  const ordered: TrackrNode[] = [];

  function visit(n: TrackrNode) {
    if (visited.has(n.id)) return;
    visited.add(n.id);
    if (n.parent_id !== null && byId.has(n.parent_id)) {
      visit(byId.get(n.parent_id)!);
    }
    ordered.push(n);
  }

  for (const n of nodes) visit(n);
  return ordered;
}

function remapConfigDcf(configDcf: string, idMap: Map<number, number>): string {
  if (!configDcf) return configDcf;
  return configDcf.replace(
    /^(\s*(?:source_id|target_id|node_id|parent_id)\s*:\s*)(\d+)\s*$/gm,
    (full, prefix: string, rawId: string) => {
      const mapped = idMap.get(Number(rawId));
      return mapped !== undefined ? `${prefix}${mapped}` : full;
    },
  );
}

/** Downloads a portable JSON snapshot of a `local://` vault directly in the browser. */
export async function exportLocalVaultJson(localUrl: string, fallbackTitle = "local-vault"): Promise<void> {
  const local = new LocalVaultClient(localUrl);
  const boot = await local.bootstrap(undefined, { includeBodies: "1" });
  const ws = boot.workspaces?.[0];
  const title = (ws?.name || fallbackTitle).trim().replace(/[^a-zA-Z0-9._-]+/g, "-") || "local-vault";
  const payload = {
    format: "trackr-local-vault-v1",
    exported_at: new Date().toISOString(),
    workspace: ws ?? null,
    models: boot.models ?? [],
    nodes: boot.nodes ?? [],
    blocks: boot.blocks ?? [],
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = href;
    a.download = `${title}-backup.trackr.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(href), 2000);
  }
}

export interface PromoteLocalVaultResult {
  vaultUrl: string;
  vaultName: string;
  nodeCount: number;
  modelCount: number;
  blockCount: number;
}

/**
 * Creates a new vault on `serverOrigin` and uploads all models, pages (in parent-first
 * order), and page blocks from a `local://` IndexedDB vault.
 */
export async function promoteLocalVaultToServer(opts: {
  localUrl: string;
  serverOrigin: string;
  vaultName: string;
  onProgress?: (msg: string) => void;
}): Promise<PromoteLocalVaultResult> {
  const { localUrl, serverOrigin, vaultName, onProgress } = opts;
  const origin = serverOrigin.trim().replace(/\/+$/, "");
  const cleanName = vaultName.trim() || "Migrated Vault";

  onProgress?.("Reading local vault…");
  const local = new LocalVaultClient(localUrl);
  const boot = await local.bootstrap(undefined, { includeBodies: "1" });
  const models = boot.models ?? [];
  const nodes = sortNodesTopologically(boot.nodes ?? []);
  const blocks: PageBlock[] = boot.blocks ?? [];

  onProgress?.(`Creating "${cleanName}" on server…`);
  const createdVault = await serverCall<ServerVault>(origin, "POST", "/api/v1/vaults", {
    body: { name: cleanName },
  });
  const targetUrl = vaultAddress(origin, createdVault.path || `/v/${createdVault.name}`);
  const remote = new TrackrClient(targetUrl);

  const remoteBoot = await remote.bootstrap();
  const wsId = remoteBoot.workspace_id ?? remoteBoot.workspaces?.[0]?.id;
  if (!wsId) throw new Error("Server vault has no workspace.");

  let modelCount = 0;
  for (const m of models) {
    onProgress?.(`Uploading model "${m.name}"…`);
    try {
      await remote.upsertModel(wsId, m.name, m.schema_dcf);
      modelCount += 1;
    } catch {
      // Skip duplicate built-in models cleanly
    }
  }

  const idMap = new Map<number, number>();
  let nodeCount = 0;
  for (const n of nodes) {
    onProgress?.(`Uploading page ${nodeCount + 1}/${nodes.length}: ${n.title}`);
    const mappedParent = n.parent_id !== null ? (idMap.get(n.parent_id) ?? null) : null;
    const made = await remote.createNode(wsId, {
      title: n.title,
      parent_id: mappedParent,
      view_mode: n.view_mode,
      body_md: n.body_md,
      props: n.props,
      models: n.models,
    });
    idMap.set(n.id, made.id);
    nodeCount += 1;
  }

  let blockCount = 0;
  for (const b of blocks) {
    const mappedContainer = idMap.get(b.container_id);
    if (!mappedContainer) continue;
    onProgress?.(`Uploading block ${blockCount + 1}/${blocks.length}…`);
    try {
      await remote.addBlock(wsId, mappedContainer, {
        kind: b.kind,
        config_dcf: remapConfigDcf(b.config_dcf ?? "", idMap),
      });
      blockCount += 1;
    } catch {
      // Best-effort block upload
    }
  }

  return {
    vaultUrl: targetUrl,
    vaultName: createdVault.title || createdVault.name,
    nodeCount,
    modelCount,
    blockCount,
  };
}
