import { describe, expect, test } from "bun:test";
import type { CollectionLabelSpec, TrackrNode } from "../src/api";
import type { Automation } from "../src/automations/model";
import {
  activeCollectionLabels,
  encodeCollectionLabels,
  parseCollectionLabels,
  parseSummaryNumber,
} from "../src/collection/collectionLabels";
import {
  dateBucketForValue,
  groupNodesByValue,
  summarizeColumn,
} from "../src/collection/collectionHelpers";
import { resolveContextRowAutomations } from "../src/collection/rowActions";

function makeNode(id: number, title: string, props: Record<string, string | number | boolean>): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "text",
    updated_at: "2026-12-18T12:00:00Z",
    models: [],
    props,
  };
}

function makeAuto(id: number, name: string, overrides: Partial<Automation> = {}): Automation {
  return {
    id,
    containerId: 1,
    name,
    description: "",
    enabled: true,
    trigger: { kind: "manual", pageContext: true },
    inputs: [],
    steps: [],
    ...overrides,
  };
}

describe("collection labels (manual + live status rules)", () => {
  test("encodes and parses labels cleanly", () => {
    const specs: CollectionLabelSpec[] = [
      { id: "l1", text: "Approved", color: "green", condition: "all_match", field: "Status", op: "is", value: "Approved" },
      { id: "l2", text: "Missing", color: "red", condition: "count_eq", value: "0" },
    ];
    const encoded = encodeCollectionLabels(specs);
    expect(parseCollectionLabels({ labels_json: encoded })).toEqual(specs);
    expect(parseCollectionLabels({})).toEqual([]);
  });

  test("evaluates manual, all_match, any_match, count_eq, and sum_lt / sum_gte rules", () => {
    const rules: CollectionLabelSpec[] = [
      { id: "manual", text: "Q4", color: "blue", condition: "always" },
      { id: "ok", text: "All Approved", color: "green", condition: "all_match", field: "Status", op: "is", value: "Approved" },
      { id: "missing", text: "Missing", color: "red", condition: "count_eq", value: "0" },
      { id: "denied", text: "Needs Attention", color: "amber", condition: "any_match", field: "Status", op: "is", value: "Denied" },
      { id: "under", text: "Under 40h", color: "amber", condition: "sum_lt", field: "Hours", value: "40" },
      { id: "full", text: "40h Complete", color: "green", condition: "sum_gte", field: "Hours", value: "40" },
    ];

    // Empty week -> manual + Missing + Under 40h (sum is 0)
    expect(activeCollectionLabels(rules, []).map((l) => l.id)).toEqual(["manual", "missing", "under"]);

    // Partial week with a denied item
    const partial = [
      makeNode(1, "Mon", { Status: "Approved", Hours: "8h" }),
      makeNode(2, "Tue", { Status: "Denied", Hours: "7h 30m" }),
    ];
    expect(activeCollectionLabels(rules, partial).map((l) => l.id)).toEqual(["manual", "denied", "under"]);

    // Completed 40h all approved week
    const fullWeek = [
      makeNode(1, "Mon-Wed", { Status: "Approved", Hours: 24 }),
      makeNode(2, "Thu-Fri", { Status: "Approved", Hours: "16h" }),
    ];
    expect(activeCollectionLabels(rules, fullWeek).map((l) => l.id)).toEqual(["manual", "ok", "full"]);
  });

  test("parses numeric and duration strings for summaries", () => {
    expect(parseSummaryNumber("8.5")).toBe(8.5);
    expect(parseSummaryNumber("2h 30m")).toBe(2.5);
    expect(parseSummaryNumber("90m")).toBe(1.5);
    expect(parseSummaryNumber("$120.25")).toBe(120.25);
    expect(Number.isNaN(parseSummaryNumber(""))).toBe(true);

    const rows = [
      makeNode(1, "A", { Hours: "1h 30m" }),
      makeNode(2, "B", { Hours: "2.5" }),
    ];
    expect(summarizeColumn(rows, "Hours", "sum", (n) => String(n.props.Hours ?? ""))).toBe("Sum 4");
  });
});

describe("date grouping by week / month", () => {
  test("groups entries into chronological Sun-Sat weeks (newest first)", () => {
    const b = dateBucketForValue("2026-12-18", "week");
    expect(b?.sortKey).toBe("2026-12-13");
    expect(b?.label).toBe("Week of Dec 13 – 19, 2026");

    const rows = [
      makeNode(1, "Last week", { Date: "2026-12-09" }),
      makeNode(2, "This week Mon", { Date: "2026-12-14" }),
      makeNode(3, "This week Fri", { Date: "2026-12-18" }),
      makeNode(4, "No date", {}),
    ];
    const groups = groupNodesByValue(rows, undefined, (n) => String(n.props.Date ?? ""), "week");
    expect(groups.map(([lbl, list]) => [lbl, list.length])).toEqual([
      ["Week of Dec 13 – 19, 2026", 2],
      ["Week of Dec 6 – 12, 2026", 1],
      ["Unassigned", 1],
    ]);
  });
});

describe("permission-aware context & bulk row automations", () => {
  test("puts configured row_actions first, includes accessible pageContext automations, and filters by permissions", () => {
    const approve = makeAuto(10, "Approve", { permissions: { run: "owners" } });
    const deny = makeAuto(11, "Deny", { permissions: { run: "owners" } });
    const logNote = makeAuto(12, "Log Note", { permissions: { run: "editors" } });
    const globalAuto = makeAuto(13, "Daily Sync", { trigger: { kind: "manual", pageContext: false } });
    const paused = makeAuto(14, "Paused", { enabled: false });

    const all = [approve, deny, logNote, globalAuto, paused];

    // Manager (owner) sees configured [deny] first, then approve & logNote (skips non-pageContext & paused)
    const asOwner = resolveContextRowAutomations([11], all, { role: "owner", username: "mgr" });
    expect(asOwner.map((a) => a.name)).toEqual(["Deny", "Approve", "Log Note"]);

    // Editor only sees Log Note (Approve and Deny hidden!)
    const asEditor = resolveContextRowAutomations([11, 10], all, { role: "editor", username: "emp" });
    expect(asEditor.map((a) => a.name)).toEqual(["Log Note"]);
  });
});
