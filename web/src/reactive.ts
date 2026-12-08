import { createRenderEffect, createSignal, getOwner, onCleanup, untrack } from "solid-js";
import type { ContainerBlock, TrackrNode } from "./api";

/** Shallow element-by-element equality for memoizing stable arrays of primitives or references. */
export function shallowArrayEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

function shallowRecordEqual(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    if (!Object.prototype.hasOwnProperty.call(b, k) || !Object.is(a[k], b[k])) return false;
  }
  return true;
}

/**
 * Structural sharing for live sync refreshes: preserves existing JS object references
 * for unchanged TrackrNodes (and returns `prev` itself if nothing changed at all)
 * so keyed `<For>` lists and `WeakMap` caches skip unchanged rows.
 */
export function reconcileNodesById(prev: TrackrNode[], next: TrackrNode[]): TrackrNode[] {
  if (prev.length === 0) return next;
  const prevById = new Map<number, TrackrNode>();
  for (const n of prev) prevById.set(n.id, n);
  let anyChanged = prev.length !== next.length;
  const out = next.map((n, idx) => {
    const old = prevById.get(n.id);
    if (
      old &&
      old.title === n.title &&
      old.kind === n.kind &&
      old.parent_id === n.parent_id &&
      old.view_mode === n.view_mode &&
      old.body_md === n.body_md &&
      old.updated_at === n.updated_at &&
      shallowArrayEqual(old.models, n.models) &&
      shallowRecordEqual(old.props, n.props)
    ) {
      if (prev[idx] !== old) anyChanged = true;
      return old;
    }
    anyChanged = true;
    return n;
  });
  return anyChanged ? out : prev;
}

/** Structural sharing for ContainerBlock refreshes. */
export function reconcileBlocksById(
  prev: ContainerBlock[],
  next: ContainerBlock[],
): ContainerBlock[] {
  if (prev.length === 0) return next;
  const prevById = new Map<number, ContainerBlock>();
  for (const b of prev) prevById.set(b.id, b);
  let anyChanged = prev.length !== next.length;
  const out = next.map((b, idx) => {
    const old = prevById.get(b.id);
    if (
      old &&
      old.container_id === b.container_id &&
      old.kind === b.kind &&
      old.config_dcf === b.config_dcf &&
      old.x === b.x &&
      old.y === b.y &&
      old.w === b.w &&
      old.h === b.h
    ) {
      if (prev[idx] !== old) anyChanged = true;
      return old;
    }
    anyChanged = true;
    return b;
  });
  return anyChanged ? out : prev;
}

/**
 * O(1) keyed reactive selector for SolidJS 2.0.
 * When `source()` changes from key A to key B, only subscribers of A and B re-run
 * instead of every row/cell in a list or table.
 */
export function createKeySelector<K>(source: () => K): (key: K) => boolean {
  let prevKey: K | undefined;
  let hasPrev = false;
  const subs = new Map<K, { get: () => boolean; set: (v: boolean) => void; count: number }>();

  createRenderEffect(
    () => source(),
    (nextKey) => {
      if (hasPrev && !Object.is(prevKey, nextKey)) {
        subs.get(prevKey as K)?.set(false);
      }
      hasPrev = true;
      prevKey = nextKey;
      subs.get(nextKey)?.set(true);
    },
  );

  return (key: K): boolean => {
    if (!getOwner()) {
      return Object.is(untrack(source), key);
    }
    let entry = subs.get(key);
    if (!entry) {
      const [get, set] = createSignal(Object.is(untrack(source), key));
      entry = { get, set, count: 0 };
      subs.set(key, entry);
    }
    entry.count++;
    onCleanup(() => {
      entry!.count--;
      if (entry!.count <= 0 && subs.get(key) === entry) {
        subs.delete(key);
      }
    });
    return entry.get();
  };
}
