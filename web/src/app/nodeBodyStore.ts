// O(1) per-node reactive body store: isolates 600ms autosaves, lazy body hydration,
// cold-body LRU eviction, and body-only SSE deltas to a single nodeId signal so
// editing or hydrating Page A never clones rawNodes, never clones nodesById, and
// never triggers structural scans or unrelated sidebar/collection re-renders.

import { createSignal, type Accessor, type Setter } from "solid-js";
import type { TrackrNode } from "../api";
import { extractCanvasLinkedTitles } from "../canvasBody";
import {
  bumpBodyLinksRev,
  bumpBodyMutationRev,
  peekBodyLinksRev,
  peekBodyMutationRev as peekSharedBodyMutationRev,
  shallowArrayEqual,
  shallowRecordEqual,
} from "../reactive";
import { evictBodyLowEntry } from "./bodyLowCache";

export interface NodeBodyEntry {
  body_md: string;
  body_omitted: boolean;
  updated_at?: string;
  /** Underlying TrackrNode object this entry was bound to (guards against cross-workspace/test ID reuse). */
  nodeRef?: TrackrNode;
}

/** Minimum vault size before lazily-loaded cold page bodies are evicted from JS heap. */
export const BODY_LRU_NODE_THRESHOLD = 500;
/** Maximum non-dirty, non-pinned hydrated page bodies retained in JS heap on large vaults. */
export const BODY_LRU_MAX_HYDRATED = 200;

const WIKILINK_SIG_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;
const IGNORED_SIG_EXT_RE =
  /\.(base|canvas|png|jpe?g|gif|webp|svg|avif|bmp|ico|pdf|mp3|wav|mp4|webm)$/i;

/**
 * Computes a canonical signature of outgoing wikilinks in a markdown/canvas body.
 * Returns "" in O(1) when no `[[` (or canvas JSON) links are present so plain prose
 * typing never bumps `bodyLinksVersion`.
 */
export function structuralBodyLinksSignature(body: string, isCanvas = false): string {
  if (!body) return "";
  if (isCanvas) {
    const titles = extractCanvasLinkedTitles(body);
    if (titles.length === 0) return "";
    const uniq = Array.from(new Set(titles.map((t) => t.trim().toLowerCase()).filter(Boolean)));
    uniq.sort();
    return uniq.join("\x1f");
  }
  if (!body.includes("[[")) return "";
  const seen = new Set<string>();
  WIKILINK_SIG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_SIG_RE.exec(body)) !== null) {
    const t = m[1].trim();
    if (t && !IGNORED_SIG_EXT_RE.test(t)) {
      seen.add(t.toLowerCase());
    }
  }
  if (seen.size === 0) return "";
  const list = Array.from(seen);
  list.sort();
  return list.join("\x1f");
}

const bodyValues = new Map<number, NodeBodyEntry>();
const bodySignals = new Map<
  number,
  [Accessor<NodeBodyEntry | undefined>, Setter<NodeBodyEntry | undefined>]
>();
const hydratedLru = new Set<number>();

// Reactive link-change counter: bumped ONLY when a node's wikilink set actually changes.
const [bodyLinksVersionSignal, setBodyLinksVersionSignal] = createSignal(0);

// Lightweight counter bumped on committed body hydration/eviction/structural changes (never on keystrokes).
const [bodyVersionSignal, setBodyVersionSignal] = createSignal(0);
let bodyVersionNum = 0;

/** Reactive counter bumped ONLY when outgoing wikilinks in any node body change. */
export function bodyLinksVersion(): number {
  return bodyLinksVersionSignal();
}

/** Non-reactive read of the link-change version for WeakMap cache validation. */
export function peekBodyLinksVersion(): number {
  return peekBodyLinksRev();
}

/** Reactive lightweight version counter (never bumped on keystrokes). */
export function bodyVersion(): number {
  return bodyVersionSignal();
}

/** Non-reactive read of `bodyVersion`. */
export function peekBodyVersion(): number {
  return bodyVersionNum;
}

/** Non-reactive monotonic revision incremented on any body mutation in the store. */
export function peekBodyMutationRev(): number {
  return peekSharedBodyMutationRev();
}

function ensureSignal(
  id: number,
): [Accessor<NodeBodyEntry | undefined>, Setter<NodeBodyEntry | undefined>] {
  let pair = bodySignals.get(id);
  if (!pair) {
    pair = createSignal<NodeBodyEntry | undefined>(bodyValues.get(id));
    bodySignals.set(id, pair);
  }
  return pair;
}

/** Marks a nodeId as most-recently-used in the hydrated body LRU set. */
export function touchNodeBodyLru(id: number): void {
  if (id <= 0) return;
  hydratedLru.delete(id);
  hydratedLru.add(id);
}

/** Returns the shared hydrated body LRU set (oldest-first insertion order). */
export function getNodeBodyLru(): Set<number> {
  return hydratedLru;
}

/** Non-reactive read of the stored body entry for a single nodeId. */
export function peekNodeBodyEntry(id: number): NodeBodyEntry | undefined {
  return bodyValues.get(id);
}

/** Reactive O(1) read subscribing ONLY to changes for this single nodeId. */
export function getNodeBodyEntry(id: number): NodeBodyEntry | undefined {
  return ensureSignal(id)[0]();
}

function entryMatchesNode(entry: NodeBodyEntry | undefined, node: TrackrNode): entry is NodeBodyEntry {
  return entry !== undefined && (entry.nodeRef === undefined || entry.nodeRef === node);
}

/**
 * Reactive O(1) body reader for a node: subscribes only to `node.id`'s body signal,
 * falling back to `node.body_md` if the store has no override for this node instance.
 */
export function resolveNodeBody(node: TrackrNode | null | undefined): string {
  if (!node) return "";
  const entry = getNodeBodyEntry(node.id);
  return entryMatchesNode(entry, node) ? entry.body_md : node.body_md;
}

/**
 * Reactive O(1) body_omitted reader for a node: subscribes only to `node.id`'s body signal,
 * falling back to `Boolean(node.body_omitted)`.
 */
export function isNodeBodyOmitted(node: TrackrNode | null | undefined): boolean {
  if (!node) return false;
  const entry = getNodeBodyEntry(node.id);
  return entryMatchesNode(entry, node) ? entry.body_omitted : Boolean(node.body_omitted);
}

/**
 * Reactive O(1) updated_at reader for a node: subscribes only to `node.id`'s body signal,
 * falling back to `node.updated_at`.
 */
export function resolveNodeUpdatedAt(node: TrackrNode | null | undefined): string {
  if (!node) return "";
  const entry = getNodeBodyEntry(node.id);
  return entryMatchesNode(entry, node) ? (entry.updated_at ?? node.updated_at) : node.updated_at;
}

export interface SetNodeBodyOptions {
  /** Optional underlying TrackrNode to synchronize in-place for legacy non-reactive readers. */
  targetNode?: TrackrNode | null;
  /** Skip touching the hydrated LRU (e.g., when syncing from background state). */
  skipLru?: boolean;
  /** Bump the lightweight bodyVersion signal (e.g., hydration/eviction/remote delta). */
  bumpVersion?: boolean;
  /** True if the node is a canvas page (uses canvas link signature extraction). */
  isCanvas?: boolean;
}

/**
 * Updates a single node's body in O(1) without cloning `rawNodes` or `nodesById`.
 * Synchronizes `targetNode` in-place when provided so non-reactive readers (search, export,
 * graph) always see current text, and bumps `bodyLinksVersion` ONLY if outgoing wikilinks changed.
 */
export function setNodeBodyEntry(
  id: number,
  body_md: string,
  body_omitted: boolean,
  updated_at?: string,
  opts?: SetNodeBodyOptions | TrackrNode | null,
): void {
  const options: SetNodeBodyOptions =
    opts && "id" in opts ? { targetNode: opts } : (opts ?? {});
  const targetNode = options.targetNode ?? undefined;
  const prev = bodyValues.get(id);
  const prevMatches = !targetNode || !prev || prev.nodeRef === undefined || prev.nodeRef === targetNode;
  const prevBody = prevMatches && prev !== undefined ? prev.body_md : (targetNode?.body_md ?? "");
  const prevOmitted = prevMatches && prev !== undefined ? prev.body_omitted : Boolean(targetNode?.body_omitted);
  const resolvedUpdatedAt = updated_at ?? (prevMatches ? prev?.updated_at : undefined) ?? targetNode?.updated_at;

  const isCanvas =
    options.isCanvas ??
    Boolean(
      targetNode &&
        (targetNode.view_mode === "canvas" || targetNode.props?._view === "canvas"),
    );

  // Sync underlying TrackrNode object in-place for legacy non-reactive readers.
  if (targetNode) {
    targetNode.body_md = body_md;
    targetNode.body_omitted = body_omitted;
    if (resolvedUpdatedAt !== undefined) {
      targetNode.updated_at = resolvedUpdatedAt;
    }
  }

  if (!body_omitted && !options.skipLru) {
    touchNodeBodyLru(id);
  } else if (body_omitted) {
    hydratedLru.delete(id);
  }

  const unchanged =
    prevMatches &&
    prev !== undefined &&
    prev.body_md === body_md &&
    prev.body_omitted === body_omitted &&
    prev.updated_at === resolvedUpdatedAt &&
    prev.nodeRef === targetNode;

  if (unchanged) return;

  const nextEntry: NodeBodyEntry = {
    body_md,
    body_omitted,
    ...(resolvedUpdatedAt !== undefined ? { updated_at: resolvedUpdatedAt } : {}),
    ...(targetNode ? { nodeRef: targetNode } : {}),
  };
  bodyValues.set(id, nextEntry);
  bumpBodyMutationRev();

  const linksChanged =
    prevBody !== body_md &&
    structuralBodyLinksSignature(prevBody, isCanvas) !==
      structuralBodyLinksSignature(body_md, isCanvas);

  const shouldBumpVersion = Boolean(options.bumpVersion) || prevOmitted !== body_omitted;

  const pair = bodySignals.get(id);
  if (pair) {
    pair[1](nextEntry);
  }
  if (linksChanged) {
    setBodyLinksVersionSignal(bumpBodyLinksRev());
  }
  if (shouldBumpVersion) {
    bodyVersionNum += 1;
    setBodyVersionSignal(bodyVersionNum);
  }
}

/**
 * Evicts a single cold node's body in O(1), clearing its text and marking `body_omitted: true`
 * without cloning `rawNodes` or bumping `bodyLinksVersion`.
 */
export function evictNodeBodyEntry(id: number, targetNode?: TrackrNode | null): boolean {
  const prev = bodyValues.get(id);
  const oldBody = prev !== undefined ? prev.body_md : (targetNode?.body_md ?? "");
  const wasOmitted = prev !== undefined ? prev.body_omitted : Boolean(targetNode?.body_omitted);
  hydratedLru.delete(id);

  if (wasOmitted && !oldBody) return false;

  const updated_at = prev?.updated_at ?? targetNode?.updated_at;
  if (targetNode) {
    targetNode.body_md = "";
    targetNode.body_omitted = true;
  }
  if (oldBody) {
    evictBodyLowEntry(oldBody);
  }

  const nextEntry: NodeBodyEntry = {
    body_md: "",
    body_omitted: true,
    ...(updated_at !== undefined ? { updated_at } : {}),
    ...(targetNode ? { nodeRef: targetNode } : {}),
  };
  bodyValues.set(id, nextEntry);
  bumpBodyMutationRev();

  const pair = bodySignals.get(id);
  if (pair) pair[1](nextEntry);
  bodyVersionNum += 1;
  setBodyVersionSignal(bodyVersionNum);
  return true;
}

/**
 * Evicts the coldest hydrated non-dirty, non-pinned bodies in O(k) via `nodeBodyStore`
 * without cloning the N-element `rawNodes` array. Returns the count of evicted bodies.
 */
export function evictColdBodiesInStore(
  totalNodeCount: number,
  nodesById: ReadonlyMap<number, TrackrNode>,
  pinnedIds: ReadonlySet<number>,
  isDirty: (id: number) => boolean,
  maxHydrated = BODY_LRU_MAX_HYDRATED,
  minVaultNodes = BODY_LRU_NODE_THRESHOLD,
  lruSet: Set<number> = hydratedLru,
): number {
  if (totalNodeCount <= minVaultNodes) return 0;
  let evictableCount = 0;
  for (const id of lruSet) {
    if (!pinnedIds.has(id) && !isDirty(id)) evictableCount++;
  }
  if (evictableCount <= maxHydrated) return 0;

  const toEvict: number[] = [];
  let remaining = evictableCount;
  for (const id of lruSet) {
    if (remaining <= maxHydrated) break;
    if (pinnedIds.has(id) || isDirty(id)) continue;
    toEvict.push(id);
    remaining--;
  }
  if (toEvict.length === 0) return 0;

  let evicted = 0;
  for (let i = 0; i < toEvict.length; i++) {
    const id = toEvict[i];
    lruSet.delete(id);
    const node = nodesById.get(id);
    if (evictNodeBodyEntry(id, node)) {
      evicted += 1;
    }
  }
  return evicted;
}

/**
 * Reconciles existing `nodeBodyStore` entries against a newly committed structural `nodesById`
 * map in O(k) (where k = stored body entries, never O(N)). Prevents stale store entries from
 * shadowing newer server/reload/merge bodies when `setRawNodes` replaces node objects.
 */
export function syncNodeBodyStoreWithMap(nodesById: ReadonlyMap<number, TrackrNode>): void {
  if (bodyValues.size === 0) return;
  let linksChanged = false;
  for (const [id, entry] of Array.from(bodyValues.entries())) {
    const node = nodesById.get(id);
    if (!node) {
      bodyValues.delete(id);
      hydratedLru.delete(id);
      const pair = bodySignals.get(id);
      if (pair) pair[1](undefined);
      continue;
    }
    const nodeOmitted = Boolean(node.body_omitted);
    if (nodeOmitted && !entry.body_omitted && entry.updated_at && entry.updated_at === node.updated_at) {
      // Reload omitted the body even though timestamp is unchanged: preserve hydrated body onto new node object.
      node.body_md = entry.body_md;
      node.body_omitted = false;
      entry.nodeRef = node;
      continue;
    }
    if (
      node.body_md !== entry.body_md ||
      nodeOmitted !== entry.body_omitted ||
      (node.updated_at && node.updated_at !== entry.updated_at)
    ) {
      const isCanvas = node.view_mode === "canvas" || node.props?._view === "canvas";
      if (
        node.body_md !== entry.body_md &&
        structuralBodyLinksSignature(entry.body_md, isCanvas) !==
          structuralBodyLinksSignature(node.body_md, isCanvas)
      ) {
        linksChanged = true;
      }
      const nextEntry: NodeBodyEntry = {
        body_md: node.body_md,
        body_omitted: nodeOmitted,
        updated_at: node.updated_at,
        nodeRef: node,
      };
      bodyValues.set(id, nextEntry);
      bumpBodyMutationRev();
      if (nodeOmitted) hydratedLru.delete(id);
      const pair = bodySignals.get(id);
      if (pair) pair[1](nextEntry);
    }
  }
  if (linksChanged) {
    setBodyLinksVersionSignal(bumpBodyLinksRev());
  }
}

/**
 * Returns true if `next` differs from `prev` ONLY in body fields (`body_md`, `body_omitted`,
 * `updated_at`), with all structural metadata identical (`id`, `title`, `kind`, `parent_id`,
 * `view_mode`, `models`, `props`).
 */
export function isBodyOnlyNodeUpdate(prev: TrackrNode, next: TrackrNode): boolean {
  return (
    prev.id === next.id &&
    prev.workspace_id === next.workspace_id &&
    prev.title === next.title &&
    prev.kind === next.kind &&
    prev.parent_id === next.parent_id &&
    prev.view_mode === next.view_mode &&
    shallowArrayEqual(prev.models, next.models) &&
    shallowRecordEqual(prev.props, next.props)
  );
}

/** Clears all per-node body entries and LRU tracking (called on vault/workspace switch).
 * Resets existing signal values to undefined without deleting the signal entries so live
 * mounted SolidJS subscribers remain connected when subsequent hydrations write to the same ID. */
export function clearNodeBodyStore(): void {
  hydratedLru.clear();
  bodyValues.clear();
  bumpBodyMutationRev();
  for (const pair of bodySignals.values()) {
    pair[1](undefined);
  }
  bodyVersionNum += 1;
  setBodyVersionSignal(bodyVersionNum);
}
