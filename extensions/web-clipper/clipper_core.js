// Pure, zero-dependency core helpers for the Trackr Web Clipper.
// Loaded directly by popup.html (via globalThis.TrackrClipperCore) and
// importable in Bun/Node unit tests (via module.exports).
((root, factory) => {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.TrackrClipperCore = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const DEFAULT_SERVER = "http://127.0.0.1:7331";

  // --- URL & Multi-Vault Helpers ---

  function normalizeBaseUrl(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return "";
    return trimmed.replace(/\/+$/, "");
  }

  /**
   * Splits a server/vault URL into its origin (base server URL without `/v/<vault>`)
   * and optional vault slug when the URL already targets `/v/<vault>`.
   */
  function stripVaultPath(rawUrl) {
    const clean = normalizeBaseUrl(rawUrl);
    if (!clean) return { originUrl: "", vaultId: null };
    const match = /^(https?:\/\/[^/?#]+)(\/v\/([^/?#]+))?(?:\/.*)?$/i.exec(clean);
    if (!match) {
      return { originUrl: clean, vaultId: null };
    }
    const originUrl = match[1];
    const vaultId = match[3] ? decodeURIComponent(match[3]) : null;
    return { originUrl, vaultId };
  }

  function cleanVaultSlug(vaultIdOrPath) {
    const raw = String(vaultIdOrPath || "").trim();
    if (!raw) return "";
    const stripped = raw.replace(/^\/+/, "").replace(/^v\//i, "").replace(/\/+$/, "");
    if (!stripped) return "";
    try {
      return decodeURIComponent(stripped.split("/")[0]);
    } catch {
      return stripped.split("/")[0];
    }
  }

  /**
   * Resolves the API base prefix for either single-vault (`http://host:port`)
   * or multi-vault (`http://host:port/v/<vaultId>`) mode.
   */
  function resolveVaultApiPrefix(serverUrl, vaultIdOrPath) {
    const { originUrl, vaultId: existingVaultId } = stripVaultPath(serverUrl);
    if (!originUrl) return "";
    const explicitSlug = cleanVaultSlug(vaultIdOrPath);
    const chosenSlug = explicitSlug || (vaultIdOrPath === null ? "" : existingVaultId || "");
    if (chosenSlug) {
      return `${originUrl}/v/${encodeURIComponent(chosenSlug)}`;
    }
    return originUrl;
  }

  function buildApiUrl(apiPrefix, path) {
    const base = normalizeBaseUrl(apiPrefix);
    const rel = String(path || "").startsWith("/") ? String(path) : `/${String(path || "")}`;
    return `${base}${rel}`;
  }

  function buildWorkspaceBootstrapUrl(apiPrefix, workspaceId) {
    const wsNum = Number(workspaceId);
    if (Number.isFinite(wsNum) && wsNum > 0) {
      return buildApiUrl(apiPrefix, `/api/v1/workspaces/${wsNum}/bootstrap?include_bodies=0`);
    }
    return buildApiUrl(apiPrefix, "/api/v1/bootstrap?include_bodies=0");
  }

  /**
   * Builds a Trackr deep-link URL (`${baseUrl}/#node/${nodeId}`).
   * Supports optional vaultIdOrPath for multi-vault servers.
   */
  function buildNodeDeepLink(baseUrl, nodeId, vaultIdOrPath) {
    const resolvedBase =
      vaultIdOrPath !== undefined
        ? resolveVaultApiPrefix(baseUrl, vaultIdOrPath)
        : normalizeBaseUrl(baseUrl);
    if (!resolvedBase) return "";
    const idStr = nodeId !== null && nodeId !== undefined ? String(nodeId).trim() : "";
    if (!idStr || idStr === "0") return resolvedBase;
    return `${resolvedBase}/#node/${encodeURIComponent(idStr)}`;
  }

  function normalizeVaultEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = cleanVaultSlug(raw.name || raw.id || raw.path || "");
    if (!id) return null;
    const title = String(raw.title || raw.name || id).trim() || id;
    const path = raw.path ? String(raw.path).replace(/\/+$/, "") : `/v/${encodeURIComponent(id)}`;
    return { id, title, path };
  }

  /**
   * Interprets `/api/v1/meta` (and optional `/api/v1/vaults`) payloads to determine
   * single-vault vs multi-vault mode and the active vault selection.
   */
  function detectServerMode(meta, vaultsResponse, opts) {
    const options = opts || {};
    const rawVaults = Array.isArray(meta?.vaults)
      ? meta.vaults
      : Array.isArray(vaultsResponse?.vaults)
        ? vaultsResponse.vaults
        : [];
    const vaults = rawVaults.map(normalizeVaultEntry).filter(Boolean);
    const multiVault =
      meta?.mode === "vaults" ||
      Array.isArray(meta?.vaults) ||
      Array.isArray(vaultsResponse?.vaults);

    if (!multiVault) {
      return {
        multiVault: false,
        vaults: [],
        selectedVaultId: null,
        workspaces: Array.isArray(meta?.workspaces) ? meta.workspaces : [],
      };
    }

    const preferredIds = [
      cleanVaultSlug(options.urlVaultId || ""),
      cleanVaultSlug(options.savedVaultId || ""),
      cleanVaultSlug(meta?.default_vault || ""),
    ].filter(Boolean);

    let selectedVaultId = null;
    for (const candidate of preferredIds) {
      if (vaults.some((v) => v.id === candidate)) {
        selectedVaultId = candidate;
        break;
      }
    }
    if (!selectedVaultId && vaults.length > 0) {
      selectedVaultId = vaults[0].id;
    }

    return {
      multiVault: true,
      vaults,
      selectedVaultId,
      workspaces: [],
    };
  }

  /**
   * Probes `/api/v1/meta` (and falls back to `/api/v1/vaults` when needed) to
   * resolve single-vault vs multi-vault topology and API prefix.
   */
  async function probeTrackrServer(serverUrl, opts) {
    const options = opts || {};
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const headers = options.headers || {};
    const { originUrl, vaultId: urlVaultId } = stripVaultPath(serverUrl);
    if (!originUrl) {
      throw new Error("Trackr server URL is required");
    }

    const metaRes = await fetchImpl(`${originUrl}/api/v1/meta`, { headers });
    if (!metaRes.ok) {
      const errBody = await metaRes.json().catch(() => ({}));
      const err = new Error(errBody.error || `Trackr server returned ${metaRes.status}`);
      err.status = metaRes.status;
      throw err;
    }
    const meta = await metaRes.json().catch(() => ({}));

    let vaultsResponse = null;
    const needsVaultsFetch =
      (meta?.mode === "vaults" && !Array.isArray(meta?.vaults)) ||
      (!meta?.mode && !Array.isArray(meta?.workspaces) && !Array.isArray(meta?.vaults));
    if (needsVaultsFetch) {
      try {
        const vRes = await fetchImpl(`${originUrl}/api/v1/vaults`, { headers });
        if (vRes.ok) {
          vaultsResponse = await vRes.json().catch(() => null);
        }
      } catch {
        // Single-vault servers may not expose /api/v1/vaults.
      }
    }

    const detected = detectServerMode(meta, vaultsResponse, {
      urlVaultId,
      savedVaultId: options.savedVaultId,
    });
    const apiPrefix = detected.multiVault
      ? resolveVaultApiPrefix(originUrl, detected.selectedVaultId)
      : originUrl;

    return {
      originUrl,
      apiPrefix,
      meta,
      ...detected,
    };
  }

  // --- Flat DCF Parsing ---

  /**
   * Parses Trackr flat `key = value` DCF strings, supporting both quoted
   * (`title = "All Tasks"`) with escapes and bare/unquoted (`title = All Tasks`) values.
   */
  function parseFlatDcf(text) {
    if (!text || typeof text !== "string") return {};
    const out = {};
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith("//") || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!key) continue;
      const rawVal = line.slice(eq + 1).trim();
      if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
        let decoded = "";
        for (let j = 1; j < rawVal.length - 1; j++) {
          const ch = rawVal[j];
          if (ch === "\\" && j + 1 < rawVal.length - 1) {
            const next = rawVal[++j];
            if (next === "n") decoded += "\n";
            else if (next === "t") decoded += "\t";
            else if (next === "r") decoded += "\r";
            else decoded += next;
          } else {
            decoded += ch;
          }
        }
        out[key] = decoded;
      } else {
        out[key] = rawVal;
      }
    }
    return out;
  }

  function parseDcfField(text, key) {
    const map = parseFlatDcf(text);
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : "";
  }

  function extractTemplatesNodeId(settingsDcf) {
    const raw = parseDcfField(settingsDcf, "templates_node_id").trim();
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed <= 0) return null;
    return parsed;
  }

  // --- Templates & Models v2 Filtering ---

  function isTrashedNode(node) {
    const v = node?.props?._trashed;
    return v !== undefined && v !== null && v !== false && v !== "" && v !== "false";
  }

  function isLegacyTemplateNode(node) {
    return String(node?.props?._page_template ?? "") === "true";
  }

  function collectTemplateSubtreeInfo(nodes, templatesNodeId) {
    const folderId = Number.isInteger(templatesNodeId) && templatesNodeId > 0 ? templatesNodeId : null;
    const descendantIds = new Set();
    const groupPathById = new Map();
    if (folderId === null || !Array.isArray(nodes)) {
      return { folderId: null, descendantIds, groupPathById };
    }

    const byId = new Map();
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i] && nodes[i].id != null) byId.set(nodes[i].id, nodes[i]);
    }
    const folderNode = byId.get(folderId);
    if (!folderNode || isTrashedNode(folderNode)) {
      return { folderId, descendantIds, groupPathById };
    }

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n || n.id === folderId || isTrashedNode(n)) continue;
      let cur = n.parent_id;
      let hops = 0;
      const segments = [];
      let underTemplates = false;
      while (cur !== null && cur !== undefined && hops < 64) {
        if (cur === folderId) {
          underTemplates = true;
          break;
        }
        const parent = byId.get(cur);
        if (!parent || isTrashedNode(parent)) break;
        segments.push((parent.title || "").trim() || "Untitled");
        cur = parent.parent_id;
        hops += 1;
      }
      if (underTemplates) {
        descendantIds.add(n.id);
        if (segments.length > 0) {
          segments.reverse();
          groupPathById.set(n.id, segments.join(" / "));
        }
      }
    }

    return { folderId, descendantIds, groupPathById };
  }

  function isExcludedFromDestinations(node, subtreeInfo) {
    if (!node || isTrashedNode(node)) return true;
    if (isLegacyTemplateNode(node)) return true;
    if (subtreeInfo.folderId !== null && node.id === subtreeInfo.folderId) return true;
    if (subtreeInfo.descendantIds.has(node.id)) return true;
    return false;
  }

  /**
   * Filters workspace nodes to valid clip destination pages, excluding trashed
   * nodes, the `templates_node_id` folder & subtree, and legacy `_page_template` pages.
   */
  function filterDestinationPages(nodes, templatesNodeId) {
    if (!Array.isArray(nodes)) return [];
    const subtreeInfo = collectTemplateSubtreeInfo(nodes, templatesNodeId);
    return nodes.filter((n) => !isExcludedFromDestinations(n, subtreeInfo));
  }

  /**
   * Collects selectable page templates from both the `templates_node_id` subtree
   * (Templates v2) and legacy `_page_template` pages.
   */
  function collectTemplates(nodes, templatesNodeId) {
    if (!Array.isArray(nodes)) return [];
    const subtreeInfo = collectTemplateSubtreeInfo(nodes, templatesNodeId);
    const seen = new Set();
    const out = [];

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n || isTrashedNode(n)) continue;
      const inSubtree = subtreeInfo.descendantIds.has(n.id);
      const legacy = isLegacyTemplateNode(n);
      if (!inSubtree && !legacy) continue;
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      const title = (n.title || "").trim() || "Untitled Template";
      const groupPath = inSubtree ? subtreeInfo.groupPathById.get(n.id) || "" : "";
      const label = groupPath ? `${groupPath} / ${title}` : title;
      out.push({
        id: n.id,
        title,
        groupPath,
        label,
        legacy: !inSubtree && legacy,
      });
    }

    out.sort((a, b) => a.label.localeCompare(b.label));
    return out;
  }

  function formatModelDisplayName(name) {
    const raw = String(name || "").trim();
    const idx = raw.lastIndexOf("/");
    if (idx <= 0 || idx === raw.length - 1) return raw;
    return `${raw.slice(0, idx)} / ${raw.slice(idx + 1)}`;
  }

  /**
   * Collects workspace-global v2 models (`scope_node_id == null`), supporting
   * namespaced names such as `work/task`.
   */
  function collectWorkspaceModels(models) {
    if (!Array.isArray(models)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      if (!m || typeof m.name !== "string") continue;
      const name = m.name.trim();
      if (!name) continue;
      if (m.scope_node_id !== undefined && m.scope_node_id !== null && m.scope_node_id !== 0) {
        continue;
      }
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({
        id: m.id ?? null,
        name,
        label: formatModelDisplayName(name),
      });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  function extractCollectionBlocks(blocks) {
    if (!Array.isArray(blocks)) return [];
    return blocks
      .filter((b) => b && b.kind === "collection")
      .map((b) => {
        const title = parseDcfField(b.config_dcf || "", "title").trim() || `Collection #${b.id}`;
        return {
          id: b.id,
          title,
          containerId: b.container_id ?? null,
        };
      });
  }

  // --- Duplicate URL Detection ---

  function normalizeUrlForMatch(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return "";
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        const proto = parsed.protocol.toLowerCase();
        const host = parsed.hostname.toLowerCase();
        const isDefaultPort =
          (proto === "http:" && parsed.port === "80") ||
          (proto === "https:" && parsed.port === "443");
        const port = parsed.port && !isDefaultPort ? `:${parsed.port}` : "";
        let pathname = parsed.pathname.replace(/\/+$/, "");
        if (!pathname) pathname = "";
        const hash = parsed.hash && parsed.hash !== "#" ? parsed.hash : "";
        return `${proto}//${host}${port}${pathname}${parsed.search}${hash}`;
      }
    } catch {
      // Fall through to simple string normalization.
    }
    return trimmed.replace(/\/+$/, "");
  }

  function getNodeUrlProp(node) {
    const props = node?.props;
    if (!props || typeof props !== "object") return "";
    if (typeof props.URL === "string" && props.URL.trim()) return props.URL.trim();
    if (typeof props.url === "string" && props.url.trim()) return props.url.trim();
    for (const [k, v] of Object.entries(props)) {
      if (k.toLowerCase() === "url" && typeof v === "string" && v.trim()) {
        return v.trim();
      }
    }
    return "";
  }

  function findDuplicateUrlNode(nodes, targetUrl, templatesNodeId) {
    const normTarget = normalizeUrlForMatch(targetUrl);
    if (!normTarget || !Array.isArray(nodes)) return null;
    const subtreeInfo = collectTemplateSubtreeInfo(nodes, templatesNodeId);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (isExcludedFromDestinations(n, subtreeInfo)) continue;
      const nodeUrl = getNodeUrlProp(n);
      if (!nodeUrl) continue;
      if (normalizeUrlForMatch(nodeUrl) === normTarget) {
        return n;
      }
    }
    return null;
  }

  // --- Tags Helpers ---

  function parseTags(raw) {
    const text = String(raw || "").trim();
    if (!text) return [];
    const tokens = text.split(/[\s,]+/);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const cleaned = tokens[i].replace(/^#+/, "").trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  function formatTagsProp(tags) {
    const list = Array.isArray(tags) ? tags : parseTags(tags);
    return list.join(", ");
  }

  function formatInlineTags(tags) {
    const list = Array.isArray(tags) ? tags : parseTags(tags);
    return list.map((t) => `#${t}`).join(" ");
  }

  function mergeTagsProps(existingTagsRaw, newTags) {
    const merged = parseTags(`${existingTagsRaw || ""} ${formatTagsProp(newTags)}`);
    return formatTagsProp(merged);
  }

  // --- Daily Notes & Append Helpers ---

  function todayIsoDate(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function findDailyNoteNode(nodes, dateIso, templatesNodeId) {
    const target = String(dateIso || "").trim();
    if (!target || !Array.isArray(nodes)) return null;
    const subtreeInfo = collectTemplateSubtreeInfo(nodes, templatesNodeId);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (isExcludedFromDestinations(n, subtreeInfo)) continue;
      if ((n.title || "").trim() === target) {
        return n;
      }
    }
    return null;
  }

  function findDailyNotesParentNode(nodes, templatesNodeId) {
    if (!Array.isArray(nodes)) return null;
    const subtreeInfo = collectTemplateSubtreeInfo(nodes, templatesNodeId);
    const matches = ["daily notes", "journal"];
    for (const name of matches) {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (isExcludedFromDestinations(n, subtreeInfo)) continue;
        if ((n.title || "").trim().toLowerCase() === name) {
          return n;
        }
      }
    }
    return null;
  }

  function buildClipMarkdown(opts) {
    const url = String(opts?.url || "").trim();
    const notes = String(opts?.notes || "").trim();
    const parts = [];
    if (url) parts.push(`Source: ${url}`);
    if (notes) parts.push(notes);
    return parts.join("\n\n");
  }

  function buildDailyClipSection(opts) {
    const title = String(opts?.title || "").trim() || "Web Clip";
    const url = String(opts?.url || "").trim();
    const notes = String(opts?.notes || "").trim();
    const tags = Array.isArray(opts?.tags) ? opts.tags : parseTags(opts?.tags || "");
    const heading = url ? `### [${title}](${url})` : `### ${title}`;
    const parts = [heading];
    if (notes) parts.push(notes);
    if (tags.length > 0) parts.push(formatInlineTags(tags));
    return parts.join("\n\n");
  }

  function appendMarkdown(existingBody, addition) {
    const base = String(existingBody || "").trimEnd();
    const extra = String(addition || "").trim();
    if (!extra) return base;
    if (!base) return extra;
    return `${base}\n\n${extra}`;
  }

  // --- Error Hints ---

  function formatApiError(status, serverMessage, hasToken) {
    const msg = String(serverMessage || "").trim();
    if (status === 401 || status === 403) {
      const hint = hasToken
        ? "Check your API token and vault permissions in Settings."
        : "Open Settings and add a tka_… API token (from Trackr Settings → API Tokens).";
      return msg ? `${msg}. ${hint}` : `Authentication required (${status}). ${hint}`;
    }
    if (status === 0 || /failed to fetch|networkerror|load failed/i.test(msg)) {
      return "Could not reach Trackr server. Make sure Trackr is running and check the Server URL in Settings.";
    }
    if (msg) return status ? `${msg} (${status})` : msg;
    return status ? `Trackr server returned ${status}` : "Request failed";
  }

  // --- Clean HTML-to-Markdown Converter (Pure JS, Zero DOM Dependency) ---

  const NAMED_ENTITIES = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ndash: "–",
    mdash: "—",
    hellip: "…",
    lsquo: "‘",
    rsquo: "’",
    ldquo: "“",
    rdquo: "”",
    copy: "©",
    reg: "®",
    trade: "™",
    middot: "·",
    bull: "•",
  };

  function decodeHtmlEntities(str) {
    if (!str || str.indexOf("&") === -1) return str || "";
    return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, body) => {
      if (body[0] === "#") {
        const code =
          body[1] === "x" || body[1] === "X"
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return full;
          }
        }
        return full;
      }
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)
        ? NAMED_ENTITIES[body]
        : full;
    });
  }

  const VOID_TAGS = new Set([
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
  ]);

  const DROP_CONTENT_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe"]);

  function parseTagAttributes(attrSrc) {
    const attrs = {};
    if (!attrSrc) return attrs;
    const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(attrSrc)) !== null) {
      const name = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? "";
      attrs[name] = decodeHtmlEntities(val);
    }
    return attrs;
  }

  function parseHtmlToTree(html) {
    const root = { type: "root", tag: "#root", attrs: {}, children: [] };
    const stack = [root];
    const src = String(html || "");
    const len = src.length;
    let pos = 0;

    function current() {
      return stack[stack.length - 1];
    }

    while (pos < len) {
      const lt = src.indexOf("<", pos);
      if (lt === -1) {
        if (pos < len) {
          current().children.push({ type: "text", value: src.slice(pos) });
        }
        break;
      }
      if (lt > pos) {
        current().children.push({ type: "text", value: src.slice(pos, lt) });
      }

      // Comment
      if (src.startsWith("<!--", lt)) {
        const end = src.indexOf("-->", lt + 4);
        pos = end === -1 ? len : end + 3;
        continue;
      }

      // Doctype / declaration / processing instruction
      if (src[lt + 1] === "!" || src[lt + 1] === "?") {
        const gt = src.indexOf(">", lt + 2);
        pos = gt === -1 ? len : gt + 1;
        continue;
      }

      // Closing tag
      if (src[lt + 1] === "/") {
        const gt = src.indexOf(">", lt + 2);
        if (gt === -1) break;
        const closeName = src.slice(lt + 2, gt).trim().toLowerCase();
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tag === closeName) {
            stack.length = i;
            break;
          }
        }
        pos = gt + 1;
        continue;
      }

      // Opening tag: scan respecting quoted attribute values
      let gt = -1;
      let quote = "";
      for (let i = lt + 1; i < len; i++) {
        const ch = src[i];
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          gt = i;
          break;
        }
      }
      if (gt === -1) {
        current().children.push({ type: "text", value: src.slice(lt) });
        break;
      }

      const inside = src.slice(lt + 1, gt);
      const tagMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*)$/.exec(inside);
      if (!tagMatch) {
        current().children.push({ type: "text", value: src.slice(lt, gt + 1) });
        pos = gt + 1;
        continue;
      }

      const tagName = tagMatch[1].toLowerCase();
      let rest = tagMatch[2] || "";
      const selfClosing = /\/\s*$/.test(rest);
      if (selfClosing) rest = rest.replace(/\/\s*$/, "");

      pos = gt + 1;

      // Skip raw-content drop tags completely
      if (DROP_CONTENT_TAGS.has(tagName)) {
        if (!selfClosing) {
          const closeRe = new RegExp(`</${tagName}\\s*>`, "i");
          const matchClose = closeRe.exec(src.slice(pos));
          pos = matchClose ? pos + matchClose.index + matchClose[0].length : len;
        }
        continue;
      }

      // Implicitly close unclosed sibling <p> or <li>
      if (tagName === "li" && current().tag === "li") {
        stack.pop();
      } else if (tagName === "p" && current().tag === "p") {
        stack.pop();
      }

      const el = {
        type: "element",
        tag: tagName,
        attrs: parseTagAttributes(rest),
        children: [],
      };
      current().children.push(el);

      if (!selfClosing && !VOID_TAGS.has(tagName)) {
        stack.push(el);
      }
    }

    return root;
  }

  function resolveLinkHref(rawHref, baseUrl) {
    const href = String(rawHref || "").trim();
    if (!href) return "";
    if (/^(javascript|vbscript|data):/i.test(href)) return "";
    if (href.startsWith("#")) return "";
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
    if (baseUrl) {
      try {
        const resolved = new URL(href, baseUrl).href;
        if (/^https?:\/\//i.test(resolved)) return resolved;
      } catch {
        return "";
      }
    }
    return href;
  }

  function extractPlainText(node) {
    if (!node) return "";
    if (node.type === "text") return decodeHtmlEntities(node.value);
    if (!node.children) return "";
    let out = "";
    for (let i = 0; i < node.children.length; i++) {
      out += extractPlainText(node.children[i]);
    }
    return out;
  }

  function detectCodeLang(preEl, codeEl) {
    const classes = `${codeEl?.attrs?.class || ""} ${preEl?.attrs?.class || ""}`;
    const m = /\b(?:language|lang)-([a-zA-Z0-9_+#.-]+)/.exec(classes);
    return m ? m[1] : "";
  }

  function formatInlineCode(text) {
    const clean = text.replace(/\r?\n/g, " ").trim();
    if (!clean) return "";
    const longestRun = (clean.match(/`+/g) || []).reduce((m, s) => Math.max(m, s.length), 0);
    const fence = "`".repeat(longestRun + 1);
    const pad = clean.startsWith("`") || clean.endsWith("`") ? " " : "";
    return `${fence}${pad}${clean}${pad}${fence}`;
  }

  function collapseInlineSpaces(s) {
    return s.replace(/[ \t\r\n\f\u00a0]+/g, " ");
  }

  function renderInline(nodes, ctx) {
    let out = "";
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === "text") {
        out += collapseInlineSpaces(decodeHtmlEntities(n.value));
        continue;
      }
      const tag = n.tag;
      if (tag === "br") {
        out += "\n";
      } else if (tag === "strong" || tag === "b") {
        const inner = renderInline(n.children, ctx).trim();
        if (inner) out += `**${inner}**`;
      } else if (tag === "em" || tag === "i") {
        const inner = renderInline(n.children, ctx).trim();
        if (inner) out += `*${inner}*`;
      } else if (tag === "del" || tag === "s") {
        const inner = renderInline(n.children, ctx).trim();
        if (inner) out += `~~${inner}~~`;
      } else if (tag === "code") {
        out += formatInlineCode(extractPlainText(n));
      } else if (tag === "a") {
        const text = renderInline(n.children, ctx).trim();
        const href = resolveLinkHref(n.attrs.href, ctx.baseUrl);
        if (text && href) {
          const safeText = text.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
          out += `[${safeText}](${href})`;
        } else if (text) {
          out += text;
        }
      } else if (tag === "img") {
        const src = resolveLinkHref(n.attrs.src, ctx.baseUrl);
        const alt = String(n.attrs.alt || "").trim();
        if (src && alt) {
          out += `![${alt.replace(/\[/g, "\\[").replace(/\]/g, "\\]")}](${src})`;
        }
      } else {
        out += renderInline(n.children, ctx);
      }
    }
    return out;
  }

  function renderList(listEl, ctx, depth) {
    const ordered = listEl.tag === "ol";
    const lines = [];
    let index = Number.parseInt(listEl.attrs.start || "1", 10);
    if (!Number.isFinite(index) || index < 1) index = 1;
    const indent = "  ".repeat(depth);

    for (let i = 0; i < listEl.children.length; i++) {
      const child = listEl.children[i];
      if (child.type !== "element" || child.tag !== "li") continue;

      const prefix = ordered ? `${index++}. ` : "- ";
      const textParts = [];
      const nestedBlocks = [];
      let inlineBuf = [];

      const flushInline = () => {
        if (inlineBuf.length === 0) return;
        const txt = renderInline(inlineBuf, ctx).trim();
        if (txt) textParts.push(txt);
        inlineBuf = [];
      };

      for (let j = 0; j < child.children.length; j++) {
        const c = child.children[j];
        if (c.type === "element" && (c.tag === "ul" || c.tag === "ol")) {
          flushInline();
          const sub = renderList(c, ctx, depth + 1);
          if (sub) nestedBlocks.push(sub);
        } else if (c.type === "element" && (c.tag === "p" || c.tag === "div")) {
          flushInline();
          const pTxt = renderInline(c.children, ctx).trim();
          if (pTxt) textParts.push(pTxt);
        } else if (c.type === "element" && c.tag === "pre") {
          flushInline();
          const codeBlock = renderPre(c);
          if (codeBlock) {
            nestedBlocks.push(
              codeBlock
                .split("\n")
                .map((l) => `${indent}  ${l}`)
                .join("\n"),
            );
          }
        } else if (c.type === "element" && c.tag === "blockquote") {
          flushInline();
          const bq = renderBlockquote(c, ctx);
          if (bq) {
            nestedBlocks.push(
              bq
                .split("\n")
                .map((l) => `${indent}  ${l}`)
                .join("\n"),
            );
          }
        } else {
          inlineBuf.push(c);
        }
      }
      flushInline();

      const itemText = textParts.join("\n" + indent + "  ").trim();
      if (itemText) {
        lines.push(`${indent}${prefix}${itemText}`);
      } else if (nestedBlocks.length > 0) {
        lines.push(`${indent}${prefix.trimEnd()}`);
      }
      for (const nb of nestedBlocks) {
        lines.push(nb);
      }
    }

    return lines.join("\n");
  }

  function renderPre(preEl) {
    const codeChild = preEl.children.find((c) => c.type === "element" && c.tag === "code");
    const lang = detectCodeLang(preEl, codeChild);
    const rawText = extractPlainText(codeChild || preEl)
      .replace(/\r\n?/g, "\n")
      .replace(/^\n+/, "")
      .replace(/\n+$/, "");
    if (!rawText.trim()) return "";
    const fence = rawText.includes("```") ? "~~~~" : "```";
    return `${fence}${lang}\n${rawText}\n${fence}`;
  }

  function renderBlockquote(bqEl, ctx) {
    const inner = renderBlocks(bqEl.children, ctx).trim();
    if (!inner) return "";
    return inner
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n");
  }

  const BLOCK_TAGS = new Set([
    "address",
    "article",
    "aside",
    "blockquote",
    "dd",
    "details",
    "div",
    "dl",
    "dt",
    "fieldset",
    "figcaption",
    "figure",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hr",
    "li",
    "main",
    "nav",
    "ol",
    "p",
    "pre",
    "section",
    "table",
    "tr",
    "ul",
  ]);

  function renderBlocks(nodes, ctx) {
    const blocks = [];
    let inlineBuf = [];

    const flushInline = () => {
      if (inlineBuf.length === 0) return;
      const text = renderInline(inlineBuf, ctx)
        .replace(/ *\n */g, "\n")
        .trim();
      if (text) blocks.push(text);
      inlineBuf = [];
    };

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === "text") {
        inlineBuf.push(n);
        continue;
      }
      const tag = n.tag;
      if (!BLOCK_TAGS.has(tag)) {
        inlineBuf.push(n);
        continue;
      }

      flushInline();

      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag[1]);
        const text = renderInline(n.children, ctx).replace(/\s+/g, " ").trim();
        if (text) blocks.push(`${"#".repeat(level)} ${text}`);
      } else if (tag === "p") {
        const text = renderInline(n.children, ctx)
          .replace(/ *\n */g, "\n")
          .trim();
        if (text) blocks.push(text);
      } else if (tag === "hr") {
        blocks.push("---");
      } else if (tag === "pre") {
        const code = renderPre(n);
        if (code) blocks.push(code);
      } else if (tag === "blockquote") {
        const bq = renderBlockquote(n, ctx);
        if (bq) blocks.push(bq);
      } else if (tag === "ul" || tag === "ol") {
        const list = renderList(n, ctx, 0);
        if (list) blocks.push(list);
      } else if (tag === "li") {
        // Standalone <li> (e.g., partial selection)
        const item = renderList({ tag: "ul", attrs: {}, children: [n] }, ctx, 0);
        if (item) blocks.push(item);
      } else if (tag === "tr") {
        const cells = n.children
          .filter((c) => c.type === "element" && (c.tag === "td" || c.tag === "th"))
          .map((c) => renderInline(c.children, ctx).replace(/\s+/g, " ").trim())
          .filter(Boolean);
        if (cells.length > 0) blocks.push(cells.join(" | "));
      } else {
        const nested = renderBlocks(n.children, ctx);
        if (nested) blocks.push(nested);
      }
    }

    flushInline();
    return blocks.join("\n\n");
  }

  /**
   * Converts HTML (article body or selection fragment) into clean Markdown:
   * preserves headings, links, bold/italic, inline code, fenced code blocks,
   * blockquotes, and lists (without duplicating `<li><p>` text).
   */
  function htmlToMarkdown(html, baseUrl, opts) {
    const maxLength = opts?.maxLength ?? 24000;
    const tree = parseHtmlToTree(html);
    const md = renderBlocks(tree.children, { baseUrl: baseUrl || "" })
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (maxLength > 0 && md.length > maxLength) {
      return `${md.slice(0, maxLength).trimEnd()}\n\n…`;
    }
    return md;
  }

  return {
    DEFAULT_SERVER,
    normalizeBaseUrl,
    stripVaultPath,
    resolveVaultApiPrefix,
    buildApiUrl,
    buildWorkspaceBootstrapUrl,
    buildNodeDeepLink,
    detectServerMode,
    probeTrackrServer,
    parseFlatDcf,
    parseDcfField,
    extractTemplatesNodeId,
    isTrashedNode,
    isLegacyTemplateNode,
    collectTemplateSubtreeInfo,
    filterDestinationPages,
    collectTemplates,
    formatModelDisplayName,
    collectWorkspaceModels,
    extractCollectionBlocks,
    normalizeUrlForMatch,
    getNodeUrlProp,
    findDuplicateUrlNode,
    parseTags,
    formatTagsProp,
    formatInlineTags,
    mergeTagsProps,
    todayIsoDate,
    findDailyNoteNode,
    findDailyNotesParentNode,
    buildClipMarkdown,
    buildDailyClipSection,
    appendMarkdown,
    formatApiError,
    decodeHtmlEntities,
    htmlToMarkdown,
  };
});
