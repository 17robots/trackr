import { isTemplateNode, isTrashedNode, parseMultiValue, type ModelForm, type TrackrNode } from "./api";
import { isCollectionPage } from "./pageView";

export interface GraphVertex {
  id: number;
  title: string;
  kind: TrackrNode["kind"];
  type: string;
  status: string;
  parentId: number | null;
  degree: number;
}

interface GraphEdge {
  source: number;
  target: number;
  kind: "wikilink" | "prop";
}

interface WorkspaceGraph {
  vertices: GraphVertex[];
  edges: GraphEdge[];
  byId: Map<number, GraphVertex>;
}

interface UnresolvedLinkReport {
  target: string;
  count: number;
  sources: { nodeId: number; title: string; snippet: string }[];
}

interface VaultHealthReport {
  totalArticles: number;
  unresolvedLinks: UnresolvedLinkReport[];
  orphans: TrackrNode[];
  statusCounts: { canon: number; draft: number; stub: number; other: number };
  typeCounts: Record<string, number>;
}

interface UnlinkedMention {
  node: TrackrNode;
  matchText: string;
  snippet: string;
  index: number;
  length: number;
}

const WIKILINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;
const IGNORED_LINK_EXT_RE = /\.(base|canvas|png|jpe?g|gif|webp|svg|pdf|mp3|wav|mp4|webm)$/i;

function extractWikilinkTargets(text: string): string[] {
  const out: string[] = [];
  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(text)) !== null) {
    const t = m[1].trim();
    if (t && !IGNORED_LINK_EXT_RE.test(t)) out.push(t);
  }
  return out;
}

function buildTitleIndex(nodes: TrackrNode[]): Map<string, TrackrNode> {
  const map = new Map<string, TrackrNode>();
  for (const n of nodes) {
    const key = n.title.trim().toLowerCase();
    if (key && !map.has(key)) map.set(key, n);
  }
  // Also index aliases (secondary so exact titles always win)
  for (const n of nodes) {
    const rawAliases = n.props.aliases;
    if (!rawAliases || typeof rawAliases === "boolean") continue;
    for (const a of parseMultiValue(rawAliases)) {
      const key = a.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, n);
    }
  }
  return map;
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
): WorkspaceGraph {
  const active = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
  const titleIdx = buildTitleIndex(active);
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

  for (const n of active) {
    // 1. Body wikilinks
    if (n.body_md) {
      for (const target of extractWikilinkTargets(n.body_md)) {
        const hit = titleIdx.get(target.toLowerCase());
        if (hit) pushEdge(n.id, hit.id, "wikilink");
      }
    }
    // 2. Property wikilinks & schema-typed relation IDs (never treat arbitrary numeric fields as node IDs)
    const relationFields = relationFieldsForNode(n, formsByModel);
    for (const [k, v] of Object.entries(n.props || {})) {
      if (k.startsWith("_") || v === null || v === undefined || typeof v === "boolean") continue;
      if (typeof v === "string") {
        for (const target of extractWikilinkTargets(v)) {
          const hit = titleIdx.get(target.toLowerCase());
          if (hit) pushEdge(n.id, hit.id, "prop");
        }
        if (relationFields.has(k)) {
          for (const part of v.split(/[\s,]+/)) {
            if (!/^\d+$/.test(part)) continue;
            const id = Number(part);
            if (byId.has(id)) pushEdge(n.id, id, "prop");
          }
        }
      } else if (typeof v === "number" && Number.isInteger(v) && v > 0 && relationFields.has(k)) {
        if (byId.has(v)) pushEdge(n.id, v, "prop");
      }
    }
  }

  return {
    vertices: Array.from(byId.values()),
    edges,
    byId,
  };
}

export function extractLocalSubgraph(
  graph: WorkspaceGraph,
  centerId: number,
  depth: 1 | 2 = 1,
): WorkspaceGraph {
  if (!graph.byId.has(centerId)) {
    return { vertices: [], edges: [], byId: new Map() };
  }
  const adj = new Map<number, number[]>();
  for (const e of graph.edges) {
    if (!adj.has(e.source)) adj.set(e.source, []);
    if (!adj.has(e.target)) adj.set(e.target, []);
    adj.get(e.source)!.push(e.target);
    adj.get(e.target)!.push(e.source);
  }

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

export function analyzeVaultHealth(
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): VaultHealthReport {
  const active = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
  const titleIdx = buildTitleIndex(active);
  const graph = buildWorkspaceGraph(active, formsByModel);

  const unresolvedMap = new Map<
    string,
    { display: string; count: number; sources: { nodeId: number; title: string; snippet: string }[] }
  >();

  const recordUnresolved = (target: string, src: TrackrNode, snippet: string) => {
    const key = target.toLowerCase();
    let entry = unresolvedMap.get(key);
    if (!entry) {
      entry = { display: target, count: 0, sources: [] };
      unresolvedMap.set(key, entry);
    }
    entry.count += 1;
    if (!entry.sources.some((s) => s.nodeId === src.id)) {
      entry.sources.push({ nodeId: src.id, title: src.title || "Untitled", snippet });
    }
  };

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

    if (n.body_md) {
      WIKILINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = WIKILINK_RE.exec(n.body_md)) !== null) {
        const target = m[1].trim();
        if (!target || IGNORED_LINK_EXT_RE.test(target)) continue;
        if (!titleIdx.has(target.toLowerCase())) {
          recordUnresolved(target, n, makeLineSnippet(n.body_md, m.index));
        }
      }
    }

    for (const [k, v] of Object.entries(n.props || {})) {
      if (k.startsWith("_") || typeof v !== "string") continue;
      for (const target of extractWikilinkTargets(v)) {
        if (!titleIdx.has(target.toLowerCase())) {
          recordUnresolved(target, n, `${k}: ${v}`);
        }
      }
    }
  }

  const unresolvedLinks: UnresolvedLinkReport[] = Array.from(unresolvedMap.values())
    .map((v) => ({ target: v.display, count: v.count, sources: v.sources }))
    .sort((a, b) => b.count - a.count || a.target.localeCompare(b.target));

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

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  const rawAliases = targetNode.props.aliases;
  if (rawAliases && typeof rawAliases !== "boolean") {
    for (const a of parseMultiValue(rawAliases)) {
      const clean = a.trim();
      if (clean.length >= 3 && !candidates.some((c) => c.toLowerCase() === clean.toLowerCase())) {
        candidates.push(clean);
      }
    }
  }
  if (candidates.length === 0) return [];

  // Longest terms first so multi-word titles win
  candidates.sort((a, b) => b.length - a.length);
  const termPattern = new RegExp(
    `\\b(${candidates.map(escapeRegExp).join("|")})\\b`,
    "gi",
  );

  // Ranges inside a doc body that must NOT be treated as unlinked mentions
  const excludedPattern =
    /```[\s\S]*?```|`[^`\n]+`|\[\[[^\]\n]+\]\]|https?:\/\/\S+|:::trackr-(?:embed|row)\b[^\n]*:::/g;

  const results: UnlinkedMention[] = [];
  for (const n of allNodes) {
    if (n.id === targetNode.id || isTrashedNode(n) || isTemplateNode(n)) continue;
    const body = n.body_md;
    if (!body || body.length < 3) continue;

    // Quick case-insensitive pre-check before running regexes
    const lowerBody = body.toLowerCase();
    if (!candidates.some((c) => lowerBody.includes(c.toLowerCase()))) continue;

    const excluded: [number, number][] = [];
    excludedPattern.lastIndex = 0;
    let ex: RegExpExecArray | null;
    while ((ex = excludedPattern.exec(body)) !== null) {
      excluded.push([ex.index, ex.index + ex[0].length]);
    }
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
