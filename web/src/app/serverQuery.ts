/**
 * Server-side collection query bridge (`POST /api/v1/workspaces/:ws/blocks/:bid/query`).
 *
 * Keeps large collections (250+ rows) fast by delegating filtering, substring search,
 * typed sorting, grouping, rollups, and offset/limit pagination to the SQLite WAL
 * reader pool while transparently falling back to local filtering when offline or
 * when a view uses client-only JS filter scripts / contextual `{{self}}` expressions.
 */

import { createSignal } from "solid-js";
import type { BaseFilter, TrackrNode } from "../api";

export interface CollectionQueryInput {
  filters?: Array<{ field: string; op: string; value?: string; join?: "and" | "or"; disabled?: boolean }>;
  search?: string;
  sort_field?: string;
  sort_desc?: boolean;
  group_by?: string;
  agg_field?: string;
  offset?: number;
  limit?: number;
  omit_body?: boolean;
}

export interface CollectionQueryStats {
  count: number;
  num_count: number;
  sum?: number;
  avg?: number;
  min?: number;
  max?: number;
}

export interface CollectionQueryResult {
  total: number;
  offset: number;
  limit: number;
  has_more: boolean;
  summary: CollectionQueryStats;
  groups: Array<{ value: string; stats: CollectionQueryStats }>;
  nodes: TrackrNode[];
}

export type CollectionQueryRunner = (
  blockId: number,
  input: CollectionQueryInput,
) => Promise<CollectionQueryResult>;

/** Row count threshold at which views switch to paginated server-side SQL queries. */
export const SERVER_QUERY_ROW_THRESHOLD = 250;

let activeRunner: CollectionQueryRunner | null = null;
let runnerEpochVal = 0;
const [runnerEpochSignal, setRunnerEpochSignal] = createSignal(0);

export function setActiveCollectionQueryRunner(runner: CollectionQueryRunner | null): void {
  activeRunner = runner;
  runnerEpochVal += 1;
  setRunnerEpochSignal(runnerEpochVal);
}

export function getActiveCollectionQueryRunner(): CollectionQueryRunner | null {
  runnerEpochSignal();
  return activeRunner;
}

export function getCollectionQueryRunnerEpoch(): number {
  runnerEpochSignal();
  return runnerEpochVal;
}

/**
 * Checks whether a saved view's filters/sort can be evaluated accurately on the
 * server by `core/collection_query.dyn`.
 */
export function canEvaluateOnServer(opts: {
  sourceBlockId?: number;
  viewType: string;
  localRowCount: number;
  filterScript?: string;
  filters?: BaseFilter[];
  sortField?: string;
  hasManualSort?: boolean;
}): boolean {
  runnerEpochSignal();
  if (!activeRunner) return false;
  if (!opts.sourceBlockId || opts.sourceBlockId <= 0) return false;
  if (
    opts.viewType !== "table" &&
    opts.viewType !== "list" &&
    opts.viewType !== "cards" &&
    opts.viewType !== "board"
  ) {
    return false;
  }
  if (opts.localRowCount < SERVER_QUERY_ROW_THRESHOLD) return false;
  if (opts.filterScript && opts.filterScript.trim().length > 0) return false;
  if (opts.hasManualSort) return false;
  if (opts.filters) {
    for (const f of opts.filters) {
      if (f.disabled) continue;
      if (typeof f.value === "string" && f.value.includes("{{")) return false;
    }
  }
  return true;
}

/**
 * Merges server-returned rows with any fresher local in-memory node objects
 * (e.g., optimistic cell edits made while the query was in flight).
 */
export function mergeServerRowsWithLocal(
  serverNodes: TrackrNode[],
  localById: ReadonlyMap<number, TrackrNode>,
): TrackrNode[] {
  return serverNodes.map((sn) => {
    const local = localById.get(sn.id);
    if (!local) return sn;
    // Prefer local if its updated_at is strictly newer or body is already hydrated locally.
    if (local.updated_at > sn.updated_at) return local;
    if (sn.body_omitted && !local.body_omitted && local.updated_at === sn.updated_at) {
      return { ...sn, body_md: local.body_md, body_omitted: false };
    }
    return sn;
  });
}
