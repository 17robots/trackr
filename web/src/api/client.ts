import type {
  AiAskVaultInput,
  AiCompleteInput,
  AiProvidersResponse,
  AiResponse,
  Attachment,
  AutomationRun,
  BackupInfo,
  CommunityRegistryResponse,
  ConnectionInfo,
  ConnectionInputDef,
  ConnectionOutputDef,
  ConnectionResources,
  IntegrationPackInfo,
  IntegrationPackManifest,
  PageShareConfig,
  PageSharePatch,
  PublishPushResult,
  SaveConnectionInputPayload,
  SaveConnectionOutputPayload,
  TestConnectionInputResult,
  TestConnectionOutputResult,
  RelayConnectInput,
  RelayDeviceInfo,
  RelaySyncStatus,
  RelayVaultOption,
  PageBlock,
  Model,
  ModelForm,
  PresenceViewer,
  PropValue,
  SecretInfo,
  TrackrNode,
  UpsertConnectionInput,
  Workspace,
  WorkspaceBootstrapResponse,
} from "./types";
import { isViewOnlyRefusal, VIEW_ONLY_MESSAGE } from "../app/access";
import { foreignBearerFor, isForeignUrl, isLoopbackOrigin, serverOrigin } from "../servers";
import { peekOfflineAttachmentUrl } from "../app/offlineAttachments";

/** A step taken to Trash (trashItems). */
export interface TrashStep {
  /** "" when nothing was left to move. */
  stamp: string;
  blocks: number[];
  /** Pages whose text changed. */
  hosts: number[];
  /** The pages moved to Trash and the pages whose text changed, as they are now. */
  nodes: TrackrNode[];
}

/** A new page (createPage). */
export interface NewPageInput {
  title: string;
  parent_id?: number | null;
  body_md?: string;
  view_mode?: string;
  models?: string[];
  props?: Record<string, PropValue | null>;
  /** Make it a row of this collection block. */
  collection_block?: number;
  /** A template page to fill it from; -1: none (not even its collection's default). */
  template?: number;
  /** The caller copies its blocks itself: no table is made for a collection page. */
  own_blocks?: boolean;
  /** A collection page's table: its model and how its rows open. */
  table?: { model?: string; open_in?: string; scope?: "" | "global" | "subtree" };
}

/** Where addBlock places a new block in its page's text (default: the end). */
export interface BlockPlace {
  /** On the line after the row that holds this block. */
  after_block?: number;
  /** At this UTF-8 byte offset in the body (inside a row: after the row). */
  at_offset?: number;
}

/** A block made by addBlock, and its page with the block placed. */
export interface AddedBlock {
  block: PageBlock;
  page: TrackrNode;
}

/** A page made by createPage, and the blocks and pages made with it. */
export interface MadePage {
  node: TrackrNode;
  blocks: PageBlock[];
  pages: TrackrNode[];
}

/** Where movePages takes pages. */
export type MoveTo =
  | { collection_block: number }
  | ({ page: number; tile?: boolean } & BlockPlace);

/** A page as it was before a move. */
export interface PageBeforeMove {
  id: number;
  parent_id: number | null;
  models: string[];
  props: Record<string, PropValue>;
}

/** What movePages did. */
export interface MovedPages {
  pages: PageBeforeMove[];
  steps: TrashStep[];
  made: PageBlock[];
  /** The pages moved, and the pages whose text changed, as they are now. */
  nodes: TrackrNode[];
}

/** previewMatches: the pages picked now (at most the limit), how many in all, and rows left out for using {{..}}. */
export interface MatchPreview {
  items: { id: number; title: string }[];
  total: number;
  templated: number;
}

/** What came back from Trash (restoreTrash). */
/** A block in Trash that comes back on its own (listTrash), with its host page. */
export interface TrashedBlock {
  id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
  /** The step it went in. */
  trashed_at: string;
  host_title: string;
  /** Its host page is in Trash too. */
  host_trashed: boolean;
}

export interface TrashRestored {
  blocks: PageBlock[];
  hosts: number[];
  /** The pages back and the pages whose text changed, as they are now. */
  nodes: TrackrNode[];
}

export interface EventRecord {
  seq: number;
  workspace_id: number;
  event_type: string;
  node_id: number | null;
  actor: string;
  payload_json: string;
  created_at: string;
}

interface ServerMeta {
  name: string;
  version: string;
  protocol: string;
  auth: string;
  workspaces: Workspace[];
}

export function isImageMime(mime: string, filename = ""): boolean {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return true;
  const f = (filename || "").toLowerCase();
  return /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(f);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function resolveBlobUrl(baseUrl: string | undefined, url: string): string {
  const trimmed = (url || "").trim();
  if (!trimmed) return "";
  const offlineUrl = peekOfflineAttachmentUrl(trimmed);
  if (offlineUrl) return offlineUrl;
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/api/v1/blobs/")) {
    const cleanBase = (baseUrl || "").replace(/\/+$/, "");
    if (
      cleanBase &&
      foreignBearerFor(cleanBase) &&
      typeof window !== "undefined" &&
      !!window.location?.origin &&
      isLoopbackOrigin(window.location.origin)
    ) {
      const origin = serverOrigin(cleanBase);
      const vaultPath = cleanBase.slice(origin.length);
      return `/api/v1/remote/blob?origin=${encodeURIComponent(origin)}&path=${encodeURIComponent(`${vaultPath}${trimmed}`)}`;
    }
    return cleanBase ? `${cleanBase}${trimmed}` : trimmed;
  }
  return trimmed;
}

export class HttpError extends Error {
  readonly status: number;
  readonly login?: string;
  constructor(message: string, status: number, login?: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.login = login;
  }
}

export function isAuthError(err: unknown): boolean {
  if (err instanceof HttpError) return err.status === 401;
  if (err && typeof err === "object" && "status" in err) {
    return (err as { status?: unknown }).status === 401;
  }
  return false;
}

// The server's JSON `error`, else the raw body, else the status. A change
// refused because the vault is view only becomes VIEW_ONLY_MESSAGE, and
// TrackrClient.onViewOnly hears of it (the app shows one toast).
function throwHttpError(text: string, status: number): never {
  try {
    const parsed = JSON.parse(text) as { error?: string; view_only?: boolean; login?: string };
    if (isViewOnlyRefusal(status, parsed)) {
      TrackrClient.onViewOnly?.();
      throw new HttpError(VIEW_ONLY_MESSAGE, status);
    }
    throw new HttpError(parsed.error || text || `HTTP ${status}`, status, parsed.login);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(text || `HTTP ${status}`, status);
  }
}

function scopeQuery(scope_node_id?: number | null): string {
  return scope_node_id !== undefined && scope_node_id !== null && scope_node_id > 0
    ? `?scope_node_id=${scope_node_id}`
    : "";
}

export class TrackrClient {
  static onMutation: ((state: "start" | "ok" | "error" | "refused", errorMessage?: string) => void) | null = null;
  static onViewOnly: (() => void) | null = null;
  private static unsupportedBatchBodiesOrigins = new Set<string>();

  constructor(public baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private authOptions(extraHeaders?: Record<string, string>): { headers: Record<string, string>; credentials?: RequestCredentials } {
    const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
    if (isForeignUrl(this.baseUrl)) {
      const token = foreignBearerFor(this.baseUrl);
      if (token) headers.Authorization = `Bearer ${token}`;
      return { headers, credentials: "omit" };
    }
    return { headers };
  }

  private async request<T>(path: string, init?: RequestInit, opts?: { readOnly?: boolean }): Promise<T> {
    const method = (init?.method ?? "GET").toUpperCase();
    const isMutation = !opts?.readOnly && method !== "GET" && method !== "HEAD";
    if (isMutation) TrackrClient.onMutation?.("start");
    const headers: Record<string, string> = {};
    if (init?.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const auth = this.authOptions({
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    });
    let answered = false;
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: auth.headers,
        ...(auth.credentials ? { credentials: auth.credentials } : {}),
      });
      if (!res.ok) {
        const text = await res.text();
        answered = true;
        try {
          throwHttpError(text, res.status);
        } catch (err) {
          // A view-only vault's refusal is a toast, not a failed save.
          if (isMutation) {
            const msg = err instanceof Error ? err.message : String(err);
            TrackrClient.onMutation?.(msg === VIEW_ONLY_MESSAGE ? "refused" : "error", msg);
          }
          throw err;
        }
      }
      answered = true;
      if (isMutation) TrackrClient.onMutation?.("ok");
      if (res.status === 204) return undefined as T;
      const contentType = res.headers?.get?.("content-type") ?? "";
      if (typeof res.json === "function" && (!contentType || contentType.includes("json"))) {
        return (await res.json()) as T;
      }
      const text = await res.text();
      return JSON.parse(text) as T;
    } catch (err) {
      if (isMutation && !answered) {
        const msg = err instanceof Error ? err.message : String(err);
        TrackrClient.onMutation?.("error", msg);
      }
      throw err;
    }
  }

  meta() {
    return this.request<ServerMeta>("/api/v1/meta");
  }

  /** Live reachability probe that bypasses service-worker and browser caches. */
  probeMeta() {
    return this.request<ServerMeta>("/api/v1/meta?_live=1", { cache: "no-store" });
  }

  /**
   * Single-round-trip cold-boot loader returning meta, models, model forms, nodes,
   * blocks, and current event cursor in one gzipped response.
   */
  bootstrap(wsId?: number, opts?: { includeBodies?: "1" | "0" | "auto" }) {
    const params = new URLSearchParams();
    if (wsId !== undefined && wsId > 0) params.set("ws", String(wsId));
    if (opts?.includeBodies) params.set("include_bodies", opts.includeBodies);
    const qs = params.toString();
    return this.request<WorkspaceBootstrapResponse>(`/api/v1/bootstrap${qs ? `?${qs}` : ""}`);
  }

  listBackups() {
    return this.request<{ directory: string; backups: BackupInfo[] }>("/api/v1/backups");
  }

  createBackup() {
    return this.request<{ backup: BackupInfo }>("/api/v1/backups", {
      method: "POST",
    });
  }

  getRelayStatus() {
    return this.request<RelaySyncStatus>("/api/v1/relay/status");
  }

  connectRelay(input: RelayConnectInput) {
    return this.request<RelaySyncStatus>("/api/v1/relay/connect", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  syncRelayNow() {
    return this.request<RelaySyncStatus>("/api/v1/relay/sync", {
      method: "POST",
    });
  }

  disconnectRelay() {
    return this.request<RelaySyncStatus>("/api/v1/relay/disconnect", {
      method: "POST",
    });
  }

  listRelayVaults(input: { relay_url: string; email: string; password: string; passphrase?: string }) {
    return this.request<{ vaults: RelayVaultOption[] }>("/api/v1/relay/vaults", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  listRelayDevices() {
    return this.request<{ devices: RelayDeviceInfo[] }>("/api/v1/relay/devices");
  }

  revokeRelayDevice(deviceId: number) {
    return this.request<{ revoked: boolean }>(`/api/v1/relay/devices/${deviceId}`, {
      method: "DELETE",
    });
  }

  compactRelaySnapshot() {
    return this.request<{ through_seq: number; pruned: number }>("/api/v1/relay/compact", {
      method: "POST",
    });
  }

  async downloadBackupBlob(filename: string): Promise<Blob> {
    const auth = this.authOptions();
    const res = await fetch(
      `${this.baseUrl}/api/v1/backups/${encodeURIComponent(filename)}`,
      { method: "GET", headers: auth.headers, credentials: auth.credentials },
    );
    if (!res.ok) {
      throwHttpError(await res.text(), res.status);
    }
    return res.blob();
  }

  createWorkspace(name: string, slug?: string) {
    return this.request<Workspace>("/api/v1/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, slug: slug ?? "" }),
    });
  }

  renameWorkspace(wsId: number, name: string) {
    return this.request<Workspace>(`/api/v1/workspaces/${wsId}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  }

  updateWorkspaceSettings(wsId: number, settings_dcf: string) {
    return this.request<Workspace>(`/api/v1/workspaces/${wsId}`, {
      method: "PATCH",
      body: JSON.stringify({ settings_dcf }),
    });
  }

  deleteWorkspace(wsId: number) {
    return this.request<{ deleted: boolean }>(`/api/v1/workspaces/${wsId}`, {
      method: "DELETE",
    });
  }

  listModels(wsId: number) {
    return this.request<{ models: Model[] }>(`/api/v1/workspaces/${wsId}/models`);
  }

  upsertModel(
    wsId: number,
    name: string,
    schema_dcf: string,
    scope_node_id?: number | null,
  ) {
    const payload: Record<string, unknown> = { name, schema_dcf };
    if (scope_node_id !== undefined && scope_node_id !== null && scope_node_id > 0) {
      payload.scope_node_id = scope_node_id;
    }
    return this.request<Model>(`/api/v1/workspaces/${wsId}/models`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  getModelForm(wsId: number, name: string, scope_node_id?: number | null) {
    const params = new URLSearchParams({ name });
    if (scope_node_id !== undefined && scope_node_id !== null && scope_node_id > 0) {
      params.set("scope_node_id", String(scope_node_id));
    }
    return this.request<ModelForm>(
      `/api/v1/workspaces/${wsId}/models/form?${params.toString()}`,
    );
  }

  deleteModel(wsId: number, name: string, scope_node_id?: number | null) {
    const qs = scopeQuery(scope_node_id);
    return this.request<{ deleted: boolean }>(
      `/api/v1/workspaces/${wsId}/models/${encodeURIComponent(name)}${qs}`,
      { method: "DELETE" },
    );
  }

  deleteModelById(wsId: number, modelId: number) {
    return this.request<{ deleted: boolean }>(
      `/api/v1/workspaces/${wsId}/models/by-id/${modelId}`,
      { method: "DELETE" },
    );
  }

  renameModelField(wsId: number, model: string, old_key: string, new_key: string) {
    return this.request<{ migrated: number }>(
      `/api/v1/workspaces/${wsId}/models/rename-field`,
      {
        method: "POST",
        body: JSON.stringify({ model, old_key, new_key }),
      },
    );
  }

  promoteModelsGlobal(wsId: number) {
    return this.request<{ promoted: number }>(
      `/api/v1/workspaces/${wsId}/models/promote-global`,
      { method: "POST" },
    );
  }

  async getBlueprint(wsId: number): Promise<string> {
    const auth = this.authOptions();
    const res = await fetch(`${this.baseUrl}/api/v1/workspaces/${wsId}/blueprint.dcf`, {
      headers: auth.headers,
      ...(auth.credentials ? { credentials: auth.credentials } : {}),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  }

  listNodes(wsId: number, opts?: { includeBodies?: "1" | "0" | "auto" }) {
    const qs = opts?.includeBodies ? `?include_bodies=${opts.includeBodies}` : "";
    return this.request<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/nodes${qs}`);
  }

  /** Makes a page (core create_page) and answers it; createPage also answers what was made with it. */
  async createNode(wsId: number, input: NewPageInput): Promise<TrackrNode> {
    return (await this.createPage(wsId, input)).node;
  }

  /**
   * Makes a page with the defaults every client gets (core/page_ops.dyn): a
   * row of collection_block gets its collection's tag, model, row view, host
   * page and default row template; a canvas starts with an empty diagram; a
   * collection page gets its table of rows (unless own_blocks). Answers the
   * page and the blocks and pages made with it.
   */
  async createPage(wsId: number, input: NewPageInput): Promise<MadePage> {
    const res = await this.request<TrackrNode & { made?: { blocks: PageBlock[]; pages: TrackrNode[] } }>(
      `/api/v1/workspaces/${wsId}/nodes`,
      { method: "POST", body: JSON.stringify(input) },
    );
    const { made, ...node } = res;
    return { node: node as TrackrNode, blocks: made?.blocks ?? [], pages: made?.pages ?? [] };
  }

  /**
   * Puts template page `template` into page `pageId` (core insert_template):
   * its blocks are copied onto the page and its text, naming the copies, goes
   * in at UTF-8 byte offset `atOffset` (undefined: the end). Answers the page
   * and the blocks and pages made.
   */
  async insertTemplate(wsId: number, pageId: number, template: number, atOffset?: number): Promise<MadePage> {
    const res = await this.request<TrackrNode & { made?: { blocks: PageBlock[]; pages: TrackrNode[] } }>(
      `/api/v1/workspaces/${wsId}/nodes/${pageId}/insert-template`,
      { method: "POST", body: JSON.stringify({ template, at_offset: atOffset ?? -1 }) },
    );
    const { made, ...node } = res;
    return { node: node as TrackrNode, blocks: made?.blocks ?? [], pages: made?.pages ?? [] };
  }

  /**
   * Moves pages into a collection (collection_block) or out to a page (page,
   * 0 for the top level; with tile it gets a card tile there), as one
   * step (core move_pages). Answers each page as it was, the Trash step of
   * the tiles that showed them, the tiles made, and the pages as they are now.
   */
  movePages(wsId: number, ids: number[], to: MoveTo) {
    return this.request<MovedPages>(`/api/v1/workspaces/${wsId}/move-pages`, {
      method: "POST",
      body: JSON.stringify({ ids, ...to }),
    });
  }

  /** The pages an automation's scope and filters pick now (read only). */
  previewMatches(wsId: number, spec: Record<string, unknown>) {
    return this.request<MatchPreview>(`/api/v1/workspaces/${wsId}/automations/preview`, {
      method: "POST",
      body: JSON.stringify(spec),
    });
  }

  getNode(wsId: number, id: number) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`);
  }

  /**
   * Batch-fetches full bodies for multiple node IDs via `POST /nodes/bodies`,
   * with automatic graceful fallback to capped parallel `getNode` calls on older
   * servers or `local://` / `relay://` clients.
   */
  async getNodeBodies(
    wsId: number,
    ids: readonly number[],
  ): Promise<{ bodies: Array<{ id: number; body_md: string; updated_at?: string; node?: TrackrNode }> }> {
    const unique: number[] = [];
    const seen = new Set<number>();
    for (const id of ids) {
      if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        unique.push(id);
      }
    }
    if (unique.length === 0) return { bodies: [] };

    const fetchFallback = async (targetIds: number[]) => {
      const out: Array<{ id: number; body_md: string; updated_at?: string; node?: TrackrNode }> = [];
      const concurrency = Math.min(6, targetIds.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < targetIds.length) {
          const id = targetIds[cursor++];
          try {
            const full = await this.getNode(wsId, id);
            if (full) {
              out.push({
                id: full.id,
                body_md: full.body_md,
                updated_at: full.updated_at,
                node: full,
              });
            }
          } catch {
            // Skip failed individual nodes so one missing page doesn't abort the batch.
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      return { bodies: out };
    };

    const lowBase = this.baseUrl.trim().toLowerCase();
    if (
      lowBase.startsWith("local://") ||
      lowBase.startsWith("relay://") ||
      TrackrClient.unsupportedBatchBodiesOrigins.has(this.baseUrl)
    ) {
      return fetchFallback(unique);
    }

    const out: Array<{ id: number; body_md: string; updated_at?: string; node?: TrackrNode }> = [];
    const CHUNK = 100;
    for (let offset = 0; offset < unique.length; offset += CHUNK) {
      const chunk = unique.slice(offset, offset + CHUNK);
      try {
        const res = await this.request<{
          bodies?:
            | Record<string, string | { body_md?: string; updated_at?: string }>
            | Array<{ id: number; body_md: string; updated_at?: string }>;
          nodes?: TrackrNode[];
        }>(
          `/api/v1/workspaces/${wsId}/nodes/bodies`,
          {
            method: "POST",
            body: JSON.stringify({ ids: chunk }),
          },
          { readOnly: true },
        );
        if (Array.isArray(res?.bodies)) {
          for (const item of res.bodies) {
            if (item && typeof item.id === "number") {
              out.push({
                id: item.id,
                body_md: typeof item.body_md === "string" ? item.body_md : "",
                updated_at: item.updated_at,
              });
            }
          }
        } else if (res?.bodies && typeof res.bodies === "object") {
          for (const [rawId, val] of Object.entries(res.bodies)) {
            const id = Number(rawId);
            if (!Number.isInteger(id) || id <= 0) continue;
            if (typeof val === "string") {
              out.push({ id, body_md: val });
            } else if (val && typeof val === "object") {
              out.push({
                id,
                body_md: typeof val.body_md === "string" ? val.body_md : "",
                updated_at: typeof val.updated_at === "string" ? val.updated_at : undefined,
              });
            }
          }
        } else if (Array.isArray(res?.nodes)) {
          for (const n of res.nodes) {
            if (n && typeof n.id === "number") {
              out.push({
                id: n.id,
                body_md: typeof n.body_md === "string" ? n.body_md : "",
                updated_at: n.updated_at,
                node: n,
              });
            }
          }
        }
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405 || err.status === 501)) {
          TrackrClient.unsupportedBatchBodiesOrigins.add(this.baseUrl);
          const rest = await fetchFallback(unique.slice(offset));
          out.push(...rest.bodies);
          break;
        }
        throw err;
      }
    }
    return { bodies: out };
  }

  updateNode(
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
  ) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  /**
   * Moves pages (each with the pages under it) and blocks to Trash as one step
   * (core/trash.dyn): the tiles showing a page that goes go too, and every block's place leaves its page's text.
   * Answers the step's stamp (for restoreTrash), the blocks that went, and the
   * pages that went or whose text changed.
   */
  trashItems(wsId: number, items: { nodeIds?: number[]; blockIds?: number[] }) {
    return this.request<TrashStep>(`/api/v1/workspaces/${wsId}/trash`, {
      method: "POST",
      body: JSON.stringify({ node_ids: items.nodeIds ?? [], block_ids: items.blockIds ?? [] }),
    });
  }

  /**
   * Brings back a step (by its stamp), or a page from Trash (by its id) with
   * the pages under it and the tiles showing them, with their ids and their
   * places in their pages' text.
   */
  restoreTrash(wsId: number, what: { stamp: string } | { nodeId: number } | { blockId: number }) {
    const body = "stamp" in what ? { stamp: what.stamp } : "nodeId" in what ? { node_id: what.nodeId } : { block_id: what.blockId };
    return this.request<TrashRestored>(`/api/v1/workspaces/${wsId}/trash/restore`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  /** The blocks in Trash that come back on their own (a deleted automation or report, say). */
  listTrash(wsId: number) {
    return this.request<{ blocks: TrashedBlock[] }>(`/api/v1/workspaces/${wsId}/trash`);
  }

  /**
   * Deletes pages and blocks in Trash for good (the only delete for good there
   * is, with emptyTrash): a page with everything under it and the tiles showing
   * it. Pages and blocks not in Trash are left alone.
   */
  purgeTrash(wsId: number, items: { nodeIds?: number[]; blockIds?: number[] }) {
    return this.request<{ deleted: number }>(`/api/v1/workspaces/${wsId}/trash/purge`, {
      method: "POST",
      body: JSON.stringify({ node_ids: items.nodeIds ?? [], block_ids: items.blockIds ?? [] }),
    });
  }

  /**
   * Puts block `blockId`'s place back in page `nodeId`'s text, as it is now:
   * the place was taken out of `before` (giving `after`), and the server puts
   * it back where it stood (core/places.dyn), as an undo from Trash does.
   */
  placeBack(wsId: number, nodeId: number, place: { before: string; after: string; blockId: number }) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${nodeId}/place-back`, {
      method: "POST",
      body: JSON.stringify({ before: place.before, after: place.after, block_id: place.blockId }),
    });
  }

  /**
   * Changes page `nodeId`'s text from `from` to `to` on the text as it is now
   * (an undo or redo whose editor is gone), by a three-way merge on the
   * server; fails (409) when the text changed there since.
   */
  textBack(wsId: number, nodeId: number, from: string, to: string) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${nodeId}/text-back`, {
      method: "POST",
      body: JSON.stringify({ from, to }),
    });
  }

  mergeNode(
    wsId: number,
    nodeId: number,
    input: {
      base_updated_at?: string;
      base_body?: string;
      body_md?: string;
      base_title?: string;
      title?: string;
    },
  ) {
    return this.request<{ status: "merged" | "conflict"; node?: TrackrNode; server_node?: TrackrNode }>(
      `/api/v1/workspaces/${wsId}/nodes/${nodeId}/merge`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  }

  /** Deletes every page and block in Trash for good. */
  emptyTrash(wsId: number) {
    return this.request<{ deleted: number }>(`/api/v1/workspaces/${wsId}/trash/empty`, { method: "POST" });
  }

  searchNodes(wsId: number, q: string, limit = 50, mode: "fts" | "hybrid" | "semantic" = "fts") {
    const modeQs = mode !== "fts" ? `&mode=${encodeURIComponent(mode)}` : "";
    return this.request<{ nodes: TrackrNode[] }>(
      `/api/v1/workspaces/${wsId}/search?q=${encodeURIComponent(q)}&limit=${limit}${modeQs}`,
      undefined,
      { readOnly: true },
    );
  }

  reindexSearchEmbeddings(wsId: number) {
    return this.request<{ ok: boolean; reindexed: number }>(
      `/api/v1/workspaces/${wsId}/search/reindex`,
      { method: "POST" },
    );
  }

  listEvents(wsId: number, sinceSeq = 0, limit = 100) {
    return this.request<{ events: EventRecord[] }>(
      `/api/v1/workspaces/${wsId}/events?since=${sinceSeq}&limit=${limit}`,
    );
  }

  listRecentEvents(wsId: number, limit = 100) {
    return this.request<{ events: EventRecord[] }>(
      `/api/v1/workspaces/${wsId}/events?order=desc&limit=${limit}`,
    );
  }

  sendPresence(wsId: number, nodeId: number, clientId: string, name: string) {
    return this.request<{ viewers: PresenceViewer[] }>(
      `/api/v1/workspaces/${wsId}/presence`,
      {
        method: "POST",
        body: JSON.stringify({ node_id: nodeId, client_id: clientId, name }),
      },
    );
  }

  queryCollectionBlock(
    wsId: number,
    blockId: number,
    input: {
      filters?: Array<{ field: string; op: string; value?: string; join?: "and" | "or"; disabled?: boolean }>;
      search?: string;
      sort_field?: string;
      sort_desc?: boolean;
      group_by?: string;
      agg_field?: string;
      offset?: number;
      limit?: number;
      omit_body?: boolean;
    },
  ) {
    return this.request<{
      total: number;
      offset: number;
      limit: number;
      has_more: boolean;
      summary: { count: number; num_count: number; sum?: number; avg?: number; min?: number; max?: number };
      groups: Array<{
        value: string;
        stats: { count: number; num_count: number; sum?: number; avg?: number; min?: number; max?: number };
      }>;
      nodes: TrackrNode[];
    }>(
      `/api/v1/workspaces/${wsId}/blocks/${blockId}/query`,
      { method: "POST", body: JSON.stringify(input) },
      { readOnly: true },
    );
  }

  listPublicForms(wsId: number) {
    return this.request<{
      forms: Array<{
        token: string;
        workspace_id: number;
        block_id: number;
        title: string;
        description: string;
        submit_label: string;
        success_message: string;
        enabled: boolean;
        expires_at: string;
        submissions_count: number;
        path: string;
        created_at: string;
        updated_at: string;
      }>;
    }>(`/api/v1/workspaces/${wsId}/forms`, undefined, { readOnly: true });
  }

  getBlockPublicForm(wsId: number, blockId: number) {
    return this.request<{
      form: {
        token: string;
        workspace_id: number;
        block_id: number;
        title: string;
        description: string;
        submit_label: string;
        success_message: string;
        enabled: boolean;
        expires_at: string;
        submissions_count: number;
        path: string;
      } | null;
    }>(`/api/v1/workspaces/${wsId}/blocks/${blockId}/form`, undefined, { readOnly: true });
  }

  upsertBlockPublicForm(
    wsId: number,
    blockId: number,
    patch: {
      title?: string;
      description?: string;
      submit_label?: string;
      success_message?: string;
      enabled?: boolean;
      expires_at?: string;
    },
  ) {
    return this.request<{ form: { token: string; path: string; enabled: boolean } }>(
      `/api/v1/workspaces/${wsId}/blocks/${blockId}/form`,
      { method: "PUT", body: JSON.stringify(patch) },
    );
  }

  deleteBlockPublicForm(wsId: number, blockId: number) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/blocks/${blockId}/form`, {
      method: "DELETE",
    });
  }

  listPageAcl(wsId: number, nodeId: number) {
    return this.request<{
      rules: Array<{ workspace_id: number; node_id: number; username: string; role: "none" | "view" | "edit" | "owner"; updated_at: string }>;
    }>(`/api/v1/workspaces/${wsId}/nodes/${nodeId}/acl`, undefined, { readOnly: true });
  }

  upsertPageAcl(wsId: number, nodeId: number, username: string, role: "none" | "view" | "edit" | "owner") {
    return this.request<{
      rules: Array<{ workspace_id: number; node_id: number; username: string; role: string; updated_at: string }>;
    }>(`/api/v1/workspaces/${wsId}/nodes/${nodeId}/acl`, {
      method: "PUT",
      body: JSON.stringify({ username, role }),
    });
  }

  deletePageAcl(wsId: number, nodeId: number, username: string) {
    return this.request<{ ok: boolean }>(
      `/api/v1/workspaces/${wsId}/nodes/${nodeId}/acl/${encodeURIComponent(username)}`,
      { method: "DELETE" },
    );
  }

  listNotifications(wsId: number, opts?: { unreadOnly?: boolean; limit?: number }) {
    const params = new URLSearchParams();
    if (opts?.unreadOnly) params.set("unread", "1");
    if (opts?.limit) params.set("limit", String(opts.limit));
    const qs = params.toString();
    return this.request<{
      unread_count: number;
      notifications: Array<{
        id: number;
        workspace_id: number;
        recipient: string;
        actor: string;
        kind: string;
        node_id: number | null;
        title: string;
        body: string;
        read_at: string;
        unread: boolean;
        created_at: string;
      }>;
    }>(`/api/v1/workspaces/${wsId}/notifications${qs ? `?${qs}` : ""}`, undefined, { readOnly: true });
  }

  markNotificationRead(wsId: number, id: number) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/notifications/${id}/read`, {
      method: "POST",
    });
  }

  markAllNotificationsRead(wsId: number) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/notifications/read-all`, {
      method: "POST",
    });
  }

  eventsHead(wsId: number) {
    return this.request<{ seq: number }>(`/api/v1/workspaces/${wsId}/events/head`);
  }

  eventsDelta(wsId: number, since: number) {
    return this.request<{
      seq: number;
      mode: "noop" | "delta" | "full";
      meta_sig?: string;
      nodes?: TrackrNode[];
      deleted_ids?: number[];
      updated_blocks?: PageBlock[];
      deleted_block_ids?: number[];
    }>(`/api/v1/workspaces/${wsId}/events/delta?since=${since}`);
  }

  listWorkspaceShares(wsId: number) {
    return this.request<{ sites: PageShareConfig[] }>(`/api/v1/workspaces/${wsId}/shares`);
  }

  getPageShare(wsId: number, nodeId: number) {
    return this.request<PageShareConfig>(
      `/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
    );
  }

  createPageShare(wsId: number, nodeId: number, patch?: PageSharePatch) {
    return this.request<PageShareConfig>(
      `/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      patch ? { method: "POST", body: JSON.stringify(patch) } : { method: "POST" },
    );
  }

  upsertPageShare(wsId: number, nodeId: number, patch: PageSharePatch) {
    return this.request<PageShareConfig>(
      `/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      { method: "PUT", body: JSON.stringify(patch) },
    );
  }

  revokePageShare(wsId: number, nodeId: number) {
    return this.request<{ shared: boolean }>(
      `/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
      { method: "DELETE" },
    );
  }

  pushPublishSite(wsId: number, nodeId: number) {
    return this.request<PublishPushResult>(
      `/api/v1/workspaces/${wsId}/nodes/${nodeId}/publish/push`,
      { method: "POST" },
    );
  }

  publishExportUrl(wsId: number, nodeId: number): string {
    const base = this.baseUrl.replace(/\/+$/, "");
    return `${base}/api/v1/workspaces/${wsId}/nodes/${nodeId}/publish/export`;
  }

  publicShareUrl(token: string): string {
    const base = this.baseUrl.replace(/\/+$/, "");
    if (base) return `${base}/s/${encodeURIComponent(token)}`;
    if (typeof window !== "undefined") return `${window.location.origin}/s/${encodeURIComponent(token)}`;
    return `/s/${encodeURIComponent(token)}`;
  }

  publicSiteUrl(cfg: PageShareConfig): string {
    if (cfg.custom_domain) return `https://${cfg.custom_domain}`;
    if (cfg.remote_host_url && (cfg.remote_site_slug || cfg.slug)) {
      const rh = cfg.remote_host_url.replace(/\/+$/, "");
      return `${rh}/p/${encodeURIComponent(cfg.remote_site_slug || cfg.slug || "")}`;
    }
    const base = this.baseUrl.replace(/\/+$/, "") || (typeof window !== "undefined" ? window.location.origin : "");
    if (cfg.mode === "site" && cfg.slug) {
      return `${base}/p/${encodeURIComponent(cfg.slug)}`;
    }
    if (cfg.token) return `${base}/s/${encodeURIComponent(cfg.token)}`;
    return base;
  }

  calendarIcsUrl(wsId: number, dateField = "Date", name = "Trackr Calendar"): string {
    const base = this.baseUrl.replace(/\/+$/, "");
    const qs = `?date_field=${encodeURIComponent(dateField)}&name=${encodeURIComponent(name)}`;
    const path = `/api/v1/workspaces/${wsId}/calendar.ics${qs}`;
    if (base) return `${base}${path}`;
    if (typeof window !== "undefined") return `${window.location.origin}${path}`;
    return path;
  }

  listAllBlocks(wsId: number) {
    return this.request<{ blocks: PageBlock[] }>(`/api/v1/workspaces/${wsId}/blocks`);
  }

  listBlocks(wsId: number, pageId: number) {
    return this.request<{ blocks: PageBlock[] }>(`/api/v1/workspaces/${wsId}/containers/${pageId}/blocks`);
  }

  /**
   * Makes a block and places it in its page's text in one step (core
   * add_block); answers the block and the page as it is now.
   */
  addBlock(wsId: number, pageId: number, block: { kind: string; config_dcf: string }, place: BlockPlace = {}) {
    return this.request<PageBlock & { page: TrackrNode }>(
      `/api/v1/workspaces/${wsId}/containers/${pageId}/blocks`,
      {
        method: "POST",
        body: JSON.stringify({ ...block, ...place }),
      },
    ).then(({ page, ...blk }) => ({ block: blk as PageBlock, page }) as AddedBlock);
  }

  /** Saves an existing block's settings (its place in the text stays). */
  saveBlock(wsId: number, pageId: number, block: { id: number; kind: string; config_dcf: string }) {
    return this.request<PageBlock>(
      `/api/v1/workspaces/${wsId}/containers/${pageId}/blocks`,
      {
        method: "POST",
        body: JSON.stringify(block),
      },
    );
  }

  /** The pages a collection block lists (core collection_rows). */
  collectionRows(wsId: number, blockId: number) {
    return this.request<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/blocks/${blockId}/rows`);
  }

  /** Moves a collection block and its rows onto a new collection page; returns the page. */
  promoteBlock(wsId: number, blockId: number) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/blocks/${blockId}/promote`, {
      method: "POST",
    });
  }

  /** Runs an enabled automation now (Run button, palette, canvas button, form). `token`: for form / webhook automations that require one. */
  runAutomation(wsId: number, automationId: number, body: { inputs?: Record<string, string>; item_id?: number; token?: string } = {}) {
    return this.request<AutomationRun>(`/api/v1/workspaces/${wsId}/automations/${automationId}/run`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  /** Renders a saved report on the server (including headless-Chrome PDFs) and returns the raw file bytes. */
  async renderReport(
    wsId: number,
    reportId: number,
    body: { params?: Record<string, string>; filename?: string } = {},
  ): Promise<{ bytes: Uint8Array; filename: string; mime: string; itemCount: number; note: string }> {
    const auth = this.authOptions({ "Content-Type": "application/json" });
    const res = await fetch(`${this.baseUrl}/api/v1/workspaces/${wsId}/reports/${reportId}/render`, {
      method: "POST",
      headers: auth.headers,
      ...(auth.credentials ? { credentials: auth.credentials } : {}),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throwHttpError(await res.text(), res.status);
    }
    const buf = await res.arrayBuffer();
    const filename = res.headers.get("X-Trackr-Filename") || "report.pdf";
    const mime = res.headers.get("Content-Type") || "application/octet-stream";
    const itemCount = Number(res.headers.get("X-Trackr-Item-Count") || "0") || 0;
    const note = res.headers.get("X-Trackr-Note") || "";
    return { bytes: new Uint8Array(buf), filename, mime, itemCount, note };
  }

  /** Newest first. With `sinceId`: only runs after that run id, oldest first (page until a short page). */
  listAutomationRuns(wsId: number, opts: { automationId?: number; sinceId?: number; limit?: number } = {}) {
    const q = new URLSearchParams();
    if (opts.automationId) q.set("automation", String(opts.automationId));
    if (opts.sinceId !== undefined) q.set("since", String(opts.sinceId));
    if (opts.limit) q.set("limit", String(opts.limit));
    return this.request<{ runs: AutomationRun[] }>(`/api/v1/workspaces/${wsId}/automation-runs?${q}`);
  }

  /** Secret names only: values never come back from the server. */
  listSecrets(wsId: number) {
    return this.request<{ secrets: SecretInfo[] }>(`/api/v1/workspaces/${wsId}/secrets`);
  }

  setSecret(wsId: number, name: string, value: string) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/secrets/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    });
  }

  deleteSecret(wsId: number, name: string) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/secrets/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  }

  /** Managed external service connections (tokens and secrets never leave the home server). */
  listConnections(wsId: number) {
    return this.request<{ connections: ConnectionInfo[] }>(`/api/v1/workspaces/${wsId}/connections`);
  }

  upsertConnection(wsId: number, name: string, input: UpsertConnectionInput) {
    return this.request<ConnectionInfo>(`/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  deleteConnection(wsId: number, name: string) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  }

  refreshConnection(wsId: number, name: string) {
    return this.request<ConnectionInfo>(`/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/refresh`, {
      method: "POST",
    });
  }

  testConnection(wsId: number, connIdOrName: string | number) {
    return this.request<{ ok: boolean; status?: string; message?: string; error?: string; latency_ms?: number }>(
      `/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(String(connIdOrName))}/test`,
      { method: "POST" },
      { readOnly: true },
    );
  }

  connectionOAuthStartUrl(wsId: number, name: string, returnTo = "/") {
    const q = new URLSearchParams({ return_to: returnTo });
    return `${this.baseUrl}/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/oauth/start?${q}`;
  }

  getConnectionResources(wsId: number, name: string, refresh = false) {
    const q = refresh ? "?refresh=1" : "";
    return this.request<ConnectionResources>(
      `/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(name)}/resources${q}`,
    );
  }

  listConnectionInputs(wsId: number, connectionName?: string) {
    const q = connectionName ? `?connection=${encodeURIComponent(connectionName)}` : "";
    return this.request<{ inputs: ConnectionInputDef[] }>(`/api/v1/workspaces/${wsId}/connection-inputs${q}`);
  }

  createConnectionInput(wsId: number, payload: SaveConnectionInputPayload) {
    return this.request<ConnectionInputDef>(`/api/v1/workspaces/${wsId}/connection-inputs`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  updateConnectionInput(wsId: number, id: number, payload: SaveConnectionInputPayload) {
    return this.request<ConnectionInputDef>(`/api/v1/workspaces/${wsId}/connection-inputs/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  deleteConnectionInput(wsId: number, id: number) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/connection-inputs/${id}`, {
      method: "DELETE",
    });
  }

  testConnectionInput(
    wsId: number,
    payload: { connection_name: string; event_kind: string; config: Record<string, unknown>; live?: boolean },
  ) {
    return this.request<TestConnectionInputResult>(`/api/v1/workspaces/${wsId}/connection-inputs/test`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  listConnectionOutputs(wsId: number, connectionName?: string) {
    const q = connectionName ? `?connection=${encodeURIComponent(connectionName)}` : "";
    return this.request<{ outputs: ConnectionOutputDef[] }>(`/api/v1/workspaces/${wsId}/connection-outputs${q}`);
  }

  createConnectionOutput(wsId: number, payload: SaveConnectionOutputPayload) {
    return this.request<ConnectionOutputDef>(`/api/v1/workspaces/${wsId}/connection-outputs`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  updateConnectionOutput(wsId: number, id: number, payload: SaveConnectionOutputPayload) {
    return this.request<ConnectionOutputDef>(`/api/v1/workspaces/${wsId}/connection-outputs/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  deleteConnectionOutput(wsId: number, id: number) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/connection-outputs/${id}`, {
      method: "DELETE",
    });
  }

  testConnectionOutput(
    wsId: number,
    payload: {
      connection_name: string;
      action_kind: string;
      config: Record<string, unknown>;
      params?: Record<string, string>;
      send?: boolean;
    },
  ) {
    return this.request<TestConnectionOutputResult>(`/api/v1/workspaces/${wsId}/connection-outputs/test`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  listIntegrations(wsId: number) {
    return this.request<{ packs: IntegrationPackInfo[]; registry_url: string }>(
      `/api/v1/workspaces/${wsId}/integrations`,
    );
  }

  toggleOfficialIntegration(wsId: number, id: string, enabled: boolean) {
    return this.request<IntegrationPackInfo>(
      `/api/v1/workspaces/${wsId}/integrations/official/${encodeURIComponent(id)}/toggle`,
      {
        method: "POST",
        body: JSON.stringify({ enabled }),
      },
    );
  }

  saveIntegrationPack(
    wsId: number,
    id: string,
    payload: {
      tier: "community" | "custom";
      source_url?: string;
      enabled?: boolean;
      manifest: IntegrationPackManifest;
    },
  ) {
    return this.request<IntegrationPackInfo>(`/api/v1/workspaces/${wsId}/integrations/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  installIntegrationFromUrl(wsId: number, url: string, preview = false) {
    return this.request<
      IntegrationPackInfo & { ok?: boolean; source_url?: string; manifest?: IntegrationPackManifest }
    >(`/api/v1/workspaces/${wsId}/integrations/install-url`, {
      method: "POST",
      body: JSON.stringify({ url, preview }),
    });
  }

  deleteIntegrationPack(wsId: number, id: string) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/integrations/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  listCommunityIntegrations(wsId: number, registryUrl?: string) {
    const q = registryUrl ? `?registry_url=${encodeURIComponent(registryUrl)}` : "";
    return this.request<CommunityRegistryResponse>(`/api/v1/workspaces/${wsId}/integrations/community${q}`);
  }

  listAiProviders(wsId: number) {
    return this.request<AiProvidersResponse>(`/api/v1/workspaces/${wsId}/ai/providers`);
  }

  aiComplete(wsId: number, payload: AiCompleteInput & { signal?: AbortSignal }, opts?: { signal?: AbortSignal }) {
    const { signal: payloadSignal, ...bodyPayload } = payload;
    const signal = opts?.signal ?? payloadSignal;
    return this.request<AiResponse>(
      `/api/v1/workspaces/${wsId}/ai/complete`,
      {
        method: "POST",
        body: JSON.stringify(bodyPayload),
        ...(signal ? { signal } : {}),
      },
      { readOnly: true },
    );
  }

  aiAskVault(wsId: number, payload: AiAskVaultInput & { signal?: AbortSignal }, opts?: { signal?: AbortSignal }) {
    const { signal: payloadSignal, ...bodyPayload } = payload;
    const signal = opts?.signal ?? payloadSignal;
    return this.request<AiResponse>(
      `/api/v1/workspaces/${wsId}/ai/ask-vault`,
      {
        method: "POST",
        body: JSON.stringify(bodyPayload),
        ...(signal ? { signal } : {}),
      },
      { readOnly: true },
    );
  }

  async uploadBlob(
    wsId: number,
    file: File | Blob,
    filename?: string,
    nodeId?: number | null,
  ): Promise<{ attachment: Attachment }> {
    const name =
      filename ||
      (file instanceof File && file.name ? file.name : "pasted-image.png");
    const params = new URLSearchParams();
    params.set("filename", name);
    if (nodeId !== undefined && nodeId !== null && nodeId > 0) {
      params.set("node_id", String(nodeId));
    }
    const contentType = file.type || "application/octet-stream";
    const auth = this.authOptions({ "Content-Type": contentType });
    const res = await fetch(
      `${this.baseUrl}/api/v1/workspaces/${wsId}/blobs?${params.toString()}`,
      {
        method: "POST",
        headers: auth.headers,
        ...(auth.credentials ? { credentials: auth.credentials } : {}),
        body: file,
      },
    );
    const text = await res.text();
    if (!res.ok) throwHttpError(text, res.status);
    return JSON.parse(text) as { attachment: Attachment };
  }

  listAttachments(wsId: number, nodeId?: number | null) {
    const q =
      nodeId !== undefined && nodeId !== null && nodeId > 0
        ? `?node_id=${nodeId}`
        : "";
    return this.request<{ attachments: Attachment[] }>(
      `/api/v1/workspaces/${wsId}/blobs${q}`,
    );
  }

  deleteAttachment(wsId: number, attachmentId: number) {
    return this.request<{ deleted: boolean }>(
      `/api/v1/workspaces/${wsId}/blobs/${attachmentId}`,
      { method: "DELETE" },
    );
  }
}
