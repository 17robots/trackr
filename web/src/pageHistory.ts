import { computeLineDiff as computeConflictLineDiff } from "./conflicts";
import { loadVaultItem, saveVaultItem, vaultKey } from "./workspacePrefs";
export { formatRelativeTime } from "./dates";

/* ============================================================================
 * Local Page Snapshots & Line Diff Engine
 * ============================================================================ */

export interface PageSnapshot {
  id: string;
  ts: number;
  title: string;
  body_md: string;
  label?: string;
}

type DiffLineKind = "same" | "add" | "del";

interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

const MAX_SNAPSHOTS_PER_NODE = 20;
const AUTO_SNAPSHOT_MIN_INTERVAL_MS = 45_000;
const MAX_SNAP_META_ENTRIES = 64;

function hashBodyCompact(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Compact in-memory throttle guard (hash + length only, never retaining full body_md strings)
// so 600ms autosaves skip localStorage.getItem + JSON.parse whenever below threshold.
const lastSnapMeta = new Map<
  string,
  { ts: number; title: string; bodyLen: number; bodyHash: number }
>();

interface DeferredSnapshotWrite {
  nodeId: number;
  vk: string;
  title: string;
  body_md: string;
  ts: number;
  label?: string;
  cancel: () => void;
}
const pendingDeferredWrites = new Map<string, DeferredSnapshotWrite>();
let historyUnloadHookBound = false;

function recordSnapMeta(vk: string, ts: number, title: string, body_md: string): void {
  lastSnapMeta.delete(vk);
  if (lastSnapMeta.size >= MAX_SNAP_META_ENTRIES) {
    const first = lastSnapMeta.keys().next().value;
    if (first !== undefined) lastSnapMeta.delete(first);
  }
  lastSnapMeta.set(vk, {
    ts,
    title,
    bodyLen: body_md.length,
    bodyHash: hashBodyCompact(body_md),
  });
}

function writeSnapshotSync(
  nodeId: number,
  vk: string,
  title: string,
  body_md: string,
  ts: number,
  opts?: { force?: boolean; label?: string },
): PageSnapshot[] {
  const existing = readPageSnapshotsRaw(nodeId);
  const latest = existing[0];
  const bodyHash = hashBodyCompact(body_md);

  if (!opts?.force && latest) {
    recordSnapMeta(vk, latest.ts, latest.title, latest.body_md);
    if (latest.title === title && latest.body_md.length === body_md.length && hashBodyCompact(latest.body_md) === bodyHash && latest.body_md === body_md) {
      return existing;
    }
    const deltaChars = Math.abs(body_md.length - latest.body_md.length);
    if (ts - latest.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
      return existing;
    }
  }

  const snap: PageSnapshot = {
    id: `${ts}-${Math.random().toString(36).slice(2, 7)}`,
    ts,
    title,
    body_md,
    label: opts?.label,
  };
  const next = [snap, ...existing].slice(0, MAX_SNAPSHOTS_PER_NODE);
  recordSnapMeta(vk, ts, title, body_md);
  try {
    localStorage.setItem(vk, JSON.stringify(next));
  } catch {
    // Quota exceeded — trim older half and retry once
    saveVaultItem(storageKey(nodeId), JSON.stringify(next.slice(0, 8)));
  }
  return next;
}

export function flushPendingPageSnapshots(nodeId?: number): void {
  if (pendingDeferredWrites.size === 0) return;
  if (nodeId !== undefined) {
    const vk = vaultKey(storageKey(nodeId));
    const entry = pendingDeferredWrites.get(vk);
    if (!entry) return;
    entry.cancel();
    pendingDeferredWrites.delete(vk);
    writeSnapshotSync(entry.nodeId, entry.vk, entry.title, entry.body_md, entry.ts, {
      label: entry.label,
    });
    return;
  }
  for (const [vk, entry] of Array.from(pendingDeferredWrites.entries())) {
    entry.cancel();
    pendingDeferredWrites.delete(vk);
    writeSnapshotSync(entry.nodeId, entry.vk, entry.title, entry.body_md, entry.ts, {
      label: entry.label,
    });
  }
}

function ensureHistoryUnloadHook(): void {
  if (historyUnloadHookBound || typeof window === "undefined") return;
  historyUnloadHookBound = true;
  window.addEventListener("pagehide", () => flushPendingPageSnapshots());
  window.addEventListener("beforeunload", () => flushPendingPageSnapshots());
}

// Kept per vault (loadVaultItem): page ids repeat across vaults.
function storageKey(nodeId: number): string {
  return `trackr_page_history_v1_${nodeId}`;
}

function readPageSnapshotsRaw(nodeId: number): PageSnapshot[] {
  try {
    const raw = loadVaultItem(storageKey(nodeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is PageSnapshot =>
        Boolean(s && typeof s.id === "string" && typeof s.ts === "number" && typeof s.body_md === "string"),
    );
  } catch {
    return [];
  }
}

export function loadPageSnapshots(nodeId: number): PageSnapshot[] {
  flushPendingPageSnapshots(nodeId);
  return readPageSnapshotsRaw(nodeId);
}

export function savePageSnapshot(
  nodeId: number,
  title: string,
  body_md: string,
  opts?: { force?: boolean; label?: string },
): PageSnapshot[] {
  const vk = vaultKey(storageKey(nodeId));
  const now = Date.now();
  const bodyHash = hashBodyCompact(body_md);
  if (!opts?.force) {
    const meta = lastSnapMeta.get(vk);
    if (meta) {
      if (meta.bodyLen === body_md.length && meta.bodyHash === bodyHash && meta.title === title) {
        return [];
      }
      const deltaChars = Math.abs(body_md.length - meta.bodyLen);
      if (now - meta.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
        return [];
      }
    }
    // Defer localStorage read/parse/stringify off the synchronous typing autosave path.
    ensureHistoryUnloadHook();
    const prevPending = pendingDeferredWrites.get(vk);
    if (prevPending) prevPending.cancel();
    const run = () => {
      pendingDeferredWrites.delete(vk);
      writeSnapshotSync(nodeId, vk, title, body_md, now, { label: opts?.label });
    };
    let cancel: () => void;
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 1500 });
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = setTimeout(run, 0);
      cancel = () => clearTimeout(id);
    }
    pendingDeferredWrites.set(vk, {
      nodeId,
      vk,
      title,
      body_md,
      ts: now,
      label: opts?.label,
      cancel,
    });
    return [];
  }

  const prevPending = pendingDeferredWrites.get(vk);
  if (prevPending) {
    prevPending.cancel();
    pendingDeferredWrites.delete(vk);
  }
  return writeSnapshotSync(nodeId, vk, title, body_md, now, opts);
}

export function deletePageSnapshot(nodeId: number, snapId: string): PageSnapshot[] {
  const vk = vaultKey(storageKey(nodeId));
  const prevPending = pendingDeferredWrites.get(vk);
  if (prevPending) {
    prevPending.cancel();
    pendingDeferredWrites.delete(vk);
  }
  lastSnapMeta.delete(vk);
  const next = readPageSnapshotsRaw(nodeId).filter((s) => s.id !== snapId);
  saveVaultItem(storageKey(nodeId), JSON.stringify(next));
  return next;
}

/**
 * Compute a clean line-by-line diff using the shared prefix/suffix-trimmed LCS engine.
 */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  if (oldText === "" && newText === "") return [];
  if (oldText === "") return newText.split(/\r?\n/).map((text) => ({ kind: "add", text }));
  if (newText === "") return oldText.split(/\r?\n/).map((text) => ({ kind: "del", text }));
  return computeConflictLineDiff(oldText, newText).lines;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.kind === "add") added++;
    else if (l.kind === "del") removed++;
  }
  return { added, removed };
}
