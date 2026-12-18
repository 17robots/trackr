import { File } from "expo-file-system";
import type {
  Attachment,
  AutomationRun,
  ConnectionInfo,
  MadePage,
  Model,
  NewPageInput,
  PageBlock,
  PropValue,
  SavedServer,
  ServerMeta,
  ServerUser,
  ServerVault,
  TrackrNode,
  TrashRestored,
  TrashStep,
  TrashedBlock,
  UpsertConnectionInput,
  WorkspaceBootstrapResponse,
} from "./types";

export class TrackrHttpError extends Error {
  readonly status: number;
  readonly login?: string;
  readonly viewOnly?: boolean;

  constructor(message: string, status: number, login?: string, viewOnly?: boolean) {
    super(message);
    this.name = "TrackrHttpError";
    this.status = status;
    this.login = login;
    this.viewOnly = viewOnly;
  }
}

function throwHttpError(text: string, status: number): never {
  try {
    const parsed = JSON.parse(text) as {
      error?: string;
      login?: string;
      view_only?: boolean;
    };
    throw new TrackrHttpError(
      parsed.error || text || `HTTP ${status}`,
      status,
      parsed.login,
      Boolean(parsed.view_only),
    );
  } catch (e) {
    if (e instanceof TrackrHttpError) throw e;
    throw new TrackrHttpError(text || `HTTP ${status}`, status);
  }
}

/**
 * Returns the base URL for vault-scoped API endpoints:
 * - Multi-vault server (`mode === "vaults"`): `<origin>/v/<activeVault>`
 * - Single-vault server (`mode === "single"`): `<origin>`
 */
export function vaultApiBase(server: SavedServer): string {
  const origin = server.activeUrl.replace(/\/+$/, "");
  if (server.mode === "vaults" && server.activeVault) {
    return `${origin}/v/${encodeURIComponent(server.activeVault)}`;
  }
  return origin;
}

export function authHeaders(token?: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

async function jsonRequest<T>(
  url: string,
  opts: {
    method?: string;
    token?: string;
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  const headers = authHeaders(
    opts.token,
    opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
  );
  try {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throwHttpError(text, res.status);
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function resolveBlobUrl(server: SavedServer, rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  if (/^(https?:|data:|file:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/api/v1/blobs/")) {
    return `${vaultApiBase(server)}${trimmed}`;
  }
  if (trimmed.startsWith("/")) {
    return `${server.activeUrl.replace(/\/+$/, "")}${trimmed}`;
  }
  return trimmed;
}

export const trackrApi = {
  /** Root meta: detects vaults vs single-vault mode, auth requirements, and user/vault list. */
  fetchServerMeta(baseUrl: string, token?: string): Promise<ServerMeta> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<ServerMeta>(`${clean}/api/v1/meta?_live=1`, { token, timeoutMs: 8000 });
  },

  /** Account login on a multi-vault server (`POST /api/v1/auth/login`). */
  loginAccount(
    baseUrl: string,
    username: string,
    password: string,
  ): Promise<{ token: string; user: ServerUser }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ token: string; user: ServerUser }>(`${clean}/api/v1/auth/login`, {
      method: "POST",
      body: { username: username.trim(), password },
    });
  },

  /** First-admin setup on an exposed fresh server (`POST /api/v1/setup`). */
  setupFirstAdmin(
    baseUrl: string,
    code: string,
    username: string,
    password: string,
  ): Promise<{ token: string; user: ServerUser }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ token: string; user: ServerUser }>(`${clean}/api/v1/setup`, {
      method: "POST",
      body: { code: code.trim(), username: username.trim(), password },
    });
  },

  /** List accessible vaults on a multi-vault server (`GET /api/v1/vaults`). */
  listVaults(baseUrl: string, token?: string): Promise<{ vaults: ServerVault[] }> {
    const clean = baseUrl.replace(/\/+$/, "");
    return jsonRequest<{ vaults: ServerVault[] }>(`${clean}/api/v1/vaults`, { token });
  },

  /** Single-round-trip vault bootstrap (`GET <vaultBase>/api/v1/bootstrap?include_bodies=auto`). */
  bootstrap(
    server: SavedServer,
    wsId?: number,
    includeBodies: "auto" | "1" | "0" = "auto",
  ): Promise<WorkspaceBootstrapResponse> {
    const params = new URLSearchParams();
    if (wsId !== undefined && wsId > 0) params.set("ws", String(wsId));
    params.set("include_bodies", includeBodies);
    return jsonRequest<WorkspaceBootstrapResponse>(
      `${vaultApiBase(server)}/api/v1/bootstrap?${params.toString()}`,
      { token: server.token, timeoutMs: 20000 },
    );
  },

  getNode(server: SavedServer, wsId: number, nodeId: number): Promise<TrackrNode> {
    return jsonRequest<TrackrNode>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}`,
      { token: server.token },
    );
  },

  async createPage(server: SavedServer, wsId: number, input: NewPageInput): Promise<MadePage> {
    const res = await jsonRequest<
      TrackrNode & { made?: { blocks: PageBlock[]; pages: TrackrNode[] } }
    >(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes`, {
      method: "POST",
      token: server.token,
      body: input,
    });
    const { made, ...node } = res;
    return {
      node: node as TrackrNode,
      blocks: made?.blocks ?? [],
      pages: made?.pages ?? [],
    };
  },

  updateNode(
    server: SavedServer,
    wsId: number,
    nodeId: number,
    patch: {
      title?: string;
      body_md?: string;
      view_mode?: string;
      parent_id?: number | null;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
  ): Promise<TrackrNode> {
    return jsonRequest<TrackrNode>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}`,
      {
        method: "PATCH",
        token: server.token,
        body: patch,
      },
    );
  },

  trashNode(server: SavedServer, wsId: number, nodeId: number): Promise<TrashStep> {
    return jsonRequest<TrashStep>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash`, {
      method: "POST",
      token: server.token,
      body: { node_ids: [nodeId], block_ids: [] },
    });
  },

  restoreNode(server: SavedServer, wsId: number, nodeId: number): Promise<TrashRestored> {
    return jsonRequest<TrashRestored>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/restore`,
      {
        method: "POST",
        token: server.token,
        body: { node_id: nodeId },
      },
    );
  },

  listTrashBlocks(server: SavedServer, wsId: number): Promise<{ blocks: TrashedBlock[] }> {
    return jsonRequest<{ blocks: TrashedBlock[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash`,
      { token: server.token },
    );
  },

  purgeNode(server: SavedServer, wsId: number, nodeId: number): Promise<{ deleted: number }> {
    return jsonRequest<{ deleted: number }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/purge`,
      {
        method: "POST",
        token: server.token,
        body: { node_ids: [nodeId], block_ids: [] },
      },
    );
  },

  emptyTrash(server: SavedServer, wsId: number): Promise<{ deleted: number }> {
    return jsonRequest<{ deleted: number }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash/empty`,
      { method: "POST", token: server.token },
    );
  },

  searchNodes(
    server: SavedServer,
    wsId: number,
    query: string,
    limit = 40,
  ): Promise<{ nodes: TrackrNode[] }> {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    return jsonRequest<{ nodes: TrackrNode[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/search?${params.toString()}`,
      { token: server.token },
    );
  },

  collectionRows(
    server: SavedServer,
    wsId: number,
    blockId: number,
  ): Promise<{ nodes: TrackrNode[] }> {
    return jsonRequest<{ nodes: TrackrNode[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blocks/${blockId}/rows`,
      { token: server.token },
    );
  },

  runAutomation(
    server: SavedServer,
    wsId: number,
    automationId: number,
    body: { item_id?: number; inputs?: Record<string, string>; token?: string } = {},
  ): Promise<AutomationRun> {
    return jsonRequest<AutomationRun>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/automations/${automationId}/run`,
      {
        method: "POST",
        token: server.token,
        body,
        timeoutMs: 30000,
      },
    );
  },

  upsertBlock(
    server: SavedServer,
    wsId: number,
    block: { id?: number; container_id: number; kind: string; config_dcf: string },
  ): Promise<PageBlock & { page?: TrackrNode }> {
    const payload: Record<string, unknown> = {
      kind: block.kind,
      config_dcf: block.config_dcf,
    };
    if (block.id && block.id > 0) payload.id = block.id;
    return jsonRequest<PageBlock & { page?: TrackrNode }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/containers/${block.container_id}/blocks`,
      {
        method: "POST",
        token: server.token,
        body: payload,
      },
    );
  },

  trashBlock(server: SavedServer, wsId: number, blockId: number): Promise<TrashStep> {
    return jsonRequest<TrashStep>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/trash`, {
      method: "POST",
      token: server.token,
      body: { node_ids: [], block_ids: [blockId] },
    });
  },

  listAutomationRuns(
    server: SavedServer,
    wsId: number,
    opts: { automationId?: number; limit?: number } = {},
  ): Promise<{ runs: AutomationRun[] }> {
    const q = new URLSearchParams();
    if (opts.automationId) q.set("automation", String(opts.automationId));
    if (opts.limit) q.set("limit", String(opts.limit));
    return jsonRequest<{ runs: AutomationRun[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/automation-runs?${q.toString()}`,
      { token: server.token },
    );
  },

  listConnections(server: SavedServer, wsId: number): Promise<{ connections: ConnectionInfo[] }> {
    return jsonRequest<{ connections: ConnectionInfo[] }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections`,
      { token: server.token },
    );
  },

  upsertConnection(
    server: SavedServer,
    wsId: number,
    name: string,
    input: UpsertConnectionInput,
  ): Promise<ConnectionInfo> {
    return jsonRequest<ConnectionInfo>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}`,
      {
        method: "PUT",
        token: server.token,
        body: input,
      },
    );
  },

  deleteConnection(server: SavedServer, wsId: number, name: string): Promise<{ deleted: boolean }> {
    return jsonRequest<{ deleted: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  refreshConnection(server: SavedServer, wsId: number, name: string): Promise<ConnectionInfo> {
    return jsonRequest<ConnectionInfo>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/refresh`,
      {
        method: "POST",
        token: server.token,
      },
    );
  },

  connectionOAuthStartUrl(server: SavedServer, wsId: number, name: string): string {
    const q = server.token ? `?token=${encodeURIComponent(server.token)}` : "";
    return `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/oauth/start${q}`;
  },

  upsertModel(
    server: SavedServer,
    wsId: number,
    input: { name: string; schema_dcf: string; scope_node_id?: number | null },
  ): Promise<Model> {
    return jsonRequest<Model>(`${vaultApiBase(server)}/api/v1/workspaces/${wsId}/models`, {
      method: "POST",
      token: server.token,
      body: input,
    });
  },

  deleteModelById(server: SavedServer, wsId: number, modelId: number): Promise<{ deleted: boolean }> {
    return jsonRequest<{ deleted: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/models/by-id/${modelId}`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  getNodeShare(
    server: SavedServer,
    wsId: number,
    nodeId: number,
  ): Promise<{ shared: boolean; token?: string; created_at?: string }> {
    return jsonRequest<{ shared: boolean; token?: string; created_at?: string }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      { token: server.token },
    );
  },

  createNodeShare(
    server: SavedServer,
    wsId: number,
    nodeId: number,
  ): Promise<{ shared: boolean; token: string; created_at: string }> {
    return jsonRequest<{ shared: boolean; token: string; created_at: string }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      {
        method: "POST",
        token: server.token,
      },
    );
  },

  revokeNodeShare(
    server: SavedServer,
    wsId: number,
    nodeId: number,
  ): Promise<{ shared: boolean }> {
    return jsonRequest<{ shared: boolean }>(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      {
        method: "DELETE",
        token: server.token,
      },
    );
  },

  async uploadBlob(
    server: SavedServer,
    wsId: number,
    fileUri: string,
    filename: string,
    mimeType: string,
    nodeId?: number | null,
  ): Promise<{ attachment: Attachment }> {
    const params = new URLSearchParams({ filename });
    if (nodeId !== undefined && nodeId !== null && nodeId > 0) {
      params.set("node_id", String(nodeId));
    }
    const localFile = new File(fileUri);
    const bytes = await localFile.bytes();
    const res = await fetch(
      `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/blobs?${params.toString()}`,
      {
        method: "POST",
        headers: authHeaders(server.token, {
          "Content-Type": mimeType || "application/octet-stream",
        }),
        body: bytes,
      },
    );
    const text = await res.text();
    if (!res.ok) throwHttpError(text, res.status);
    return JSON.parse(text) as { attachment: Attachment };
  },
};
