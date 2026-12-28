import { describe, expect, test } from "bun:test";
import {
  expandRecurringCalendarInstances,
  parseCalendarRecurrenceRule,
} from "../src/calendarSpan";
import { sortChartSeries } from "../src/CollectionExtraViews";
import {
  ALL_PROPERTY_TYPES,
  inferCollectionFieldType,
  removeFieldFromSavedViews,
  renameFieldInSavedViews,
} from "../src/CollectionPropertiesSheet";
import {
  buildSubItemOptions,
  buildToggledDateRangeValue,
  formatRelationPickerTitle,
  normalizeRelationTargetModel,
  shiftIsoDateFromBase,
} from "../src/CollectionViewConfigSheet";
import {
  computeMobileColSummary,
  exportCollectionToCsv,
  exportCollectionToJson,
  exportCollectionToMarkdown,
} from "../src/databaseDepth";
import { matchesSavedFilters, rowHolds, type FilterClock } from "../src/filterEval";
import {
  evaluateLocalFieldSpec,
  evaluateRollup,
  ROLLUP_AGG_DEFS,
  rollupSpecOf,
} from "../src/formulas";
import { parseBlocksAndFootnotes } from "../src/MarkdownView";
import {
  mergeSyncedBodyPreservingEmbedMarkers,
  stripSyncedEmbedMarkersForEdit,
} from "../src/RichMarkdownExtras";
import type { ModelForm, SavedBaseView, TrackrNode } from "../src/types";

const FIXED_CLOCK: FilterClock = {
  now: Math.floor(Date.UTC(2026, 5, 15, 12, 0, 0) / 1000), // 2026-06-15 UTC
  offset: () => 0,
};

function mkNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    updated_at: "2026-06-15T10:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

describe("Track 1C: Date Range Shift & Sub-items / Relation Picker Fixes", () => {
  test("shifts + End date relative to parsed start date instead of today", () => {
    // Future date must NOT produce an inverted range pointing back to tomorrow
    expect(buildToggledDateRangeValue("2027-08-15")).toBe("2027-08-15 -> 2027-08-16");
    // Past date shifts +1 day from that past date
    expect(buildToggledDateRangeValue("2024-02-28")).toBe("2024-02-28 -> 2024-02-29");
    // Year rollover
    expect(buildToggledDateRangeValue("2026-12-31")).toBe("2026-12-31 -> 2027-01-01");
    // Preserves HH:MM when time is active
    expect(buildToggledDateRangeValue("2027-03-10T09:00")).toBe(
      "2027-03-10T09:00 -> 2027-03-11T17:00",
    );
    // Toggling off an existing range strips back to start date
    expect(buildToggledDateRangeValue("2027-08-15 -> 2027-08-20")).toBe("2027-08-15");
    expect(shiftIsoDateFromBase("2026-01-31", 1)).toBe("2026-02-01");
  });

  test("buildSubItemOptions merges collection-local specs and attached ModelForm relation fields", () => {
    const modelForm: ModelForm = {
      model: "Task",
      version: 1,
      fields: [
        {
          name: "ParentTask",
          widget: "relation",
          relation_model: "Task",
          dcf_type: "i64",
          format: "",
          doc: "@relation(Task)",
          required: false,
          default: "",
          min: "",
          max: "",
          choices: [],
        },
        {
          name: "Status",
          widget: "select",
          dcf_type: "string",
          format: "",
          doc: "",
          required: false,
          default: "",
          min: "",
          max: "",
          choices: ["Todo", "Done"],
        },
      ],
    };
    const opts = buildSubItemOptions(
      [
        { name: "Epic", type: "relation" },
        { name: "ParentTask", type: "relation" }, // duplicate should be deduped
      ],
      undefined,
      modelForm,
    );
    expect(opts.map((o) => o.value)).toEqual(["", "_parent", "Epic", "ParentTask"]);
  });

  test("RelationPickerSheet normalizes 'any' target and omits '(any)' from title", () => {
    expect(normalizeRelationTargetModel("any")).toBe("");
    expect(normalizeRelationTargetModel("ANY")).toBe("");
    expect(normalizeRelationTargetModel("  ")).toBe("");
    expect(normalizeRelationTargetModel("Project")).toBe("Project");

    expect(formatRelationPickerTitle("Link Project", "any")).toBe("Link Project");
    expect(formatRelationPickerTitle("Link Project", "")).toBe("Link Project");
    expect(formatRelationPickerTitle("Link Project", "Project")).toBe("Link Project (Project)");
  });
});

describe("Track 1C: Calendar Recurrence Expansion (all 6 rules + clamping)", () => {
  test("expands daily and weekdays rules across week/month boundaries", () => {
    const daily = mkNode({
      id: 1,
      title: "Standup",
      props: { Date: "2026-06-29", Recurrence: "daily" },
    });
    const dailyInst = expandRecurringCalendarInstances(daily, "2026-06-29", "2026-07-02");
    expect(dailyInst.map((i) => i.start)).toEqual([
      "2026-06-29",
      "2026-06-30",
      "2026-07-01",
      "2026-07-02",
    ]);
    expect(dailyInst[0].isOriginal).toBe(true);
    expect(dailyInst[1].isOriginal).toBe(false);

    // 2026-06-12 is Fri, 13 Sat, 14 Sun, 15 Mon, 16 Tue
    const wkday = mkNode({
      id: 2,
      title: "Deep Work",
      props: { Date: "2026-06-12", frequency: "weekdays" },
    });
    const wkInst = expandRecurringCalendarInstances(wkday, "2026-06-12", "2026-06-16");
    expect(wkInst.map((i) => i.start)).toEqual(["2026-06-12", "2026-06-15", "2026-06-16"]);
  });

  test("expands weekly and biweekly rules including multi-month ranges and custom frequency prop", () => {
    const weekly = mkNode({
      id: 3,
      title: "Weekly Sync",
      props: { Date: "2026-05-25", Repeat: "weekly" },
    });
    const wkRange = expandRecurringCalendarInstances(weekly, "2026-06-01", "2026-06-22");
    expect(wkRange.map((i) => i.start)).toEqual([
      "2026-06-01",
      "2026-06-08",
      "2026-06-15",
      "2026-06-22",
    ]);

    const biweekly = mkNode({
      id: 4,
      title: "Sprint Demo",
      props: { Date: "2026-05-04", Frequency: "biweekly" },
    });
    const biRange = expandRecurringCalendarInstances(biweekly, "2026-05-28", "2026-07-05");
    expect(biRange.map((i) => i.start)).toEqual(["2026-06-01", "2026-06-15", "2026-06-29"]);
  });

  test("expands monthly and yearly with month-end clamping (Jan 31 -> Feb 28/29 -> Mar 31)", () => {
    const monthly = mkNode({
      id: 5,
      title: "Month-End Close",
      props: { Date: "2026-01-31", Recurrence: "monthly" },
    });
    const m2026 = expandRecurringCalendarInstances(monthly, "2026-01-01", "2026-04-30");
    expect(m2026.map((i) => i.start)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);

    // Leap year Feb 29 clamping on monthly & yearly
    const leapMonthly = mkNode({
      id: 6,
      title: "Leap Monthly",
      props: { Date: "2028-01-31", Recurrence: "monthly" },
    });
    expect(
      expandRecurringCalendarInstances(leapMonthly, "2028-01-01", "2028-03-31").map((i) => i.start),
    ).toEqual(["2028-01-31", "2028-02-29", "2028-03-31"]);

    const leapYearly = mkNode({
      id: 7,
      title: "Leap Anniversary",
      props: { Date: "2024-02-29", Recurrence: "yearly" },
    });
    expect(
      expandRecurringCalendarInstances(leapYearly, "2024-01-01", "2028-12-31").map((i) => i.start),
    ).toEqual(["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
  });

  test("preserves multi-day duration on recurring instances and parses rule aliases", () => {
    expect(parseCalendarRecurrenceRule("fortnightly")).toBe("biweekly");
    expect(parseCalendarRecurrenceRule("mon-fri")).toBe("weekdays");
    expect(parseCalendarRecurrenceRule("annually")).toBe("yearly");

    const multiDay = mkNode({
      id: 8,
      title: "2-Day Workshop",
      props: { Date: "2026-06-01 -> 2026-06-02", Recurrence: "weekly" },
    });
    const inst = expandRecurringCalendarInstances(multiDay, "2026-06-08", "2026-06-16");
    expect(inst.map((i) => ({ start: i.start, end: i.end }))).toEqual([
      { start: "2026-06-08", end: "2026-06-09" },
      { start: "2026-06-15", end: "2026-06-16" },
    ]);
  });
});

describe("Track 1C: Extra 6 Rollup Aggregations & Local Formula/Rollup Specs", () => {
  test("evaluates all 6 new rollup aggregations alongside existing 6", () => {
    expect(ROLLUP_AGG_DEFS.length).toBe(12);
    const parent = mkNode({ id: 100, title: "Q2 Launch", props: { Tasks: "101,102,103,104" } });
    const t1 = mkNode({
      id: 101,
      title: "Design",
      props: { Tag: "UI", Done: true, Due: "2026-06-10", Points: 5 },
    });
    const t2 = mkNode({
      id: 102,
      title: "API",
      props: { Tag: "Backend", Done: true, Due: "2026-06-02", Points: 8 },
    });
    const t3 = mkNode({
      id: 103,
      title: "QA",
      props: { Tag: "UI", Done: false, Due: "2026-06-22", Points: 3 },
    });
    const t4 = mkNode({
      id: 104,
      title: "Docs",
      props: { Tag: "", Done: false, Points: 2 },
    });
    const all = [parent, t1, t2, t3, t4];

    expect(
      evaluateRollup(parent, { relation: "Tasks", agg: "show_original", prop: "Tag" }, all).display,
    ).toBe("UI, Backend, UI");
    expect(
      evaluateRollup(parent, { relation: "Tasks", agg: "show_unique", prop: "Tag" }, all).display,
    ).toBe("UI, Backend");
    expect(
      evaluateRollup(parent, { relation: "Tasks", agg: "count_empty", prop: "Tag" }, all).display,
    ).toBe("1");
    expect(
      evaluateRollup(parent, { relation: "Tasks", agg: "percent_checked", prop: "Done" }, all),
    ).toMatchObject({ display: "50%", numeric: 50, percent: 50 });
    expect(
      evaluateRollup(parent, { relation: "Tasks", agg: "earliest_date", prop: "Due" }, all).display,
    ).toBe("2026-06-02");
    expect(
      evaluateRollup(parent, { relation: "Tasks", agg: "latest_date", prop: "Due" }, all).display,
    ).toBe("2026-06-22");

    // Verify @rollup parser recognizes new agg names
    expect(rollupSpecOf({ doc: "@rollup(relation=Tasks, agg=earliest_date, prop=Due)" })).toEqual({
      relation: "Tasks",
      agg: "earliest_date",
      prop: "Due",
    });

    // Collection-local formula & rollup evaluation
    const row = mkNode({ id: 200, title: "Item", props: { Price: 25, Qty: 4, Tasks: "101,102" } });
    expect(
      evaluateLocalFieldSpec(row, { name: "Total", type: "formula", formulaExpr: "Price * Qty" }, all)?.display,
    ).toBe("100");
    expect(
      evaluateLocalFieldSpec(
        row,
        { name: "TaskPoints", type: "rollup", rollupRelation: "Tasks", rollupAgg: "sum", rollupProp: "Points" },
        all,
      )?.display,
    ).toBe("13");
  });
});

describe("Track 1C: Filter Operators (does_not_contain, >=, <=) & Compound AND/OR", () => {
  test("evaluates does_not_contain, >=, <= on text, numbers, and dates", () => {
    expect(
      rowHolds("Alpha release", { field: "title", op: "does_not_contain", value: "beta" }, FIXED_CLOCK),
    ).toBe(true);
    expect(
      rowHolds("Beta release", { field: "title", op: "does_not_contain", value: "beta" }, FIXED_CLOCK),
    ).toBe(false);

    expect(rowHolds("10", { field: "Score", op: ">=", value: "10" }, FIXED_CLOCK)).toBe(true);
    expect(rowHolds("11", { field: "Score", op: ">=", value: "10" }, FIXED_CLOCK)).toBe(true);
    expect(rowHolds("9", { field: "Score", op: ">=", value: "10" }, FIXED_CLOCK)).toBe(false);

    expect(rowHolds("10", { field: "Score", op: "<=", value: "10" }, FIXED_CLOCK)).toBe(true);
    expect(rowHolds("5", { field: "Score", op: "<=", value: "10" }, FIXED_CLOCK)).toBe(true);
    expect(rowHolds("12", { field: "Score", op: "<=", value: "10" }, FIXED_CLOCK)).toBe(false);

    expect(
      rowHolds("2026-06-15", { field: "Due", op: ">=", value: "2026-06-15" }, FIXED_CLOCK),
    ).toBe(true);
    expect(
      rowHolds("2026-06-14", { field: "Due", op: "<=", value: "2026-06-15" }, FIXED_CLOCK),
    ).toBe(true);

    const node = mkNode({
      id: 1,
      title: "Important Task",
      props: { Status: "Open", Score: 15, Project: "[[42]]" },
    });
    expect(
      matchesSavedFilters(
        node,
        [
          { field: "Status", op: "is", value: "Done" },
          { field: "Score", op: ">=" as never, value: "15", join: "or" },
          { field: "title", op: "does_not_contain" as never, value: "Archived", join: "and" },
        ],
        { clock: FIXED_CLOCK },
      ),
    ).toBe(true);
  });
});

describe("Track 1C: Saved View Field Rename/Remove, Chart Line Order, Property Types", () => {
  test("renameFieldInSavedViews & removeFieldFromSavedViews cover tableSubItemField, highlightRules, calendarSummaryCol & extra views", () => {
    const view: SavedBaseView = {
      id: "v1",
      name: "Main",
      type: "table",
      tableSubItemField: "Parent",
      boardSwimlaneBy: "Parent",
      dependsOnField: "Parent",
      calendarSummaryCol: "Parent",
      matrixRowField: "Parent",
      treeParentField: "Parent",
      graphEdgeField: "Parent",
      highlightRules: [{ id: "h1", field: "Parent", op: "is_not_empty", value: "", color: "blue" }],
      colOrder: ["Parent", "Status"],
      hiddenCols: ["Parent"],
    };

    const renamed = renameFieldInSavedViews([view], "Parent", "ParentItem")[0];
    expect(renamed.tableSubItemField).toBe("ParentItem");
    expect(renamed.boardSwimlaneBy).toBe("ParentItem");
    expect(renamed.dependsOnField).toBe("ParentItem");
    expect(renamed.calendarSummaryCol).toBe("ParentItem");
    expect(renamed.matrixRowField).toBe("ParentItem");
    expect(renamed.treeParentField).toBe("ParentItem");
    expect(renamed.graphEdgeField).toBe("ParentItem");
    expect(renamed.highlightRules?.[0].field).toBe("ParentItem");

    const removed = removeFieldFromSavedViews([renamed], "ParentItem")[0];
    expect(removed.tableSubItemField).toBeUndefined();
    expect(removed.boardSwimlaneBy).toBeUndefined();
    expect(removed.dependsOnField).toBeUndefined();
    expect(removed.calendarSummaryCol).toBeUndefined();
    expect(removed.matrixRowField).toBeUndefined();
    expect(removed.treeParentField).toBeUndefined();
    expect(removed.graphEdgeField).toBeUndefined();
    expect(removed.highlightRules).toBeUndefined();
    expect(removed.colOrder).toEqual(["Status"]);
  });

  test("ALL_PROPERTY_TYPES includes phone, formula, and rollup", () => {
    const types = ALL_PROPERTY_TYPES.map((t) => t.type);
    expect(types).toContain("phone");
    expect(types).toContain("formula");
    expect(types).toContain("rollup");
    expect(inferCollectionFieldType("Phone", undefined, null, [])).toBe("phone");
  });

  test("sortChartSeries preserves chronological/natural X-axis order for line charts and sorts descending for bar charts", () => {
    const pts = [
      { label: "2026-06-03", value: 10 },
      { label: "2026-06-01", value: 50 },
      { label: "2026-06-02", value: 25 },
    ];
    expect(sortChartSeries(pts, "line").map((p) => p.label)).toEqual([
      "2026-06-01",
      "2026-06-02",
      "2026-06-03",
    ]);
    expect(sortChartSeries(pts, "bar").map((p) => p.label)).toEqual([
      "2026-06-01",
      "2026-06-02",
      "2026-06-03",
    ]);

    const cats = [
      { label: "Q1", value: 12 },
      { label: "Q2", value: 40 },
      { label: "Q3", value: 20 },
    ];
    // Natural insertion order preserved for non-date/non-numeric line series
    expect(sortChartSeries(cats, "line").map((p) => p.label)).toEqual(["Q1", "Q2", "Q3"]);
    // Descending value order for bar/donut
    expect(sortChartSeries(cats, "bar").map((p) => p.label)).toEqual(["Q2", "Q3", "Q1"]);
  });
});

describe("Track 1C: Collection Export (CSV/JSON/Markdown) & Column Summaries", () => {
  const rows: TrackrNode[] = [
    mkNode({
      id: 1,
      title: 'Alpha, "One"',
      props: { Budget: 100, Done: true, Due: "2026-06-01", Note: "=SUM(A1:A2)" },
    }),
    mkNode({
      id: 2,
      title: "Beta | Pipe",
      props: { Budget: 300, Done: false, Due: "2026-06-11", Note: "Line 1\nLine 2" },
    }),
    mkNode({
      id: 3,
      title: "Gamma",
      props: { Budget: 200, Done: true, Due: "2026-06-06", Note: "-42" },
    }),
  ];

  test("exports CSV with proper quoting & formula-injection neutralization, JSON, and Markdown tables", () => {
    const csv = exportCollectionToCsv(rows, ["Budget", "Note"]);
    const csvLines = csv.split("\n");
    expect(csvLines[0]).toBe("Title,Budget,Note");
    expect(csvLines[1]).toBe('"Alpha, ""One""",100,\'=SUM(A1:A2)');
    expect(csv).toContain("-42"); // plain negative numbers stay unprefixed

    const json = JSON.parse(exportCollectionToJson(rows, ["Budget", "Done"])) as Array<{
      id: number;
      title: string;
      properties: Record<string, string>;
    }>;
    expect(json.length).toBe(3);
    expect(json[0].properties.Budget).toBe("100");
    expect(json[1].title).toBe("Beta | Pipe");

    const md = exportCollectionToMarkdown(rows, ["Budget", "Note"]);
    expect(md).toContain("| Title | Budget | Note |");
    expect(md).toContain("| Beta \\| Pipe | 300 | Line 1 Line 2 |");
  });

  test("computeMobileColSummary supports all numeric, checkbox, and date aggregations", () => {
    expect(computeMobileColSummary(rows, "Budget", "count")).toBe("3");
    expect(computeMobileColSummary(rows, "Budget", "sum")).toBe("Sum 600");
    expect(computeMobileColSummary(rows, "Budget", "avg")).toBe("Avg 200");
    expect(computeMobileColSummary(rows, "Budget", "min")).toBe("Min 100");
    expect(computeMobileColSummary(rows, "Budget", "max")).toBe("Max 300");
    expect(computeMobileColSummary(rows, "Budget", "median")).toBe("Med 200");
    expect(computeMobileColSummary(rows, "Budget", "range")).toBe("Range 200");

    expect(computeMobileColSummary(rows, "Done", "checked")).toBe("2/3 checked");
    expect(computeMobileColSummary(rows, "Done", "unchecked")).toBe("1/3 unchecked");
    expect(computeMobileColSummary(rows, "Done", "pct_checked")).toBe("67% checked");
    expect(computeMobileColSummary(rows, "Done", "pct_unchecked")).toBe("33% unchecked");

    expect(computeMobileColSummary(rows, "Due", "earliest_date")).toBe("2026-06-01");
    expect(computeMobileColSummary(rows, "Due", "latest_date")).toBe("2026-06-11");
    expect(computeMobileColSummary(rows, "Due", "date_range")).toBe("10d");
  });
});

describe("Track 1C: Nested Toggle Parsing & Synced-Block Embed Marker Preservation", () => {
  test("parses nested <details> toggles and preserves inner Markdown blocks", () => {
    const md = [
      "<details open>",
      "<summary>## Release Checklist</summary>",
      "",
      "- [ ] Build iOS",
      "- [x] Run tests",
      "",
      "<details>",
      "<summary>Nested notes</summary>",
      "Inner **bold** detail",
      "</details>",
      "</details>",
    ].join("\n");

    const { blocks } = parseBlocksAndFootnotes(md);
    expect(blocks.length).toBe(1);
    expect(blocks[0].type).toBe("toggle");
    if (blocks[0].type === "toggle") {
      expect(blocks[0].summary).toBe("## Release Checklist");
      expect(blocks[0].defaultOpen).toBe(true);
      const inner = parseBlocksAndFootnotes(blocks[0].body).blocks;
      expect(inner.some((b) => b.type === "list")).toBe(true);
      expect(inner.some((b) => b.type === "toggle")).toBe(true);
    }
  });

  test("preserves <!-- block:... --> and :::trackr-embed ...::: markers when editing synced blocks", () => {
    const original = [
      "<!-- block:10 -->",
      "Original paragraph",
      "",
      ":::trackr-embed 42:::",
      "<!-- block:99 -->",
    ].join("\n");

    const draft = stripSyncedEmbedMarkersForEdit(original);
    expect(draft).toBe("Original paragraph");

    const merged = mergeSyncedBodyPreservingEmbedMarkers(original, "Updated paragraph\n- [x] Done");
    expect(merged).toContain("<!-- block:10 -->");
    expect(merged).toContain("Updated paragraph\n- [x] Done");
    expect(merged).toContain(":::trackr-embed 42:::");
    expect(merged).toContain("<!-- block:99 -->");

    // Does not duplicate markers if user already kept one in the edited text
    const keptOne = mergeSyncedBodyPreservingEmbedMarkers(
      original,
      "<!-- block:10 -->\nEdited inline",
    );
    expect(keptOne.match(/<!-- block:10 -->/g)?.length).toBe(1);
  });
});
