// Persistent live Focus / Time Tracker store for any Trackr page.
// Elapsed time logs directly into the page's Hours / Duration property.

import { createSignal } from "solid-js";
import type { PropValue, TrackrNode } from "../api";

export interface ActivePageTimer {
  nodeId: number;
  nodeTitle: string;
  startedAt: number;
  accumulatedMs: number;
  paused: boolean;
}

const TIMER_STORAGE_KEY = "trackr.activeTimer.v1";

function loadStoredTimer(): ActivePageTimer | null {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<ActivePageTimer>;
    if (
      typeof p.nodeId === "number" &&
      p.nodeId > 0 &&
      typeof p.startedAt === "number" &&
      typeof p.accumulatedMs === "number"
    ) {
      return {
        nodeId: p.nodeId,
        nodeTitle: typeof p.nodeTitle === "string" ? p.nodeTitle : "Untitled",
        startedAt: p.startedAt,
        accumulatedMs: Math.max(0, p.accumulatedMs),
        paused: Boolean(p.paused),
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function persistTimer(t: ActivePageTimer | null): void {
  try {
    if (!t) localStorage.removeItem(TIMER_STORAGE_KEY);
    else localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(t));
  } catch {
    // ignore storage errors
  }
}

const [activeTimerSignal, setActiveTimerSignal] = createSignal<ActivePageTimer | null>(loadStoredTimer());
const [timerTick, setTimerTick] = createSignal(Date.now());
let intervalId: ReturnType<typeof setInterval> | null = null;

function ensureTicker() {
  const cur = activeTimerSignal();
  if (cur && !cur.paused) {
    if (intervalId === null) {
      intervalId = setInterval(() => setTimerTick(Date.now()), 1000);
    }
  } else if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

ensureTicker();

export function activePageTimer(): ActivePageTimer | null {
  return activeTimerSignal();
}

export function currentTimerNow(): number {
  return timerTick();
}

export function elapsedTimerMs(t: ActivePageTimer | null, now = timerTick()): number {
  if (!t) return 0;
  return t.paused ? t.accumulatedMs : t.accumulatedMs + Math.max(0, now - t.startedAt);
}

export function formatTimerClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function startPageTimer(node: { id: number; title: string }, now = Date.now()): ActivePageTimer {
  const next: ActivePageTimer = {
    nodeId: node.id,
    nodeTitle: node.title || "Untitled",
    startedAt: now,
    accumulatedMs: 0,
    paused: false,
  };
  setActiveTimerSignal(next);
  setTimerTick(now);
  persistTimer(next);
  ensureTicker();
  return next;
}

export function pausePageTimer(now = Date.now()): void {
  const cur = activeTimerSignal();
  if (!cur || cur.paused) return;
  const next: ActivePageTimer = {
    ...cur,
    accumulatedMs: cur.accumulatedMs + Math.max(0, now - cur.startedAt),
    startedAt: now,
    paused: true,
  };
  setActiveTimerSignal(next);
  setTimerTick(now);
  persistTimer(next);
  ensureTicker();
}

export function resumePageTimer(now = Date.now()): void {
  const cur = activeTimerSignal();
  if (!cur || !cur.paused) return;
  const next: ActivePageTimer = {
    ...cur,
    startedAt: now,
    paused: false,
  };
  setActiveTimerSignal(next);
  setTimerTick(now);
  persistTimer(next);
  ensureTicker();
}

export function discardPageTimer(): void {
  setActiveTimerSignal(null);
  persistTimer(null);
  ensureTicker();
}

export function restorePageTimer(timer: ActivePageTimer, now = Date.now()): void {
  const next: ActivePageTimer = {
    ...timer,
    startedAt: timer.paused ? timer.startedAt : now,
  };
  setActiveTimerSignal(next);
  setTimerTick(now);
  persistTimer(next);
  ensureTicker();
}

/**
 * Computes the property update to log `elapsedMs` onto `node`:
 * reuses an existing Hours / Duration / Time Spent numeric property if present,
 * otherwise logs to `Hours` (rounded to 2 decimals, minimum 0.01h).
 */
export function computeLoggedHoursPatch(
  node: TrackrNode,
  elapsedMs: number,
): { key: string; value: PropValue; addedHours: number; totalHours: number } {
  const rawHours = Math.max(0.01, Math.round((elapsedMs / 3_600_000) * 100) / 100);
  const existingKey =
    Object.keys(node.props).find((k) => /^(hours|hrs|time\s*spent|logged\s*hours|duration)$/i.test(k)) ??
    "Hours";
  const prevRaw = node.props[existingKey];
  const prevNum =
    typeof prevRaw === "number"
      ? prevRaw
      : typeof prevRaw === "string" && prevRaw.trim() !== "" && Number.isFinite(Number(prevRaw))
        ? Number(prevRaw)
        : 0;
  const totalHours = Math.round((prevNum + rawHours) * 100) / 100;
  return {
    key: existingKey,
    value: totalHours,
    addedHours: rawHours,
    totalHours,
  };
}
