#!/usr/bin/env bun
/**
 * Trackr MCP Server v2 (Model Context Protocol over stdio, JSON-RPC 2.0)
 *
 * Connects any MCP-compatible AI assistant (Claude, Antigravity, Codex, Cursor, etc.)
 * to a running Trackr server (single-vault, --vaults / Desktop multi-vault, or remote)
 * with complete, typed, audited coverage of pages, collections, views, status labels,
 * models, blocks, automations, recipes, connections, reports, trash, and sharing.
 *
 * CLI flags (override environment variables):
 *   --url URL          Base URL of Trackr server (default: http://127.0.0.1:7331)
 *   --token TOKEN      Bearer / API key token (or TRACKR_TOKEN)
 *   --vault NAME       Default vault name on a --vaults server (or TRACKR_VAULT)
 *   --workspace WS     Default workspace id or slug (or TRACKR_WORKSPACE)
 *   --actor NAME       Actor recorded in events_log (default: ai, or TRACKR_ACTOR)
 *   --allow-dir DIR    Opt-in directory allowed for file_path/output_path (repeatable; or TRACKR_MCP_ALLOW_DIRS)
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import {
  type Attachment,
  type ContainerBlock,
  createTrackrHttpClient,
  discoverDesktopUrl,
  encodeFlatDcf,
  findBacklinks,
  inferMimeFromFilename,
  isTrashed,
  MAX_UPLOAD_BYTES,
  type McpRuntimeConfig,
  optionalNonNegInt,
  optionalPositiveInt,
  parseFlatDcf,
  parseMcpConfig,
  requirePositiveInt,
  resolveAllowedHostPath,
  strArg,
  type TrackrNode,
  viewOf,
  type Workspace,
} from "./helpers";
import { buildRecipeDrafts } from "./recipes";
import { PROMPTS, TOOLS } from "./tools";

export { discoverDesktopUrl, parseMcpConfig, PROMPTS, TOOLS, type McpRuntimeConfig };

const SERVER_NAME = "trackr-mcp";
const SERVER_VERSION = "0.32.3";
const PROTOCOL_VERSION = "2024-11-05";

const SERVER_INSTRUCTIONS = [
  "Trackr is a local-first workspace combining Markdown notes (with [[wikilinks]] and backlinks), structured Collections with 17 Views, typed DCF 0.6 Models, server-side Automations, managed OAuth Connections, and Report Studio.",
  "How to work effectively and safely with Trackr:",
  "- On a multi-vault server (--vaults / Trackr Desktop), call trackr_list_vaults first if you aren't sure which vault to use; every vault-scoped tool accepts an optional `vault` parameter.",
  "- Call trackr_get_blueprint to learn the workspace's models, fields, choices, and page tree before creating or editing structured items.",
  "- Use trackr_search for full-text lookup across titles, bodies, and properties, and trackr_get_node (by id or title) to read full body, props, backlinks, attachments, and blocks.",
  "- Use trackr_update_node with append_md (or prepend_md) to add content without overwriting existing notes, and keep merge_props=true (default) so existing properties are preserved. Set a prop to null to clear it.",
  "- Every page has a view: text, canvas, or collection. Any page can host embedded collections (trackr_embed_collection), buttons, metrics, queries, reports, or automations (trackr_upsert_block / trackr_save_automation).",
  "- Use trackr_manage_collection_views to add/update/switch/delete views (table, board, calendar, cards, list, timeline, chronicle, tracker, chart, split, feed, atlas, matrix, tree, graph, heatmap, lightbox) and trackr_manage_collection_labels for manual or conditional status pills.",
  "- Use trackr_list_automations, trackr_save_automation, trackr_install_recipe, and trackr_run_automation (supports single item_id or bulk item_ids[]) to automate workflows on the server.",
  "- A page's body places its blocks: `:::trackr-embed ID:::` is a full-width block, and `:::trackr-row 6:12,13 6:14:::` is a multi-column row (keep these lines intact when rewriting a body).",
  "- trackr_delete_node and trackr_delete_block move items to restorable Trash (use trackr_list_trash / trackr_restore_trash to inspect or restore).",
].join("\n");


/* ============================================================================
 * MCP Handler Factory (reusable in stdio main + automated tests)
 * ============================================================================ */

export function createMcpServer(config: McpRuntimeConfig) {
  const allowDirs = config.allowDirs ?? [];
  const {
    rootOrigin,
    getDefaultVault,
    markMultiVault,
    rawFetch,
    rootRequest,
    detectVaultMode,
    vaultBaseUrl,
    apiRequest,
    resolveWorkspaceId,
    findBlock,
  } = createTrackrHttpClient(config);

  async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const vault = strArg(args, "vault");

    switch (name) {
      /* --- Vaults & Workspaces --- */
      case "trackr_list_vaults": {
        const info = await detectVaultMode();
        if (!info.multiVault) {
          return {
            mode: "single_vault",
            base_url: rootOrigin,
            note: "Connected to a single-vault Trackr server; omit the `vault` argument on tools.",
          };
        }
        return {
          mode: "multi_vault",
          default_vault: getDefaultVault() || info.vaults[0]?.name || null,
          vaults: info.vaults,
        };
      }

      case "trackr_create_vault": {
        const created = await rootRequest<Record<string, unknown>>("/api/v1/vaults", {
          method: "POST",
          body: JSON.stringify({ name: String(args.name) }),
        });
        markMultiVault();
        return { created };
      }

      case "trackr_list_workspaces": {
        return await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces", { vault });
      }

      case "trackr_create_workspace": {
        const payload: Record<string, unknown> = { name: String(args.name) };
        if (typeof args.slug === "string" && args.slug.trim()) payload.slug = args.slug.trim();
        return await apiRequest<Workspace>("/api/v1/workspaces", {
          vault,
          method: "POST",
          body: JSON.stringify(payload),
        });
      }

      case "trackr_get_blueprint": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const [blueprint_dcf, blocksRes, connsRes] = await Promise.all([
          apiRequest<string>(`/api/v1/workspaces/${wsId}/blueprint.dcf`, { vault, rawText: true }),
          apiRequest<{ blocks: ContainerBlock[] }>(`/api/v1/workspaces/${wsId}/blocks`, { vault }).catch(() => ({
            blocks: [],
          })),
          apiRequest<{ connections: unknown[] }>(`/api/v1/workspaces/${wsId}/connections`, { vault }).catch(() => ({
            connections: [],
          })),
        ]);
        const automationsCount = blocksRes.blocks.filter((b) => b.kind === "automation").length;
        const reportsCount = blocksRes.blocks.filter((b) => b.kind === "report").length;
        const collectionsCount = blocksRes.blocks.filter((b) => b.kind === "collection").length;
        return {
          vault: vault || getDefaultVault() || null,
          workspace_id: wsId,
          counts: {
            collections: collectionsCount,
            automations: automationsCount,
            reports: reportsCount,
            connections: connsRes.connections.length,
          },
          blueprint_dcf,
        };
      }

      /* --- Pages & Hierarchy --- */
      case "trackr_search": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const q = String(args.query || "").trim();
        const limit = Math.min(200, Math.max(1, Number(args.limit || 25)));
        const mode = typeof args.mode === "string" && args.mode.trim() ? args.mode.trim() : "fts";
        const modeQs = mode !== "fts" ? `&mode=${encodeURIComponent(mode)}` : "";
        const res = await apiRequest<{ nodes: TrackrNode[] }>(
          `/api/v1/workspaces/${wsId}/search?q=${encodeURIComponent(q)}&limit=${limit}${modeQs}`,
          { vault },
        );
        return {
          workspace_id: wsId,
          query: q,
          mode,
          count: res.nodes.length,
          results: res.nodes.map((n) => ({
            id: n.id,
            title: n.title,
            view: viewOf(n),
            parent_id: n.parent_id,
            models: n.models,
            props: n.props,
            snippet: (n.body_md || "").slice(0, 260),
            updated_at: n.updated_at,
          })),
        };
      }

      case "trackr_list_nodes": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const includeBody = Boolean(args.include_body);
        const [nodesRes, wsRes] = await Promise.all([
          apiRequest<{ nodes: TrackrNode[] }>(
            `/api/v1/workspaces/${wsId}/nodes?include_bodies=${includeBody ? "1" : "0"}`,
            { vault },
          ),
          apiRequest<{ workspaces: { id: number; settings_dcf?: string }[] }>("/api/v1/workspaces", { vault }).catch(
            () => ({ workspaces: [] }),
          ),
        ]);
        const nodes = nodesRes.nodes;
        const wsMeta = wsRes.workspaces.find((w) => w.id === wsId);
        const tplRootMatch = (wsMeta?.settings_dcf || "").match(/\btemplates_node_id\s*=\s*(\d+)/);
        const tplRootId = tplRootMatch ? Number(tplRootMatch[1]) : 0;
        const parentMap = new Map<number, number | null>();
        for (const n of nodes) parentMap.set(n.id, n.parent_id);
        const isInTemplatesSubtree = (n: TrackrNode): boolean => {
          if (String(n.props?._page_template) === "true") return true;
          if (!tplRootId || n.id === tplRootId) return false;
          let walk = n.parent_id;
          for (let depth = 0; depth < 32 && walk != null; depth++) {
            if (walk === tplRootId) return true;
            walk = parentMap.get(walk) ?? null;
          }
          return false;
        };
        const limit = Math.min(500, Math.max(1, Number(args.limit || 100)));
        const parentIds = new Set<number>();
        for (const n of nodes) {
          if (!isTrashed(n) && !isInTemplatesSubtree(n) && n.parent_id !== null) parentIds.add(n.parent_id);
        }
        let filtered = nodes.filter((n) => !isTrashed(n) && !isInTemplatesSubtree(n));
        if (typeof args.parent_id === "number") {
          filtered = filtered.filter((n) => n.parent_id === args.parent_id);
        }
        if (typeof args.model === "string" && args.model.trim()) {
          const want = args.model.trim().toLowerCase();
          filtered = filtered.filter((n) => n.models.some((m) => m.toLowerCase() === want));
        }
        if (typeof args.view === "string" && args.view.trim()) {
          filtered = filtered.filter((n) => viewOf(n) === args.view);
        }
        if (typeof args.has_children === "boolean") {
          filtered = filtered.filter((n) => parentIds.has(n.id) === args.has_children);
        }
        const slice = filtered.slice(0, limit);
        return {
          workspace_id: wsId,
          total: filtered.length,
          returned: slice.length,
          nodes: slice.map((n) => ({
            id: n.id,
            title: n.title,
            view: viewOf(n),
            parent_id: n.parent_id,
            has_children: parentIds.has(n.id),
            models: n.models,
            props: n.props,
            ...(includeBody ? { body_md: n.body_md } : {}),
            updated_at: n.updated_at,
          })),
        };
      }

      case "trackr_get_node": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        let nodeId: number;
        let allNodes: TrackrNode[] | null = null;
        const wantBacklinksExplicit = typeof args.include_backlinks === "boolean" ? args.include_backlinks : null;
        if (args.id !== undefined && args.id !== null) {
          nodeId = requirePositiveInt(args.id, "id");
        } else if (typeof args.title === "string" && args.title.trim()) {
          const needBodiesForBacklinks = wantBacklinksExplicit !== false;
          const res = await apiRequest<{ nodes: TrackrNode[] }>(
            `/api/v1/workspaces/${wsId}/nodes?include_bodies=${needBodiesForBacklinks ? "1" : "0"}`,
            { vault },
          );
          allNodes = res.nodes;
          const low = args.title.trim().toLowerCase();
          const target = allNodes.find((n) => !isTrashed(n) && n.title.trim().toLowerCase() === low);
          if (!target) {
            throw new Error(`Page not found (${args.title}) in workspace ${wsId}`);
          }
          nodeId = target.id;
        } else {
          throw new Error("Provide either `id` or `title` to trackr_get_node.");
        }
        const wantBacklinks = wantBacklinksExplicit !== null ? wantBacklinksExplicit : allNodes !== null;
        const [fullNode, blocksRes, attRes, nodesForBacklinks] = await Promise.all([
          apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${nodeId}`, { vault }),
          apiRequest<{ blocks: ContainerBlock[] }>(
            `/api/v1/workspaces/${wsId}/containers/${nodeId}/blocks`,
            { vault },
          ).catch(() => ({ blocks: [] })),
          apiRequest<{ attachments: Attachment[] }>(
            `/api/v1/workspaces/${wsId}/blobs?node_id=${nodeId}`,
            { vault },
          ).catch(() => ({ attachments: [] })),
          wantBacklinks && allNodes === null
            ? apiRequest<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/nodes?include_bodies=1`, { vault })
                .then((r) => r.nodes)
                .catch(() => [] as TrackrNode[])
            : Promise.resolve(allNodes),
        ]);
        return {
          node: { ...fullNode, view: viewOf(fullNode) },
          backlinks: wantBacklinks && nodesForBacklinks ? findBacklinks(fullNode, nodesForBacklinks) : [],
          attachments: attRes.attachments,
          blocks: blocksRes.blocks.map((b) => ({
            ...b,
            config: parseFlatDcf(b.config_dcf),
          })),
        };
      }

      case "trackr_batch_get_nodes": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const ids = Array.isArray(args.ids)
          ? args.ids.slice(0, 200).map((v, i) => requirePositiveInt(v, `ids[${i}]`))
          : [];
        if (ids.length === 0) throw new Error("`ids` must be a non-empty array of page IDs.");
        const includeBody = args.include_body !== false;
        const idSet = new Set(ids);
        const [metaRes, bodiesRes] = await Promise.all([
          apiRequest<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/nodes?include_bodies=0`, { vault }),
          includeBody
            ? apiRequest<{ bodies: Record<string, string> }>(
                `/api/v1/workspaces/${wsId}/nodes/bodies`,
                { vault, method: "POST", body: JSON.stringify({ ids }) },
              )
            : Promise.resolve({ bodies: {} as Record<string, string> }),
        ]);
        const bodiesObj = bodiesRes.bodies || {};
        const matched = metaRes.nodes
          .filter((n) => idSet.has(n.id))
          .map((n) => ({
            ...n,
            view: viewOf(n),
            ...(includeBody ? { body_md: bodiesObj[String(n.id)] ?? n.body_md } : {}),
          }));
        return { workspace_id: wsId, count: matched.length, nodes: matched };
      }

      case "trackr_create_node": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const parentId = optionalPositiveInt(args.parent_id, "parent_id") ?? null;
        const colBlockId = optionalPositiveInt(args.collection_block_id, "collection_block_id");
        const templateId =
          optionalPositiveInt(args.template_id, "template_id") ?? optionalPositiveInt(args.template, "template");
        const created = await apiRequest<TrackrNode & { made?: unknown }>(`/api/v1/workspaces/${wsId}/nodes`, {
          vault,
          method: "POST",
          body: JSON.stringify({
            title: String(args.title),
            view_mode: typeof args.view === "string" ? args.view : "",
            parent_id: parentId,
            body_md: typeof args.body_md === "string" ? args.body_md : "",
            models: Array.isArray(args.models) ? (args.models as string[]) : [],
            props: (args.props as Record<string, string | number | boolean> | undefined) ?? {},
            ...(colBlockId !== undefined ? { collection_block: colBlockId } : {}),
            ...(templateId !== undefined ? { template: templateId } : {}),
          }),
        });
        delete created.made;
        return { created };
      }

      case "trackr_batch_mutate_nodes": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        if (!Array.isArray(args.ops)) throw new Error("`ops` array is required.");
        return await apiRequest<Record<string, unknown>>(`/api/v1/workspaces/${wsId}/nodes/batch`, {
          vault,
          method: "POST",
          body: JSON.stringify({ ops: args.ops }),
        });
      }

      case "trackr_quick_capture": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const title = String(args.title || "").trim();
        if (!title) throw new Error("`title` is required.");
        let bodyMd = typeof args.body_md === "string" ? args.body_md : "";
        const urlStr = typeof args.url === "string" ? args.url.trim() : "";
        if (urlStr) {
          bodyMd = bodyMd ? `Source: ${urlStr}\n\n${bodyMd}` : `Source: ${urlStr}`;
        }
        const props: Record<string, unknown> =
          args.props && typeof args.props === "object" ? { ...(args.props as Record<string, unknown>) } : {};
        if (Array.isArray(args.tags) && args.tags.length > 0) {
          props.tags = args.tags.map((t) => String(t).trim()).filter(Boolean).join(", ");
        }
        if (urlStr) props.url = urlStr;
        const models = typeof args.model === "string" && args.model.trim() ? [args.model.trim()] : [];
        const parentId = optionalPositiveInt(args.parent_id, "parent_id") ?? null;
        const colBlockId = optionalPositiveInt(args.collection_block_id, "collection_block_id");
        const templateId =
          optionalPositiveInt(args.template_id, "template_id") ?? optionalPositiveInt(args.template, "template");
        const created = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes`, {
          vault,
          method: "POST",
          body: JSON.stringify({
            title,
            body_md: bodyMd,
            parent_id: parentId,
            models,
            props,
            ...(colBlockId !== undefined ? { collection_block: colBlockId } : {}),
            ...(templateId !== undefined ? { template: templateId } : {}),
          }),
        });
        return { created };
      }

      case "trackr_daily_note": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const dateStr =
          typeof args.date === "string" && args.date.trim()
            ? args.date.trim()
            : new Date().toISOString().slice(0, 10);
        const appendText = typeof args.append === "string" ? args.append.trim() : "";
        const { nodes } = await apiRequest<{ nodes: TrackrNode[] }>(
          `/api/v1/workspaces/${wsId}/nodes?include_bodies=0`,
          { vault },
        );
        const found = nodes.find((n) => !isTrashed(n) && n.title.trim() === dateStr);
        if (!appendText) {
          if (!found) return { date: dateStr, exists: false };
          return await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${found.id}`, { vault });
        }
        const line =
          appendText.startsWith("- ") || appendText.startsWith("* ") || appendText.startsWith("#")
            ? appendText
            : `- ${appendText}`;
        if (found) {
          const full = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${found.id}`, { vault });
          const nextBody = full.body_md.trim() ? `${full.body_md.replace(/\s+$/, "")}\n${line}` : line;
          return await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${found.id}`, {
            vault,
            method: "PATCH",
            body: JSON.stringify({ body_md: nextBody }),
          });
        }
        const parent = nodes.find((n) => {
          const t = n.title.trim().toLowerCase();
          return !isTrashed(n) && (t === "daily notes" || t === "journal" || t === "daily");
        });
        return await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes`, {
          vault,
          method: "POST",
          body: JSON.stringify({
            title: dateStr,
            parent_id: parent ? parent.id : null,
            body_md: `# ${dateStr}\n\n${line}`,
          }),
        });
      }

      case "trackr_list_templates": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const boot = await apiRequest<{
          workspaces: { id: number; settings_dcf?: string }[];
          nodes: TrackrNode[];
        }>(`/api/v1/workspaces/${wsId}/bootstrap?include_bodies=0`, { vault });
        const wsMeta = boot.workspaces.find((w) => w.id === wsId);
        const tplRootMatch = (wsMeta?.settings_dcf || "").match(/\btemplates_node_id\s*=\s*(\d+)/);
        const tplRootId = tplRootMatch ? Number(tplRootMatch[1]) : 0;
        const parentMap = new Map<number, number | null>();
        for (const n of boot.nodes) parentMap.set(n.id, n.parent_id);
        const templates = boot.nodes.filter((n) => {
          if (isTrashed(n)) return false;
          if (String(n.props?._page_template) === "true") return true;
          if (!tplRootId || n.id === tplRootId) return false;
          let walk = n.parent_id;
          for (let depth = 0; depth < 32 && walk != null; depth++) {
            if (walk === tplRootId) return true;
            walk = parentMap.get(walk) ?? null;
          }
          return false;
        });
        return {
          workspace_id: wsId,
          templates_node_id: tplRootId,
          count: templates.length,
          templates,
        };
      }

      case "trackr_reindex_search": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        return await apiRequest<Record<string, unknown>>(`/api/v1/workspaces/${wsId}/search/reindex`, {
          vault,
          method: "POST",
          body: "{}",
        });
      }

      case "trackr_update_node": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const id = requirePositiveInt(args.id, "id");
        const existing = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`, { vault });
        const patch: Record<string, unknown> = {};
        if (typeof args.title === "string") patch.title = args.title;
        if (typeof args.view === "string") patch.view_mode = args.view;
        if (typeof args.body_md === "string") {
          patch.body_md = args.body_md;
        } else if (typeof args.append_md === "string" && args.append_md.length > 0) {
          patch.body_md =
            existing.body_md.trim().length > 0
              ? `${existing.body_md.replace(/\s+$/, "")}\n\n${args.append_md}`
              : args.append_md;
        } else if (typeof args.prepend_md === "string" && args.prepend_md.length > 0) {
          patch.body_md =
            existing.body_md.trim().length > 0
              ? `${args.prepend_md.replace(/\s+$/, "")}\n\n${existing.body_md}`
              : args.prepend_md;
        }
        if (Array.isArray(args.models)) patch.models = args.models;
        if (args.props && typeof args.props === "object") {
          const merge = args.merge_props !== false;
          const incoming = args.props as Record<string, unknown>;
          if (merge) {
            const merged: Record<string, unknown> = { ...existing.props };
            for (const [k, v] of Object.entries(incoming)) {
              merged[k] = v; // null signals server to clear prop
            }
            patch.props = merged;
          } else {
            // Explicitly null-out omitted user properties so core.patch_node replaces them.
            const replaced: Record<string, unknown> = {};
            for (const k of Object.keys(existing.props || {})) {
              if (!k.startsWith("_") && !(k in incoming)) {
                replaced[k] = null;
              }
            }
            for (const [k, v] of Object.entries(incoming)) {
              replaced[k] = v;
            }
            patch.props = replaced;
          }
        }
        const updated = await apiRequest<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`, {
          vault,
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        return { updated };
      }

      case "trackr_move_node": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const ids = Array.isArray(args.ids) ? args.ids.map((v, i) => requirePositiveInt(v, `ids[${i}]`)) : [];
        if (ids.length === 0) throw new Error("`ids` must be a non-empty array of page IDs.");
        const body: Record<string, unknown> = { ids };
        const toColId = optionalPositiveInt(args.to_collection_block_id, "to_collection_block_id");
        const toPageId = optionalNonNegInt(args.to_page_id, "to_page_id");
        if (toColId !== undefined) {
          body.collection_block = toColId;
        } else if (toPageId !== undefined) {
          body.page = toPageId;
        }
        if (typeof args.tile === "boolean") body.tile = args.tile;
        return await apiRequest<Record<string, unknown>>(`/api/v1/workspaces/${wsId}/move-pages`, {
          vault,
          method: "POST",
          body: JSON.stringify(body),
        });
      }

      case "trackr_insert_template": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const nodeId = requirePositiveInt(args.node_id, "node_id");
        const templateId = requirePositiveInt(args.template_id, "template_id");
        const body: Record<string, unknown> = { template: templateId };
        if (args.at_offset !== undefined && args.at_offset !== null) {
          body.at_offset = optionalNonNegInt(args.at_offset, "at_offset");
        }
        return await apiRequest<Record<string, unknown>>(
          `/api/v1/workspaces/${wsId}/nodes/${nodeId}/insert-template`,
          { vault, method: "POST", body: JSON.stringify(body) },
        );
      }

      case "trackr_delete_node": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const ids = Array.isArray(args.ids)
          ? args.ids.map((v, i) => requirePositiveInt(v, `ids[${i}]`))
          : args.id !== undefined && args.id !== null
            ? [requirePositiveInt(args.id, "id")]
            : [];
        if (ids.length === 0) throw new Error("Provide `id` or `ids` to trackr_delete_node.");
        const step = await apiRequest<{ stamp: string; blocks: number[]; nodes: TrackrNode[] }>(
          `/api/v1/workspaces/${wsId}/trash`,
          { vault, method: "POST", body: JSON.stringify({ node_ids: ids }) },
        );
        if (!step.stamp) throw new Error(`Page(s) ${ids.join(", ")} not found or already in Trash.`);
        return {
          trashed: true,
          ids,
          pages_trashed: step.nodes.filter((n) => n.props._trashed === "true").length,
          tiles_removed: step.blocks.length,
          stamp: step.stamp,
        };
      }

      case "trackr_list_trash": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        return await apiRequest<Record<string, unknown>>(`/api/v1/workspaces/${wsId}/trash`, { vault });
      }

      case "trackr_restore_trash": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const body: Record<string, unknown> = {};
        if (typeof args.stamp === "string" && args.stamp.trim()) body.stamp = args.stamp.trim();
        const nodeId = optionalPositiveInt(args.node_id, "node_id");
        const blockId = optionalPositiveInt(args.block_id, "block_id");
        if (nodeId !== undefined) body.node_id = nodeId;
        if (blockId !== undefined) body.block_id = blockId;
        if (Object.keys(body).length === 0) {
          throw new Error("Provide `stamp`, `node_id`, or `block_id` to trackr_restore_trash.");
        }
        return await apiRequest<Record<string, unknown>>(`/api/v1/workspaces/${wsId}/trash/restore`, {
          vault,
          method: "POST",
          body: JSON.stringify(body),
        });
      }

      /* --- Collections, Views, Labels & Blocks --- */
      case "trackr_query_collection": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const colBlockId = optionalPositiveInt(args.collection_block, "collection_block");
        if (colBlockId !== undefined) {
          const qBody: Record<string, unknown> = {
            offset: Math.max(0, Number(args.offset || 0)),
            limit: Math.min(1000, Math.max(1, Number(args.limit || 200))),
            omit_body: args.omit_body !== undefined ? Boolean(args.omit_body) : true,
          };
          if (typeof args.search === "string" && args.search.trim()) qBody.search = args.search.trim();
          if (typeof args.sort_field === "string" && args.sort_field.trim()) qBody.sort_field = args.sort_field.trim();
          if (typeof args.sort_desc === "boolean") qBody.sort_desc = args.sort_desc;
          if (typeof args.group_by === "string" && args.group_by.trim()) qBody.group_by = args.group_by.trim();
          if (typeof args.agg_field === "string" && args.agg_field.trim()) qBody.agg_field = args.agg_field.trim();
          if (Array.isArray(args.filters)) qBody.filters = args.filters;
          return await apiRequest<Record<string, unknown>>(
            `/api/v1/workspaces/${wsId}/blocks/${colBlockId}/query`,
            { vault, method: "POST", body: JSON.stringify(qBody) },
          );
        }
        const payload: Record<string, unknown> = {
          scope: (args.scope as string) || "global",
          limit: Math.min(1000, Math.max(1, Number(args.limit || 100))),
          offset: Math.max(0, Number(args.offset || 0)),
          omit_bodies: Boolean(args.omit_body),
        };
        const containerId = optionalPositiveInt(args.container_id, "container_id");
        if (containerId !== undefined) payload.container_id = containerId;
        if (typeof args.has_children === "boolean") payload.has_children = args.has_children;
        if (typeof args.model === "string") payload.model = args.model;
        if (typeof args.prop_key === "string") payload.prop_key = args.prop_key;
        if (typeof args.prop_eq === "string") payload.prop_eq = args.prop_eq;
        return await apiRequest<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/query`, {
          vault,
          method: "POST",
          body: JSON.stringify(payload),
        });
      }

      case "trackr_list_blocks": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const nodeId = optionalPositiveInt(args.node_id, "node_id");
        const endpoint =
          nodeId !== undefined
            ? `/api/v1/workspaces/${wsId}/containers/${nodeId}/blocks`
            : `/api/v1/workspaces/${wsId}/blocks`;
        const res = await apiRequest<{ blocks: ContainerBlock[] }>(endpoint, { vault });
        const kindFilter = strArg(args, "kind");
        const filtered = kindFilter ? res.blocks.filter((b) => b.kind === kindFilter) : res.blocks;
        return {
          workspace_id: wsId,
          count: filtered.length,
          blocks: filtered.map((b) => ({
            ...b,
            config: parseFlatDcf(b.config_dcf),
          })),
        };
      }

      case "trackr_embed_collection": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const hostId = requirePositiveInt(args.host_node_id, "host_node_id");
        const title = strArg(args, "title") || "Collection";
        const viewType = strArg(args, "view_type") || "table";
        const scope = args.scope === "global" || args.scope === "subtree" ? args.scope : "local";
        const initialView: Record<string, unknown> = {
          id: "default",
          name: viewType.charAt(0).toUpperCase() + viewType.slice(1),
          type: viewType,
          filters: [],
          sortField: "title",
          sortDir: "asc",
        };
        if (strArg(args, "group_by")) initialView.groupBy = strArg(args, "group_by");
        if (strArg(args, "group_by_granularity")) {
          initialView.groupByGranularity = strArg(args, "group_by_granularity");
        }
        if (strArg(args, "date_field")) initialView.dateField = strArg(args, "date_field");
        if (strArg(args, "calendar_span")) initialView.calendarSpan = strArg(args, "calendar_span");
        if (strArg(args, "calendar_summary_col")) {
          initialView.calendarSummaryCol = strArg(args, "calendar_summary_col");
        }
        if (strArg(args, "calendar_summary_agg")) {
          initialView.calendarSummaryAgg = strArg(args, "calendar_summary_agg");
        }

        const cfg: Record<string, string> = {
          title,
          scope,
          views_json: JSON.stringify([initialView]),
          active_view: "default",
        };
        if (scope === "local") {
          cfg.collection_tag = `ai_col_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        }
        if (strArg(args, "model")) cfg.model = strArg(args, "model")!;
        if (Array.isArray(args.fields) && args.fields.length > 0) {
          cfg.fields_json = JSON.stringify(args.fields);
        }
        if (Array.isArray(args.labels) && args.labels.length > 0) {
          cfg.labels_json = JSON.stringify(args.labels);
        }
        const place: Record<string, number> = {};
        if (typeof args.after_block === "number") place.after_block = args.after_block;
        if (typeof args.at_offset === "number") place.at_offset = args.at_offset;
        const { page: _page, ...block } = await apiRequest<ContainerBlock & { page?: TrackrNode }>(
          `/api/v1/workspaces/${wsId}/containers/${hostId}/blocks`,
          {
            vault,
            method: "POST",
            body: JSON.stringify({ kind: "collection", config_dcf: encodeFlatDcf(cfg), ...place }),
          },
        );
        return { block, collection_tag: cfg.collection_tag ?? null };
      }

      case "trackr_upsert_block": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const containerId = requirePositiveInt(args.container_id, "container_id");
        const kind = String(args.kind);
        const rawCfg = (args.config as Record<string, unknown> | undefined) ?? {};
        let merged: Record<string, string> = {};
        const blockId = optionalPositiveInt(args.block_id, "block_id");
        if (blockId && args.merge_config !== false) {
          const existing = await findBlock(wsId, blockId, vault);
          merged = parseFlatDcf(existing.config_dcf);
        }
        for (const [k, v] of Object.entries(rawCfg)) {
          if (v === null || v === undefined || v === "") {
            delete merged[k];
          } else if (typeof v === "string") {
            merged[k] = v;
          } else {
            merged[k] = JSON.stringify(v);
          }
        }
        const payload: Record<string, unknown> = {
          kind,
          config_dcf: encodeFlatDcf(merged),
        };
        if (blockId) payload.id = blockId;
        if (typeof args.after_block === "number") payload.after_block = args.after_block;
        if (typeof args.at_offset === "number") payload.at_offset = args.at_offset;
        const saved = await apiRequest<ContainerBlock & { page?: TrackrNode }>(
          `/api/v1/workspaces/${wsId}/containers/${containerId}/blocks`,
          { vault, method: "POST", body: JSON.stringify(payload) },
        );
        const { page: _p, ...block } = saved;
        return { block, config: parseFlatDcf(block.config_dcf) };
      }

      case "trackr_delete_block": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const blockId = requirePositiveInt(args.block_id, "block_id");
        const step = await apiRequest<{ stamp: string; blocks: number[] }>(
          `/api/v1/workspaces/${wsId}/trash`,
          { vault, method: "POST", body: JSON.stringify({ node_ids: [], block_ids: [blockId] }) },
        );
        return { trashed: true, block_id: blockId, stamp: step.stamp };
      }

      case "trackr_manage_collection_views": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const block = await findBlock(wsId, requirePositiveInt(args.block_id, "block_id"), vault);
        if (block.kind !== "collection") throw new Error(`Block ${block.id} is not a collection block.`);
        const cfg = parseFlatDcf(block.config_dcf);
        let views: Record<string, unknown>[] = [];
        try {
          const parsed = cfg.views_json ? JSON.parse(cfg.views_json) : [];
          if (Array.isArray(parsed)) views = parsed as Record<string, unknown>[];
        } catch {
          views = [];
        }
        const action = String(args.action);
        if (action === "list") {
          return { block_id: block.id, active_view: cfg.active_view || views[0]?.id || "default", views };
        }
        let nextActive = cfg.active_view || String(views[0]?.id ?? "default");
        if (action === "add") {
          const v = { ...((args.view as Record<string, unknown>) ?? {}) };
          const id = typeof v.id === "string" && v.id.trim() ? v.id.trim() : `v_${Date.now().toString(36)}`;
          const type = typeof v.type === "string" && v.type.trim() ? v.type.trim() : "table";
          const name =
            typeof v.name === "string" && v.name.trim()
              ? v.name.trim()
              : type.charAt(0).toUpperCase() + type.slice(1);
          const created = { filters: [], sortField: "title", sortDir: "asc", ...v, id, name, type };
          views = [...views, created];
          if (args.activate !== false) nextActive = id;
        } else if (action === "update") {
          const vid = strArg(args, "view_id") || nextActive;
          const patch = (args.view as Record<string, unknown>) ?? {};
          let matched = false;
          views = views.map((v) => {
            if (String(v.id) !== vid) return v;
            matched = true;
            return { ...v, ...patch, id: v.id };
          });
          if (!matched) throw new Error(`View "${vid}" not found on collection block ${block.id}.`);
        } else if (action === "delete") {
          const vid = strArg(args, "view_id");
          if (!vid) throw new Error("`view_id` is required for delete.");
          if (views.length <= 1) throw new Error("Cannot delete the last remaining view.");
          views = views.filter((v) => String(v.id) !== vid);
          if (nextActive === vid) nextActive = String(views[0]?.id ?? "default");
        } else if (action === "set_active") {
          const vid = strArg(args, "view_id");
          if (!vid || !views.some((v) => String(v.id) === vid)) {
            throw new Error(`View "${vid ?? ""}" not found on collection block ${block.id}.`);
          }
          nextActive = vid;
        }
        cfg.views_json = JSON.stringify(views);
        cfg.active_view = nextActive;
        await apiRequest(`/api/v1/workspaces/${wsId}/containers/${block.container_id}/blocks`, {
          vault,
          method: "POST",
          body: JSON.stringify({ id: block.id, kind: "collection", config_dcf: encodeFlatDcf(cfg) }),
        });
        return { block_id: block.id, active_view: nextActive, views };
      }

      case "trackr_manage_collection_labels": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const block = await findBlock(wsId, requirePositiveInt(args.block_id, "block_id"), vault);
        if (block.kind !== "collection") throw new Error(`Block ${block.id} is not a collection block.`);
        const cfg = parseFlatDcf(block.config_dcf);
        let labels: Record<string, unknown>[] = [];
        try {
          const parsed = cfg.labels_json ? JSON.parse(cfg.labels_json) : [];
          if (Array.isArray(parsed)) labels = parsed as Record<string, unknown>[];
        } catch {
          labels = [];
        }
        const action = String(args.action);
        if (action === "list") {
          return { block_id: block.id, labels };
        }
        if (action === "add") {
          const lbl = { ...((args.label as Record<string, unknown>) ?? {}) };
          const text = typeof lbl.text === "string" ? lbl.text.trim() : "";
          if (!text) throw new Error("`label.text` is required.");
          const id =
            typeof lbl.id === "string" && lbl.id.trim()
              ? lbl.id.trim()
              : `lbl_${Date.now().toString(36)}`;
          labels = [...labels, { color: "blue", condition: "always", ...lbl, id, text }];
        } else if (action === "replace_all") {
          labels = Array.isArray(args.labels) ? (args.labels as Record<string, unknown>[]) : [];
        } else if (action === "delete") {
          const lid = strArg(args, "label_id");
          if (!lid) throw new Error("`label_id` is required for delete.");
          labels = labels.filter((l) => String(l.id) !== lid);
        }
        if (labels.length > 0) cfg.labels_json = JSON.stringify(labels);
        else delete cfg.labels_json;
        await apiRequest(`/api/v1/workspaces/${wsId}/containers/${block.container_id}/blocks`, {
          vault,
          method: "POST",
          body: JSON.stringify({ id: block.id, kind: "collection", config_dcf: encodeFlatDcf(cfg) }),
        });
        return { block_id: block.id, labels };
      }

      /* --- Models --- */
      case "trackr_list_models": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        return await apiRequest(`/api/v1/workspaces/${wsId}/models`, { vault });
      }

      case "trackr_upsert_model": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        let schemaDcf = String(args.schema_dcf).trim();
        const wrapped = schemaDcf.match(/^model\s+[A-Za-z_][A-Za-z0-9_/-]*\s*\{([\s\S]*)\}$/);
        if (wrapped) {
          schemaDcf = wrapped[1]
            .replace(/^\r?\n/, "")
            .replace(/\r?\n[ \t]*$/, "")
            .split("\n")
            .map((line) => line.replace(/^  /, ""))
            .join("\n")
            .trim();
        }
        const body: Record<string, unknown> = {
          name: String(args.name),
          schema_dcf: schemaDcf,
        };
        const scopeNodeId = optionalPositiveInt(args.scope_node_id, "scope_node_id");
        if (scopeNodeId !== undefined) {
          body.scope_node_id = scopeNodeId;
        }
        return await apiRequest(`/api/v1/workspaces/${wsId}/models`, {
          vault,
          method: "POST",
          body: JSON.stringify(body),
        });
      }

      case "trackr_get_model_form": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const mName = strArg(args, "name");
        if (!mName) throw new Error("`name` is required for trackr_get_model_form.");
        return await apiRequest(
          `/api/v1/workspaces/${wsId}/models/form?name=${encodeURIComponent(mName)}`,
          { vault },
        );
      }

      case "trackr_rename_model_field": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const model = strArg(args, "model");
        const old_key = strArg(args, "old_key");
        const new_key = strArg(args, "new_key");
        if (!model || !old_key || !new_key) {
          throw new Error("`model`, `old_key`, and `new_key` are required.");
        }
        return await apiRequest(`/api/v1/workspaces/${wsId}/models/rename-field`, {
          vault,
          method: "POST",
          body: JSON.stringify({ model, old_key, new_key }),
        });
      }

      case "trackr_promote_models_global": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        return await apiRequest(`/api/v1/workspaces/${wsId}/models/promote-global`, {
          vault,
          method: "POST",
          body: "{}",
        });
      }

      case "trackr_delete_model": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const modelId = optionalPositiveInt(args.id, "id");
        if (modelId !== undefined) {
          return await apiRequest(`/api/v1/workspaces/${wsId}/models/by-id/${modelId}`, {
            vault,
            method: "DELETE",
          });
        }
        const mName = strArg(args, "name");
        if (!mName) throw new Error("Provide `id` or `name` to trackr_delete_model.");
        return await apiRequest(`/api/v1/workspaces/${wsId}/models?name=${encodeURIComponent(mName)}`, {
          vault,
          method: "DELETE",
        });
      }

      /* --- Automations, Recipes, Connections & Secrets --- */
      case "trackr_list_automations": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const containerId = optionalPositiveInt(args.container_id, "container_id");
        const endpoint =
          containerId !== undefined
            ? `/api/v1/workspaces/${wsId}/containers/${containerId}/blocks`
            : `/api/v1/workspaces/${wsId}/blocks`;
        const { blocks } = await apiRequest<{ blocks: ContainerBlock[] }>(endpoint, { vault });
        const automations = blocks
          .filter((b) => b.kind === "automation")
          .map((b) => {
            const cfg = parseFlatDcf(b.config_dcf);
            let parsed: Record<string, unknown> = {};
            try {
              if (cfg.automation_json) parsed = JSON.parse(cfg.automation_json) as Record<string, unknown>;
            } catch {
              // leave empty
            }
            return {
              id: b.id,
              container_id: b.container_id,
              name: parsed.name ?? cfg.title ?? "Untitled automation",
              description: parsed.description ?? "",
              enabled: parsed.enabled !== false,
              trigger: parsed.trigger ?? { kind: "manual" },
              inputs: parsed.inputs ?? [],
              steps: parsed.steps ?? [],
              permissions: parsed.permissions,
            };
          });
        return { workspace_id: wsId, count: automations.length, automations };
      }

      case "trackr_save_automation": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const containerId = requirePositiveInt(args.container_id, "container_id");
        const nameStr = String(args.name).trim();
        if (!nameStr) throw new Error("`name` is required.");
        const autoJson = {
          version: 2,
          name: nameStr,
          description: typeof args.description === "string" ? args.description : "",
          enabled: args.enabled !== false,
          trigger: args.trigger,
          inputs: Array.isArray(args.inputs) ? args.inputs : [],
          steps: Array.isArray(args.steps) ? args.steps : [],
          ...(args.permissions && typeof args.permissions === "object"
            ? { permissions: args.permissions }
            : {}),
        };
        const configDcf = encodeFlatDcf({
          title: nameStr,
          automation_json: JSON.stringify(autoJson),
        });
        const payload: Record<string, unknown> = { kind: "automation", config_dcf: configDcf };
        const autoId = optionalPositiveInt(args.automation_id, "automation_id");
        if (autoId !== undefined) {
          payload.id = autoId;
        }
        const saved = await apiRequest<ContainerBlock & { page?: TrackrNode }>(
          `/api/v1/workspaces/${wsId}/containers/${containerId}/blocks`,
          { vault, method: "POST", body: JSON.stringify(payload) },
        );
        return { id: saved.id, container_id: saved.container_id, automation: autoJson };
      }

      case "trackr_install_recipe": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const containerId = requirePositiveInt(args.container_id, "container_id");
        const recipeId = String(args.recipe_id);
        let connName = strArg(args, "connection_name");
        if (!connName) {
          const conns = await apiRequest<{ connections: { name: string; provider: string }[] }>(
            `/api/v1/workspaces/${wsId}/connections`,
            { vault },
          ).catch(() => ({ connections: [] }));
          connName = conns.connections.find(
            (c) => c.provider === "outlook" || c.name.toLowerCase().includes("outlook"),
          )?.name;
        }
        const drafts = buildRecipeDrafts(recipeId, {
          containerId,
          collectionBlockId: optionalPositiveInt(args.collection_block_id, "collection_block_id"),
          connectionName: connName,
        });
        const created: { id: number; name: string }[] = [];
        for (const d of drafts) {
          const configDcf = encodeFlatDcf({
            title: d.name,
            automation_json: JSON.stringify({ version: 2, ...d }),
          });
          const saved = await apiRequest<ContainerBlock>(
            `/api/v1/workspaces/${wsId}/containers/${containerId}/blocks`,
            { vault, method: "POST", body: JSON.stringify({ kind: "automation", config_dcf: configDcf }) },
          );
          created.push({ id: saved.id, name: d.name });
        }
        return { recipe_id: recipeId, created };
      }

      case "trackr_run_automation": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const autoId = requirePositiveInt(args.automation_id, "automation_id");
        const inputs = (args.inputs as Record<string, string> | undefined) ?? {};
        const token = strArg(args, "token");
        const bulkIds = Array.isArray(args.item_ids)
          ? args.item_ids.map((v, i) => requirePositiveInt(v, `item_ids[${i}]`))
          : [];
        if (bulkIds.length > 0) {
          const runs: unknown[] = [];
          for (const itemId of bulkIds) {
            const run = await apiRequest<Record<string, unknown>>(
              `/api/v1/workspaces/${wsId}/automations/${autoId}/run`,
              {
                vault,
                method: "POST",
                body: JSON.stringify({ inputs, item_id: itemId, ...(token ? { token } : {}) }),
              },
            );
            runs.push(run);
          }
          return { bulk: true, count: runs.length, runs };
        }
        const body: Record<string, unknown> = { inputs };
        const itemId = optionalPositiveInt(args.item_id, "item_id");
        if (itemId !== undefined) body.item_id = itemId;
        if (token) body.token = token;
        return await apiRequest<Record<string, unknown>>(
          `/api/v1/workspaces/${wsId}/automations/${autoId}/run`,
          { vault, method: "POST", body: JSON.stringify(body) },
        );
      }

      case "trackr_list_automation_runs": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const q = new URLSearchParams();
        const autoId = optionalPositiveInt(args.automation_id, "automation_id");
        if (autoId !== undefined) q.set("automation", String(autoId));
        q.set("limit", String(Math.min(200, Math.max(1, Number(args.limit || 25)))));
        return await apiRequest(`/api/v1/workspaces/${wsId}/automation-runs?${q.toString()}`, { vault });
      }

      case "trackr_preview_matches": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        return await apiRequest(`/api/v1/workspaces/${wsId}/automations/preview`, {
          vault,
          method: "POST",
          body: JSON.stringify(args.spec ?? {}),
        });
      }

      case "trackr_list_connections": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        return await apiRequest(`/api/v1/workspaces/${wsId}/connections`, { vault });
      }

      case "trackr_upsert_connection": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const connName = String(args.name).trim();
        const { vault: _v, workspace_id: _w, name: _n, ...payload } = args;
        return await apiRequest(
          `/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(connName)}`,
          { vault, method: "PUT", body: JSON.stringify(payload) },
        );
      }

      case "trackr_refresh_connection": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const connName = String(args.name).trim();
        return await apiRequest(
          `/api/v1/workspaces/${wsId}/connections/${encodeURIComponent(connName)}/refresh`,
          { vault, method: "POST" },
        );
      }

      case "trackr_list_secrets": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        return await apiRequest(`/api/v1/workspaces/${wsId}/secrets`, { vault });
      }

      /* --- Reports, Attachments, Sharing & Events --- */
      case "trackr_list_reports": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const { blocks } = await apiRequest<{ blocks: ContainerBlock[] }>(`/api/v1/workspaces/${wsId}/blocks`, {
          vault,
        });
        const reports = blocks
          .filter((b) => b.kind === "report")
          .map((b) => {
            const cfg = parseFlatDcf(b.config_dcf);
            let parsed: Record<string, unknown> = {};
            try {
              if (cfg.report_json) parsed = JSON.parse(cfg.report_json) as Record<string, unknown>;
            } catch {
              // ignore
            }
            const docSpec = parsed.docSpec as { params?: unknown[] } | undefined;
            return {
              id: b.id,
              container_id: b.container_id,
              name: parsed.name ?? cfg.title ?? "Untitled report",
              kind: parsed.kind ?? "markdown",
              params: docSpec?.params ?? [],
            };
          });
        return { workspace_id: wsId, count: reports.length, reports };
      }

      case "trackr_render_report": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const reportId = requirePositiveInt(args.report_id, "report_id");
        let validatedOutputPath: string | undefined;
        if (typeof args.output_path === "string" && args.output_path.trim()) {
          validatedOutputPath = resolveAllowedHostPath(args.output_path.trim(), "write", allowDirs);
        }
        const vBase = await vaultBaseUrl(vault);
        const body: Record<string, unknown> = {};
        if (args.params && typeof args.params === "object") body.params = args.params;
        if (typeof args.filename === "string" && args.filename.trim()) body.filename = args.filename.trim();
        const res = await rawFetch(`${vBase}/api/v1/workspaces/${wsId}/reports/${reportId}/render`, {
          method: "POST",
          body: JSON.stringify(body),
        });
        const filename = res.headers.get("X-Trackr-Filename") || `report-${reportId}`;
        const itemCount = Number(res.headers.get("X-Trackr-Item-Count") || 0);
        const note = res.headers.get("X-Trackr-Note") || undefined;
        const mime = res.headers.get("Content-Type") || "application/octet-stream";
        const buf = Buffer.from(await res.arrayBuffer());
        let savedPath: string | undefined;
        if (validatedOutputPath) {
          fs.mkdirSync(path.dirname(validatedOutputPath), { recursive: true });
          if (fs.existsSync(validatedOutputPath) && fs.lstatSync(validatedOutputPath).isSymbolicLink()) {
            throw new Error("Refusing to overwrite symbolic link.");
          }
          fs.writeFileSync(validatedOutputPath, buf);
          savedPath = validatedOutputPath;
        }
        const isText =
          mime.startsWith("text/") || mime.includes("json") || mime.includes("csv") || mime.includes("xml");
        return {
          filename,
          mime,
          item_count: itemCount,
          size_bytes: buf.length,
          ...(note ? { note } : {}),
          ...(savedPath ? { saved_path: savedPath } : {}),
          ...(isText
            ? { content: buf.toString("utf8") }
            : { content_base64: buf.toString("base64") }),
        };
      }

      case "trackr_upload_attachment": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        let bytes: Buffer;
        let filename: string;
        if (typeof args.file_path === "string" && args.file_path.trim()) {
          const safePath = resolveAllowedHostPath(args.file_path.trim(), "read", allowDirs);
          bytes = fs.readFileSync(safePath);
          if (bytes.length > MAX_UPLOAD_BYTES) {
            throw new Error(`File exceeds maximum allowed upload size (${MAX_UPLOAD_BYTES} bytes).`);
          }
          filename = strArg(args, "filename") || path.basename(safePath);
        } else if (typeof args.content_base64 === "string" && args.content_base64.trim()) {
          bytes = Buffer.from(args.content_base64.trim(), "base64");
          if (bytes.length > MAX_UPLOAD_BYTES) {
            throw new Error(`Upload exceeds maximum allowed size (${MAX_UPLOAD_BYTES} bytes).`);
          }
          filename = strArg(args, "filename") || "attachment.bin";
        } else {
          throw new Error("Provide `content_base64` (or `file_path` when started with `--allow-dir`) to trackr_upload_attachment.");
        }
        const mime = strArg(args, "mime_type") || inferMimeFromFilename(filename);
        const params = new URLSearchParams({ filename });
        const attachNodeId = optionalPositiveInt(args.node_id, "node_id");
        if (attachNodeId !== undefined) {
          params.set("node_id", String(attachNodeId));
        }
        const res = await apiRequest<{ attachment: Attachment }>(
          `/api/v1/workspaces/${wsId}/blobs?${params.toString()}`,
          {
            vault,
            method: "POST",
            headers: { "Content-Type": mime },
            body: new Uint8Array(bytes),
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

      case "trackr_manage_page_share": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const nodeId = requirePositiveInt(args.node_id, "node_id");
        const action = String(args.action);
        const method = action === "create" ? "POST" : action === "revoke" ? "DELETE" : "GET";
        const res = await apiRequest<{ shared: boolean; token?: string; created_at?: string }>(
          `/api/v1/workspaces/${wsId}/nodes/${nodeId}/share`,
          { vault, method },
        );
        const vBase = await vaultBaseUrl(vault);
        return {
          ...res,
          ...(res.shared && res.token ? { share_url: `${vBase}/s/${res.token}` } : {}),
        };
      }

      case "trackr_list_events": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const since = optionalNonNegInt(args.since_seq, "since_seq") ?? 0;
        const limit = Math.min(500, Math.max(1, Number(args.limit || 50)));
        return await apiRequest(`/api/v1/workspaces/${wsId}/events?since=${since}&limit=${limit}`, { vault });
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  async function handleRequest(req: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  }): Promise<Record<string, unknown> | null> {
    const id = req.id;
    const method = req.method || "";
    if (id === undefined || id === null) return null;

    try {
      if (method === "initialize") {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {}, resources: {}, prompts: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
            instructions: SERVER_INSTRUCTIONS,
          },
        };
      }

      if (method === "ping") {
        return { jsonrpc: "2.0", id, result: {} };
      }

      if (method === "tools/list") {
        return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      }

      if (method === "tools/call") {
        const toolName = String(req.params?.name || "");
        const toolArgs = (req.params?.arguments as Record<string, unknown> | undefined) ?? {};
        try {
          const result = await callTool(toolName, toolArgs);
          return {
            jsonrpc: "2.0",
            id,
            result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
          };
        } catch (err) {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            },
          };
        }
      }

      if (method === "resources/list") {
        const vaultInfo = await detectVaultMode();
        const wsRes = await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces").catch(() => ({
          workspaces: [],
        }));
        const resources = [
          ...(vaultInfo.multiVault
            ? [
                {
                  uri: "trackr://vaults",
                  name: "Trackr Vaults",
                  description: "All vaults hosted on this Trackr server.",
                  mimeType: "application/json",
                },
              ]
            : []),
          {
            uri: "trackr://workspaces",
            name: "Trackr Workspaces",
            description: "Workspaces in the active Trackr vault.",
            mimeType: "application/json",
          },
          ...wsRes.workspaces.flatMap((w) => [
            {
              uri: `trackr://workspace/${w.id}/blueprint.dcf`,
              name: `${w.name} Blueprint (DCF)`,
              description: `Full schema & page blueprint for workspace "${w.name}".`,
              mimeType: "text/plain",
            },
            {
              uri: `trackr://workspace/${w.id}/automations`,
              name: `${w.name} Automations`,
              description: `Configured automations in workspace "${w.name}".`,
              mimeType: "application/json",
            },
          ]),
        ];
        return { jsonrpc: "2.0", id, result: { resources } };
      }

      if (method === "resources/read") {
        const uri = String(req.params?.uri || "");
        if (uri === "trackr://vaults") {
          const info = await detectVaultMode();
          return {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [{ uri, mimeType: "application/json", text: JSON.stringify(info, null, 2) }],
            },
          };
        }
        if (uri === "trackr://workspaces") {
          const data = await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces");
          return {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }],
            },
          };
        }
        const bpMatch = uri.match(/^trackr:\/\/workspace\/(\d+)\/blueprint\.dcf$/);
        if (bpMatch) {
          const text = await apiRequest<string>(`/api/v1/workspaces/${bpMatch[1]}/blueprint.dcf`, {
            rawText: true,
          });
          return {
            jsonrpc: "2.0",
            id,
            result: { contents: [{ uri, mimeType: "text/plain", text }] },
          };
        }
        const autoMatch = uri.match(/^trackr:\/\/workspace\/(\d+)\/automations$/);
        if (autoMatch) {
          const data = await callTool("trackr_list_automations", { workspace_id: Number(autoMatch[1]) });
          return {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }],
            },
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown resource URI: ${uri}` },
        };
      }

      if (method === "prompts/list") {
        return { jsonrpc: "2.0", id, result: { prompts: PROMPTS } };
      }

      if (method === "prompts/get") {
        const pName = String(req.params?.name || "");
        const pArgs = (req.params?.arguments as Record<string, string> | undefined) ?? {};
        const vaultHint = pArgs.vault ? ` in vault "${pArgs.vault}"` : "";
        if (pName === "workspace-overview") {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: `Inspect my Trackr workspace${vaultHint} by calling trackr_get_blueprint, trackr_list_automations, and trackr_list_events (limit 15), then give a concise overview of my pages, collections, models, automations, and recent activity.`,
                  },
                },
              ],
            },
          };
        }
        if (pName === "weekly-review") {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: `Run a weekly review of my Trackr workspace${vaultHint}: check recent events (trackr_list_events), inspect my collections and open items (trackr_get_blueprint + trackr_list_nodes), summarize what was completed vs. what still needs attention, and propose next actions.`,
                  },
                },
              ],
            },
          };
        }
        if (pName === "build-workflow") {
          const goal = pArgs.goal || "a structured tracker";
          return {
            jsonrpc: "2.0",
            id,
            result: {
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: `Build "${goal}" in my Trackr workspace${vaultHint}. First call trackr_get_blueprint to see existing structure, then create the needed page(s), embedded collection with appropriate fields, views (trackr_manage_collection_views), live status labels (trackr_manage_collection_labels), and automations (trackr_save_automation or trackr_install_recipe).`,
                  },
                },
              ],
            },
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown prompt: ${pName}` },
        };
      }

      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  return { handleRequest, callTool };
}

/* ============================================================================
 * JSON-RPC 2.0 Stdio Server Loop (works in both Node.js and Bun)
 * ============================================================================ */

async function runStdioServer() {
  const server = createMcpServer(parseMcpConfig());
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (err) {
      process.stderr.write(`[trackr-mcp] parse error: ${String(err)}\n`);
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        })}\n`,
      );
      continue;
    }
    try {
      const reply = await server.handleRequest(
        (parsed && typeof parsed === "object" ? parsed : {}) as {
          jsonrpc?: string;
          id?: string | number | null;
          method?: string;
          params?: Record<string, unknown>;
        },
      );
      if (reply !== null) {
        process.stdout.write(`${JSON.stringify(reply)}\n`);
      }
    } catch (err) {
      process.stderr.write(`[trackr-mcp] request error: ${String(err)}\n`);
    }
  }
}

const isEntrypoint = (() => {
  try {
    if (!process.argv[1]) return false;
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
})();

if (isEntrypoint) {
  void runStdioServer();
}
