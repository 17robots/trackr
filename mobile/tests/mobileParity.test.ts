import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  appendMarkdownTask,
  evaluateMetricWidget,
  evaluateTasksWidget,
  expandQuickAddTaskShortcuts,
  matchesSavedFilters,
  NO_VALUE_OPS,
  parseTaskInlineMeta,
  resolveDashboardScopeNodes,
  rowHolds,
  toggleMarkdownTaskLine,
  type FilterClock,
} from "../src/filterEval";
import { isVisiblePageBlock, type PageBlock, type TrackrNode } from "../src/types";

const FIXED_CLOCK: FilterClock = {
  now: Math.floor(Date.UTC(2026, 4, 20, 12, 0, 0) / 1000), // 2026-05-20 (Wed) UTC
  offset: () => 0,
};

function mkNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "",
    updated_at: "2026-05-20T10:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

describe("Mobile Wave 1-3 parity", () => {
  test("isVisiblePageBlock recognizes tasks and form blocks", () => {
    const mkBlock = (kind: string): PageBlock => ({
      id: 1,
      workspace_id: 1,
      container_id: 10,
      kind,
      config_dcf: "",
    });
    expect(isVisiblePageBlock(mkBlock("tasks"))).toBe(true);
    expect(isVisiblePageBlock(mkBlock("form"))).toBe(true);
    expect(isVisiblePageBlock(mkBlock("metric"))).toBe(true);
    expect(isVisiblePageBlock(mkBlock("automation"))).toBe(false);
  });

  test("NO_VALUE_OPS includes new date operators", () => {
    for (const op of ["is_today_or_overdue", "this_month", "last_week", "last_month"]) {
      expect(NO_VALUE_OPS.has(op)).toBe(true);
    }
  });

  test("recurrence-aware dates, calendar-aligned periods, is_any_of/is_none_of, OR groups, and {{self}}", () => {
    const dailyHabit = mkNode({
      id: 1,
      title: "Morning Walk",
      props: { Date: "2026-05-01", Recurrence: "daily", Status: "Active" },
    });
    const lastWeekNote = mkNode({
      id: 2,
      title: "Sprint Retro",
      props: { Date: "2026-05-14", Status: "Done", Project: "[[99]]" },
    });
    const lastMonthNote = mkNode({
      id: 3,
      title: "April Review",
      props: { Date: "2026-04-15", Status: "Blocked", Project: "Hub Alpha" },
    });

    expect(
      matchesSavedFilters(dailyHabit, [{ field: "Date", op: "is_today", value: "" }], {
        clock: FIXED_CLOCK,
      }),
    ).toBe(true);

    expect(
      matchesSavedFilters(lastWeekNote, [{ field: "Date", op: "last_week", value: "" }], {
        clock: FIXED_CLOCK,
      }),
    ).toBe(true);

    expect(
      matchesSavedFilters(lastMonthNote, [{ field: "Date", op: "last_month", value: "" }], {
        clock: FIXED_CLOCK,
      }),
    ).toBe(true);

    expect(
      matchesSavedFilters(lastMonthNote, [{ field: "Status", op: "is_any_of", value: "Active, Blocked" }], {
        clock: FIXED_CLOCK,
      }),
    ).toBe(true);
    expect(
      matchesSavedFilters(lastMonthNote, [{ field: "Status", op: "is_none_of", value: "Done, Archived" }], {
        clock: FIXED_CLOCK,
      }),
    ).toBe(true);

    // Compound OR group: (Status == Done AND Date is_today) OR (Status == Blocked)
    expect(
      matchesSavedFilters(
        lastMonthNote,
        [
          { field: "Status", op: "is", value: "Done" },
          { field: "Date", op: "is_today", value: "", join: "and" },
          { field: "Status", op: "is", value: "Blocked", join: "or" },
        ],
        { clock: FIXED_CLOCK },
      ),
    ).toBe(true);

    // {{self}} matches both relation IDs and title strings
    expect(
      matchesSavedFilters(lastWeekNote, [{ field: "Project", op: "is", value: "{{self}}" }], {
        clock: FIXED_CLOCK,
        hostPage: { id: 99, title: "Hub Alpha" },
      }),
    ).toBe(true);
    expect(
      matchesSavedFilters(lastMonthNote, [{ field: "Project", op: "is", value: "{{self}}" }], {
        clock: FIXED_CLOCK,
        hostPage: { id: 99, title: "Hub Alpha" },
      }),
    ).toBe(true);
  });

  test("cross-validates core/testdata/filter_vectors.json", () => {
    const raw = readFileSync(join(import.meta.dir, "../../core/testdata/filter_vectors.json"), "utf8");
    const doc = JSON.parse(raw) as {
      clocks: Record<string, { now: number; offset: number }>;
      cases: Array<{
        name: string;
        clock: string;
        item: {
          id?: number;
          title: string;
          updated_at: string;
          created_at?: string;
          props?: Record<string, string | number | boolean>;
          times?: Record<string, string>;
        };
        filters: Array<{ field: string; op: string; value: string; join?: "and" | "or"; disabled?: boolean }>;
        match: boolean;
      }>;
    };

    const clocks = new Map<string, FilterClock>();
    for (const [k, v] of Object.entries(doc.clocks)) {
      clocks.set(k, { now: v.now, offset: () => v.offset });
    }

    let checked = 0;
    for (const c of doc.cases) {
      const clock = clocks.get(c.clock);
      if (!clock) continue;
      // Skip per-field `times` vectors since mobile nodes track updated_at rather than per-field audit times
      if (c.item.times && Object.keys(c.item.times).length > 0) continue;
      const node = mkNode({
        id: c.item.id ?? 1,
        title: c.item.title,
        updated_at: c.item.updated_at,
        props: {
          ...(c.item.created_at ? { created_at: c.item.created_at } : {}),
          ...(c.item.props ?? {}),
        },
      });
      const got = matchesSavedFilters(node, c.filters as never, { clock });
      if (got !== c.match) {
        throw new Error(`Vector failed: ${c.name} (got=${got}, want=${c.match})`);
      }
      checked += 1;
    }
    expect(checked).toBeGreaterThan(80);
  });

  test("evaluateMetricWidget supports unified scope, target progress, and trend sparklines", () => {
    const hiddenColPage = mkNode({
      id: 50,
      title: "My Day Calendar",
      view_mode: "collection",
      props: { _sidebar_hidden: "true" },
    });
    const colBlock: PageBlock = {
      id: 500,
      workspace_id: 1,
      container_id: 50,
      kind: "collection",
      config_dcf: 'title = "My Day"\nscope = "local"',
    };
    const items = [
      mkNode({ id: 51, parent_id: 50, title: "Workout", props: { Date: "2026-05-20", Points: 30 } }),
      mkNode({ id: 52, parent_id: 50, title: "Deep Work", props: { Date: "2026-05-19", Points: 45 } }),
      mkNode({ id: 53, parent_id: 50, title: "Last Week", props: { Date: "2026-05-10", Points: 25 } }),
    ];
    const allNodes = [hiddenColPage, ...items];

    const scoped = resolveDashboardScopeNodes(
      allNodes,
      { scope: "custom", source_collections: "500" },
      { allBlocks: [colBlock] },
    );
    expect(scoped.map((n) => n.id)).toEqual([51, 52, 53]);

    const res = evaluateMetricWidget(
      allNodes,
      {
        scope: "custom",
        source_collections: "500",
        metric: "sum",
        field: "Points",
        target: "200",
        trend_field: "Date",
        trend_window: "7d",
      },
      { allBlocks: [colBlock], clock: FIXED_CLOCK },
    );

    expect(res.value).toBe(100);
    expect(res.targetValue).toBe(200);
    expect(res.targetFormatted).toBe("200");
    expect(res.percent).toBe(50);
    expect(res.trend).not.toBeNull();
    expect(res.trend?.points.length).toBe(7);
    expect(res.trend?.currentTotal).toBe(75);
    expect(res.trend?.previousTotal).toBe(25);
    expect(res.trend?.delta).toBe(50);
  });

  test("evaluateTasksWidget rolls up today items + host page, parses inline metadata, toggles & appends", () => {
    const host = mkNode({
      id: 10,
      title: "My Day",
      body_md: "- [ ] Review PR @2026-05-20 !high #work\n- [x] Coffee",
    });
    const hiddenColPage = mkNode({
      id: 20,
      title: "My Day Calendar",
      view_mode: "collection",
      props: { _sidebar_hidden: "true" },
    });
    const colBlock: PageBlock = {
      id: 200,
      workspace_id: 1,
      container_id: 20,
      kind: "collection",
      config_dcf: 'title = "My Day Calendar"\nscope = "local"',
    };
    const todayEvent = mkNode({
      id: 21,
      parent_id: 20,
      title: "Standup",
      props: { Date: "2026-05-06", Recurrence: "weekly" }, // Wed -> recurs on 2026-05-20
      body_md: "## Agenda\n- [ ] Share status update !urgent #team",
    });
    const tomorrowEvent = mkNode({
      id: 22,
      parent_id: 20,
      title: "Tomorrow Sync",
      props: { Date: "2026-05-21" },
      body_md: "- [ ] Prep slides",
    });

    const res = evaluateTasksWidget(
      [host, hiddenColPage, todayEvent, tomorrowEvent],
      {
        scope: "custom",
        source_collections: "200",
        filter_field: "Date",
        filter_op: "is_today",
        include_self: "true",
      },
      { allBlocks: [colBlock], hostNodeId: host.id, clock: FIXED_CLOCK },
    );

    expect(res.openCount).toBe(2);
    expect(res.completedCount).toBe(1);
    expect(res.tasks.map((t) => t.displayText)).toEqual(["Review PR", "Share status update"]);
    expect(res.tasks[0].dueDate).toBe("2026-05-20");
    expect(res.tasks[0].priority).toBe("high");
    expect(res.tasks[0].tags).toEqual(["work"]);
    expect(res.tasks[1].priority).toBe("urgent");

    const parsed = parseTaskInlineMeta("Ship release @2026-05-20 !p1 #ops");
    expect(parsed.displayText).toBe("Ship release");
    expect(parsed.dueDate).toBe("2026-05-20");
    expect(parsed.priority).toBe("urgent");
    expect(parsed.tags).toEqual(["ops"]);

    expect(expandQuickAddTaskShortcuts("Call dentist @today", FIXED_CLOCK)).toBe("Call dentist @2026-05-20");
    expect(toggleMarkdownTaskLine(host.body_md, 0)).toBe("- [x] Review PR @2026-05-20 !high #work\n- [x] Coffee");
    expect(appendMarkdownTask(host.body_md, "Buy milk")).toBe(
      "- [ ] Review PR @2026-05-20 !high #work\n- [x] Coffee\n- [ ] Buy milk",
    );
  });
});
