import { isTemplateNode, isTrashedNode, parseMultiValue, type PropValue, type TrackrNode } from "./api";
import { isBlockMarkerLine } from "./docEmbeds";
import { escapeRegExp } from "./escapeHtml";

export interface VaultReplaceOptions {
  query: string;
  replacement: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  wholeWord?: boolean;
}

export interface VaultReplaceLinePreview {
  lineNum: number;
  before: string;
  after: string;
}

export interface VaultReplacePagePlan {
  node: TrackrNode;
  matchCount: number;
  nextBody: string;
  previews: VaultReplaceLinePreview[];
}

export interface VaultTagSummary {
  tag: string;
  low: string;
  pageCount: number;
  inlineCount: number;
  propCount: number;
  pageIds: number[];
}

export interface VaultTagRefactorEdit {
  node: TrackrNode;
  nextBody?: string;
  propPatch?: Record<string, PropValue>;
}

const INLINE_TAG_SCAN_RE = /(^|[\s(])#([a-zA-Z0-9][a-zA-Z0-9_/-]{0,47})(?=$|[\s.,;:!?)\]])/g;

/** Builds a safe global RegExp for vault find & replace, or returns an error string if invalid. */
export function buildReplaceRegex(
  opts: Pick<VaultReplaceOptions, "query" | "caseSensitive" | "useRegex" | "wholeWord">,
): { regex: RegExp; error?: undefined } | { regex?: undefined; error: string } {
  const q = opts.query;
  if (!q) return { error: "Enter a search pattern." };
  let pattern = opts.useRegex ? q : escapeRegExp(q);
  if (opts.wholeWord) pattern = `\\b(?:${pattern})\\b`;
  const flags = opts.caseSensitive ? "g" : "gi";
  try {
    const regex = new RegExp(pattern, flags);
    // Reject patterns that match empty string to avoid runaway replacements.
    if (regex.test("") && !q.includes("^") && !q.includes("$")) {
      return { error: "Pattern matches empty text." };
    }
    regex.lastIndex = 0;
    return { regex };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Invalid regular expression." };
  }
}

/**
 * Computes a safe body-only replacement on one Markdown string, skipping Trackr
 * embedded block marker lines so layout/embeds are never corrupted.
 */
export function replaceInMarkdownBody(
  body: string,
  regex: RegExp,
  replacement: string,
  useRegex = false,
): { nextBody: string; matchCount: number; previews: VaultReplaceLinePreview[] } {
  if (!body) return { nextBody: body, matchCount: 0, previews: [] };
  const lines = body.split("\n");
  let matchCount = 0;
  const previews: VaultReplaceLinePreview[] = [];
  const nextLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlockMarkerLine(line)) {
      nextLines.push(line);
      continue;
    }
    regex.lastIndex = 0;
    let lineMatches = 0;
    const replaced = line.replace(regex, (...args) => {
      lineMatches++;
      if (useRegex) {
        // Standard regex replacement with $1..$n support via single-match replace
        const matched = String(args[0]);
        const singleRe = new RegExp(regex.source, regex.flags.replace("g", ""));
        return matched.replace(singleRe, replacement);
      }
      return replacement;
    });
    if (lineMatches > 0) {
      matchCount += lineMatches;
      if (previews.length < 4) {
        previews.push({ lineNum: i + 1, before: line, after: replaced });
      }
      nextLines.push(replaced);
    } else {
      nextLines.push(line);
    }
  }

  return {
    nextBody: matchCount > 0 ? nextLines.join("\n") : body,
    matchCount,
    previews,
  };
}

/** Previews vault-wide body replacements across all active non-template nodes. */
export function previewVaultReplace(
  nodes: readonly TrackrNode[],
  opts: VaultReplaceOptions,
): { plans: VaultReplacePagePlan[]; totalMatches: number; error?: string } {
  const built = buildReplaceRegex(opts);
  if (!built.regex) {
    return { plans: [], totalMatches: 0, error: built.error };
  }
  const plans: VaultReplacePagePlan[] = [];
  let totalMatches = 0;

  for (const node of nodes) {
    if (isTrashedNode(node) || isTemplateNode(node)) continue;
    if (!node.body_md) continue;
    const res = replaceInMarkdownBody(node.body_md, built.regex, opts.replacement, Boolean(opts.useRegex));
    if (res.matchCount > 0) {
      totalMatches += res.matchCount;
      plans.push({
        node,
        matchCount: res.matchCount,
        nextBody: res.nextBody,
        previews: res.previews,
      });
    }
  }
  plans.sort((a, b) => b.matchCount - a.matchCount || a.node.title.localeCompare(b.node.title));
  return { plans, totalMatches };
}

interface NodeTagUsageCacheEntry {
  body: string;
  props: TrackrNode["props"];
  propTags: string[];
  inlineTags: string[];
}

interface NodePropUsageCacheEntry {
  props: TrackrNode["props"];
  userProps: Array<{ key: string; sample: string | null }>;
  allProps: Array<{ key: string; sample: string | null }>;
}

const nodeTagUsageCache = new WeakMap<TrackrNode, NodeTagUsageCacheEntry>();
const nodePropUsageCache = new WeakMap<TrackrNode, NodePropUsageCacheEntry>();

function getNodeTagUsage(node: TrackrNode): NodeTagUsageCacheEntry {
  const body = node.body_md ?? "";
  const props = node.props;
  const hit = nodeTagUsageCache.get(node);
  if (hit && hit.body === body && hit.props === props) return hit;

  const propTags: string[] = [];
  for (const [k, v] of Object.entries(props ?? {})) {
    const kl = k.toLowerCase();
    if (kl !== "tags" && kl !== "tag") continue;
    for (const t of parseMultiValue(v)) {
      const clean = t.trim().replace(/^#/, "");
      if (clean) propTags.push(clean);
    }
  }

  const inlineTags: string[] = [];
  if (body && body.includes("#")) {
    const lines = body.split("\n");
    let inFence = false;
    for (const line of lines) {
      const trimmed = line.trimStart();
      if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
        inFence = !inFence;
        continue;
      }
      if (inFence || isBlockMarkerLine(line) || !line.includes("#")) continue;
      INLINE_TAG_SCAN_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = INLINE_TAG_SCAN_RE.exec(line)) !== null) {
        const rawTag = m[2];
        if (!/[a-zA-Z]/.test(rawTag) || /^[0-9a-fA-F]{6}$/.test(rawTag)) continue;
        inlineTags.push(rawTag);
      }
    }
  }

  const entry: NodeTagUsageCacheEntry = { body, props, propTags, inlineTags };
  nodeTagUsageCache.set(node, entry);
  return entry;
}

/** Scans the entire vault for both inline `#tags` and `Tags` / `tags` properties. */
export function collectVaultTagUsage(nodes: readonly TrackrNode[]): VaultTagSummary[] {
  const map = new Map<
    string,
    { tag: string; inlineCount: number; propCount: number; pages: Set<number> }
  >();

  const ensure = (raw: string) => {
    const clean = raw.trim().replace(/^#/, "");
    if (!clean) return null;
    const low = clean.toLowerCase();
    let entry = map.get(low);
    if (!entry) {
      entry = { tag: clean, inlineCount: 0, propCount: 0, pages: new Set() };
      map.set(low, entry);
    }
    return entry;
  };

  for (const node of nodes) {
    if (isTrashedNode(node) || isTemplateNode(node)) continue;
    const cached = getNodeTagUsage(node);
    for (const t of cached.propTags) {
      const entry = ensure(t);
      if (entry) {
        entry.propCount += 1;
        entry.pages.add(node.id);
      }
    }
    for (const rawTag of cached.inlineTags) {
      const entry = ensure(rawTag);
      if (entry) {
        entry.inlineCount += 1;
        entry.pages.add(node.id);
      }
    }
  }

  return Array.from(map.entries())
    .map(([low, e]) => ({
      tag: e.tag,
      low,
      pageCount: e.pages.size,
      inlineCount: e.inlineCount,
      propCount: e.propCount,
      pageIds: Array.from(e.pages),
    }))
    .sort((a, b) => b.pageCount - a.pageCount || a.tag.localeCompare(b.tag));
}

/**
 * Plans a safe vault-wide rename, merge, or removal of `oldTag`.
 * - Pass a non-empty `nextTag` to rename/merge (`#old` → `#next` and dedupe in tag props).
 * - Pass an empty string `""` to remove the tag everywhere.
 */
export function planVaultTagRefactor(
  nodes: readonly TrackrNode[],
  oldTag: string,
  nextTag: string,
): VaultTagRefactorEdit[] {
  const fromClean = oldTag.trim().replace(/^#/, "");
  const toClean = nextTag.trim().replace(/^#/, "");
  if (!fromClean) return [];
  const fromLow = fromClean.toLowerCase();
  const toLow = toClean.toLowerCase();
  if (fromLow === toLow && fromClean === toClean) return [];

  const edits: VaultTagRefactorEdit[] = [];

  for (const node of nodes) {
    if (isTrashedNode(node) || isTemplateNode(node)) continue;
    let bodyChanged = false;
    let nextBody = node.body_md ?? "";
    const propPatch: Record<string, PropValue> = {};
    let propChanged = false;

    // 1. Update tag properties
    for (const [k, v] of Object.entries(node.props ?? {})) {
      const kl = k.toLowerCase();
      if (kl !== "tags" && kl !== "tag") continue;
      const items = parseMultiValue(v);
      const hasOld = items.some((x) => x.trim().replace(/^#/, "").toLowerCase() === fromLow);
      if (!hasOld) continue;
      const deduped: string[] = [];
      const seen = new Set<string>();
      for (const item of items) {
        const clean = item.trim().replace(/^#/, "");
        if (!clean) continue;
        const mapped = clean.toLowerCase() === fromLow ? toClean : clean;
        if (!mapped) continue;
        const ml = mapped.toLowerCase();
        if (!seen.has(ml)) {
          seen.add(ml);
          deduped.push(mapped);
        }
      }
      propPatch[k] = deduped.join(", ");
      propChanged = true;
    }

    // 2. Update inline body `#tags` (skip fenced code blocks & trackr block markers)
    if (nextBody) {
      const lines = nextBody.split("\n");
      let inFence = false;
      const nextLines = lines.map((line) => {
        const trimmed = line.trimStart();
        if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
          inFence = !inFence;
          return line;
        }
        if (inFence || isBlockMarkerLine(line)) return line;
        INLINE_TAG_SCAN_RE.lastIndex = 0;
        const replaced = line.replace(INLINE_TAG_SCAN_RE, (full, lead: string, tag: string) => {
          if (tag.toLowerCase() !== fromLow) return full;
          bodyChanged = true;
          if (!toClean) return lead;
          return `${lead}#${toClean}`;
        });
        return toClean ? replaced : replaced.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/g, "");
      });
      if (bodyChanged) {
        nextBody = nextLines.join("\n");
      }
    }

    if (bodyChanged || propChanged) {
      edits.push({
        node,
        ...(bodyChanged ? { nextBody } : {}),
        ...(propChanged ? { propPatch } : {}),
      });
    }
  }

  return edits;
}

export interface VaultPropertySummary {
  key: string;
  pageCount: number;
  pages: TrackrNode[];
  sampleValues: string[];
}

const INTERNAL_PROP_KEYS = new Set([
  "icon",
  "cover",
  "cover_pos",
  "full_width",
  "page_font",
  "small_text",
  "page_locked",
  "editor_mode",
  "node_view",
  "open_display",
]);

function getNodePropUsage(node: TrackrNode): NodePropUsageCacheEntry {
  const props = node.props;
  const hit = nodePropUsageCache.get(node);
  if (hit && hit.props === props) return hit;

  const userProps: Array<{ key: string; sample: string | null }> = [];
  const allProps: Array<{ key: string; sample: string | null }> = [];
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === "") continue;
    const s = typeof v === "boolean" ? (v ? "true" : "false") : String(v).trim();
    const item = { key: k, sample: s && s.length <= 40 ? s : null };
    allProps.push(item);
    if (!k.startsWith("_") && !INTERNAL_PROP_KEYS.has(k)) {
      userProps.push(item);
    }
  }
  const entry: NodePropUsageCacheEntry = { props, userProps, allProps };
  nodePropUsageCache.set(node, entry);
  return entry;
}

/** Scans the entire vault for all user-facing property keys and the pages using them. */
export function collectVaultPropertyUsage(
  nodes: readonly TrackrNode[],
  includeInternal = false,
): VaultPropertySummary[] {
  const map = new Map<string, { pages: TrackrNode[]; samples: Set<string> }>();
  for (const node of nodes) {
    if (isTrashedNode(node) || isTemplateNode(node)) continue;
    const cached = getNodePropUsage(node);
    const items = includeInternal ? cached.allProps : cached.userProps;
    for (const item of items) {
      let entry = map.get(item.key);
      if (!entry) {
        entry = { pages: [], samples: new Set() };
        map.set(item.key, entry);
      }
      entry.pages.push(node);
      if (item.sample && entry.samples.size < 4) {
        entry.samples.add(item.sample);
      }
    }
  }
  return Array.from(map.entries())
    .map(([key, e]) => ({
      key,
      pageCount: e.pages.length,
      pages: e.pages.sort((a, b) => a.title.localeCompare(b.title)),
      sampleValues: Array.from(e.samples),
    }))
    .sort((a, b) => b.pageCount - a.pageCount || a.key.localeCompare(b.key));
}

export type PropertyRenameCollisionPolicy = "skip" | "overwrite";

export interface VaultPropertyRenameEdit {
  node: TrackrNode;
  patch: Record<string, PropValue>;
}

export interface VaultPropertyRenamePreview {
  /** Total non-trashed/non-template pages that currently have a non-empty `oldKey` value. */
  affectedCount: number;
  /** Pages that already have a non-empty `newKey` value (would collide). */
  collisionCount: number;
  /** Pages that can be renamed cleanly without overwriting an existing `newKey` value. */
  nonCollidingCount: number;
  /** IDs of colliding pages. */
  collidingNodeIds: number[];
}

/**
 * Inspects a vault-wide rename of `oldKey` → `newKey` before mutating any pages,
 * reporting total affected pages and how many already have a non-empty `newKey` value.
 */
export function previewVaultPropertyRename(
  nodes: readonly TrackrNode[],
  oldKey: string,
  newKey: string,
): VaultPropertyRenamePreview {
  const fromKey = oldKey.trim();
  const toKey = newKey.trim();
  if (!fromKey || !toKey || fromKey === toKey) {
    return { affectedCount: 0, collisionCount: 0, nonCollidingCount: 0, collidingNodeIds: [] };
  }
  let affectedCount = 0;
  const collidingNodeIds: number[] = [];
  for (const node of nodes) {
    if (isTrashedNode(node) || isTemplateNode(node)) continue;
    const props = node.props ?? {};
    if (!(fromKey in props)) continue;
    const val = props[fromKey];
    if (val === undefined || val === null || val === "") continue;
    affectedCount += 1;
    const existingTarget = props[toKey];
    const hasExisting =
      existingTarget !== undefined && existingTarget !== null && existingTarget !== "";
    if (hasExisting) {
      collidingNodeIds.push(node.id);
    }
  }
  return {
    affectedCount,
    collisionCount: collidingNodeIds.length,
    nonCollidingCount: affectedCount - collidingNodeIds.length,
    collidingNodeIds,
  };
}

/**
 * Plans a safe vault-wide rename or merge of property key `oldKey` → `newKey`.
 * - `onCollision = "skip"` (default): skips colliding pages that already have a non-empty
 *   `newKey` so neither `oldKey` nor `newKey` data is ever silently dropped.
 * - `onCollision = "overwrite"`: overwrites `newKey` with `oldKey`'s value and clears `oldKey`.
 */
export function planVaultPropertyRename(
  nodes: readonly TrackrNode[],
  oldKey: string,
  newKey: string,
  onCollision: PropertyRenameCollisionPolicy = "skip",
): VaultPropertyRenameEdit[] {
  const fromKey = oldKey.trim();
  const toKey = newKey.trim();
  if (!fromKey || !toKey || fromKey === toKey) return [];
  const edits: VaultPropertyRenameEdit[] = [];
  for (const node of nodes) {
    if (isTrashedNode(node) || isTemplateNode(node)) continue;
    const props = node.props ?? {};
    if (!(fromKey in props)) continue;
    const val = props[fromKey];
    if (val === undefined || val === null || val === "") continue;
    const existingTarget = props[toKey];
    const hasExisting =
      existingTarget !== undefined && existingTarget !== null && existingTarget !== "";
    if (hasExisting && onCollision === "skip") {
      // Preserve both keys on collision instead of silently dropping `fromKey`.
      continue;
    }
    const patch: Record<string, PropValue> = {
      [fromKey]: "",
      [toKey]: val,
    };
    edits.push({ node, patch });
  }
  return edits;
}
