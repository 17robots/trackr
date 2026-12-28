import { describe, expect, test } from "bun:test";
import type { FormField, ModelForm, SavedBaseView, TrackrNode } from "../src/api";
import {
  boardGrouping,
  buildComputedFieldDoc,
  fieldValueOf,
  inferExtendedFieldType,
  propTypeIcon,
  UNASSIGNED_GROUP,
} from "../src/collectionEngine";
import {
  applyMultiSelectBulkMode,
  buildTableSubItemTree,
  formatTableRangeTsv,
  groupNodesByValue,
  inferQuickAddProps,
  removeFieldFromViews,
  renameFieldInViews,
  summarizeColumn,
} from "../src/collection/collectionHelpers";
import { fixedClock, rowHolds } from "../src/filterEval";
import {
  evaluateComputedField,
  evaluateRollup,
  filtersToScript,
  parseExtendedRollupSpec,
} from "../src/formulas";

function makeNode(
  id: number,
  title: string,
  props: TrackrNode["props"] = {},
  parent_id: number | null = null,
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id,
    kind: "page",
    title,
    body_md: "",
    view_mode: "",
    updated_at: "2026-04-01T10:00:00Z",
    models: [],
    props,
  };
}

function makeField(partial: Partial<FormField> & { name: string }): FormField {
  return {
    widget: "text",
    dcf_type: "string",
    format: "",
    doc: "",
    required: false,
    default: "",
    min: "",
    max: "",
    choices: [],
    ...partial,
  };
}

describe("Track 1B — Column summary aggregations", () => {
  test("computes median, range, unchecked, % unchecked, earliest, latest, and date_range", () => {
    const rows = [
      makeNode(1, "A", { score: 10, done: true, due: "2026-04-02" }),
      makeNode(2, "B", { score: 20, done: false, due: "2026-04-10 -> 2026-04-16" }),
      makeNode(3, "C", { score: 50, done: false, due: "2026-04-05" }),
      makeNode(4, "D", { score: 40, done: true }),
    ];

    expect(summarizeColumn(rows, "score", "median", (n) => String(n.props.score ?? ""))).toBe("Med 30");
    expect(summarizeColumn(rows.slice(0, 3), "score", "median", (n) => String(n.props.score ?? ""))).toBe("Med 20");
    expect(summarizeColumn(rows, "score", "range", (n) => String(n.props.score ?? ""))).toBe("Range 40");

    expect(summarizeColumn(rows, "done", "unchecked", (n) => String(n.props.done ?? ""))).toBe("2/4 ☐");
    expect(summarizeColumn(rows, "done", "pct_unchecked", (n) => String(n.props.done ?? ""))).toBe("50% ☐");

    expect(summarizeColumn(rows, "due", "earliest", (n) => String(n.props.due ?? ""))).toBe("Earliest 2026-04-02");
    expect(summarizeColumn(rows, "due", "latest", (n) => String(n.props.due ?? ""))).toBe("Latest 2026-04-16");
    expect(summarizeColumn(rows, "due", "date_range", (n) => String(n.props.due ?? ""))).toBe("14d");
    expect(summarizeColumn([makeNode(9, "Empty")], "due", "date_range", () => "")).toBe("—");
  });

  test("summarizes numeric Formula columns via fieldValueOf", () => {
    const form: ModelForm = {
      model: "LineItem",
      version: 1,
      fields: [
        makeField({ name: "hours", widget: "number", dcf_type: "float" }),
        makeField({ name: "rate", widget: "number", dcf_type: "float" }),
        makeField({ name: "total", doc: "@formula(hours * rate)" }),
      ],
    };
    const rows = [
      makeNode(1, "Design", { hours: 2, rate: 100 }),
      makeNode(2, "Build", { hours: 4, rate: 150 }),
    ];
    const read = (n: TrackrNode) => fieldValueOf(n, "total", rows, form);
    expect(summarizeColumn(rows, "total", "sum", read)).toBe("Sum 800");
    expect(summarizeColumn(rows, "total", "median", read)).toBe("Med 400");
    expect(summarizeColumn(rows, "total", "range", read)).toBe("Range 400");
  });
});

describe("Track 1B — Extended Rollup aggregations & local computed field docs", () => {
  const project = makeNode(10, "Alpha", { tasks: "11, 12, 13" });
  const t1 = makeNode(11, "Spec", { tag: "Backend", checked: true, due: "2026-05-03", notes: "ok" });
  const t2 = makeNode(12, "API", { tag: "Backend", checked: false, due: "2026-05-01 -> 2026-05-12", notes: "" });
  const t3 = makeNode(13, "UI", { tag: "Frontend", checked: true, due: "2026-05-07" });
  const all = [project, t1, t2, t3];

  test("evaluates show_original, show_unique, count_empty, percent_checked, earliest_date, latest_date", () => {
    expect(evaluateRollup(project, { relation: "tasks", agg: "show_original", prop: "tag" }, all).display).toBe(
      "Backend, Backend, Frontend",
    );
    expect(evaluateRollup(project, { relation: "tasks", agg: "show_unique", prop: "tag" }, all).display).toBe(
      "Backend, Frontend",
    );
    const emptyRes = evaluateRollup(project, { relation: "tasks", agg: "count_empty", prop: "notes" }, all);
    expect(emptyRes.numeric).toBe(2);
    expect(emptyRes.display).toBe("2");

    const pctRes = evaluateRollup(project, { relation: "tasks", agg: "percent_checked", prop: "checked" }, all);
    expect(pctRes.percent).toBe(67);
    expect(pctRes.display).toBe("67%");

    expect(evaluateRollup(project, { relation: "tasks", agg: "earliest_date", prop: "due" }, all).display).toBe(
      "2026-05-01",
    );
    expect(evaluateRollup(project, { relation: "tasks", agg: "latest_date", prop: "due" }, all).display).toBe(
      "2026-05-12",
    );
  });

  test("parses extended @rollup doc annotations and builds local computed field docs", () => {
    const doc = buildComputedFieldDoc({
      name: "Earliest Due",
      type: "rollup",
      rollupRelation: "tasks",
      rollupAgg: "earliest_date",
      rollupProp: "due",
    });
    expect(doc).toBe("@rollup(relation=tasks, agg=earliest_date, prop=due)");
    const field = makeField({ name: "Earliest Due", doc });
    expect(inferExtendedFieldType(field)).toBe("rollup");
    expect(propTypeIcon(field)).toBe("Σ");
    expect(parseExtendedRollupSpec(field)).toEqual({
      relation: "tasks",
      agg: "earliest_date",
      prop: "due",
    });
    expect(evaluateComputedField(project, field, all)?.display).toBe("2026-05-01");

    const fDoc = buildComputedFieldDoc({
      name: "Doubled",
      type: "formula",
      formulaExpr: "2 * 21",
    });
    const fField = makeField({ name: "Doubled", doc: fDoc });
    expect(inferExtendedFieldType(fField)).toBe("formula");
    expect(propTypeIcon(fField)).toBe("ƒ");
    expect(evaluateComputedField(project, fField, all)?.display).toBe("42");
  });
});

describe("Track 1B — Filter operators (does_not_contain, gte/lte, calendar_week, next_7_days)", () => {
  // 2026-04-01 is a Wednesday (UTC). Mon=2026-03-30, Sun=2026-04-05.
  const wedClock = fixedClock(Math.floor(Date.UTC(2026, 3, 1, 12, 0, 0) / 1000), 0);

  test("supports does_not_contain, >=, <=, gte, lte", () => {
    expect(rowHolds("Alpha Beta", { field: "title", op: "does_not_contain", value: "gamma" }, wedClock)).toBe(true);
    expect(rowHolds("Alpha Beta", { field: "title", op: "does_not_contain", value: "beta" }, wedClock)).toBe(false);
    expect(rowHolds("", { field: "title", op: "does_not_contain", value: "beta" }, wedClock)).toBe(true);

    expect(rowHolds("10", { field: "score", op: "gte", value: "10" }, wedClock)).toBe(true);
    expect(rowHolds("9", { field: "score", op: ">=", value: "10" }, wedClock)).toBe(false);
    expect(rowHolds("10", { field: "score", op: "lte", value: "10" }, wedClock)).toBe(true);
    expect(rowHolds("11", { field: "score", op: "<=", value: "10" }, wedClock)).toBe(false);
    expect(rowHolds("", { field: "score", op: "lte", value: "10" }, wedClock)).toBe(false);

    expect(rowHolds("2026-04-01", { field: "due", op: ">=", value: "today" }, wedClock)).toBe(true);
    expect(rowHolds("2026-03-31", { field: "due", op: "<=", value: "today" }, wedClock)).toBe(true);
  });

  test("calendar_week aligns to Mon-Sun while this_week and next_7_days keep next-7-days contract", () => {
    // Monday of the same week (Mar 30) matches calendar_week, not next_7_days
    expect(rowHolds("2026-03-30", { field: "due", op: "calendar_week", value: "" }, wedClock)).toBe(true);
    // Sunday of the same week (Apr 5) matches calendar_week
    expect(rowHolds("2026-04-05", { field: "due", op: "calendar_week", value: "" }, wedClock)).toBe(true);
    // Next Monday (Apr 6) does not match calendar_week, but matches next_7_days & this_week
    expect(rowHolds("2026-04-06", { field: "due", op: "calendar_week", value: "" }, wedClock)).toBe(false);
    expect(rowHolds("2026-04-06", { field: "due", op: "next_7_days", value: "" }, wedClock)).toBe(true);
    expect(rowHolds("2026-04-08", { field: "due", op: "this_week", value: "" }, wedClock)).toBe(true);
  });

  test("filtersToScript converts does_not_contain, gte, and lte", () => {
    const script = filtersToScript([
      { id: "1", field: "title", op: "does_not_contain" as any, value: "draft" },
      { id: "2", field: "score", op: "gte" as any, value: "5" },
      { id: "3", field: "score", op: "lte" as any, value: "10" },
    ]);
    expect(script).toBe('!contains(title, "draft") && score >= 5 && score <= 10');
  });
});

describe("Track 1B — Board relation & formula grouping + TSV range formatting", () => {
  const projA = makeNode(100, "Project Alpha");
  const projB = makeNode(101, "Project Beta");
  const task1 = makeNode(1, "Task One", { project: 100, hours: 3, rate: 50 });
  const task2 = makeNode(2, "Task Two", { project: 101, hours: 5, rate: 50 });
  const task3 = makeNode(3, "Task Three", { hours: 1, rate: 50 });
  const all = [projA, projB, task1, task2, task3];
  const form: ModelForm = {
    model: "Task",
    version: 1,
    fields: [
      makeField({ name: "project", widget: "relation", doc: "@relation(any)" }),
      makeField({ name: "hours", widget: "number", dcf_type: "float" }),
      makeField({ name: "rate", widget: "number", dcf_type: "float" }),
      makeField({ name: "tier", doc: '@formula(if(hours >= 4, "Large", "Small"))' }),
    ],
  };

  test("boardGrouping resolves relation titles and preserves raw IDs for drops", () => {
    const grouped = boardGrouping([task1, task2, task3], form, "project", all);
    expect(grouped.isRelation).toBe(true);
    expect(grouped.isEditableProp).toBe(true);
    expect(grouped.columns.map(([name]) => name)).toEqual(["Project Alpha", "Project Beta", UNASSIGNED_GROUP]);
    expect(grouped.groupRawValues.get("Project Alpha")).toBe(100);
    expect(grouped.groupRawValues.get("Project Beta")).toBe(101);
  });

  test("boardGrouping groups by Formula values and marks column non-editable", () => {
    const grouped = boardGrouping([task1, task2, task3], form, "tier", all);
    expect(grouped.isEditableProp).toBe(false);
    expect(grouped.columns.map(([name, items]) => [name, items.length])).toEqual([
      ["Small", 2],
      ["Large", 1],
    ]);
  });

  test("formatTableRangeTsv outputs resolved relation titles and computed formula values", () => {
    const rows = [task1, task2];
    const cols = ["project", "tier"];
    const tsv = formatTableRangeTsv(rows, cols, { r0: 0, c0: 0, r1: 1, c1: 2 }, (n, col) =>
      fieldValueOf(n, col, all, form),
    );
    expect(tsv).toBe("Task One\tProject Alpha\tSmall\nTask Two\tProject Beta\tLarge");
  });

  test("sub-item tree excludes collapsed descendants so navRows stays in rendered order", () => {
    const parent = makeNode(1, "Parent");
    const child = makeNode(2, "Child", {}, 1);
    const sibling = makeNode(3, "Sibling");
    const collapsed = buildTableSubItemTree([parent, child, sibling], "_parent", new Set());
    expect(collapsed.map((r) => r.node.id)).toEqual([1, 3]);
    const expanded = buildTableSubItemTree([parent, child, sibling], "_parent", new Set([1]));
    expect(expanded.map((r) => r.node.id)).toEqual([1, 2, 3]);
  });
});

describe("Track 1B — Grouping options, BUILTIN_COLUMNS, view field cleanup, bulk multi-select", () => {
  test("groupNodesByValue supports sortDir (manual/asc/desc) and hideEmpty=false", () => {
    const rows = [
      makeNode(1, "A", { status: "Todo" }),
      makeNode(2, "B", { status: "Done" }),
    ];
    const choices = ["Todo", "In Progress", "Done"];
    const manualWithEmpty = groupNodesByValue(rows, choices, (n) => String(n.props.status ?? ""), undefined, {
      sortDir: "manual",
      hideEmpty: false,
    });
    expect(manualWithEmpty.map(([k]) => k)).toEqual(["Todo", "In Progress", "Done"]);

    const asc = groupNodesByValue(rows, choices, (n) => String(n.props.status ?? ""), undefined, {
      sortDir: "asc",
      hideEmpty: true,
    });
    expect(asc.map(([k]) => k)).toEqual(["Done", "Todo"]);

    const desc = groupNodesByValue(rows, choices, (n) => String(n.props.status ?? ""), undefined, {
      sortDir: "desc",
      hideEmpty: true,
    });
    expect(desc.map(([k]) => k)).toEqual(["Todo", "Done"]);
  });

  test("inferQuickAddProps never writes bogus props.collection when filtering by collection", () => {
    const view: SavedBaseView = {
      id: "v1",
      name: "All",
      type: "table",
      filters: [{ id: "f1", field: "collection", op: "is", value: "Tasks" }],
      sortField: "title",
      sortDir: "asc",
    };
    const inferred = inferQuickAddProps({
      fields: [],
      fieldByCol: () => undefined,
      view,
      defaultDateField: "due",
      today: "2026-04-01",
    });
    expect(inferred.collection).toBeUndefined();
  });

  test("renameFieldInViews and removeFieldFromViews update all specialized view fields & highlightRules", () => {
    const view: SavedBaseView = {
      id: "v1",
      name: "Full",
      type: "table",
      filters: [{ id: "f1", field: "old_col", op: "is", value: "X" }],
      sortField: "old_col",
      sortDir: "asc",
      calendarSummaryCol: "old_col",
      tableSubItemField: "old_col",
      chronicleDateField: "old_col",
      chronicleLabelField: "old_col",
      chronicleEraField: "old_col",
      chronicleSummaryField: "old_col",
      atlasXField: "old_col",
      atlasYField: "old_col",
      atlasColorField: "old_col",
      atlasLodField: "old_col",
      matrixRowField: "old_col",
      matrixColField: "old_col",
      matrixValueField: "old_col",
      heatmapDateField: "old_col",
      heatmapValueField: "old_col",
      treeParentField: "old_col",
      graphEdgeField: "old_col",
      graphColorField: "old_col",
      lightboxImageField: "old_col",
      highlightRules: [{ id: "h1", field: "old_col", op: "is", value: "Urgent", color: "red" }],
    };

    const [renamed] = renameFieldInViews([view], "old_col", "new_col");
    expect(renamed.calendarSummaryCol).toBe("new_col");
    expect(renamed.tableSubItemField).toBe("new_col");
    expect(renamed.chronicleDateField).toBe("new_col");
    expect(renamed.chronicleLabelField).toBe("new_col");
    expect(renamed.chronicleEraField).toBe("new_col");
    expect(renamed.chronicleSummaryField).toBe("new_col");
    expect(renamed.atlasXField).toBe("new_col");
    expect(renamed.atlasYField).toBe("new_col");
    expect(renamed.atlasColorField).toBe("new_col");
    expect(renamed.atlasLodField).toBe("new_col");
    expect(renamed.matrixRowField).toBe("new_col");
    expect(renamed.matrixColField).toBe("new_col");
    expect(renamed.matrixValueField).toBe("new_col");
    expect(renamed.heatmapDateField).toBe("new_col");
    expect(renamed.heatmapValueField).toBe("new_col");
    expect(renamed.treeParentField).toBe("new_col");
    expect(renamed.graphEdgeField).toBe("new_col");
    expect(renamed.graphColorField).toBe("new_col");
    expect(renamed.lightboxImageField).toBe("new_col");
    expect(renamed.highlightRules?.[0].field).toBe("new_col");

    const [removed] = removeFieldFromViews([renamed], "new_col");
    expect(removed.calendarSummaryCol).toBeUndefined();
    expect(removed.tableSubItemField).toBeUndefined();
    expect(removed.chronicleDateField).toBeUndefined();
    expect(removed.atlasColorField).toBeUndefined();
    expect(removed.matrixRowField).toBeUndefined();
    expect(removed.heatmapDateField).toBeUndefined();
    expect(removed.treeParentField).toBeUndefined();
    expect(removed.graphEdgeField).toBeUndefined();
    expect(removed.lightboxImageField).toBeUndefined();
    expect(removed.highlightRules).toEqual([]);
  });

  test("applyMultiSelectBulkMode supports add, remove, replace, and clear", () => {
    expect(applyMultiSelectBulkMode("alpha, beta", "gamma", "add")).toBe("alpha, beta, gamma");
    expect(applyMultiSelectBulkMode("alpha, beta", "Alpha", "add")).toBe("alpha, beta");
    expect(applyMultiSelectBulkMode("alpha, beta, gamma", "beta", "remove")).toBe("alpha, gamma");
    expect(applyMultiSelectBulkMode("alpha, beta", "delta", "replace")).toBe("delta");
    expect(applyMultiSelectBulkMode("alpha, beta", "__TRACKR_CLEAR__", "replace")).toBe("");
  });
});
