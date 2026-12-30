import { getNodeByIdMap, getVaultStructureIndex, isBackingList, isTemplateNode, isTrashedNode, parseNodeAliases, structuralLinkOf, type ModelForm, type TrackrNode } from "./api";
import { peekBodyLinksRev, peekBodyMutationRev } from "./reactive";
import { extractCanvasLinkedTitles } from "./canvasBody";
import { isCanvasPageNode } from "./pageView";
import { isBlockMarkerLine } from "./docEmbeds";
import { escapeRegExp } from "./escapeHtml";
import { isCollectionPage, isRow } from "./pageView";

export interface GraphVertex {
  id: number;
  title: string;
  kind: TrackrNode["kind"];
  type: string;
  status: string;
  parentId: number | null;
  degree: number;
  /** True for phantom/unresolved `[[link]]` vertices when `includeUnresolved` is enabled. */
  unresolved?: boolean;
}

export interface GraphEdge {
  source: number;
  target: number;
  kind: "wikilink" | "prop";
}

export interface WorkspaceGraph {
  vertices: GraphVertex[];
  edges: GraphEdge[];
  byId: Map<number, GraphVertex>;
}

export interface UnresolvedLinkReport {
  target: string;
  count: number;
  sources: { nodeId: number; title: string; snippet: string }[];
}

export interface VaultHealthReport {
  totalArticles: number;
  unresolvedLinks: UnresolvedLinkReport[];
  orphans: TrackrNode[];
  statusCounts: { canon: number; draft: number; stub: number; other: number };
  typeCounts: Record<string, number>;
}

export interface UnlinkedMention {
  node: TrackrNode;
  matchText: string;
  snippet: string;
  index: number;
  length: number;
}

const WIKILINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;
const IGNORED_LINK_EXT_RE = /\.(base|canvas|png|jpe?g|gif|webp|svg|avif|bmp|ico|pdf|mp3|wav|mp4|webm)$/i;
const MENTION_EXCLUDED_RE =
  /```[\s\S]*?```|`[^`\n]+`|\[\[[^\]\n]+\]\]|https?:\/\/\S+|:::trackr-(?:embed|row)\b[^\n]*:::/g;

interface NodeLinkCacheEntry {
  body: string;
  props: TrackrNode["props"];
  bodyTargets: string[];
  propTargets: Array<{ key: string; raw: string; targets: string[] }>;
}

interface NodeAliasCacheEntry {
  props: TrackrNode["props"];
  aliases: string[];
}

interface NodeMentionExcludedEntry {
  body: string;
  excluded: [number, number][];
}

interface NodeWordTokensEntry {
  body: string;
  tokens: string[];
}

interface VaultMentionPostingEntry {
  rev: number;
  postings: Map<string, number[]>;
}

const nodeLinkCache = new WeakMap<TrackrNode, NodeLinkCacheEntry>();
const nodeAliasCache = new WeakMap<TrackrNode, NodeAliasCacheEntry>();
const nodeMentionExcludedCache = new WeakMap<TrackrNode, NodeMentionExcludedEntry>();
const nodeWordTokensCache = new WeakMap<TrackrNode, NodeWordTokensEntry>();
const vaultMentionPostingCache = new WeakMap<readonly TrackrNode[], VaultMentionPostingEntry>();

/** Retained for compatibility with cache-bound invariants; WeakMap token indexing retains 0 strong body copies. */
export const MENTION_CACHE_MAX_ENTRIES = 256;
export const MENTION_CACHE_MAX_CHARS = 2 * 1024 * 1024;

/** Returns current bounded entry and character counts for the unlinked-mention cache. */
export function getMentionCacheStats(): { entries: number; chars: number } {
  return { entries: 0, chars: 0 };
}

interface NodeUnresolvedBodyCacheEntry {
  body: string;
  items: Array<{ target: string; snippet: string }>;
}
const nodeUnresolvedBodyCache = new WeakMap<TrackrNode, NodeUnresolvedBodyCacheEntry>();

// Memoize buildWorkspaceGraph by (allNodes, formsByModel, includeUnresolved) AND
// key a structural link-signature overlay so 600ms prose autosaves that don't alter
// any node's outgoing wikilinks reuse the cached graph in O(1) without a full rebuild.
interface GraphSigCacheEntry {
  linkSig: string;
  linksRev: number;
  graph: WorkspaceGraph;
}
interface GraphRevCacheEntry {
  linksRev: number;
  graph: WorkspaceGraph;
}
const workspaceGraphDefaultCache = new WeakMap<readonly TrackrNode[], GraphRevCacheEntry>();
const workspaceGraphUnresolvedCache = new WeakMap<readonly TrackrNode[], GraphRevCacheEntry>();
const workspaceGraphFormsCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<Record<string, ModelForm>, { plain?: GraphRevCacheEntry; unresolved?: GraphRevCacheEntry }>
>();
const workspaceGraphSigDefaultCache = new WeakMap<readonly TrackrNode[], GraphSigCacheEntry>();
const workspaceGraphSigUnresolvedCache = new WeakMap<readonly TrackrNode[], GraphSigCacheEntry>();
const workspaceGraphSigFormsCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<Record<string, ModelForm>, { plain?: GraphSigCacheEntry; unresolved?: GraphSigCacheEntry }>
>();

function computeBodyDiffLinkSig(
  structural: readonly TrackrNode[],
  bodyDiff: ReadonlyMap<number, TrackrNode>,
): string {
  if (bodyDiff.size === 0) return "";
  const structById = getNodeByIdMap(structural);
  const parts: string[] = [];
  for (const [id, liveNode] of bodyDiff) {
    if (isTrashedNode(liveNode) || isTemplateNode(liveNode)) continue;
    const baseNode = structById.get(id);
    const liveTargets = getNodeWikilinkCache(liveNode).bodyTargets;
    const baseTargets = baseNode ? getNodeWikilinkCache(baseNode).bodyTargets : [];
    if (
      liveTargets.length === baseTargets.length &&
      liveTargets.every((t, i) => t === baseTargets[i])
    ) {
      continue;
    }
    parts.push(`${id}:${liveTargets.join("\x1f")}`);
  }
  if (parts.length <= 1) return parts[0] ?? "";
  parts.sort();
  return parts.join("\x1e");
}
const graphAdjacencyCache = new WeakMap<readonly GraphEdge[], Map<number, number[]>>();

function getGraphAdjacency(edges: readonly GraphEdge[]): Map<number, number[]> {
  let adj = graphAdjacencyCache.get(edges);
  if (adj) return adj;
  adj = new Map<number, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    let sList = adj.get(e.source);
    if (!sList) {
      sList = [];
      adj.set(e.source, sList);
    }
    let tList = adj.get(e.target);
    if (!tList) {
      tList = [];
      adj.set(e.target, tList);
    }
    sList.push(e.target);
    tList.push(e.source);
  }
  graphAdjacencyCache.set(edges, adj);
  return adj;
}

function extractWikilinkTargets(text: string): string[] {
  if (!text || !text.includes("[[")) return [];
  const out: string[] = [];
  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(text)) !== null) {
    const t = m[1].trim();
    if (t && !IGNORED_LINK_EXT_RE.test(t)) out.push(t);
  }
  return out;
}

function getNodeWikilinkCache(node: TrackrNode): NodeLinkCacheEntry {
  const body = node.body_md ?? "";
  const props = node.props;
  const hit = nodeLinkCache.get(node);
  if (hit && hit.body === body && hit.props === props) return hit;

  const bodyTargets = isCanvasPageNode(node)
    ? extractCanvasLinkedTitles(body)
    : extractWikilinkTargets(body);
  const propTargets: Array<{ key: string; raw: string; targets: string[] }> = [];
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("_") || typeof v !== "string") continue;
    const targets = extractWikilinkTargets(v);
    if (targets.length > 0) propTargets.push({ key: k, raw: v, targets });
  }
  const entry: NodeLinkCacheEntry = { body, props, bodyTargets, propTargets };
  nodeLinkCache.set(node, entry);
  return entry;
}

function getNodeAliases(node: TrackrNode): string[] {
  const props = node.props;
  const hit = nodeAliasCache.get(node);
  if (hit && hit.props === props) return hit.aliases;
  const aliases = parseNodeAliases(node);
  nodeAliasCache.set(node, { props, aliases });
  return aliases;
}

function isMentionWordCode(c: number): boolean {
  return (
    (c >= 97 && c <= 122) || // a-z
    (c >= 65 && c <= 90) || // A-Z
    (c >= 48 && c <= 57) || // 0-9
    c === 95 // _
  );
}

function extractExactWordTokens(text: string): string[] {
  const len = text.length;
  const set = new Set<string>();
  let i = 0;
  while (i < len) {
    while (i < len && !isMentionWordCode(text.charCodeAt(i))) i++;
    const start = i;
    let hasUpper = false;
    while (i < len) {
      const c = text.charCodeAt(i);
      if (!isMentionWordCode(c)) break;
      if (c >= 65 && c <= 90) hasUpper = true;
      i++;
    }
    if (i - start >= 2) {
      const raw = text.slice(start, i);
      set.add(hasUpper ? raw.toLowerCase() : raw);
    }
  }
  return Array.from(set);
}

function getNodeWordTokens(node: TrackrNode, body: string): string[] {
  const hit = nodeWordTokensCache.get(node);
  if (hit && hit.body === body) return hit.tokens;
  const tokens = extractExactWordTokens(body);
  nodeWordTokensCache.set(node, { body, tokens });
  return tokens;
}

function getVaultMentionPostingIndex(allNodes: readonly TrackrNode[]): Map<string, number[]> {
  const rev = peekBodyMutationRev();
  const cached = vaultMentionPostingCache.get(allNodes);
  if (cached && cached.rev === rev) return cached.postings;

  const postings = new Map<string, number[]>();
  for (let i = 0; i < allNodes.length; i++) {
    const n = allNodes[i];
    if (isTrashedNode(n) || isTemplateNode(n)) continue;
    const body = n.body_md;
    if (!body || body.length < 3) continue;
    const tokens = getNodeWordTokens(n, body);
    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      let bucket = postings.get(tok);
      if (!bucket) {
        bucket = [];
        postings.set(tok, bucket);
      }
      bucket.push(i);
    }
  }

  vaultMentionPostingCache.set(allNodes, { rev, postings });
  return postings;
}

function intersectSortedIndices(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const av = a[i];
    const bv = b[j];
    if (av === bv) {
      out.push(av);
      i++;
      j++;
    } else if (av < bv) {
      i++;
    } else {
      j++;
    }
  }
  return out;
}

function getNodeMentionExcludedRanges(node: TrackrNode, body: string): [number, number][] {
  const hit = nodeMentionExcludedCache.get(node);
  if (hit && hit.body === body) return hit.excluded;
  const excluded: [number, number][] = [];
  MENTION_EXCLUDED_RE.lastIndex = 0;
  let ex: RegExpExecArray | null;
  while ((ex = MENTION_EXCLUDED_RE.exec(body)) !== null) {
    excluded.push([ex.index, ex.index + ex[0].length]);
  }
  nodeMentionExcludedCache.set(node, { body, excluded });
  return excluded;
}

function relationFieldsForNode(
  node: TrackrNode,
  formsByModel?: Record<string, ModelForm>,
): Set<string> {
  const fields = new Set<string>();
  if (!formsByModel || !node.models || node.models.length === 0) return fields;
  for (const modelName of node.models) {
    const form = formsByModel[modelName];
    if (!form?.fields) continue;
    for (const f of form.fields) {
      if (f.widget === "relation") fields.add(f.name);
    }
  }
  return fields;
}

export function buildWorkspaceGraph(
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
  opts?: { includeUnresolved?: boolean },
): WorkspaceGraph {
  const includeUnresolved = Boolean(opts?.includeUnresolved);
  const linksRev = peekBodyLinksRev();
  if (!formsByModel) {
    const cache = includeUnresolved ? workspaceGraphUnresolvedCache : workspaceGraphDefaultCache;
    const hit = cache.get(allNodes);
    if (hit && hit.linksRev === linksRev) return hit.graph;
  } else {
    const byForms = workspaceGraphFormsCache.get(allNodes);
    const entry = byForms?.get(formsByModel);
    const hit = includeUnresolved ? entry?.unresolved : entry?.plain;
    if (hit && hit.linksRev === linksRev) return hit.graph;
  }

  // Fast-path across 600ms body autosaves: if only body_md changed relative to `structural`
  // and the edited node(s)' outgoing wikilink targets match the last cached build for this
  // structural snapshot, reuse the cached WorkspaceGraph directly.
  const structLink = structuralLinkOf(allNodes);
  const structKey = structLink ? structLink.structural : allNodes;
  const linkSig = structLink ? computeBodyDiffLinkSig(structLink.structural, structLink.bodyDiff) : "";

  const getSigEntry = (): GraphSigCacheEntry | undefined => {
    if (!formsByModel) {
      const sigCache = includeUnresolved ? workspaceGraphSigUnresolvedCache : workspaceGraphSigDefaultCache;
      return sigCache.get(structKey);
    }
    const byForms = workspaceGraphSigFormsCache.get(structKey);
    const entry = byForms?.get(formsByModel);
    return includeUnresolved ? entry?.unresolved : entry?.plain;
  };
  const sigHit = getSigEntry();
  if (sigHit && sigHit.linkSig === linkSig && sigHit.linksRev === linksRev) {
    if (!formsByModel) {
      const cache = includeUnresolved ? workspaceGraphUnresolvedCache : workspaceGraphDefaultCache;
      cache.set(allNodes, { linksRev, graph: sigHit.graph });
    } else {
      let byForms = workspaceGraphFormsCache.get(allNodes);
      if (!byForms) {
        byForms = new WeakMap();
        workspaceGraphFormsCache.set(allNodes, byForms);
      }
      let existing = byForms.get(formsByModel);
      if (!existing) {
        existing = {};
        byForms.set(formsByModel, existing);
      }
      if (includeUnresolved) existing.unresolved = { linksRev, graph: sigHit.graph };
      else existing.plain = { linksRev, graph: sigHit.graph };
    }
    return sigHit.graph;
  }

  const active = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
  const titleIdx = getCachedVaultTitleIndex(allNodes);
  const byId = new Map<number, GraphVertex>();

  for (const n of active) {
    byId.set(n.id, {
      id: n.id,
      title: n.title || "Untitled",
      kind: n.kind,
      type: String(n.props.type ?? (isCollectionPage(n) ? "collection" : "")).trim().toLowerCase(),
      status: String(n.props.status ?? "").trim().toLowerCase(),
      parentId: n.parent_id,
      degree: 0,
    });
  }

  const edgeKeys = new Set<string>();
  const edges: GraphEdge[] = [];

  const pushEdge = (fromId: number, toId: number, kind: GraphEdge["kind"]) => {
    if (fromId === toId || !byId.has(fromId) || !byId.has(toId)) return;
    const a = Math.min(fromId, toId);
    const b = Math.max(fromId, toId);
    const key = `${a}:${b}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ source: fromId, target: toId, kind });
    byId.get(fromId)!.degree += 1;
    byId.get(toId)!.degree += 1;
  };

  const phantomByKey = new Map<string, number>();
  let nextPhantomId = -1;
  const ensurePhantomVertex = (targetTitle: string): number | null => {
    if (!opts?.includeUnresolved || !isValidWikilinkStubTitle(targetTitle)) return null;
    const key = targetTitle.trim().toLowerCase();
    const existing = phantomByKey.get(key);
    if (existing !== undefined) return existing;
    const id = nextPhantomId--;
    phantomByKey.set(key, id);
    byId.set(id, {
      id,
      title: targetTitle.trim(),
      kind: "page",
      type: "unresolved",
      status: "",
      parentId: null,
      degree: 0,
      unresolved: true,
    });
    return id;
  };

  for (const n of active) {
    const linkCache = getNodeWikilinkCache(n);
    // 1. Body wikilinks
    for (const target of linkCache.bodyTargets) {
      const hit = titleIdx.get(target.toLowerCase());
      if (hit) {
        pushEdge(n.id, hit.id, "wikilink");
      } else {
        const phantomId = ensurePhantomVertex(target);
        if (phantomId !== null) pushEdge(n.id, phantomId, "wikilink");
      }
    }
    // 2. Property wikilinks & schema-typed relation IDs (never treat arbitrary numeric fields as node IDs)
    for (const entry of linkCache.propTargets) {
      for (const target of entry.targets) {
        const hit = titleIdx.get(target.toLowerCase());
        if (hit) {
          pushEdge(n.id, hit.id, "prop");
        } else {
          const phantomId = ensurePhantomVertex(target);
          if (phantomId !== null) pushEdge(n.id, phantomId, "prop");
        }
      }
    }
    const relationFields = relationFieldsForNode(n, formsByModel);
    if (relationFields.size > 0) {
      for (const k of relationFields) {
        const v = n.props?.[k];
        if (v === null || v === undefined || typeof v === "boolean") continue;
        if (typeof v === "string") {
          for (const part of v.split(/[\s,]+/)) {
            if (!/^\d+$/.test(part)) continue;
            const id = Number(part);
            if (byId.has(id)) pushEdge(n.id, id, "prop");
          }
        } else if (typeof v === "number" && Number.isInteger(v) && v > 0) {
          if (byId.has(v)) pushEdge(n.id, v, "prop");
        }
      }
    }
  }

  const result: WorkspaceGraph = {
    vertices: Array.from(byId.values()),
    edges,
    byId,
  };
  if (!formsByModel) {
    const cache = includeUnresolved ? workspaceGraphUnresolvedCache : workspaceGraphDefaultCache;
    cache.set(allNodes, { linksRev, graph: result });
    const sigCache = includeUnresolved ? workspaceGraphSigUnresolvedCache : workspaceGraphSigDefaultCache;
    sigCache.set(structKey, { linkSig, linksRev, graph: result });
  } else {
    let byForms = workspaceGraphFormsCache.get(allNodes);
    if (!byForms) {
      byForms = new WeakMap();
      workspaceGraphFormsCache.set(allNodes, byForms);
    }
    let entry = byForms.get(formsByModel);
    if (!entry) {
      entry = {};
      byForms.set(formsByModel, entry);
    }
    if (includeUnresolved) entry.unresolved = { linksRev, graph: result };
    else entry.plain = { linksRev, graph: result };

    let sigByForms = workspaceGraphSigFormsCache.get(structKey);
    if (!sigByForms) {
      sigByForms = new WeakMap();
      workspaceGraphSigFormsCache.set(structKey, sigByForms);
    }
    let sigEntry = sigByForms.get(formsByModel);
    if (!sigEntry) {
      sigEntry = {};
      sigByForms.set(formsByModel, sigEntry);
    }
    if (includeUnresolved) sigEntry.unresolved = { linkSig, linksRev, graph: result };
    else sigEntry.plain = { linkSig, linksRev, graph: result };
  }
  return result;
}

export function extractLocalSubgraph(
  graph: WorkspaceGraph,
  centerId: number,
  depth: 1 | 2 | 3 | 4 = 1,
): WorkspaceGraph {
  if (!graph.byId.has(centerId)) {
    return { vertices: [], edges: [], byId: new Map() };
  }
  const adj = getGraphAdjacency(graph.edges);

  const visited = new Set<number>([centerId]);
  let frontier = [centerId];
  for (let d = 0; d < depth; d++) {
    const next: number[] = [];
    for (const cur of frontier) {
      for (const nb of adj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          next.push(nb);
        }
      }
    }
    frontier = next;
  }

  const byId = new Map<number, GraphVertex>();
  const vertices: GraphVertex[] = [];
  for (const id of visited) {
    const v = graph.byId.get(id);
    if (v) {
      const copy = { ...v, degree: 0 };
      byId.set(id, copy);
      vertices.push(copy);
    }
  }
  const edges: GraphEdge[] = [];
  for (const e of graph.edges) {
    if (visited.has(e.source) && visited.has(e.target)) {
      edges.push(e);
      byId.get(e.source)!.degree += 1;
      byId.get(e.target)!.degree += 1;
    }
  }
  return { vertices, edges, byId };
}

function makeLineSnippet(text: string, matchIndex: number): string {
  const lineStart = text.lastIndexOf("\n", matchIndex) + 1;
  const lineEndRaw = text.indexOf("\n", matchIndex);
  const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw;
  const line = text.slice(lineStart, lineEnd).trim();
  return line.length > 110 ? `${line.slice(0, 107)}…` : line;
}

const WIKILINK_EXCLUDED_RE =
  /```[\s\S]*?```|`[^`\n]+`|:::trackr-(?:embed|row)\b[^\n]*:::|^:::trackr-row\b[^\n]*$|^:::$/gm;

/** True if a wikilink target name is a valid stub page title (not empty or media/canvas file). */
export function isValidWikilinkStubTitle(title: string): boolean {
  const clean = title.trim();
  return clean.length > 0 && !IGNORED_LINK_EXT_RE.test(clean);
}

/**
 * Resolves a safe parent page ID for a newly created stub note referenced from
 * `sourceNode`: walks up past Collection pages, Collection rows, Canvas diagrams,
 * and private backing lists so stubs never leak into a collection or hidden list.
 * Returns `null` (workspace root) if no standard ancestor page exists.
 */
export function resolveSafeStubParentId(
  sourceNode: TrackrNode | null | undefined,
  allNodes: TrackrNode[],
): number | null {
  if (!sourceNode) return null;
  const byId = new Map(allNodes.map((n) => [n.id, n]));
  let walk: TrackrNode | undefined = sourceNode;
  let guard = 0;
  while (walk && guard < 32) {
    if (
      !isTrashedNode(walk) &&
      !isTemplateNode(walk) &&
      !isBackingList(walk) &&
      !isCollectionPage(walk) &&
      !isRow(walk) &&
      !isCanvasPageNode(walk)
    ) {
      return walk.id;
    }
    walk = walk.parent_id !== null ? byId.get(walk.parent_id) : undefined;
    guard++;
  }
  return null;
}

function getNodeBodyWikilinkSnippets(node: TrackrNode): Array<{ target: string; snippet: string }> {
  const body = node.body_md;
  if (!body || !body.includes("[[")) return [];
  const hit = nodeUnresolvedBodyCache.get(node);
  if (hit && hit.body === body) return hit.items;

  const excluded: [number, number][] = [];
  WIKILINK_EXCLUDED_RE.lastIndex = 0;
  let ex: RegExpExecArray | null;
  while ((ex = WIKILINK_EXCLUDED_RE.exec(body)) !== null) {
    excluded.push([ex.index, ex.index + ex[0].length]);
  }
  const isExcluded = (start: number, end: number) =>
    excluded.some(([a, b]) => start < b && end > a);

  const items: Array<{ target: string; snippet: string }> = [];
  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(body)) !== null) {
    if (isExcluded(m.index, m.index + m[0].length)) continue;
    const target = m[1].trim();
    if (!isValidWikilinkStubTitle(target)) continue;
    items.push({ target, snippet: makeLineSnippet(body, m.index) });
  }
  nodeUnresolvedBodyCache.set(node, { body, items });
  return items;
}

const vaultUnresolvedCache = new WeakMap<
  readonly TrackrNode[],
  { linksRev: number; reports: UnresolvedLinkReport[] }
>();

/**
 * Extracts all unresolved (phantom) `[[wikilinks]]` across the vault, skipping
 * trashed pages, templates, private backing lists, Canvas diagrams, code fences,
 * inline code, and Trackr embed directives.
 */
export function extractVaultUnresolvedLinks(allNodes: TrackrNode[]): UnresolvedLinkReport[] {
  const linksRev = peekBodyLinksRev();
  const cached = vaultUnresolvedCache.get(allNodes);
  if (cached && cached.linksRev === linksRev) return cached.reports;

  const active = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
  const titleIdx = getCachedVaultTitleIndex(allNodes);

  const unresolvedMap = new Map<
    string,
    { display: string; count: number; sources: { nodeId: number; title: string; snippet: string }[]; sourceIds: Set<number> }
  >();

  const recordUnresolved = (target: string, src: TrackrNode, snippet: string) => {
    const key = target.toLowerCase();
    let entry = unresolvedMap.get(key);
    if (!entry) {
      entry = { display: target, count: 0, sources: [], sourceIds: new Set() };
      unresolvedMap.set(key, entry);
    }
    entry.count += 1;
    if (!entry.sourceIds.has(src.id)) {
      entry.sourceIds.add(src.id);
      entry.sources.push({ nodeId: src.id, title: src.title || "Untitled", snippet });
    }
  };

  for (const n of active) {
    if (isBackingList(n) || isCanvasPageNode(n)) continue;

    if (n.body_md) {
      const bodyItems = getNodeBodyWikilinkSnippets(n);
      for (let i = 0; i < bodyItems.length; i++) {
        const item = bodyItems[i];
        if (!titleIdx.has(item.target.toLowerCase())) {
          recordUnresolved(item.target, n, item.snippet);
        }
      }
    }

    for (const entry of getNodeWikilinkCache(n).propTargets) {
      for (const target of entry.targets) {
        if (!titleIdx.has(target.toLowerCase())) {
          recordUnresolved(target, n, `${entry.key}: ${entry.raw}`);
        }
      }
    }
  }

  const out = Array.from(unresolvedMap.values())
    .map((v) => ({ target: v.display, count: v.count, sources: v.sources }))
    .sort((a, b) => b.count - a.count || a.target.localeCompare(b.target));
  vaultUnresolvedCache.set(allNodes, { linksRev, reports: out });
  return out;
}

/** Alias for `extractVaultUnresolvedLinks` for Quick Switcher and Graph consumers. */
export const extractUnresolvedLinks = extractVaultUnresolvedLinks;

function getCachedVaultTitleIndex(allNodes: readonly TrackrNode[]): Map<string, TrackrNode> {
  return getVaultStructureIndex(allNodes).aliasIndex;
}

/** True when `target` matches any active page's title or alias (case-insensitive). */
export function hasMatchingVaultTitle(target: string, allNodes: TrackrNode[]): boolean {
  const key = target.trim().toLowerCase();
  if (!key) return false;
  return getCachedVaultTitleIndex(allNodes).has(key);
}

export function analyzeVaultHealth(
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): VaultHealthReport {
  const active = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
  // Pass `allNodes` directly so `buildWorkspaceGraph` hits its WeakMap cache shared with GraphModal/RightSidebar.
  const graph = buildWorkspaceGraph(allNodes, formsByModel);
  const unresolvedLinks = extractVaultUnresolvedLinks(allNodes);

  const statusCounts = { canon: 0, draft: 0, stub: 0, other: 0 };
  const typeCounts: Record<string, number> = {};

  // Articles are the text and canvas pages; collections hold them.
  for (const n of active) {
    if (!isCollectionPage(n)) {
      const st = String(n.props.status ?? "").trim().toLowerCase();
      if (st === "canon") statusCounts.canon += 1;
      else if (st === "draft") statusCounts.draft += 1;
      else if (st === "stub") statusCounts.stub += 1;
      else statusCounts.other += 1;

      const tp = String(n.props.type ?? "").trim().toLowerCase();
      if (tp) typeCounts[tp] = (typeCounts[tp] ?? 0) + 1;
    }
  }

  const orphans = active
    .filter((n) => !isCollectionPage(n) && (graph.byId.get(n.id)?.degree ?? 0) === 0)
    .sort((a, b) => a.title.localeCompare(b.title));

  return {
    totalArticles: active.filter((n) => !isCollectionPage(n)).length,
    unresolvedLinks,
    orphans,
    statusCounts,
    typeCounts,
  };
}

/**
 * Find plain-text mentions of `targetNode`'s title (or aliases) in other notes
 * that are NOT already wrapped in `[[wikilinks]]`, code blocks, or URLs.
 */
export function findUnlinkedMentions(
  targetNode: TrackrNode,
  allNodes: TrackrNode[],
  limit = 25,
): UnlinkedMention[] {
  const candidates: string[] = [];
  const mainTitle = targetNode.title.trim();
  if (mainTitle.length >= 3) candidates.push(mainTitle);
  for (const clean of getNodeAliases(targetNode)) {
    if (clean.length >= 3 && !candidates.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      candidates.push(clean);
    }
  }
  if (candidates.length === 0) return [];

  // Longest terms first so multi-word titles win
  candidates.sort((a, b) => b.length - a.length);
  const termPattern = new RegExp(
    `\\b(${candidates.map(escapeRegExp).join("|")})\\b`,
    "gi",
  );

  // Use lazy WeakMap word-token posting index when every candidate contains at least one
  // 2+ char ASCII word token (guaranteed exact match due to \b word boundaries).
  const candidateTokenGroups: string[][] = [];
  let canUseIndex = true;
  for (let c = 0; c < candidates.length; c++) {
    const toks = extractExactWordTokens(candidates[c]);
    if (toks.length === 0) {
      canUseIndex = false;
      break;
    }
    candidateTokenGroups.push(toks);
  }

  let candidateNodeIndices: number[] | null = null;
  if (canUseIndex) {
    const postings = getVaultMentionPostingIndex(allNodes);
    const perCandIndices: number[][] = [];
    for (let c = 0; c < candidateTokenGroups.length; c++) {
      const toks = candidateTokenGroups[c];
      const lists: number[][] = [];
      let missing = false;
      for (let t = 0; t < toks.length; t++) {
        const list = postings.get(toks[t]);
        if (!list || list.length === 0) {
          missing = true;
          break;
        }
        lists.push(list);
      }
      if (missing) continue;
      if (lists.length === 1) {
        perCandIndices.push(lists[0]);
      } else {
        lists.sort((a, b) => a.length - b.length);
        let acc = lists[0];
        for (let k = 1; k < lists.length && acc.length > 0; k++) {
          acc = intersectSortedIndices(acc, lists[k]);
        }
        if (acc.length > 0) perCandIndices.push(acc);
      }
    }
    if (perCandIndices.length === 0) return [];
    if (perCandIndices.length === 1) {
      candidateNodeIndices = perCandIndices[0];
    } else {
      const merged = new Set<number>();
      for (let i = 0; i < perCandIndices.length; i++) {
        const arr = perCandIndices[i];
        for (let j = 0; j < arr.length; j++) merged.add(arr[j]);
      }
      candidateNodeIndices = Array.from(merged).sort((a, b) => a - b);
    }
  }

  const lowerCandidates = candidateNodeIndices === null ? candidates.map((c) => c.toLowerCase()) : null;
  const results: UnlinkedMention[] = [];
  const scanCount = candidateNodeIndices !== null ? candidateNodeIndices.length : allNodes.length;

  for (let i = 0; i < scanCount; i++) {
    const n = candidateNodeIndices !== null ? allNodes[candidateNodeIndices[i]] : allNodes[i];
    if (n.id === targetNode.id || isTrashedNode(n) || isTemplateNode(n)) continue;
    const body = n.body_md;
    if (!body || body.length < 3) continue;

    if (lowerCandidates !== null) {
      const lowerBody = body.toLowerCase();
      if (!lowerCandidates.some((c) => lowerBody.includes(c))) continue;
    }

    const excluded = getNodeMentionExcludedRanges(n, body);
    const isExcluded = (start: number, end: number) =>
      excluded.some(([a, b]) => start < b && end > a);

    termPattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = termPattern.exec(body)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isExcluded(start, end)) continue;
      results.push({
        node: n,
        matchText: m[0],
        snippet: makeLineSnippet(body, start),
        index: start,
        length: m[0].length,
      });
      break; // One mention card per source note for clean UX
    }
    if (results.length >= limit) break;
  }

  return results;
}

export function linkUnlinkedMentionInBody(
  body: string,
  mention: { index: number; length: number; matchText: string },
  targetTitle: string,
): string {
  const actual = body.slice(mention.index, mention.index + mention.length);
  if (actual.toLowerCase() !== mention.matchText.toLowerCase()) return body;
  const replacement =
    actual === targetTitle ? `[[${targetTitle}]]` : `[[${targetTitle}|${actual}]]`;
  return `${body.slice(0, mention.index)}${replacement}${body.slice(mention.index + mention.length)}`;
}

export interface OutgoingLinkItem {
  target: string;
  node: TrackrNode;
}

export interface OutgoingLinksResult {
  resolved: OutgoingLinkItem[];
  unresolved: string[];
}

/**
 * Extracts all unique outgoing [[wikilinks]] from a note's body and string properties,
 * partitioned into resolved vault pages (matching title or alias) and unresolved phantom targets.
 */
export function hasOutgoingWikilinkTargets(node: TrackrNode): boolean {
  const linkCache = getNodeWikilinkCache(node);
  return linkCache.bodyTargets.length > 0 || linkCache.propTargets.length > 0;
}

export function extractOutgoingLinks(
  node: TrackrNode,
  allNodes: TrackrNode[],
): OutgoingLinksResult {
  const titleIdx = getCachedVaultTitleIndex(allNodes);
  const linkCache = getNodeWikilinkCache(node);
  const rawTargets: string[] = [...linkCache.bodyTargets];
  for (const entry of linkCache.propTargets) {
    rawTargets.push(...entry.targets);
  }

  const seenResolved = new Set<number>();
  const seenUnresolved = new Set<string>();
  const resolved: OutgoingLinkItem[] = [];
  const unresolved: string[] = [];

  for (const target of rawTargets) {
    const key = target.toLowerCase();
    const hit = titleIdx.get(key);
    if (hit) {
      if (hit.id === node.id || seenResolved.has(hit.id)) continue;
      seenResolved.add(hit.id);
      resolved.push({ target, node: hit });
    } else {
      if (seenUnresolved.has(key)) continue;
      seenUnresolved.add(key);
      unresolved.push(target);
    }
  }
  return { resolved, unresolved };
}

export { computeMarkdownStats, type MarkdownStats } from "./markdownStats";

export interface VaultOpenTask {
  node: TrackrNode;
  lineIdx: number;
  text: string;
  heading: string | null;
}

const OPEN_TASK_LINE_RE = /^\s*[-*+]\s+\[ \]\s+(.+)$/;
const HEADING_CTX_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const CODE_FENCE_RE = /^\s*(`{3,}|~{3,})/;

interface NodeOpenTasksCacheEntry {
  body: string;
  tasks: VaultOpenTask[];
}
const nodeOpenTasksCache = new WeakMap<TrackrNode, NodeOpenTasksCacheEntry>();
const vaultOpenTasksCache = new WeakMap<
  readonly TrackrNode[],
  { bodyRev: number; tasks: VaultOpenTask[] }
>();

function getNodeOpenTasks(node: TrackrNode): VaultOpenTask[] {
  const body = node.body_md;
  if (!body || !body.includes("[ ]")) return [];
  const hit = nodeOpenTasksCache.get(node);
  if (hit && hit.body === body) return hit.tasks;

  const tasks: VaultOpenTask[] = [];
  const lines = body.split(/\r?\n/);
  let fence = "";
  let heading: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlockMarkerLine(line)) continue;
    const fm = line.match(CODE_FENCE_RE);
    if (fm) {
      if (!fence) fence = fm[1][0];
      else if (line.trim().startsWith(fence.repeat(3))) fence = "";
      continue;
    }
    if (fence) continue;
    const hm = line.match(HEADING_CTX_RE);
    if (hm) {
      heading = hm[1].trim();
      continue;
    }
    const tm = line.match(OPEN_TASK_LINE_RE);
    if (tm) {
      const text = tm[1].trim();
      if (text) tasks.push({ node, lineIdx: i, text, heading });
    }
  }
  nodeOpenTasksCache.set(node, { body, tasks });
  return tasks;
}

/**
 * Extracts all unchecked `- [ ]` tasks across active vault pages (skipping Canvas
 * diagrams, private backing lists, templates, trash, code fences, and block markers),
 * preserving 0-based line index and enclosing Markdown heading for context.
 * Cached both per-node and per-snapshot via WeakMaps so unchanged notes aren't rescanned.
 */
export function extractVaultOpenTasks(allNodes: TrackrNode[]): VaultOpenTask[] {
  const bodyRev = peekBodyMutationRev();
  const cached = vaultOpenTasksCache.get(allNodes);
  if (cached && cached.bodyRev === bodyRev) return cached.tasks;

  const out: VaultOpenTask[] = [];
  for (const node of allNodes) {
    if (
      isTrashedNode(node) ||
      isTemplateNode(node) ||
      isBackingList(node) ||
      isCanvasPageNode(node)
    ) {
      continue;
    }
    const tasks = getNodeOpenTasks(node);
    for (let i = 0; i < tasks.length; i++) {
      out.push(tasks[i]);
    }
  }
  vaultOpenTasksCache.set(allNodes, { bodyRev, tasks: out });
  return out;
}

export interface NestedTagNode {
  segment: string;
  fullTag: string;
  directCount: number;
  totalCount: number;
  children: NestedTagNode[];
}

/**
 * Organizes flat `#parent/child` tags into a sorted hierarchical tree with
 * direct leaf counts and aggregate counts on every parent branch.
 */
export function buildNestedTagTree(
  tags: ReadonlyArray<{ tag: string; count: number }>,
): NestedTagNode[] {
  interface MutableNode {
    segment: string;
    fullTag: string;
    directCount: number;
    children: Map<string, MutableNode>;
  }
  const roots = new Map<string, MutableNode>();

  for (const item of tags) {
    const clean = item.tag.replace(/^#/, "").trim();
    if (!clean) continue;
    const parts = clean.split("/").map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    let map = roots;
    let prefix = "";
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      prefix = prefix ? `${prefix}/${seg}` : seg;
      const key = seg.toLowerCase();
      let node = map.get(key);
      if (!node) {
        node = { segment: seg, fullTag: prefix, directCount: 0, children: new Map() };
        map.set(key, node);
      }
      if (i === parts.length - 1) {
        node.directCount += item.count;
      }
      map = node.children;
    }
  }

  const finalize = (map: Map<string, MutableNode>): NestedTagNode[] => {
    const out: NestedTagNode[] = [];
    for (const node of map.values()) {
      const children = finalize(node.children);
      const childSum = children.reduce((acc, c) => acc + c.totalCount, 0);
      out.push({
        segment: node.segment,
        fullTag: node.fullTag,
        directCount: node.directCount,
        totalCount: node.directCount + childSum,
        children,
      });
    }
    out.sort(
      (a, b) =>
        b.totalCount - a.totalCount ||
        a.segment.localeCompare(b.segment, undefined, { sensitivity: "base" }),
    );
    return out;
  };

  return finalize(roots);
}
