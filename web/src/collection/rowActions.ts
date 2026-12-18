import { parseCsvIds, type ModelForm, type TrackrNode } from "../api";
import type { Automation } from "../automations/model";
import { canRunAutomation } from "../app/access";
import { matchesFilters } from "../collectionEngine";

/** Configured automation block IDs for a collection's inline row actions. */
export function parseRowActionIds(cfg: Record<string, string>): number[] {
  return parseCsvIds(cfg.row_actions);
}

/**
 * Resolves configured row-action IDs into enabled manual automations the
 * current user is permitted to run, preserving configured order.
 */
export function resolveRowActionAutomations(
  ids: readonly number[],
  automations: readonly Automation[],
  override?: { role?: string; username?: string; isAdmin?: boolean },
  allNodes?: readonly TrackrNode[],
): Automation[] {
  if (ids.length === 0 || automations.length === 0) return [];
  const byId = new Map<number, Automation>();
  for (const a of automations) byId.set(a.id, a);
  const out: Automation[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const a = byId.get(id);
    if (!a || !a.enabled || a.trigger.kind !== "manual") continue;
    if (!canRunAutomation(a, override, allNodes)) continue;
    out.push(a);
  }
  return out;
}

/**
 * Resolves all enabled manual automations the current user can run in a row
 * context menu or bulk selection bar: configured `row_actions` first, followed
 * by any other enabled manual automations with `pageContext: true`.
 */
export function resolveContextRowAutomations(
  configuredIds: readonly number[],
  automations: readonly Automation[],
  override?: { role?: string; username?: string; isAdmin?: boolean },
  allNodes?: readonly TrackrNode[],
): Automation[] {
  const out = resolveRowActionAutomations(configuredIds, automations, override, allNodes);
  const seen = new Set(out.map((a) => a.id));
  for (const a of automations) {
    if (seen.has(a.id)) continue;
    if (!a.enabled || a.trigger.kind !== "manual" || !a.trigger.pageContext) continue;
    if (!canRunAutomation(a, override, allNodes)) continue;
    seen.add(a.id);
    out.push(a);
  }
  return out;
}

/**
 * Returns the subset of row actions whose "Only if" trigger filters hold for
 * `node` (automations without trigger filters always apply).
 */
export function rowActionsForNode(
  actions: readonly Automation[],
  node: TrackrNode,
  opts?: {
    allNodes?: TrackrNode[];
    form?: ModelForm;
    formsByModel?: Record<string, ModelForm>;
    collectionNameByNodeId?: ReadonlyMap<number, string>;
    currentUsername?: string;
  },
): Automation[] {
  if (actions.length === 0) return [];
  const out: Automation[] = [];
  for (const a of actions) {
    const filters = a.trigger.filters;
    if (!filters || filters.length === 0) {
      out.push(a);
      continue;
    }
    if (
      matchesFilters(
        node,
        filters,
        opts?.allNodes,
        opts?.form,
        opts?.formsByModel,
        undefined,
        opts?.collectionNameByNodeId,
        opts?.currentUsername ?? "",
      )
    ) {
      out.push(a);
    }
  }
  return out;
}

/** Whether to show a leading `▶` glyph (skipped if the name already starts with an icon/symbol). */
export function rowActionNeedsIcon(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  return /^[A-Za-z0-9]/.test(trimmed);
}
