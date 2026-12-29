// Upcoming event reminders: checks today's dated items with a Time property
// every 30s and fires an in-app toast + optional Browser Notification 15m before start.

import { parseDateRange, type TrackrNode } from "../api";
import { extractNodeTime, formatMinutesLabel } from "../calendarIcal";
import { isoDate } from "../dates";

export const REMINDERS_ENABLED_KEY = "trackr.remindersEnabled.v1";
const REMINDERS_FIRED_KEY = "trackr.remindersFired.v1";
const DATE_KEYS = ["Date", "date", "Due", "due", "Due Date", "due_date", "When", "when", "Start", "start"];

export function loadRemindersEnabled(): boolean {
  try {
    return localStorage.getItem(REMINDERS_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveRemindersEnabled(on: boolean) {
  try {
    localStorage.setItem(REMINDERS_ENABLED_KEY, on ? "1" : "0");
  } catch {
    // ignore
  }
}

function loadFiredSet(todayIso: string): Set<string> {
  try {
    const raw = localStorage.getItem(REMINDERS_FIRED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as { day?: string; keys?: string[] };
    if (parsed.day !== todayIso || !Array.isArray(parsed.keys)) return new Set();
    return new Set(parsed.keys);
  } catch {
    return new Set();
  }
}

function saveFiredSet(todayIso: string, set: Set<string>) {
  try {
    localStorage.setItem(REMINDERS_FIRED_KEY, JSON.stringify({ day: todayIso, keys: [...set] }));
  } catch {
    // ignore
  }
}

/** Pure scan: returns items starting between now and now + leadMinutes today. */
export function findDueReminders(
  nodes: TrackrNode[],
  now: Date,
  leadMinutes = 15,
): { node: TrackrNode; key: string; startMin: number; label: string }[] {
  const todayIso = isoDate(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const due: { node: TrackrNode; key: string; startMin: number; label: string }[] = [];

  for (const n of nodes) {
    if (n.props._trashed || n.props._template) continue;
    let matchesToday = false;
    for (const dk of DATE_KEYS) {
      const span = parseDateRange(n.props[dk]);
      if (span && span.start === todayIso) {
        matchesToday = true;
        break;
      }
    }
    if (!matchesToday) continue;
    const t = extractNodeTime(n);
    if (t.startMin === null) continue;
    const delta = t.startMin - nowMin;
    if (delta >= -1 && delta <= leadMinutes) {
      due.push({
        node: n,
        key: `${todayIso}:${n.id}:${t.startMin}`,
        startMin: t.startMin,
        label: t.label || formatMinutesLabel(t.startMin),
      });
    }
  }
  return due;
}

export function startReminderWatcher(opts: {
  getNodes: () => TrackrNode[];
  onNotify: (msg: string) => void;
  onOpenNode?: (node: TrackrNode) => void;
}): () => void {
  if (typeof window === "undefined") return () => {};

  const tick = () => {
    if (typeof document !== "undefined" && (document.hidden || document.visibilityState === "hidden")) return;
    if (!loadRemindersEnabled()) return;
    const now = new Date();
    const todayIso = isoDate(now);
    const fired = loadFiredSet(todayIso);
    const due = findDueReminders(opts.getNodes(), now, 15);
    let changed = false;

    for (const item of due) {
      if (fired.has(item.key)) continue;
      fired.add(item.key);
      changed = true;
      const msg = `Reminder: ${item.node.title || "Upcoming event"} · ${item.label}`;
      opts.onNotify(msg);
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const notif = new Notification(item.node.title || "Trackr Reminder", {
            body: `Starting at ${item.label}`,
            tag: item.key,
          });
          notif.onclick = () => {
            window.focus();
            opts.onOpenNode?.(item.node);
          };
        } catch {
          // ignore notification errors in restricted contexts
        }
      }
    }

    if (changed) saveFiredSet(todayIso, fired);
  };

  const timer = window.setInterval(tick, 30_000);
  const boot = window.setTimeout(tick, 3_000);
  return () => {
    window.clearInterval(timer);
    window.clearTimeout(boot);
  };
}
