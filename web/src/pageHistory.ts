import { loadVaultItem, saveVaultItem, vaultKey } from "./workspacePrefs";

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

// In-memory throttle guard so 600ms autosaves skip localStorage.getItem + JSON.parse
// whenever the page hasn't crossed the 45s / 120-char snapshot threshold.
const lastSnapMeta = new Map<string, { ts: number; title: string; body_md: string }>();

// Kept per vault (loadVaultItem): page ids repeat across vaults.
function storageKey(nodeId: number): string {
  return `trackr_page_history_v1_${nodeId}`;
}

export function loadPageSnapshots(nodeId: number): PageSnapshot[] {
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

export function savePageSnapshot(
  nodeId: number,
  title: string,
  body_md: string,
  opts?: { force?: boolean; label?: string },
): PageSnapshot[] {
  const vk = vaultKey(storageKey(nodeId));
  const now = Date.now();
  if (!opts?.force) {
    const meta = lastSnapMeta.get(vk);
    if (meta) {
      if (meta.body_md === body_md && meta.title === title) return [];
      const deltaChars = Math.abs(body_md.length - meta.body_md.length);
      if (now - meta.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
        return [];
      }
    }
  }
  const existing = loadPageSnapshots(nodeId);
  const latest = existing[0];

  if (!opts?.force && latest) {
    lastSnapMeta.set(vk, { ts: latest.ts, title: latest.title, body_md: latest.body_md });
    if (latest.body_md === body_md && latest.title === title) {
      return existing;
    }
    const deltaChars = Math.abs(body_md.length - latest.body_md.length);
    if (now - latest.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
      return existing;
    }
  }

  const snap: PageSnapshot = {
    id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
    ts: now,
    title,
    body_md,
    label: opts?.label,
  };
  const next = [snap, ...existing].slice(0, MAX_SNAPSHOTS_PER_NODE);
  lastSnapMeta.set(vk, { ts: now, title, body_md });
  if (lastSnapMeta.size > 64) {
    const first = lastSnapMeta.keys().next().value;
    if (first !== undefined) lastSnapMeta.delete(first);
  }
  try {
    localStorage.setItem(vk, JSON.stringify(next));
  } catch {
    // Quota exceeded — trim older half and retry once
    saveVaultItem(storageKey(nodeId), JSON.stringify(next.slice(0, 8)));
  }
  return next;
}

export function deletePageSnapshot(nodeId: number, snapId: string): PageSnapshot[] {
  lastSnapMeta.delete(vaultKey(storageKey(nodeId)));
  const next = loadPageSnapshots(nodeId).filter((s) => s.id !== snapId);
  saveVaultItem(storageKey(nodeId), JSON.stringify(next));
  return next;
}

/**
 * Compute a clean line-by-line diff (LCS for typical documents, linear fallback for huge files).
 */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText === "" ? [] : oldText.split(/\r?\n/);
  const b = newText === "" ? [] : newText.split(/\r?\n/);

  if (a.length * b.length > 400_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < a.length && i < b.length && a[i] === b[i]) {
        out.push({ kind: "same", text: a[i] });
      } else {
        if (i < a.length) out.push({ kind: "del", text: a[i] });
        if (i < b.length) out.push({ kind: "add", text: b[i] });
      }
    }
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < m) {
    out.push({ kind: "del", text: a[i++] });
  }
  while (j < n) {
    out.push({ kind: "add", text: b[j++] });
  }
  return out;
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

export function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
