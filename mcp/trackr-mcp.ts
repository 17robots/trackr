#!/usr/bin/env bun
/**
 * Trackr MCP Server (Model Context Protocol over stdio, JSON-RPC 2.0)
 *
 * Connects any MCP-compatible AI assistant (Claude, Antigravity, Codex, Cursor, etc.)
 * to a running Trackr server with typed, safe, audited tools and resources.
 *
 * Environment variables:
 *   TRACKR_URL        Base URL of Trackr server (default: http://127.0.0.1:7331)
 *   TRACKR_WORKSPACE  Optional default workspace id or slug (default: first workspace)
 *   TRACKR_ACTOR      Actor name recorded in events_log (default: ai)
 *   TRACKR_TOKEN      Access token, for a server started with --host (trackr token new)
 */

import fs from "node:fs";
import path from "node:path";
import { removeBlockFromBody } from "../web/src/docEmbeds";

const SERVER_NAME = "trackr-mcp";
const SERVER_VERSION = "0.1.0";
const PROTOCOL_VERSION = "2024-11-05";

const BASE_URL = (process.env.TRACKR_URL || "http://127.0.0.1:7331").replace(/\/+$/, "");
const DEFAULT_WS_ENV = (process.env.TRACKR_WORKSPACE || "").trim();
const ACTOR = (process.env.TRACKR_ACTOR || "ai").trim() || "ai";
const TOKEN = (process.env.TRACKR_TOKEN || "").trim();

const SERVER_INSTRUCTIONS = [
  "Trackr is a local-first workspace combining Obsidian-style Markdown notes (with [[wikilinks]] and backlinks), Notion-style Collections/Views, and typed DCF 0.6 Models.",
  "Tips for working safely with Trackr:",
  "- Call trackr_get_blueprint first to learn the workspace's models, fields, and top-level pages.",
  "- Use trackr_search for full-text lookup across titles, bodies, and properties, and trackr_get_node (by id or title) to inspect full body, backlinks, attachments, and embedded collections.",
  "- Use trackr_update_node with append_md to add content without overwriting existing notes, and keep merge_props=true (default) so existing properties are preserved.",
  "- Date properties accept ISO dates (YYYY-MM-DD) or date ranges (YYYY-MM-DD -> YYYY-MM-DD).",
  "- Every page has a view: text, canvas or collection. Any page can host embedded collections (trackr_embed_collection), and a collection row can itself be any kind of page.",
  "- A page's body places its blocks: a line `:::trackr-embed ID:::` is one full-width block, and `:::trackr-row 6:12,13 6:14:::` is a row of columns (widths out of 12, each a stack of block ids). The word `text` in a stack is a text cell: then the header has no closing `:::`, the cells' Markdown follows in order split by `:::trackr-text:::` lines, and a `:::` line ends the row (`:::trackr-row 8:12 4:text` / notes / `:::`); a cell line that would read as one of these lines starts with a backslash (`\\:::`). Keep these lines when you rewrite a body.",
  "- Prefer soft-deleting (permanent=false, the default on trackr_delete_node) unless explicitly asked to permanently delete.",
].join("\n");

interface Workspace {
  id: number;
  slug: string;
  name: string;
  created_at: string;
}

interface TrackrNode {
  id: number;
  workspace_id: number;
  parent_id: number | null;
  title: string;
  body_md: string;
  view_mode: string;
  models: string[];
  props: Record<string, string | number | boolean>;
  updated_at: string;
}

// The view a page shows: its own, else text.
function viewOf(n: TrackrNode): string {
  return n.view_mode || "text";
}

interface ContainerBlock {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Attachment {
  id: number;
  workspace_id: number;
  node_id: number | null;
  hash: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  created_at: string;
}

async function apiRequest<T>(
  endpoint: string,
  init?: RequestInit & { rawText?: boolean },
): Promise<T> {
  const headers: Record<string, string> = {
    "X-Trackr-Actor": ACTOR,
    ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    ...init,
    headers,
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      // keep raw text
    }
    throw new Error(`Trackr API ${endpoint} failed (${res.status}): ${msg}`);
  }
  if (init?.rawText) return text as unknown as T;
  return JSON.parse(text) as T;
}

async function resolveWorkspaceId(explicit?: number | string): Promise<number> {
  const want = explicit !== undefined && explicit !== null && String(explicit).trim() !== ""
    ? String(explicit).trim()
    : DEFAULT_WS_ENV;

  if (want && /^\d+$/.test(want)) {
    return Number(want);
  }

  const { workspaces } = await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces");
  if (!workspaces || workspaces.length === 0) {
    throw new Error(`No workspaces found on Trackr server at ${BASE_URL}`);
  }

  if (want) {
    const low = want.toLowerCase();
    const matched = workspaces.find(
      (w) => w.slug.toLowerCase() === low || w.name.toLowerCase() === low,
    );
    if (!matched) {
      throw new Error(
        `Workspace "${want}" not found. Available: ${workspaces.map((w) => `${w.id}:${w.slug}`).join(", ")}`,
      );
    }
    return matched.id;
  }

  return workspaces[0].id;
}

function encodeFlatDcf(map: Record<string, string>): string {
  return Object.entries(map)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => {
      const bare = /^[A-Za-z0-9_./-]+$/.test(v);
      if (bare) return `${k} = ${v}`;
      const escaped = v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
      return `${k} = "${escaped}"`;
    })
    .join("\n");
}

/**
 * Deletes the page tiles on other pages that show page `nodeId`, and takes
 * their rows out of those pages' text, so no row names a block that is gone.
 */
async function removeTilesShowing(wsId: number, nodeId: number): Promise<void> {
  const { blocks } = await apiRequest<{ blocks: ContainerBlock[] }>(`/api/v1/workspaces/${wsId}/blocks`);
  const tiles = blocks.filter(
    (b) => b.kind === "page" && b.container_id !== nodeId && Number(parseFlatDcf(b.config_dcf).node_id || 0) === nodeId,
  );
  const hosts = new Map<number, number[]>();
  for (const t of tiles) hosts.set(t.container_id, [...(hosts.get(t.container_id) ?? []), t.id]);
  for (const [hostId, ids] of hosts) {
    const host = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${hostId}`);
    const body = ids.reduce((text, id) => removeBlockFromBody(text, id), host.body_md);
    if (body !== host.body_md) {
      await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${hostId}`, {
        method: "PATCH",
        body: JSON.stringify({ body_md: body }),
      });
    }
  }
  for (const t of tiles) {
    await apiRequest(`/api/v1/workspaces/${wsId}/containers/${t.container_id}/blocks/${t.id}`, { method: "DELETE" });
  }
}

function parseFlatDcf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      out[key] = rawVal
        .slice(1, -1)
        .replace(/\\n/g, "\n")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    } else {
      out[key] = rawVal;
    }
  }
  return out;
}

function isTrashed(n: TrackrNode): boolean {
  return n.props._trashed === true || n.props._trashed === "true";
}

function findBacklinks(target: TrackrNode, allNodes: TrackrNode[]) {
  const lowTitle = target.title.trim().toLowerCase();
  const out: { id: number; title: string; view: string; via: string }[] = [];
  for (const n of allNodes) {
    if (n.id === target.id || isTrashed(n)) continue;
    const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
    let matched = false;
    let m: RegExpExecArray | null;
    while ((m = re.exec(n.body_md || "")) !== null) {
      if (m[1].trim().toLowerCase() === lowTitle) {
        matched = true;
        break;
      }
    }
    if (matched) {
      out.push({ id: n.id, title: n.title, view: viewOf(n), via: "body_wikilink" });
      continue;
    }
    for (const [k, v] of Object.entries(n.props || {})) {
      if (k.startsWith("_")) continue;
      const s = String(v);
      if (s === String(target.id) || s.toLowerCase().includes(`[[${lowTitle}]]`)) {
        out.push({ id: n.id, title: n.title, view: viewOf(n), via: `prop:${k}` });
        break;
      }
    }
  }
  return out;
}

function inferMimeFromFilename(filename: string): string {
  const low = filename.toLowerCase();
  if (low.endsWith(".png")) return "image/png";
  if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
  if (low.endsWith(".gif")) return "image/gif";
  if (low.endsWith(".webp")) return "image/webp";
  if (low.endsWith(".svg")) return "image/svg+xml";
  if (low.endsWith(".pdf")) return "application/pdf";
  if (low.endsWith(".md")) return "text/markdown";
  if (low.endsWith(".json")) return "application/json";
  if (low.endsWith(".csv")) return "text/csv";
  return "application/octet-stream";
}

/* ============================================================================
 * MCP Tool Definitions
 * ============================================================================ */

const TOOLS = [
  {
    name: "trackr_list_workspaces",
    description: "List all workspaces available on the connected Trackr server.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "trackr_get_blueprint",
    description:
      "Fetch the compact DCF workspace blueprint (all models, fields, defaults, choices, and page hierarchy) for a workspace.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: {
          type: ["integer", "string"],
          description: "Optional workspace ID or slug (defaults to configured/first workspace).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_search",
    description:
      "Full-text FTS5 BM25 search across all page titles, Markdown bodies, and properties in a Trackr workspace.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query text." },
        workspace_id: { type: ["integer", "string"] },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "trackr_list_nodes",
    description:
      "List pages in a workspace with optional filters. view keeps pages with that view; has_children=true keeps pages that have child pages and false keeps the rest. Returns compact summaries (use trackr_get_node for full body_md).",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        view: { type: "string", enum: ["text", "canvas", "collection"] },
        has_children: { type: "boolean" },
        parent_id: { type: "integer" },
        model: { type: "string" },
        title_contains: { type: "string" },
        include_trashed: { type: "boolean", default: false },
        limit: { type: "integer", minimum: 1, maximum: 500, default: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_get_node",
    description:
      "Get a single Trackr page by numeric id OR exact title (case-insensitive), including full Markdown body_md, properties, models, backlinks, attachments, and embedded collections.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        id: { type: "integer", description: "Numeric page ID." },
        title: { type: "string", description: "Exact page title (used if id is omitted)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_create_node",
    description:
      "Create a page in Trackr. view picks what it shows: text (default), canvas or collection. Optionally pass collection_block_id to add it as a row of a specific collection.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        title: { type: "string" },
        view: { type: "string", enum: ["text", "canvas", "collection"] },
        parent_id: { type: "integer", description: "Parent page ID." },
        body_md: { type: "string", default: "" },
        models: { type: "array", items: { type: "string" } },
        props: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
        },
        collection_block_id: {
          type: "integer",
          description: "Optional collection block ID to auto-tag _collection and parent_id.",
        },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "trackr_update_node",
    description:
      "Safely update a page's title, Markdown body (replace via body_md OR append via append_md), properties (merged by default), or attached models.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        id: { type: "integer" },
        title: { type: "string" },
        body_md: { type: "string", description: "Replace entire Markdown body." },
        append_md: {
          type: "string",
          description: "Append Markdown cleanly to the end of existing body_md.",
        },
        props: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
        },
        merge_props: {
          type: "boolean",
          default: true,
          description: "When true (default), merges props with existing props instead of dropping others.",
        },
        models: { type: "array", items: { type: "string" } },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "trackr_delete_node",
    description:
      "Delete a page. Soft-trashes (_trashed=true) by default so it can be restored from Trash; set permanent=true to permanently delete. Tiles showing the page on other pages are removed, and their rows in those pages' text.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        id: { type: "integer" },
        permanent: { type: "boolean", default: false },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "trackr_query_collection",
    description:
      "Run a structured backend query over pages by scope (global/subtree/local), container_id (the page to search under), has_children, model, or exact property match.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        scope: { type: "string", enum: ["global", "subtree", "local"], default: "global" },
        container_id: { type: "integer" },
        has_children: { type: "boolean" },
        model: { type: "string" },
        prop_key: { type: "string" },
        prop_eq: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500, default: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_list_models",
    description: "List all DCF 0.6 models and their schemas in a workspace.",
    inputSchema: {
      type: "object",
      properties: { workspace_id: { type: ["integer", "string"] } },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_upsert_model",
    description: "Create or update a DCF 0.6 model schema in a workspace.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        name: { type: "string" },
        schema_dcf: { type: "string", description: "DCF 0.6 schema definition." },
      },
      required: ["name", "schema_dcf"],
      additionalProperties: false,
    },
  },
  {
    name: "trackr_list_blocks",
    description:
      "List blocks (embedded collections, page tiles, buttons, linked bases) on a page.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        node_id: {
          type: "integer",
          description: "Page ID. Omit to list all blocks in the workspace.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_embed_collection",
    description:
      "Embed a new inline Collection (or linked global Model Base) inside any page.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        host_node_id: { type: "integer", description: "Page ID." },
        title: { type: "string", default: "Collection" },
        view_type: {
          type: "string",
          enum: ["table", "list", "cards", "board", "calendar", "timeline", "tracker", "chart"],
          default: "table",
        },
        scope: { type: "string", enum: ["local", "global"], default: "local" },
        model: { type: "string", description: "Optional model name to bind/query." },
        fields: {
          type: "array",
          description: "Optional custom collection field specs ({ name, type, choices? }).",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: {
                type: "string",
                enum: ["text", "number", "select", "multiselect", "checkbox", "date", "url", "email", "relation"],
              },
              choices: { type: "array", items: { type: "string" } },
            },
            required: ["name", "type"],
          },
        },
      },
      required: ["host_node_id"],
      additionalProperties: false,
    },
  },
  {
    name: "trackr_upload_attachment",
    description:
      "Upload a local file or image from disk to Trackr's content-addressed blob store and return its /api/v1/blobs/<hash> URL and Markdown embed snippet.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        file_path: { type: "string", description: "Absolute path to local file on disk." },
        node_id: { type: "integer", description: "Optional page ID to attach the file to." },
        filename: { type: "string", description: "Optional display filename override." },
      },
      required: ["file_path"],
      additionalProperties: false,
    },
  },
  {
    name: "trackr_list_events",
    description: "List recent workspace events from events_log (including actor audit trail).",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: ["integer", "string"] },
        since_seq: { type: "integer", default: 0 },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
  },
];

/* ============================================================================
 * Tool Dispatch
 * ============================================================================ */

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "trackr_list_workspaces": {
      return await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces");
    }

    case "trackr_get_blueprint": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const blueprint = await apiRequest<string>(`/api/v1/workspaces/${wsId}/blueprint.dcf`, {
        rawText: true,
      });
      return { workspace_id: wsId, blueprint_dcf: blueprint };
    }

    case "trackr_search": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const q = String(args.query || "").trim();
      const limit = Number(args.limit || 25);
      const res = await apiRequest<{ nodes: TrackrNode[] }>(
        `/api/v1/workspaces/${wsId}/search?q=${encodeURIComponent(q)}&limit=${limit}`,
      );
      return {
        workspace_id: wsId,
        count: res.nodes.length,
        nodes: res.nodes
          .filter((n) => !isTrashed(n))
          .map((n) => ({
            id: n.id,
            view: viewOf(n),
            title: n.title,
            parent_id: n.parent_id,
            models: n.models,
            props: n.props,
            excerpt: n.body_md.slice(0, 220),
            updated_at: n.updated_at,
          })),
      };
    }

    case "trackr_list_nodes": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const { nodes } = await apiRequest<{ nodes: TrackrNode[] }>(
        `/api/v1/workspaces/${wsId}/nodes`,
      );
      const view = typeof args.view === "string" ? args.view : "";
      const hasChildren = typeof args.has_children === "boolean" ? args.has_children : undefined;
      const parents = new Set<number>();
      for (const n of nodes) if (n.parent_id !== null) parents.add(n.parent_id);
      const parentId = args.parent_id as number | undefined;
      const model = args.model as string | undefined;
      const titleContains = typeof args.title_contains === "string"
        ? args.title_contains.trim().toLowerCase()
        : "";
      const includeTrashed = Boolean(args.include_trashed);
      const limit = Math.min(500, Math.max(1, Number(args.limit || 100)));

      const filtered = nodes.filter((n) => {
        if (!includeTrashed && isTrashed(n)) return false;
        if (view && viewOf(n) !== view) return false;
        if (hasChildren !== undefined && parents.has(n.id) !== hasChildren) return false;
        if (parentId !== undefined && n.parent_id !== parentId) return false;
        if (model && !n.models.includes(model)) return false;
        if (titleContains && !n.title.toLowerCase().includes(titleContains)) return false;
        return true;
      });

      return {
        workspace_id: wsId,
        total_matched: filtered.length,
        nodes: filtered.slice(0, limit).map((n) => ({
          id: n.id,
          view: viewOf(n),
          title: n.title,
          parent_id: n.parent_id,
          models: n.models,
          props: n.props,
          updated_at: n.updated_at,
        })),
      };
    }

    case "trackr_get_node": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const { nodes } = await apiRequest<{ nodes: TrackrNode[] }>(
        `/api/v1/workspaces/${wsId}/nodes`,
      );
      let target: TrackrNode | undefined;
      if (typeof args.id === "number") {
        target = nodes.find((n) => n.id === args.id);
      } else if (typeof args.title === "string" && args.title.trim()) {
        const want = args.title.trim().toLowerCase();
        target =
          nodes.find((n) => !isTrashed(n) && n.title.trim().toLowerCase() === want) ??
          nodes.find((n) => n.title.trim().toLowerCase() === want);
      } else {
        throw new Error("Provide either 'id' or 'title' to trackr_get_node.");
      }
      if (!target) throw new Error("Page not found.");

      const [blocksRes, attRes] = await Promise.all([
        apiRequest<{ blocks: ContainerBlock[] }>(
          `/api/v1/workspaces/${wsId}/containers/${target.id}/blocks`,
        ).catch(() => ({ blocks: [] })),
        apiRequest<{ attachments: Attachment[] }>(
          `/api/v1/workspaces/${wsId}/blobs?node_id=${target.id}`,
        ).catch(() => ({ attachments: [] })),
      ]);

      return {
        node: target,
        backlinks: findBacklinks(target, nodes),
        attachments: attRes.attachments,
        blocks: blocksRes.blocks.map((b) => ({
          id: b.id,
          kind: b.kind,
          config: parseFlatDcf(b.config_dcf),
        })),
      };
    }

    case "trackr_create_node": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const propsObj: Record<string, string | number | boolean> = {
        ...((args.props as Record<string, string | number | boolean> | undefined) ?? {}),
      };
      let parentId: number | null =
        typeof args.parent_id === "number" ? args.parent_id : null;
      const models = Array.isArray(args.models) ? (args.models as string[]) : [];

      if (typeof args.collection_block_id === "number") {
        const { blocks } = await apiRequest<{ blocks: ContainerBlock[] }>(
          `/api/v1/workspaces/${wsId}/blocks`,
        );
        const blk = blocks.find((b) => b.id === args.collection_block_id);
        if (blk) {
          if (parentId === null) parentId = blk.container_id;
          const cfg = parseFlatDcf(blk.config_dcf);
          if (cfg.collection_tag && !propsObj._collection) {
            propsObj._collection = cfg.collection_tag;
          }
          if (cfg.model && models.length === 0) {
            models.push(cfg.model);
          }
        }
      }

      const created = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes`, {
        method: "POST",
        body: JSON.stringify({
          title: String(args.title),
          view_mode: typeof args.view === "string" ? args.view : "",
          parent_id: parentId,
          body_md: typeof args.body_md === "string" ? args.body_md : "",
          models,
          props: propsObj,
        }),
      });
      return { created };
    }

    case "trackr_update_node": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const id = Number(args.id);
      const existing = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`);

      const patch: Record<string, unknown> = {};
      if (typeof args.title === "string") patch.title = args.title;
      if (typeof args.body_md === "string") {
        patch.body_md = args.body_md;
      } else if (typeof args.append_md === "string" && args.append_md.length > 0) {
        patch.body_md = existing.body_md.trim().length > 0
          ? `${existing.body_md.replace(/\s+$/, "")}\n\n${args.append_md}`
          : args.append_md;
      }
      if (Array.isArray(args.models)) patch.models = args.models;
      if (args.props && typeof args.props === "object") {
        const merge = args.merge_props !== false;
        patch.props = merge
          ? { ...existing.props, ...(args.props as Record<string, unknown>) }
          : args.props;
      }

      const updated = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      return { updated };
    }

    case "trackr_delete_node": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const id = Number(args.id);
      // As the app does: the tiles showing the page on other pages go, and their rows.
      await removeTilesShowing(wsId, id);
      if (args.permanent === true) {
        return await apiRequest<{ deleted: boolean }>(`/api/v1/workspaces/${wsId}/nodes/${id}`, {
          method: "DELETE",
        });
      }
      const existing = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`);
      const trashed = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          props: {
            ...existing.props,
            _trashed: true,
            _trashed_at: new Date().toISOString(),
          },
        }),
      });
      return { trashed: true, id: trashed.id, title: trashed.title };
    }

    case "trackr_query_collection": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const payload: Record<string, unknown> = {
        scope: (args.scope as string) || "global",
        limit: Number(args.limit || 100),
      };
      if (typeof args.container_id === "number") payload.container_id = args.container_id;
      if (typeof args.has_children === "boolean") payload.has_children = args.has_children;
      if (typeof args.model === "string") payload.model = args.model;
      if (typeof args.prop_key === "string") payload.prop_key = args.prop_key;
      if (typeof args.prop_eq === "string") payload.prop_eq = args.prop_eq;
      return await apiRequest<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/query`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }

    case "trackr_list_models": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      return await apiRequest(`/api/v1/workspaces/${wsId}/models`);
    }

    case "trackr_upsert_model": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      return await apiRequest(`/api/v1/workspaces/${wsId}/models`, {
        method: "POST",
        body: JSON.stringify({
          name: String(args.name),
          schema_dcf: String(args.schema_dcf),
        }),
      });
    }

    case "trackr_list_blocks": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const endpoint =
        typeof args.node_id === "number"
          ? `/api/v1/workspaces/${wsId}/containers/${args.node_id}/blocks`
          : `/api/v1/workspaces/${wsId}/blocks`;
      const res = await apiRequest<{ blocks: ContainerBlock[] }>(endpoint);
      return {
        workspace_id: wsId,
        blocks: res.blocks.map((b) => ({
          ...b,
          config: parseFlatDcf(b.config_dcf),
        })),
      };
    }

    case "trackr_embed_collection": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const hostId = Number(args.host_node_id);
      const title = typeof args.title === "string" && args.title.trim() ? args.title.trim() : "Collection";
      const viewType = (args.view_type as string) || "table";
      const scope = args.scope === "global" ? "global" : "local";
      const existing = await apiRequest<{ blocks: ContainerBlock[] }>(
        `/api/v1/workspaces/${wsId}/containers/${hostId}/blocks`,
      ).catch(() => ({ blocks: [] }));
      const nextY = existing.blocks.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);

      const cfg: Record<string, string> = {
        title,
        scope,
        views_json: JSON.stringify([
          {
            id: "default",
            name: viewType.charAt(0).toUpperCase() + viewType.slice(1),
            type: viewType,
            filters: [],
            sortField: "title",
            sortDir: "asc",
          },
        ]),
        active_view: "default",
      };
      if (scope === "local") {
        cfg.collection_tag = `ai_col_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      }
      if (typeof args.model === "string" && args.model.trim()) {
        cfg.model = args.model.trim();
      }
      if (Array.isArray(args.fields) && args.fields.length > 0) {
        cfg.fields_json = JSON.stringify(args.fields);
      }

      const block = await apiRequest<ContainerBlock>(
        `/api/v1/workspaces/${wsId}/containers/${hostId}/blocks`,
        {
          method: "POST",
          body: JSON.stringify({
            kind: scope === "global" ? "hoist" : "collection",
            config_dcf: encodeFlatDcf(cfg),
            x: 0,
            y: nextY,
            w: 12,
            h: 6,
          }),
        },
      );
      // The host's body places its blocks: the new one goes on its own row at the end.
      const host = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${hostId}`).catch(() => null);
      if (host && host.view_mode !== "canvas") {
        const marker = `:::trackr-embed ${block.id}:::`;
        const kept = host.body_md.replace(/\n+$/, "");
        await apiRequest(`/api/v1/workspaces/${wsId}/nodes/${hostId}`, {
          method: "PATCH",
          body: JSON.stringify({ body_md: kept ? `${kept}\n\n${marker}\n` : `${marker}\n` }),
        });
      }
      return {
        block,
        collection_tag: cfg.collection_tag ?? null,
      };
    }

    case "trackr_upload_attachment": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const filePath = String(args.file_path || "");
      if (!fs.existsSync(filePath)) {
        throw new Error(`File not found: ${filePath}`);
      }
      const bytes = fs.readFileSync(filePath);
      const filename =
        typeof args.filename === "string" && args.filename.trim()
          ? args.filename.trim()
          : path.basename(filePath);
      const mime = inferMimeFromFilename(filename);
      const params = new URLSearchParams({ filename });
      if (typeof args.node_id === "number" && args.node_id > 0) {
        params.set("node_id", String(args.node_id));
      }
      const res = await apiRequest<{ attachment: Attachment }>(
        `/api/v1/workspaces/${wsId}/blobs?${params.toString()}`,
        {
          method: "POST",
          headers: { "Content-Type": mime },
          body: bytes,
        },
      );
      const isImg = mime.startsWith("image/");
      return {
        attachment: res.attachment,
        markdown: isImg
          ? `![${res.attachment.filename}](${res.attachment.url})`
          : `[${res.attachment.filename}](${res.attachment.url})`,
      };
    }

    case "trackr_list_events": {
      const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined);
      const since = Number(args.since_seq || 0);
      const limit = Number(args.limit || 50);
      return await apiRequest(`/api/v1/workspaces/${wsId}/events?since=${since}&limit=${limit}`);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

/* ============================================================================
 * JSON-RPC 2.0 Stdio Server Loop
 * ============================================================================ */

function writeMessage(msg: unknown) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleRequest(req: {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}) {
  const id = req.id;
  const method = req.method || "";

  // Notifications have no id and expect no response
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
          },
          instructions: SERVER_INSTRUCTIONS,
        },
      });
      return;
    }

    if (method === "ping") {
      writeMessage({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      writeMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (method === "tools/call") {
      const toolName = String(req.params?.name || "");
      const toolArgs = (req.params?.arguments as Record<string, unknown> | undefined) ?? {};
      try {
        const result = await callTool(toolName, toolArgs);
        writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          },
        });
      } catch (err) {
        writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: err instanceof Error ? err.message : String(err),
              },
            ],
          },
        });
      }
      return;
    }

    if (method === "resources/list") {
      const wsRes = await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces").catch(
        () => ({ workspaces: [] }),
      );
      const resources = [
        {
          uri: "trackr://workspaces",
          name: "Trackr Workspaces",
          description: "List of all Trackr workspaces on the connected server.",
          mimeType: "application/json",
        },
        ...wsRes.workspaces.map((w) => ({
          uri: `trackr://workspace/${w.id}/blueprint.dcf`,
          name: `${w.name} Blueprint (DCF)`,
          description: `Full schema & page blueprint for workspace "${w.name}".`,
          mimeType: "text/plain",
        })),
      ];
      writeMessage({ jsonrpc: "2.0", id, result: { resources } });
      return;
    }

    if (method === "resources/read") {
      const uri = String(req.params?.uri || "");
      if (uri === "trackr://workspaces") {
        const data = await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces");
        writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }],
          },
        });
        return;
      }
      const bpMatch = uri.match(/^trackr:\/\/workspace\/(\d+)\/blueprint\.dcf$/);
      if (bpMatch) {
        const text = await apiRequest<string>(`/api/v1/workspaces/${bpMatch[1]}/blueprint.dcf`, {
          rawText: true,
        });
        writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri, mimeType: "text/plain", text }],
          },
        });
        return;
      }
      writeMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown resource URI: ${uri}` },
      });
      return;
    }

    writeMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    writeMessage({
      jsonrpc: "2.0",
      id,
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    });
  }
}

async function main() {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of Bun.stdin.stream()) {
    buf += decoder.decode(chunk, { stream: true });
    let nl = buf.indexOf("\n");
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) {
        try {
          const parsed = JSON.parse(line);
          await handleRequest(parsed);
        } catch (err) {
          process.stderr.write(`[trackr-mcp] parse error: ${String(err)}\n`);
        }
      }
      nl = buf.indexOf("\n");
    }
  }
}

void main();
