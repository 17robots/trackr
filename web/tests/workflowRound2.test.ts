import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import {
  computeLoggedHoursPatch,
  discardPageTimer,
  elapsedTimerMs,
  formatTimerClock,
  pausePageTimer,
  resumePageTimer,
  startPageTimer,
} from "../src/app/timeTracker";
import { buildTimeBlockResizePatch } from "../src/calendarIcal";
import { buildTableSubItemTree } from "../src/collection/collectionHelpers";
import { nextMondayIso, parseIsoDay, quickDeferTargets } from "../src/dates";
import {
  addPageComment,
  deletePageComment,
  parsePageComments,
  serializePageComments,
  toggleResolvePageComment,
} from "../src/pageComments";
import { parseQuickCaptureInput } from "../src/paletteHelpers";
import {
  computeDependencyCascadeShifts,
  computeTimelineDependencies,
} from "../src/timelineDeps";
import { loadSpellcheckEnabled, saveSpellcheckEnabled } from "../src/workspacePrefs";

function mkNode(over: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    updated_at: "2026-03-31T10:00:00Z",
    models: [],
    props: {},
    ...over,
  };
}

describe("Editor Spellcheck Preference", () => {
  test("defaults to enabled and toggles cleanly", () => {
    const store = new Map<string, string>();
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });
    try {
      expect(loadSpellcheckEnabled()).toBe(true);
      saveSpellcheckEnabled(false);
      expect(loadSpellcheckEnabled()).toBe(false);
      saveSpellcheckEnabled(true);
      expect(loadSpellcheckEnabled()).toBe(true);
    } finally {
      if (origDesc) Object.defineProperty(globalThis, "localStorage", origDesc);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe("Defer / Snooze & Natural-Language Quick Capture", () => {
  test("nextMondayIso and quickDeferTargets compute accurate snooze dates", () => {
    // 2026-03-31 is Tuesday -> next Monday is 2026-04-06
    expect(nextMondayIso("2026-03-31")).toBe("2026-04-06");
    // Monday -> next Monday is +7 days
    expect(nextMondayIso("2026-03-30")).toBe("2026-04-06");
    // Sunday -> next Monday is tomorrow (+1 day)
    expect(nextMondayIso("2026-04-05")).toBe("2026-04-06");

    const targets = quickDeferTargets("2026-03-31");
    expect(targets.map((t) => t.iso)).toEqual(["2026-04-01", "2026-04-06", "2026-04-07"]);
  });

  test("parseQuickCaptureInput supports @YYYY-MM-DD, @tomorrow, !urgent, !p1, eow, eom", () => {
    const tue = new Date(2026, 2, 31, 9, 0, 0); // Tue Mar 31 2026
    const r1 = parseQuickCaptureInput("Ship release @2026-04-10 !urgent #launch", [], [], null, null, tue);
    expect(r1.title).toBe("Ship release");
    expect(r1.due).toBe("2026-04-10");
    expect(r1.priority).toBe("urgent");
    expect(r1.tags).toEqual(["launch"]);

    const r2 = parseQuickCaptureInput("Send deck @tomorrow !p1 2pm", [], [], null, null, tue);
    expect(r2.title).toBe("Send deck");
    expect(r2.due).toBe("2026-04-01");
    expect(r2.priority).toBe("urgent");
    expect(r2.time).toBe("2:00 PM");

    const r3 = parseQuickCaptureInput("Weekly wrap eow", [], [], null, null, tue);
    expect(r3.due).toBe("2026-04-03"); // Friday of that week

    const r4 = parseQuickCaptureInput("Close books eom", [], [], null, null, new Date(2026, 1, 10, 9, 0, 0));
    expect(r4.due).toBe("2026-02-28");
  });
});

describe("Table Inline Sub-Items", () => {
  test("builds cycle-safe hierarchy with child progress counts and expand/collapse", () => {
    const epic = mkNode({ id: 1, title: "Epic A" });
    const sub1 = mkNode({ id: 2, title: "Sub 1", props: { Parent: 1, Done: true } });
    const sub2 = mkNode({ id: 3, title: "Sub 2", props: { Parent: 1, Done: false } });
    const grand = mkNode({ id: 4, title: "Grandchild", props: { Parent: 3 } });
    const rows = [epic, sub1, sub2, grand];

    const collapsed = buildTableSubItemTree(rows, "Parent", new Set());
    expect(collapsed.map((r) => [r.node.id, r.depth, r.childCount, r.doneCount])).toEqual([
      [1, 0, 2, 1],
    ]);

    const expanded = buildTableSubItemTree(rows, "Parent", new Set([1, 3]));
    expect(expanded.map((r) => [r.node.id, r.depth, r.childCount, r.doneCount])).toEqual([
      [1, 0, 2, 1],
      [2, 1, 0, 0],
      [3, 1, 1, 0],
      [4, 2, 0, 0],
    ]);
  });
});

describe("Timeline Dependencies & Cascade Shifting", () => {
  test("detects schedule conflicts and cascades downstream dependents transitively", () => {
    const a = mkNode({ id: 1, title: "Design" });
    const b = mkNode({ id: 2, title: "Build", props: { "Depends on": 1 } });
    const c = mkNode({ id: 3, title: "QA", props: { "Depends on": 2 } });

    const scheduled = [
      { node: a, start: parseIsoDay("2026-04-01")!, end: parseIsoDay("2026-04-05")! },
      { node: b, start: parseIsoDay("2026-04-04")!, end: parseIsoDay("2026-04-07")! }, // overlaps A!
      { node: c, start: parseIsoDay("2026-04-08")!, end: parseIsoDay("2026-04-10")! },
    ];

    const graph = computeTimelineDependencies(scheduled, "Depends on");
    expect(graph.edges.length).toBe(2);
    expect(graph.conflictNodeIds.has(2)).toBe(true);
    expect(graph.conflictNodeIds.has(3)).toBe(false);

    // Move A so it finishes on 2026-04-06 -> B shifts to Apr 7..Apr 10, C shifts to Apr 11..Apr 13
    const shifts = computeDependencyCascadeShifts(
      scheduled,
      1,
      parseIsoDay("2026-04-06")!,
      "Depends on",
    );
    expect(shifts.map((s) => s.node.id)).toEqual([2, 3]);
    expect(shifts[0].nextStart.getDate()).toBe(7);
    expect(shifts[0].nextEnd.getDate()).toBe(10);
    expect(shifts[1].nextStart.getDate()).toBe(11);
    expect(shifts[1].nextEnd.getDate()).toBe(13);
  });
});

describe("Calendar Time-Block Resize & Live Time Tracker", () => {
  test("buildTimeBlockResizePatch snaps to 15-min increments and syncs Hours", () => {
    const ev = mkNode({ id: 10, title: "Deep Work", props: { Time: "9:00 AM", Hours: 1 } });
    const patch = buildTimeBlockResizePatch(ev, "Date", 9 * 60, 10 * 60 + 30);
    expect(patch.Time).toBe("9:00 AM - 10:30 AM");
    expect(patch.Hours).toBe(1.5);
  });

  test("live page timer tracks pause/resume and logs cumulative Hours cleanly", () => {
    const task = mkNode({ id: 20, title: "Write spec", props: { Hours: 1.25 } });
    const t0 = 1_700_000_000_000;
    startPageTimer(task, t0);
    pausePageTimer(t0 + 30 * 60_000); // 30m
    resumePageTimer(t0 + 40 * 60_000);
    const ms = elapsedTimerMs(
      { nodeId: 20, nodeTitle: "Write spec", startedAt: t0 + 40 * 60_000, accumulatedMs: 30 * 60_000, paused: false },
      t0 + 55 * 60_000,
    );
    expect(ms).toBe(45 * 60_000);
    expect(formatTimerClock(ms)).toBe("45:00");

    const logPatch = computeLoggedHoursPatch(task, ms);
    expect(logPatch.key).toBe("Hours");
    expect(logPatch.addedHours).toBe(0.75);
    expect(logPatch.totalHours).toBe(2);
    discardPageTimer();
  });
});

describe("Lightweight Page Comments", () => {
  test("adds, resolves, deletes, and serializes comments cleanly", () => {
    let list = parsePageComments(undefined);
    expect(list).toEqual([]);

    list = addPageComment(list, "alice", "Looks great @bob!", "2026-03-31T10:00:00Z");
    expect(list.length).toBe(1);
    expect(list[0].author).toBe("alice");
    expect(list[0].resolved).toBe(false);

    const id = list[0].id;
    list = toggleResolvePageComment(list, id);
    expect(list[0].resolved).toBe(true);

    const roundTrip = parsePageComments(serializePageComments(list));
    expect(roundTrip.length).toBe(1);
    expect(roundTrip[0].resolved).toBe(true);

    list = deletePageComment(list, id);
    expect(serializePageComments(list)).toBe("");
  });
});
