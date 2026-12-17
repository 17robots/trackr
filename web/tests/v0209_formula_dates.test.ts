import { describe, expect, it } from "bun:test";
import { evaluateExpr, filtersToScript, formatFieldRef, readNodeField, type ExprEnv } from "../src/formulas";
import {
  formatDateRangeDisplay,
  formatDateRangeValue,
  parseDateRange,
  type TrackrNode,
} from "../src/api";
import {
  buildReportBlueprint,
  discoverSourceDateFields,
  evaluateStudioSpec,
  normalizeReportSpecFilters,
  renameSpecParamKey,
  type ReportDocSpec,
} from "../src/reportStudio";

function mkNode(props: Record<string, string | number | boolean>): TrackrNode {
  return {
    id: 1,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: "Sprint 1",
    body_md: "",
    view_mode: "text",
    models: [],
    props,
    updated_at: "2026-12-15T12:00:00Z",
  };
}

function envFor(node: TrackrNode): ExprEnv {
  return {
    node,
    resolveVar: (name) => readNodeField(node, name),
  };
}

describe("v0.20.9 formula date math & multi-word field references", () => {
  it("supports days(end - start), bracketed [Field Name], backticks, underscores, and 2-arg days(end, start)", () => {
    const node = mkNode({
      "Start Date": "2026-12-10",
      "End Date": "2026-12-15",
      "Trip Window": "2026-12-01..2026-12-08",
      "Shift Start": "2026-12-15T09:00",
      "Shift End": "2026-12-15T17:30",
      Rate: 50,
    });
    const env = envFor(node);

    expect(evaluateExpr("days([End Date] - [Start Date])", env)).toEqual({ ok: true, value: 5 });
    expect(evaluateExpr("days(`End Date` - `Start Date`)", env)).toEqual({ ok: true, value: 5 });
    expect(evaluateExpr("days(end_date - start_date)", env)).toEqual({ ok: true, value: 5 });
    expect(evaluateExpr("days([End Date], [Start Date])", env)).toEqual({ ok: true, value: 5 });
    expect(evaluateExpr("[End Date] - [Start Date]", env)).toEqual({ ok: true, value: 5 });
    expect(evaluateExpr("days([Trip Window])", env)).toEqual({ ok: true, value: 7 });
    expect(evaluateExpr("hours([Shift End] - [Shift Start])", env)).toEqual({ ok: true, value: 8.5 });
    expect(evaluateExpr("hours([Shift End], [Shift Start])", env)).toEqual({ ok: true, value: 8.5 });
    expect(evaluateExpr("round(hours([Shift End] - [Shift Start]) * Rate, 2)", env)).toEqual({
      ok: true,
      value: 425,
    });
  });

  it("supports weeks, months, years, date_diff, add_days, start_date/end_date, floor/ceil, and coalesce", () => {
    const node = mkNode({
      start: "2026-01-15",
      end: "2026-04-15",
      span: "2026-06-01..2026-06-15",
      bonus: "",
    });
    const env = envFor(node);

    expect(evaluateExpr("weeks(span)", env)).toEqual({ ok: true, value: 2 });
    expect(evaluateExpr("months(end, start)", env)).toEqual({ ok: true, value: 3 });
    expect(evaluateExpr('date_diff("2028-01-15", start, "years")', env)).toEqual({ ok: true, value: 2 });
    expect(evaluateExpr("add_days(start, 10)", env)).toEqual({ ok: true, value: "2026-01-25" });
    expect(evaluateExpr("start_date(span)", env)).toEqual({ ok: true, value: "2026-06-01" });
    expect(evaluateExpr("end_date(span)", env)).toEqual({ ok: true, value: "2026-06-15" });
    expect(evaluateExpr("coalesce(bonus, 25)", env)).toEqual({ ok: true, value: 25 });
    expect(evaluateExpr("floor(3.9)", env)).toEqual({ ok: true, value: 3 });
    expect(evaluateExpr("ceil(3.1)", env)).toEqual({ ok: true, value: 4 });
  });

  it("formats field references cleanly for insertion", () => {
    expect(formatFieldRef("Hours")).toBe("Hours");
    expect(formatFieldRef("start_date")).toBe("start_date");
    expect(formatFieldRef("End Date")).toBe("[End Date]");
  });

  it("supports optional times in date/range fields and factors time into days() and hours()", () => {
    // Round-trip serialization & display
    const sameDay = formatDateRangeValue("2026-12-15", "2026-12-15", "09:00", "17:30");
    expect(sameDay).toBe("2026-12-15T09:00 -> 2026-12-15T17:30");
    expect(parseDateRange(sameDay)).toEqual({
      start: "2026-12-15",
      end: "2026-12-15",
      startTime: "09:00",
      endTime: "17:30",
    });
    expect(formatDateRangeDisplay(sameDay)).toBe("2026-12-15 09:00 → 17:30");

    const multiDay = formatDateRangeValue("2026-12-10", "2026-12-12", "09:00", "21:00");
    expect(multiDay).toBe("2026-12-10T09:00 -> 2026-12-12T21:00");
    expect(formatDateRangeDisplay(multiDay)).toBe("2026-12-10 09:00 → 2026-12-12 21:00");

    const singleWithTime = formatDateRangeValue("2026-12-15", "", "09:00");
    expect(singleWithTime).toBe("2026-12-15T09:00");
    expect(formatDateRangeDisplay(singleWithTime)).toBe("2026-12-15 09:00");

    // Formula evaluation with time-aware ranges & single-day dates
    const node = mkNode({
      SingleDay: "2026-12-15",
      SameDayShift: sameDay,
      MultiDayTrip: multiDay,
      Rate: 100,
    });
    const env = envFor(node);

    expect(evaluateExpr("days(SingleDay)", env)).toEqual({ ok: true, value: 1 });
    expect(evaluateExpr("days(MultiDayTrip)", env)).toEqual({ ok: true, value: 2.5 });
    expect(evaluateExpr("hours(SameDayShift)", env)).toEqual({ ok: true, value: 8.5 });
    expect(evaluateExpr("round(days(SameDayShift) * 24, 2)", env)).toEqual({ ok: true, value: 8.5 });
    expect(evaluateExpr("days(MultiDayTrip) * Rate * 2", env)).toEqual({ ok: true, value: 500 });
  });

  it("evaluates visual ReportDataSource filterRules (is_not, contains, gt, param)", () => {
    const page: TrackrNode = {
      id: 1,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "My Day",
      body_md: "",
      view_mode: "text",
      models: [],
      props: {},
      updated_at: "2026-12-15T12:00:00Z",
    };
    const rows: TrackrNode[] = [
      { ...page, id: 10, parent_id: 1, title: "PTO", props: { hours: 8, client: "Internal" } },
      { ...page, id: 11, parent_id: 1, title: "Client Sync", props: { hours: 2, client: "Acme" } },
      { ...page, id: 12, parent_id: 1, title: "Deep Work", props: { hours: 6, client: "Acme" } },
      { ...page, id: 13, parent_id: 1, title: "Admin", props: { hours: 1, client: "Beta" } },
    ];
    const spec: ReportDocSpec = {
      version: 2,
      params: [{ id: "p1", key: "client_filter", label: "Client", type: "text", defaultValue: "Acme" }],
      sources: [
        {
          id: "s1",
          name: "work",
          filterRules: [
            { id: "r1", field: "title", op: "is_not", value: "PTO" },
            { id: "r2", field: "hours", op: "gt", value: "3" },
            { id: "r3", field: "client", op: "is", param: "client_filter" },
          ],
        },
      ],
      blocks: [],
      style: {
        pageSize: "letter",
        orientation: "portrait",
        margins: "normal",
        theme: "clean",
        fontFamily: "sans",
        fontSize: 10,
        accentColor: "#2563eb",
        currencySymbol: "$",
        showPageNumbers: true,
      },
    };
    const res = evaluateStudioSpec(spec, "Test", page, [page, ...rows], []);
    expect(res.sourcesById.s1.map((n) => n.title)).toEqual(["Deep Work"]);
  });

  it("supports >, <, >=, <= on date & datetime properties in formulas, filter scripts, and Report Studio visual rules", () => {
    const node = mkNode({
      Date: "2026-12-18",
      Shift: "2026-12-15T14:30",
      Span: "2026-12-20 -> 2026-12-25",
    });
    const env = envFor(node);

    expect(evaluateExpr('Date > "2026-12-15"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('Date < "2026-12-15"', env)).toEqual({ ok: true, value: false });
    expect(evaluateExpr('Date >= "2026-12-18"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('Date <= "2026-12-18"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('Shift > "2026-12-15T09:00"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('Shift < "2026-12-15T09:00"', env)).toEqual({ ok: true, value: false });
    expect(evaluateExpr('Span > "2026-12-18"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('Date > "today - 3650 days"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('Date < "today + 3650 days"', env)).toEqual({ ok: true, value: true });

    expect(
      filtersToScript([
        { id: "f1", field: "Date", op: "gt", value: "today" },
        { id: "f2", field: "Date", op: "before", value: "2026-12-31" },
      ]),
    ).toBe('Date > today() && Date < "2026-12-31"');

    // Report Studio visual filterRules with gt / gte / lt / lte on date fields and date params
    const page: TrackrNode = {
      id: 1,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Schedule",
      body_md: "",
      view_mode: "text",
      models: [],
      props: {},
      updated_at: "2026-12-15T12:00:00Z",
    };
    const rows: TrackrNode[] = [
      { ...page, id: 10, parent_id: 1, title: "Early", props: { Date: "2026-12-01" } },
      { ...page, id: 11, parent_id: 1, title: "Start Edge", props: { Date: "2026-12-10" } },
      { ...page, id: 12, parent_id: 1, title: "Mid", props: { Date: "2026-12-15T14:00" } },
      { ...page, id: 13, parent_id: 1, title: "End Edge", props: { Date: "2026-12-20" } },
      { ...page, id: 14, parent_id: 1, title: "Late", props: { Date: "2026-12-28" } },
    ];
    const spec: ReportDocSpec = {
      version: 2,
      params: [{ id: "p1", key: "cutoff", label: "Cutoff", type: "date", defaultValue: "2026-12-10" }],
      sources: [
        {
          id: "s1",
          name: "events",
          filterRules: [
            { id: "r1", field: "Date", op: "gte", param: "cutoff" },
            { id: "r2", field: "Date", op: "lt", value: "2026-12-20" },
          ],
        },
        {
          id: "s2",
          name: "after_cutoff",
          filterRules: [
            { id: "r3", field: "Date", op: "gt", param: "cutoff" },
            { id: "r4", field: "Date", op: "lte", value: "2026-12-20" },
          ],
        },
      ],
      blocks: [],
      style: {
        pageSize: "letter",
        orientation: "portrait",
        margins: "normal",
        theme: "clean",
        fontFamily: "sans",
        fontSize: 10,
        accentColor: "#2563eb",
        currencySymbol: "$",
        showPageNumbers: true,
      },
    };
    const res2 = evaluateStudioSpec(spec, "Test", page, [page, ...rows], []);
    expect(res2.sourcesById.s1.map((n) => n.title)).toEqual(["Start Edge", "Mid"]);
    expect(res2.sourcesById.s2.map((n) => n.title)).toEqual(["Mid", "End Edge"]);
  });

  it("handles date-range overlap, timed end-date inclusion, bare param names in filterScript, and legacy migration", () => {
    // Timed event on end date matches <= date-only bound; multi-day range overlaps cleanly
    const shift = mkNode({
      When: "2026-12-15T14:00",
      Span: "2026-12-08 -> 2026-12-12",
      PastSpan: "2026-12-01 -> 2026-12-05",
    });
    const env = envFor(shift);
    expect(evaluateExpr('When <= "2026-12-15"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('When >= "2026-12-15"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('When > "2026-12-15"', env)).toEqual({ ok: true, value: false });
    expect(evaluateExpr('Span >= "2026-12-10" && Span <= "2026-12-15"', env)).toEqual({ ok: true, value: true });
    expect(evaluateExpr('PastSpan >= "2026-12-10"', env)).toEqual({ ok: true, value: false });

    const page: TrackrNode = {
      id: 1,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Work Log",
      body_md: "",
      view_mode: "text",
      models: [],
      props: {},
      updated_at: "2026-12-15T12:00:00Z",
    };
    const rows: TrackrNode[] = [
      { ...page, id: 10, parent_id: 1, title: "Before", props: { Date: "2026-12-01 -> 2026-12-05", Customer: "Acme" } },
      { ...page, id: 11, parent_id: 1, title: "Overlap Start", props: { Date: "2026-12-08 -> 2026-12-12", Customer: "Acme" } },
      { ...page, id: 12, parent_id: 1, title: "Timed End Day", props: { Date: "2026-12-15T14:00", Customer: "Acme" } },
      { ...page, id: 13, parent_id: 1, title: "PTO", props: { Date: "2026-12-14", Customer: "Acme" } },
      { ...page, id: 14, parent_id: 1, title: "After", props: { Date: "2026-12-18 -> 2026-12-20", Customer: "Acme" } },
    ];

    // 1. Legacy spec migrates cleanly to unified filterRules and produces identical overlap results
    const legacySpec: ReportDocSpec = {
      version: 2,
      params: [
        { id: "p1", key: "start_date", label: "Start", type: "date", defaultValue: "2026-12-10" },
        { id: "p2", key: "end_date", label: "End", type: "date", defaultValue: "2026-12-15" },
        { id: "p3", key: "customer", label: "Customer", type: "text", defaultValue: "Acme" },
      ],
      sources: [
        {
          id: "s1",
          name: "work",
          dateField: "Date",
          startDateParam: "start_date",
          endDateParam: "end_date",
          filterField: "Customer",
          filterParam: "customer",
        },
        {
          id: "s2",
          name: "scripted",
          // Bare parameter names (no {{...}} needed!)
          filterScript: 'Date >= start_date && Date <= end_date && title != "PTO"',
        },
      ],
      blocks: [],
      style: {
        pageSize: "letter",
        orientation: "portrait",
        margins: "normal",
        theme: "clean",
        fontFamily: "sans",
        fontSize: 10,
        accentColor: "#2563eb",
        currencySymbol: "$",
        showPageNumbers: true,
      },
    };
    const migrated = normalizeReportSpecFilters(legacySpec);
    expect(migrated.sources[0]?.dateField).toBeUndefined();
    expect(migrated.sources[0]?.filterField).toBeUndefined();
    expect(migrated.sources[0]?.filterRules?.map((r) => `${r.field}:${r.op}:${r.param}`)).toEqual([
      "Date:gte:start_date",
      "Date:lte:end_date",
      "Customer:is:customer",
    ]);

    const evalRes = evaluateStudioSpec(migrated, "Test", page, [page, ...rows], []);
    expect(evalRes.sourcesById.s1.map((n) => n.title)).toEqual(["Overlap Start", "Timed End Day", "PTO"]);
    expect(evalRes.sourcesById.s2.map((n) => n.title)).toEqual(["Overlap Start", "Timed End Day"]);

    // 2. Starter blueprints emit unified filterRules (no legacy dateField/filterField)
    const inv = buildReportBlueprint("invoice", page, [], [page, ...rows]);
    expect(inv.spec.sources[0]?.dateField).toBeUndefined();
    expect(inv.spec.sources[0]?.filterField).toBeUndefined();
    expect(inv.spec.sources[0]?.filterRules?.some((r) => r.op === "gte" && r.param === "start_date")).toBe(true);
    expect(inv.spec.sources[0]?.filterRules?.some((r) => r.op === "lte" && r.param === "end_date")).toBe(true);
    expect(inv.spec.sources[0]?.filterRules?.some((r) => r.op === "is" && r.param === "customer")).toBe(true);

    const ts = buildReportBlueprint("timesheet", page, [], [page, ...rows]);
    expect(ts.spec.sources[0]?.dateField).toBeUndefined();
    expect(ts.spec.sources[0]?.filterField).toBeUndefined();
    expect(ts.spec.sources[0]?.filterRules?.some((r) => r.op === "gte" && r.param === "start_date")).toBe(true);
    expect(ts.spec.sources[0]?.filterRules?.some((r) => r.op === "lte" && r.param === "end_date")).toBe(true);
  });

  it("renames param references in filterRules, detects model-typed date fields, and sorts dates chronologically", () => {
    const page = mkNode({});
    const rows: TrackrNode[] = [
      { ...page, id: 21, parent_id: 1, title: "Afternoon", models: ["Shift"], props: { Started: "2026-12-05T14:00" } },
      { ...page, id: 22, parent_id: 1, title: "All Day", models: ["Shift"], props: { Started: "2026-12-05" } },
      { ...page, id: 23, parent_id: 1, title: "Morning", models: ["Shift"], props: { Started: "2026-12-05T08:30" } },
      { ...page, id: 24, parent_id: 1, title: "Earlier Span", models: ["Shift"], props: { Started: "2026-12-02 -> 2026-12-06" } },
    ];
    const formsByModel = {
      Shift: {
        model: "Shift",
        version: 1,
        fields: [
          {
            name: "Started",
            widget: "datetime" as const,
            dcf_type: "string",
            format: "date-time",
            doc: "",
            required: false,
            default: "",
            min: "",
            max: "",
            choices: [],
          },
        ],
      },
    };
    const spec: ReportDocSpec = {
      version: 2,
      params: [{ id: "p1", key: "old_start", label: "Start", type: "date", defaultValue: "2026-12-01" }],
      sources: [
        {
          id: "s1",
          name: "shifts",
          sortField: "Started",
          sortDir: "asc",
          filterRules: [{ id: "rf1", field: "Started", op: "gte", param: "old_start" }],
        },
      ],
      blocks: [],
      style: {
        pageSize: "letter",
        orientation: "portrait",
        margins: "normal",
        theme: "clean",
        fontFamily: "sans",
        fontSize: 10,
        accentColor: "#2563eb",
        currencySymbol: "$",
        showPageNumbers: true,
      },
    };

    // 1. Param key rename updates filterRules automatically
    const renamed = renameSpecParamKey(
      { ...spec, params: [{ ...spec.params[0], key: "from_date" }] },
      "old_start",
      "from_date",
    );
    expect(renamed.sources[0]?.filterRules?.[0]?.param).toBe("from_date");

    // 2. Model-aware date field detection catches fields without "date" in their name
    const dateFields = discoverSourceDateFields(renamed.sources[0], page, [page, ...rows], [], formsByModel);
    expect(dateFields.has("Started")).toBe(true);

    // 3. Chronological sorting orders ranges, all-day, morning, and afternoon accurately
    const evalRes = evaluateStudioSpec(renamed, "Shifts", page, [page, ...rows], [], undefined, formsByModel);
    expect(evalRes.sourcesById.s1.map((n) => n.title)).toEqual([
      "Earlier Span",
      "All Day",
      "Morning",
      "Afternoon",
    ]);
  });
});
