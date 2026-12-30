import fs from "node:fs";
import path from "node:path";

export const FETCH_TIMEOUT_MS = 30_000;
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MiB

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


export interface VaultSummary {
  name: string;
  title?: string;
  role?: string;
  url?: string;
}

export interface Workspace {
  id: number;
  slug: string;
  name: string;
  settings_dcf?: string;
  created_at: string;
}

export interface TrackrNode {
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

export interface ContainerBlock {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
}

export interface Attachment {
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

export function viewOf(n: TrackrNode): string {
  return n.view_mode || "text";
}

export function encodeFlatDcf(map: Record<string, string>): string {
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

export function parseFlatDcf(text: string): Record<string, string> {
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

export function resolveAllowedHostPath(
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

export function isTrashed(n: TrackrNode): boolean {
  return n.props?._trashed === true || n.props?._trashed === "true";
}

export function findBacklinks(target: TrackrNode, allNodes: TrackrNode[]) {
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

export function inferMimeFromFilename(filename: string): string {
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


export function requirePositiveInt(val: unknown, name: string): number {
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

export function optionalPositiveInt(val: unknown, name: string): number | undefined {
  if (val === undefined || val === null) return undefined;
  return requirePositiveInt(val, name);
}

export function optionalNonNegInt(val: unknown, name: string): number | undefined {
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

export function strArg(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export function createTrackrHttpClient(config: McpRuntimeConfig) {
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

  let cachedMultiVaultMode: boolean | null = pinnedVaultName ? true : null;
  let cachedDefaultVault = config.defaultVault || pinnedVaultName;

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

  async function findBlock(wsId: number, blockId: number, vault?: string): Promise<ContainerBlock> {
    const { blocks } = await apiRequest<{ blocks: ContainerBlock[] }>(`/api/v1/workspaces/${wsId}/blocks`, {
      vault,
    });
    const found = blocks.find((b) => b.id === blockId);
    if (!found) throw new Error(`Block ${blockId} not found in workspace ${wsId}`);
    return found;
  }

  return {
    rootOrigin,
    getDefaultVault: () => cachedDefaultVault,
    markMultiVault: () => {
      cachedMultiVaultMode = true;
    },
    rawFetch,
    rootRequest,
    detectVaultMode,
    vaultBaseUrl,
    apiRequest,
    resolveWorkspaceId,
    findBlock,
  };
}
