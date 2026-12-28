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

const SERVER_NAME = "trackr-mcp";
const SERVER_VERSION = "0.31.7";
const PROTOCOL_VERSION = "2024-11-05";
const FETCH_TIMEOUT_MS = 30_000;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MiB

export interface McpRuntimeConfig {
  baseUrl: string;
  token: string;
  defaultVault: string;
  defaultWorkspace: string;
  actor: string;
  allowDirs?: string[];
}

export function discoverDesktopUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const candidates: string[] = [];
  const xdg = (env.XDG_DATA_HOME || "").trim();
  if (xdg) candidates.push(path.join(xdg, "trackr", "desktop.url"));
  const home = (env.HOME || "").trim();
  if (home) {
    candidates.push(path.join(home, ".local", "share", "trackr", "desktop.url"));
    candidates.push(path.join(home, "Library", "Application Support", "Trackr", "desktop.url"));
  }
  const localAppData = (env.LOCALAPPDATA || "").trim();
  if (localAppData) {
    candidates.push(path.join(localAppData, "Trackr", "desktop.url"));
  }

  for (const urlFile of candidates) {
    try {
      if (!fs.existsSync(urlFile)) continue;
      // If a sibling desktop.pid exists, verify that process is still alive before trusting desktop.url.
      const pidFile = path.join(path.dirname(urlFile), "desktop.pid");
      if (fs.existsSync(pidFile)) {
        const pid = Number.parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
        if (Number.isFinite(pid) && pid > 1) {
          try {
            process.kill(pid, 0);
          } catch {
            continue;
          }
        }
      }
      const raw = fs.readFileSync(urlFile, "utf8").trim();
      if (/^https?:\/\/[^/\s]+/i.test(raw)) {
        return raw.replace(/\/+$/, "");
      }
    } catch {
      // ignore unreadable state files
    }
  }
  return "";
}

export function parseMcpConfig(
  argv: string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env,
): McpRuntimeConfig {
  const flag = (name: string): string => {
    for (let i = 0; i + 1 < argv.length; i++) {
      if (argv[i] === name) return argv[i + 1] ?? "";
    }
    const prefix = `${name}=`;
    for (const a of argv) {
      if (a.startsWith(prefix)) return a.slice(prefix.length);
    }
    return "";
  };
  const multiFlag = (name: string): string[] => {
    const out: string[] = [];
    const prefix = `${name}=`;
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === name && i + 1 < argv.length) {
        const v = (argv[i + 1] ?? "").trim();
        if (v) out.push(v);
        i++;
      } else if (argv[i].startsWith(prefix)) {
        const v = argv[i].slice(prefix.length).trim();
        if (v) out.push(v);
      }
    }
    return out;
  };
  const explicitUrl = (flag("--url") || flag("--server") || env.TRACKR_URL || "").trim();
  const rawUrl = explicitUrl || discoverDesktopUrl(env) || "http://127.0.0.1:7331";
  const baseUrl = rawUrl.replace(/\/+$/, "");
  const token = (flag("--token") || env.TRACKR_TOKEN || "").trim();
  const defaultVault = (flag("--vault") || env.TRACKR_VAULT || "").trim();
  const defaultWorkspace = (flag("--workspace") || env.TRACKR_WORKSPACE || "").trim();
  const actor = (flag("--actor") || env.TRACKR_ACTOR || "ai").trim() || "ai";
  const cliAllowDirs = multiFlag("--allow-dir");
  const envAllowDirs = (env.TRACKR_MCP_ALLOW_DIRS || "")
    .split(path.delimiter === ":" ? /[,:]/ : /[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const allowDirs = cliAllowDirs.length > 0 ? cliAllowDirs : envAllowDirs;
  const cfg: McpRuntimeConfig = { baseUrl, token, defaultVault, defaultWorkspace, actor };
  if (allowDirs.length > 0) cfg.allowDirs = allowDirs;
  return cfg;
}

const SERVER_INSTRUCTIONS = [
  "Trackr is a local-first workspace combining Obsidian-style Markdown notes (with [[wikilinks]] and backlinks), Notion-style Collections with 17 Views, typed DCF 0.6 Models, server-side Automations, managed OAuth Connections, and Report Studio.",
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

interface VaultSummary {
  name: string;
  title?: string;
  role?: string;
  url?: string;
}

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

interface ContainerBlock {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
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

function viewOf(n: TrackrNode): string {
  return n.view_mode || "text";
}

function encodeFlatDcf(map: Record<string, string>): string {
  return Object.entries(map)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => {
      if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(k)) {
        throw new Error(`Invalid DCF key: ${JSON.stringify(k)}`);
      }
      const bare = /^[A-Za-z0-9_./-]+$/.test(v);
      if (bare) return `${k} = ${v}`;
      const escaped = v
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\r/g, "\\r")
        .replace(/\n/g, "\\n");
      return `${k} = "${escaped}"`;
    })
    .join("\n");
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
      out[key] = rawVal.slice(1, -1).replace(/\\([\\nr"])/g, (_, ch: string) => {
        if (ch === "n") return "\n";
        if (ch === "r") return "\r";
        if (ch === '"') return '"';
        return "\\";
      });
    } else {
      out[key] = rawVal;
    }
  }
  return out;
}

function hasDotSegment(relPath: string): boolean {
  return relPath
    .split(/[\\/]/)
    .some((seg) => seg.length > 0 && seg.startsWith("."));
}

function hasSymlinkComponent(rootPath: string, relPath: string): boolean {
  const parts = relPath.split(/[\\/]/).filter(Boolean);
  let cur = rootPath;
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return true;
    } catch {
      // Does not exist yet (write path); remaining segments cannot be symlinks yet.
      break;
    }
  }
  return false;
}

function resolveAllowedHostPath(
  rawPath: string,
  mode: "read" | "write",
  allowDirs: string[],
): string {
  if (!allowDirs || allowDirs.length === 0) {
    throw new Error(
      "Host filesystem access is disabled by default. Pass `content_base64` (for uploads) or start trackr-mcp with `--allow-dir <dir>` (or `TRACKR_MCP_ALLOW_DIRS`) to allow accessing files inside specific directories.",
    );
  }
  if (!rawPath || rawPath.includes("\0")) {
    throw new Error("Invalid file path.");
  }
  const canonicalRoots: { abs: string; real: string }[] = [];
  for (const dir of allowDirs) {
    const abs = path.resolve(dir);
    try {
      const real = fs.realpathSync(abs);
      if (fs.statSync(real).isDirectory()) {
        canonicalRoots.push({ abs, real });
      }
    } catch {
      // Ignore non-existent allow-dir entries.
    }
  }
  if (canonicalRoots.length === 0) {
    throw new Error("No valid directories configured via `--allow-dir` / `TRACKR_MCP_ALLOW_DIRS`.");
  }

  const absTarget = path.resolve(rawPath);

  if (mode === "read") {
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(absTarget);
    } catch {
      throw new Error(`File not found: ${rawPath}`);
    }
    if (lst.isSymbolicLink()) {
      throw new Error("Refusing to read symbolic link.");
    }
    if (!lst.isFile()) {
      throw new Error("Target path must be a regular file.");
    }
    if (lst.size > MAX_UPLOAD_BYTES) {
      throw new Error(`File exceeds maximum allowed upload size (${MAX_UPLOAD_BYTES} bytes).`);
    }
    const realTarget = fs.realpathSync(absTarget);
    for (const root of canonicalRoots) {
      const rel = path.relative(root.real, realTarget);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      if (hasDotSegment(rel)) {
        throw new Error("Refusing to access dotfiles or hidden directories.");
      }
      if (hasSymlinkComponent(root.real, rel)) {
        throw new Error("Refusing to traverse symbolic links.");
      }
      // Also verify the originally supplied path did not traverse a symlink under root.abs
      const rawRel = path.relative(root.abs, absTarget);
      if (rawRel && !rawRel.startsWith("..") && !path.isAbsolute(rawRel)) {
        if (hasDotSegment(rawRel) || hasSymlinkComponent(root.abs, rawRel)) {
          throw new Error("Refusing to traverse symbolic links or hidden paths.");
        }
      }
      return realTarget;
    }
    throw new Error("Path is outside allowed directories (`--allow-dir`).");
  }

  // mode === "write"
  if (fs.existsSync(absTarget)) {
    const lst = fs.lstatSync(absTarget);
    if (lst.isSymbolicLink()) {
      throw new Error("Refusing to overwrite symbolic link.");
    }
    if (lst.isDirectory()) {
      throw new Error("Output path cannot be an existing directory.");
    }
  }
  let existingAncestor = path.dirname(absTarget);
  while (!fs.existsSync(existingAncestor)) {
    const parent = path.dirname(existingAncestor);
    if (parent === existingAncestor) break;
    existingAncestor = parent;
  }
  if (!fs.existsSync(existingAncestor)) {
    throw new Error("Output path parent directory does not exist.");
  }
  const realAncestor = fs.realpathSync(existingAncestor);
  const pendingSuffix = path.relative(existingAncestor, absTarget);
  const canonicalTarget = path.resolve(realAncestor, pendingSuffix);

  for (const root of canonicalRoots) {
    const rel = path.relative(root.real, canonicalTarget);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
    if (hasDotSegment(rel)) {
      throw new Error("Refusing to write dotfiles or inside hidden directories.");
    }
    if (hasSymlinkComponent(root.real, rel)) {
      throw new Error("Refusing to traverse symbolic links.");
    }
    const rawRel = path.relative(root.abs, absTarget);
    if (rawRel && !rawRel.startsWith("..") && !path.isAbsolute(rawRel)) {
      if (hasDotSegment(rawRel) || hasSymlinkComponent(root.abs, rawRel)) {
        throw new Error("Refusing to traverse symbolic links or hidden paths.");
      }
    }
    return canonicalTarget;
  }
  throw new Error("Output path is outside allowed directories (`--allow-dir`).");
}

function isTrashed(n: TrackrNode): boolean {
  return n.props?._trashed === true || n.props?._trashed === "true";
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
  if (low.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

/* ============================================================================
 * Built-in Automation Recipes (matching web/src/automations/recipes.ts)
 * ============================================================================ */

interface RecipeDraft {
  name: string;
  description: string;
  enabled: boolean;
  permissions?: { run?: string; users?: string[] };
  trigger: Record<string, unknown>;
  inputs: Record<string, unknown>[];
  steps: Record<string, unknown>[];
}

function buildRecipeDrafts(
  recipeId: string,
  ctx: { containerId?: number; collectionBlockId?: number; connectionName?: string },
): RecipeDraft[] {
  const scope: Record<string, unknown> = ctx.collectionBlockId
    ? { collectionBlock: ctx.collectionBlockId }
    : ctx.containerId
      ? { containerId: ctx.containerId }
      : {};
  const conn = (ctx.connectionName || "Outlook").trim() || "Outlook";

  switch (recipeId) {
    case "timesheet-approval":
      return [
        {
          name: "Submit timesheet entries",
          description: "Marks selected timesheet rows as Submitted with today's date and an optional note.",
          enabled: true,
          trigger: {
            kind: "manual",
            pageContext: true,
            filters: [{ field: "Status", op: "is_not", value: "Approved" }],
          },
          inputs: [{ id: "notes", label: "Submission notes", type: "text", required: false, default: "" }],
          steps: [
            {
              kind: "update_item",
              target: "item",
              props: { Status: "Submitted", "Submitted At": "{{today}}", Notes: "{{input.notes}}" },
            },
          ],
        },
        {
          name: "Approve timesheet entries",
          description: "Owners approve submitted timesheet rows and stamp the approver and date.",
          enabled: true,
          permissions: { run: "owners" },
          trigger: {
            kind: "manual",
            pageContext: true,
            filters: [{ field: "Status", op: "is", value: "Submitted" }],
          },
          inputs: [],
          steps: [
            {
              kind: "update_item",
              target: "item",
              props: { Status: "Approved", "Approved At": "{{today}}", "Approved By": "{{actor}}" },
            },
          ],
        },
      ];
    case "outlook-calendar-sync":
      return [
        {
          name: "Pull Outlook Calendar → Collection",
          description: "Delta-syncs new and updated Outlook calendar events into this collection.",
          enabled: true,
          trigger: {
            kind: "connection_event",
            connection: conn,
            providerEvent: "outlook_calendar",
            pollInterval: 15,
          },
          inputs: [],
          steps: [
            {
              kind: "create_item",
              ...scope,
              title: "{{input.subject}}",
              body: "{{input.bodyPreview}}",
              props: {
                Date: "{{input.start.dateTime}}",
                End: "{{input.end.dateTime}}",
                Location: "{{input.location.displayName}}",
                "Outlook ID": "{{input.id}}",
              },
            },
          ],
        },
        {
          name: "Push New Entries → Outlook Calendar",
          description: "Creates an Outlook event for new entries missing an Outlook ID and saves the event ID back.",
          enabled: true,
          trigger: {
            kind: "item_created",
            ...scope,
            filters: [{ field: "Outlook ID", op: "is_empty", value: "" }],
          },
          inputs: [],
          steps: [
            {
              kind: "send_webhook",
              preset: "outlook_calendar",
              method: "POST",
              connection: conn,
              url: "https://graph.microsoft.com/v1.0/me/events",
              body: JSON.stringify(
                {
                  subject: "{{item.title}}",
                  start: { dateTime: "{{item.prop.Date}}", timeZone: "UTC" },
                  end: { dateTime: "{{item.prop.End}}", timeZone: "UTC" },
                },
                null,
                2,
              ),
            },
            {
              kind: "update_item",
              target: "item",
              props: { "Outlook ID": "{{step.1.json.id}}" },
            },
          ],
        },
      ];
    case "outlook-mail-inbox":
      return [
        {
          name: "Sync Outlook Emails → Collection",
          description: "Delta-syncs new Outlook messages into this collection for triage.",
          enabled: true,
          trigger: {
            kind: "connection_event",
            connection: conn,
            providerEvent: "outlook_mail",
            pollInterval: 15,
          },
          inputs: [],
          steps: [
            {
              kind: "create_item",
              ...scope,
              title: "{{input.subject}}",
              body: "{{input.bodyPreview}}",
              props: {
                From: "{{input.from.emailAddress.address}}",
                Received: "{{input.receivedDateTime}}",
                Status: "Inbox",
                "Message ID": "{{input.id}}",
              },
            },
          ],
        },
      ];
    case "cross-table-sync":
      return [
        {
          name: "Copy & Link Approved Rows",
          description: "Copies all properties from an approved row into a linked row.",
          enabled: true,
          trigger: { kind: "prop_changed", ...scope, prop: "Status", to: "Approved" },
          inputs: [],
          steps: [
            {
              kind: "create_item",
              ...scope,
              copyItemProps: true,
              title: "{{item.title}}",
              props: { "Source Row": "{{item.id}}" },
            },
            {
              kind: "update_item",
              target: "item",
              props: { "Linked Copy": "{{created.id}}" },
            },
          ],
        },
      ];
    case "stamp-completed-date":
      return [
        {
          name: "Stamp Completion Date",
          description: "Sets Completed At to today whenever Status changes to Done.",
          enabled: true,
          trigger: { kind: "prop_changed", ...scope, prop: "Status", to: "Done" },
          inputs: [],
          steps: [{ kind: "update_item", target: "item", props: { "Completed At": "{{today}}" } }],
        },
      ];
    case "slack-new-item":
      return [
        {
          name: "Post New Pages to Slack",
          description: "Posts a message to Slack whenever a new row is created.",
          enabled: true,
          trigger: { kind: "item_created", ...scope },
          inputs: [],
          steps: [
            {
              kind: "send_webhook",
              preset: "slack",
              url: "{{secret.slack_webhook}}",
              message: "New entry: {{item.title}}",
            },
          ],
        },
      ];
    default:
      throw new Error(
        `Unknown recipe "${recipeId}". Available: timesheet-approval, outlook-calendar-sync, outlook-mail-inbox, cross-table-sync, stamp-completed-date, slack-new-item`,
      );
  }
}

/* ============================================================================
 * Shared Schema Fragments & Tool Definitions
 * ============================================================================ */

const VAULT_PROP = {
  type: "string",
  description: "Optional vault name on a multi-vault (--vaults / Desktop) server.",
};
const WS_PROP = {
  type: ["integer", "string"],
  description: "Optional workspace ID or slug (defaults to configured/first workspace).",
};

const ALL_VIEW_TYPES = [
  "atlas",
  "board",
  "calendar",
  "cards",
  "chart",
  "chronicle",
  "feed",
  "graph",
  "heatmap",
  "lightbox",
  "list",
  "matrix",
  "split",
  "table",
  "timeline",
  "tracker",
  "tree",
];

export const TOOLS = [
  /* --- Vaults & Workspaces --- */
  {
    name: "trackr_list_vaults",
    description:
      "List all vaults on a multi-vault (--vaults / Trackr Desktop) server, or report single-vault mode.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "trackr_create_vault",
    description: "Create a new vault on a multi-vault (--vaults) server.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Vault display name (e.g. 'Work', 'Personal')." },
      },
      required: ["name"],
    },
  },
  {
    name: "trackr_list_workspaces",
    description: "List all workspaces available in the target vault.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_create_workspace",
    description: "Create a new workspace inside the target vault.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        name: { type: "string", description: "Workspace display name." },
        slug: { type: "string", description: "Optional URL-safe slug." },
      },
      required: ["name"],
    },
  },
  {
    name: "trackr_get_blueprint",
    description:
      "Fetch the compact DCF workspace blueprint (models, fields, defaults, choices, and page hierarchy) plus counts of automations, reports, and connections.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },

  /* --- Pages, Notes & Hierarchy --- */
  {
    name: "trackr_search",
    description: "Full-text BM25 search across page titles, Markdown bodies, and properties.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        query: { type: "string", description: "Search query text." },
        limit: { type: "integer", description: "Max results (default 25)." },
      },
      required: ["query"],
    },
  },
  {
    name: "trackr_list_nodes",
    description: "List pages/items in a workspace with optional filters.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        parent_id: { type: "integer", description: "Filter by parent page ID." },
        model: { type: "string", description: "Filter by model name." },
        view: { type: "string", enum: ["text", "canvas", "collection"], description: "Filter by page view." },
        has_children: { type: "boolean", description: "Only pages with/without sub-pages." },
        include_body: { type: "boolean", description: "Include full body_md (default false)." },
        limit: { type: "integer", description: "Max nodes (default 100)." },
      },
    },
  },
  {
    name: "trackr_get_node",
    description: "Get a page by ID or exact title, including body, props, models, attachments, blocks, and optional backlinks.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Page ID." },
        title: { type: "string", description: "Exact page title (case-insensitive) if ID is unknown." },
        include_backlinks: {
          type: "boolean",
          description: "Scan workspace pages to include backlinks (default false when fetching by id, true when fetching by title).",
        },
      },
    },
  },
  {
    name: "trackr_create_node",
    description:
      "Create a page (text, canvas, or collection) or add a row into an existing collection block (inheriting its tag, model, row view, and default template).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        title: { type: "string", description: "Page title." },
        view: { type: "string", enum: ["text", "canvas", "collection"], description: "Page view (default text)." },
        parent_id: { type: "integer", description: "Optional parent page ID." },
        collection_block_id: {
          type: "integer",
          description: "Optional collection block ID to create this page as a row inside that collection.",
        },
        body_md: { type: "string", description: "Markdown body (or JSON for canvas pages)." },
        models: { type: "array", items: { type: "string" }, description: "Model names to attach." },
        props: { type: "object", description: "Key-value properties (dates use YYYY-MM-DD or YYYY-MM-DD -> YYYY-MM-DD)." },
      },
      required: ["title"],
    },
  },
  {
    name: "trackr_update_node",
    description:
      "Update a page's title, view, Markdown body (full replace, append_md, or prepend_md), models, or properties (merges props by default; set a key to null to delete it).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Page ID." },
        title: { type: "string" },
        view: { type: "string", enum: ["text", "canvas", "collection"] },
        body_md: { type: "string", description: "Full replacement body Markdown." },
        append_md: { type: "string", description: "Markdown to append to the end of the body." },
        prepend_md: { type: "string", description: "Markdown to prepend to the start of the body." },
        models: { type: "array", items: { type: "string" } },
        props: { type: "object", description: "Properties to set (null clears a property)." },
        merge_props: { type: "boolean", description: "Merge with existing props (default true)." },
      },
      required: ["id"],
    },
  },
  {
    name: "trackr_move_node",
    description: "Move/reparent one or more pages under another page or directly into a collection block.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        ids: { type: "array", items: { type: "integer" }, description: "Page ID(s) to move." },
        to_page_id: { type: "integer", description: "Target parent page ID (0 = top-level root)." },
        to_collection_block_id: { type: "integer", description: "Target collection block ID (wins over to_page_id)." },
        tile: { type: "boolean", description: "When moving under a page, also place a page tile in its text." },
      },
      required: ["ids"],
    },
  },
  {
    name: "trackr_insert_template",
    description: "Insert a template page's Markdown body and block copies into an existing page.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Target page ID." },
        template_id: { type: "integer", description: "Template page ID." },
        at_offset: { type: "integer", description: "Optional character offset in body_md (default: append)." },
      },
      required: ["node_id", "template_id"],
    },
  },
  {
    name: "trackr_delete_node",
    description: "Move one or more pages (and their tiles) to restorable Trash.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Single page ID to trash." },
        ids: { type: "array", items: { type: "integer" }, description: "Multiple page IDs to trash as one undoable step." },
      },
    },
  },
  {
    name: "trackr_list_trash",
    description: "List trashed pages and blocks in the workspace (with their restore stamps).",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_restore_trash",
    description: "Restore a trashed batch by stamp, or a single trashed page/block by ID.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        stamp: { type: "string", description: "Trash step stamp returned by delete or list_trash." },
        node_id: { type: "integer", description: "Restore a specific trashed page ID." },
        block_id: { type: "integer", description: "Restore a specific trashed block ID." },
      },
    },
  },

  /* --- Collections, Views, Labels & Blocks --- */
  {
    name: "trackr_query_collection",
    description: "Query rows of a collection block (by collection_block ID) or run a structured query by scope/model/property.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        collection_block: { type: "integer", description: "Collection block ID to fetch its exact rows." },
        scope: { type: "string", enum: ["global", "subtree", "local"] },
        container_id: { type: "integer" },
        model: { type: "string" },
        prop_key: { type: "string" },
        prop_eq: { type: "string" },
        has_children: { type: "boolean" },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "trackr_list_blocks",
    description: "List blocks (collections, buttons, queries, metrics, reports, automations, page tiles) on a page or across the workspace, with parsed config.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Optional host page ID; omit to list all workspace blocks." },
        kind: { type: "string", description: "Optional filter by block kind (collection, automation, report, button, metric, query, page)." },
      },
    },
  },
  {
    name: "trackr_embed_collection",
    description:
      "Create and embed a live Collection block inside a host page, supporting all 17 view types, custom fields, initial views, and status labels.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        host_node_id: { type: "integer", description: "Host page ID." },
        title: { type: "string", description: "Collection title." },
        view_type: { type: "string", enum: ALL_VIEW_TYPES, description: "Initial view type (default table)." },
        scope: { type: "string", enum: ["local", "subtree", "global"], description: "Row scope (default local)." },
        model: { type: "string", description: "Optional Model name for rows." },
        fields: {
          type: "array",
          description: "Optional local column specs ({ name, type, choices?, choiceColors?, currencySymbol? }).",
          items: { type: "object" },
        },
        group_by: { type: "string", description: "Optional groupBy field for initial view." },
        group_by_granularity: { type: "string", enum: ["day", "week", "month"] },
        date_field: { type: "string", description: "Date field for calendar/timeline/heatmap views." },
        calendar_span: { type: "string", enum: ["month", "week", "day"] },
        calendar_summary_col: { type: "string", description: "Numeric/duration column totaled in Calendar footer." },
        calendar_summary_agg: { type: "string", enum: ["sum", "avg", "count", "min", "max"] },
        labels: { type: "array", items: { type: "object" }, description: "Optional Collection status labels." },
        after_block: { type: "integer" },
        at_offset: { type: "integer" },
      },
      required: ["host_node_id"],
    },
  },
  {
    name: "trackr_upsert_block",
    description:
      "Create or update any block (collection, button, metric, query, report, page, automation). Accepts structured config map (auto-encoded to DCF) and merges with existing config when updating.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        container_id: { type: "integer", description: "Host page ID." },
        block_id: { type: "integer", description: "Existing block ID to update (omit to create new)." },
        kind: {
          type: "string",
          enum: ["collection", "button", "metric", "query", "report", "automation", "page"],
          description: "Block kind.",
        },
        config: { type: "object", description: "Flat key-value config map (objects/arrays are JSON-stringified automatically)." },
        merge_config: { type: "boolean", description: "When updating an existing block, merge into existing config (default true)." },
        after_block: { type: "integer" },
        at_offset: { type: "integer" },
      },
      required: ["container_id", "kind", "config"],
    },
  },
  {
    name: "trackr_delete_block",
    description: "Move a block to restorable Trash.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        block_id: { type: "integer", description: "Block ID to trash." },
      },
      required: ["block_id"],
    },
  },
  {
    name: "trackr_manage_collection_views",
    description:
      "Add, update, activate, or delete saved Views on a collection block without manually editing views_json.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        block_id: { type: "integer", description: "Collection block ID." },
        action: { type: "string", enum: ["list", "add", "update", "delete", "set_active"] },
        view_id: { type: "string", description: "Target view ID (for update, delete, set_active)." },
        view: {
          type: "object",
          description:
            "View config (for add/update): { id?, name, type, filters?, sortField?, sortDir?, groupBy?, groupByGranularity?, dateField?, calendarSpan?, calendarSummaryCol?, calendarSummaryAgg?, chartKind?, chartGroupBy?, chartMetric?, chartValueField?, hiddenCols?, colSummaries?, ... }.",
        },
        activate: { type: "boolean", description: "For add: switch active_view to the new view (default true)." },
      },
      required: ["block_id", "action"],
    },
  },
  {
    name: "trackr_manage_collection_labels",
    description:
      "List, add, replace, or delete manual and live conditional Status Labels on a collection block (e.g. 'All Approved', 'Under 40h', 'Submitted').",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        block_id: { type: "integer", description: "Collection block ID." },
        action: { type: "string", enum: ["list", "add", "replace_all", "delete"] },
        label: {
          type: "object",
          description:
            "Label spec for add: { id?, text, color: 'red'|'amber'|'green'|'blue'|'purple'|'gray', condition: 'always'|'all_match'|'any_match'|'none_match'|'count_eq'|'count_lt'|'count_gte'|'sum_lt'|'sum_gte', field?, op?, value? }.",
        },
        labels: { type: "array", items: { type: "object" }, description: "Full array for replace_all." },
        label_id: { type: "string", description: "Label ID to remove (for delete)." },
      },
      required: ["block_id", "action"],
    },
  },

  /* --- Models --- */
  {
    name: "trackr_list_models",
    description: "List all DCF 0.6 models in the workspace.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_upsert_model",
    description: "Create or update a DCF 0.6 model (global or page-scoped).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        name: { type: "string" },
        schema_dcf: {
          type: "string",
          description:
            "Bare DCF 0.6 field declarations (no 'model Name { ... }' wrapper), e.g. 'first_name?: string\\nage?: i64\\njob?: Engineer | \"Taxi Driver\"'. Supports string, i64, f64, bool, date, datetime, url, email, currency, duration, percent, rating, tags, relation(Model), enum literals, optional '?' fields, and '/// @colors(Engineer:blue)' annotations.",
        },
        scope_node_id: { type: "integer", description: "Optional page ID to scope this model to a subtree." },
      },
      required: ["name", "schema_dcf"],
    },
  },
  {
    name: "trackr_delete_model",
    description: "Delete a model by ID or name.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Model ID (preferred for scoped models)." },
        name: { type: "string", description: "Model name if ID not given." },
      },
    },
  },

  /* --- Automations, Recipes, Connections & Secrets --- */
  {
    name: "trackr_list_automations",
    description: "List all automations in the workspace with their parsed v2 triggers, inputs, steps, and permissions.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        container_id: { type: "integer", description: "Optional filter to one host page." },
      },
    },
  },
  {
    name: "trackr_save_automation",
    description:
      "Create or update a v2 Automation (manual/pageContext, form, webhook, item_created, prop_changed, schedule, items_match, connection_event triggers; create_item with copyItemProps, update/trash/move with item/created/step/relation/matches targets, two-way send_webhook/import_url with managed connections, notify, generate_report).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        container_id: { type: "integer", description: "Host page ID where the automation lives." },
        automation_id: { type: "integer", description: "Existing automation block ID to update (omit to create new)." },
        name: { type: "string" },
        description: { type: "string" },
        enabled: { type: "boolean" },
        trigger: { type: "object", description: "v2 trigger object (e.g. { kind: 'manual', pageContext: true })." },
        inputs: { type: "array", items: { type: "object" } },
        steps: { type: "array", items: { type: "object" } },
        permissions: { type: "object", description: "Optional { run: 'inherit'|'editors'|'owners'|'viewers'|'users', users?: string[] }." },
      },
      required: ["container_id", "name", "trigger", "steps"],
    },
  },
  {
    name: "trackr_install_recipe",
    description:
      "Install a built-in 1-click automation recipe onto a page/collection: timesheet-approval, outlook-calendar-sync, outlook-mail-inbox, cross-table-sync, stamp-completed-date, or slack-new-item.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        recipe_id: {
          type: "string",
          enum: [
            "timesheet-approval",
            "outlook-calendar-sync",
            "outlook-mail-inbox",
            "cross-table-sync",
            "stamp-completed-date",
            "slack-new-item",
          ],
        },
        container_id: { type: "integer", description: "Host page ID for the created automation(s)." },
        collection_block_id: { type: "integer", description: "Optional target collection block ID." },
        connection_name: { type: "string", description: "Optional managed Connection name (default: auto-detect Outlook or 'Outlook')." },
      },
      required: ["recipe_id", "container_id"],
    },
  },
  {
    name: "trackr_run_automation",
    description:
      "Execute an automation on the server now. Supports running without a page, on one item_id, or across multiple item_ids[] (bulk run with shared inputs).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        automation_id: { type: "integer", description: "Automation block ID." },
        item_id: { type: "integer", description: "Single triggering page ID." },
        item_ids: { type: "array", items: { type: "integer" }, description: "Multiple page IDs for a bulk run." },
        inputs: { type: "object", description: "Key-value input map for manual/form/webhook inputs." },
        token: { type: "string", description: "Optional secret token for token-gated form/webhook triggers." },
      },
      required: ["automation_id"],
    },
  },
  {
    name: "trackr_list_automation_runs",
    description: "Fetch recent automation execution logs and step summaries.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        automation_id: { type: "integer", description: "Optional filter to one automation ID." },
        limit: { type: "integer", description: "Max runs (default 25)." },
      },
    },
  },
  {
    name: "trackr_preview_matches",
    description: "Dry-run a page scope + filter specification to preview which pages match before saving an automation or running bulk changes.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        spec: {
          type: "object",
          description: "Match spec: { collectionBlock?, containerId?, directChildren?, collection?, model?, filters?: [{ field, op, value }], limit? }.",
        },
      },
      required: ["spec"],
    },
  },
  {
    name: "trackr_list_connections",
    description: "List managed OAuth2 / Bearer connections (safe metadata only — tokens are never exposed).",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_upsert_connection",
    description: "Create or update a managed external API connection (Outlook, Google, GitHub, Slack, or custom OAuth2/Bearer).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        name: { type: "string", description: "Connection name (letters, digits, _ - .)." },
        provider: { type: "string", enum: ["outlook", "google", "github", "slack", "custom"] },
        auth_kind: { type: "string", enum: ["oauth2", "bearer"] },
        client_id: { type: "string" },
        client_secret: { type: "string" },
        authorize_url: { type: "string" },
        token_url: { type: "string" },
        scopes: { type: "string" },
        access_token: { type: "string" },
        refresh_token: { type: "string" },
        account_label: { type: "string" },
      },
      required: ["name", "provider", "auth_kind"],
    },
  },
  {
    name: "trackr_refresh_connection",
    description: "Force-refresh an OAuth2 connection's access token using its stored refresh token.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        name: { type: "string", description: "Connection name." },
      },
      required: ["name"],
    },
  },
  {
    name: "trackr_list_secrets",
    description: "List configured automation secret names (names & timestamps only; values are never exposed).",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },

  /* --- Reports, Attachments, Sharing & Events --- */
  {
    name: "trackr_list_reports",
    description: "List all saved Report Studio blocks in the workspace with their formats and parameter definitions.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_render_report",
    description:
      "Render a saved Report block with optional parameter values. Returns full text content for markdown/csv/json/html reports, or base64 (and optional disk save via output_path) for PDFs.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        report_id: { type: "integer", description: "Report block ID." },
        params: { type: "object", description: "Optional report parameter overrides." },
        filename: { type: "string", description: "Optional output filename override." },
        output_path: {
          type: "string",
          description: "Optional local filesystem path to save the rendered report file (requires --allow-dir).",
        },
      },
      required: ["report_id"],
    },
  },
  {
    name: "trackr_upload_attachment",
    description: "Upload a local file (file_path) or inline base64 payload (content_base64 + filename) as an attachment on a page.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Optional page ID to attach the file to." },
        file_path: {
          type: "string",
          description: "Local file path to upload (requires --allow-dir; prefer content_base64 when disabled).",
        },
        content_base64: { type: "string", description: "Alternative to file_path: base64-encoded file bytes." },
        filename: { type: "string", description: "Display filename (required when using content_base64)." },
        mime_type: { type: "string", description: "Optional MIME type override." },
      },
    },
  },
  {
    name: "trackr_manage_page_share",
    description: "Check, create, or revoke a public read-only share link (/s/:token) for a page.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Page ID." },
        action: { type: "string", enum: ["get", "create", "revoke"] },
      },
      required: ["node_id", "action"],
    },
  },
  {
    name: "trackr_list_events",
    description: "Read recent workspace audit/change events from events_log.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        since_seq: { type: "integer" },
        limit: { type: "integer" },
      },
    },
  },
];

export const PROMPTS = [
  {
    name: "workspace-overview",
    description: "Inspect the current Trackr vault blueprint, collections, automations, and recent activity.",
    arguments: [{ name: "vault", description: "Optional vault name", required: false }],
  },
  {
    name: "weekly-review",
    description: "Summarize recent edits, open tasks, and upcoming calendar items across the workspace.",
    arguments: [{ name: "vault", description: "Optional vault name", required: false }],
  },
  {
    name: "build-workflow",
    description: "Design and create a structured collection + views + status labels + automations for a workflow.",
    arguments: [
      { name: "goal", description: "What workflow to build (e.g. weekly timesheet approvals, project tracker)", required: true },
      { name: "vault", description: "Optional vault name", required: false },
    ],
  },
];

/* ============================================================================
 * MCP Handler Factory (reusable in stdio main + automated tests)
 * ============================================================================ */

export function createMcpServer(config: McpRuntimeConfig) {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const pinnedVaultMatch = baseUrl.match(/^(.*)\/v\/([^/]+)$/);
  const rootOrigin = pinnedVaultMatch ? pinnedVaultMatch[1] : baseUrl;
  let pinnedVaultName = "";
  if (pinnedVaultMatch) {
    try {
      pinnedVaultName = decodeURIComponent(pinnedVaultMatch[2]);
    } catch {
      pinnedVaultName = pinnedVaultMatch[2];
    }
  }
  const allowDirs = config.allowDirs ?? [];

  let cachedMultiVaultMode: boolean | null = pinnedVaultName ? true : null;
  let cachedDefaultVault = config.defaultVault || pinnedVaultName;

  function requirePositiveInt(val: unknown, name: string): number {
    const n =
      typeof val === "number"
        ? val
        : typeof val === "string" && /^\d+$/.test(val.trim())
          ? Number(val.trim())
          : NaN;
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`\`${name}\` must be a positive integer.`);
    }
    return n;
  }

  function optionalPositiveInt(val: unknown, name: string): number | undefined {
    if (val === undefined || val === null) return undefined;
    return requirePositiveInt(val, name);
  }

  function optionalNonNegInt(val: unknown, name: string): number | undefined {
    if (val === undefined || val === null) return undefined;
    const n =
      typeof val === "number"
        ? val
        : typeof val === "string" && /^\d+$/.test(val.trim())
          ? Number(val.trim())
          : NaN;
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`\`${name}\` must be a non-negative integer.`);
    }
    return n;
  }

  function buildHeaders(extra?: Record<string, string>, hasBody = false): Record<string, string> {
    const headers: Record<string, string> = {
      "X-Trackr-Actor": config.actor,
      ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
      ...(extra ?? {}),
    };
    if (hasBody && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    return headers;
  }

  async function rawFetch(fullUrl: string, init?: RequestInit): Promise<Response> {
    const res = await fetch(fullUrl, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: buildHeaders(
        init?.headers as Record<string, string> | undefined,
        init?.body !== undefined,
      ),
    });
    if (!res.ok) {
      const text = await res.text();
      let msg = text || `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        // keep raw text
      }
      throw new Error(`Trackr API ${fullUrl} failed (${res.status}): ${msg}`);
    }
    return res;
  }

  async function rootRequest<T>(endpoint: string, init?: RequestInit): Promise<T> {
    const res = await rawFetch(`${rootOrigin}${endpoint}`, init);
    return (await res.json()) as T;
  }

  async function detectVaultMode(): Promise<{ multiVault: boolean; vaults: VaultSummary[] }> {
    try {
      const res = await rawFetch(`${rootOrigin}/api/v1/vaults`);
      const data = (await res.json()) as { vaults?: VaultSummary[] };
      if (Array.isArray(data.vaults)) {
        cachedMultiVaultMode = true;
        if (!cachedDefaultVault && data.vaults.length > 0) {
          cachedDefaultVault = data.vaults[0].name;
        }
        return { multiVault: true, vaults: data.vaults };
      }
    } catch {
      // single-vault server (no /api/v1/vaults endpoint)
    }
    cachedMultiVaultMode = false;
    return { multiVault: false, vaults: [] };
  }

  async function vaultBaseUrl(explicitVault?: string): Promise<string> {
    const want = (explicitVault || "").trim();
    if (want) {
      return `${rootOrigin}/v/${encodeURIComponent(want)}`;
    }
    if (cachedDefaultVault) {
      if (cachedMultiVaultMode === null) {
        await detectVaultMode();
      }
      if (cachedMultiVaultMode) {
        return `${rootOrigin}/v/${encodeURIComponent(cachedDefaultVault)}`;
      }
      return rootOrigin;
    }
    if (cachedMultiVaultMode === null) {
      await detectVaultMode();
    }
    if (cachedMultiVaultMode && cachedDefaultVault) {
      return `${rootOrigin}/v/${encodeURIComponent(cachedDefaultVault)}`;
    }
    return rootOrigin;
  }

  async function apiRequest<T>(
    endpoint: string,
    opts?: RequestInit & { rawText?: boolean; vault?: string },
  ): Promise<T> {
    const vBase = await vaultBaseUrl(opts?.vault);
    const { rawText, vault: _v, ...init } = opts ?? {};
    const res = await rawFetch(`${vBase}${endpoint}`, init);
    if (rawText) return (await res.text()) as unknown as T;
    return (await res.json()) as T;
  }

  async function resolveWorkspaceId(explicit?: number | string, vault?: string): Promise<number> {
    const want =
      explicit !== undefined && explicit !== null && String(explicit).trim() !== ""
        ? String(explicit).trim()
        : config.defaultWorkspace;

    if (want && /^\d+$/.test(want)) {
      const n = Number(want);
      if (!Number.isSafeInteger(n) || n <= 0) {
        throw new Error(`Invalid workspace_id: "${want}"`);
      }
      return n;
    }

    const { workspaces } = await apiRequest<{ workspaces: Workspace[] }>("/api/v1/workspaces", { vault });
    if (!workspaces || workspaces.length === 0) {
      throw new Error(`No workspaces found on Trackr server at ${baseUrl}`);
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

  function strArg(args: Record<string, unknown>, key: string): string | undefined {
    const v = args[key];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  }

  async function findBlock(wsId: number, blockId: number, vault?: string): Promise<ContainerBlock> {
    const { blocks } = await apiRequest<{ blocks: ContainerBlock[] }>(`/api/v1/workspaces/${wsId}/blocks`, {
      vault,
    });
    const found = blocks.find((b) => b.id === blockId);
    if (!found) throw new Error(`Block ${blockId} not found in workspace ${wsId}`);
    return found;
  }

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
          default_vault: cachedDefaultVault || info.vaults[0]?.name || null,
          vaults: info.vaults,
        };
      }

      case "trackr_create_vault": {
        const created = await rootRequest<Record<string, unknown>>("/api/v1/vaults", {
          method: "POST",
          body: JSON.stringify({ name: String(args.name) }),
        });
        cachedMultiVaultMode = true;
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
          vault: vault || cachedDefaultVault || null,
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
        const res = await apiRequest<{ nodes: TrackrNode[] }>(
          `/api/v1/workspaces/${wsId}/search?q=${encodeURIComponent(q)}&limit=${limit}`,
          { vault },
        );
        return {
          workspace_id: wsId,
          query: q,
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
        const { nodes } = await apiRequest<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/nodes`, { vault });
        const includeBody = Boolean(args.include_body);
        const limit = Math.min(500, Math.max(1, Number(args.limit || 100)));
        const parentIds = new Set<number>();
        for (const n of nodes) {
          if (!isTrashed(n) && n.parent_id !== null) parentIds.add(n.parent_id);
        }
        let filtered = nodes.filter((n) => !isTrashed(n));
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
        if (args.id !== undefined && args.id !== null) {
          nodeId = requirePositiveInt(args.id, "id");
        } else if (typeof args.title === "string" && args.title.trim()) {
          const res = await apiRequest<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/nodes`, { vault });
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
        const wantBacklinks =
          typeof args.include_backlinks === "boolean" ? args.include_backlinks : allNodes !== null;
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
            ? apiRequest<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/nodes`, { vault })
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

      case "trackr_create_node": {
        const wsId = await resolveWorkspaceId(args.workspace_id as number | string | undefined, vault);
        const parentId = optionalPositiveInt(args.parent_id, "parent_id") ?? null;
        const colBlockId = optionalPositiveInt(args.collection_block_id, "collection_block_id");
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
          }),
        });
        delete created.made;
        return { created };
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
          if (merge) {
            const merged: Record<string, unknown> = { ...existing.props };
            for (const [k, v] of Object.entries(args.props as Record<string, unknown>)) {
              merged[k] = v; // null signals server to clear prop
            }
            patch.props = merged;
          } else {
            patch.props = args.props;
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
          return await apiRequest<{ nodes: TrackrNode[] }>(
            `/api/v1/workspaces/${wsId}/blocks/${colBlockId}/rows`,
            { vault },
          );
        }
        const payload: Record<string, unknown> = {
          scope: (args.scope as string) || "global",
          limit: Math.min(500, Math.max(1, Number(args.limit || 100))),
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
        const wrapped = schemaDcf.match(/^model\s+[A-Za-z_][A-Za-z0-9_]*\s*\{([\s\S]*)\}$/);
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
        return await apiRequest(`/api/v1/workspaces/${wsId}/models/${encodeURIComponent(mName)}`, {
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
