import { describe, expect, test } from "bun:test";
import {
  collectionFieldToFormField,
  currencySymbolOf,
  formatCurrencyValue,
  isCurrencyField,
  isProgressField,
  isRatingField,
  parseProgressValue,
  parseRatingValue,
  type TrackrNode,
} from "../src/api";
import { inferFieldType } from "../src/collectionEngine";
import { highlightClass, matchHighlightColor } from "../src/collection/highlightRules";
import { buildPresetPatch, VIEW_PRESETS } from "../src/collection/viewPresets";
import { evaluateMetricWidget, evaluateQueryWidget } from "../src/dashboard/dashboardEngine";

function mkNode(
  id: number,
  title: string,
  props: Record<string, string | number | boolean> = {},
  extra: Partial<TrackrNode> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "text",
    updated_at: "2026-12-15T10:00:00Z",
    models: [],
    props,
    ...extra,
  };
}

describe("v0.20.0 view presets, conditional highlights, rich property types & dashboard widgets", () => {
  test("buildPresetPatch auto-picks smart columns for Board, Chronicle, Atlas, and Pivot Matrix", () => {
    expect(VIEW_PRESETS.length).toBeGreaterThanOrEqual(8);
    const ctx = {
      allColumns: ["stage", "year", "era", "budget", "map_x", "map_y", "region", "priority"],
      numericColumns: ["budget"],
      defaultBoardGroupKey: "stage",
      defaultDateField: "year",
      defaultEndDateField: "",
    };

    const board = buildPresetPatch("project-board", ctx);
    expect(board?.type).toBe("board");
    expect(board?.patch.groupBy).toBe("stage");
    expect(board?.patch.highlightRules?.[0]?.color).toBe("red");

    const chronicle = buildPresetPatch("world-chronicle", ctx);
    expect(chronicle?.type).toBe("chronicle");
    expect(chronicle?.patch.chronicleDateField).toBe("year");
    expect(chronicle?.patch.chronicleEraField).toBe("era");

    const atlas = buildPresetPatch("wiki-atlas", ctx);
    expect(atlas?.type).toBe("atlas");
    expect(atlas?.patch.atlasXField).toBe("map_x");
    expect(atlas?.patch.atlasYField).toBe("map_y");
    expect(atlas?.patch.atlasColorField).toBe("region");

    const pivot = buildPresetPatch("pivot-matrix", ctx);
    expect(pivot?.type).toBe("matrix");
    expect(pivot?.patch.matrixMode).toBe("pivot");
    expect(pivot?.patch.matrixMetric).toBe("sum");
    expect(pivot?.patch.matrixValueField).toBe("budget");
  });

  test("matchHighlightColor evaluates ordered rules with first-match-wins semantics", () => {
    const rules = [
      { id: "r1", field: "status", op: "is" as const, value: "Blocked", color: "red" as const },
      { id: "r2", field: "score", op: "gt" as const, value: "80", color: "green" as const },
      { id: "r3", field: "notes", op: "is_empty" as const, value: "", color: "amber" as const },
    ];
    const blocked = mkNode(1, "Fix auth", { status: "Blocked", score: 95 });
    const great = mkNode(2, "Launch", { status: "Done", score: 92, notes: "ready" });
    const missing = mkNode(3, "Draft", { status: "Todo", score: 10 });
    const plain = mkNode(4, "Regular", { status: "Todo", score: 50, notes: "ok" });

    expect(matchHighlightColor(blocked, rules)).toBe("red");
    expect(highlightClass(matchHighlightColor(blocked, rules))).toBe("hl-item hl-red");
    expect(matchHighlightColor(great, rules)).toBe("green");
    expect(matchHighlightColor(missing, rules)).toBe("amber");
    expect(matchHighlightColor(plain, rules)).toBeNull();
  });

  test("currency, rating, and progress field specs round-trip cleanly through FormField helpers", () => {
    const cur = collectionFieldToFormField({ name: "budget", type: "currency", currencySymbol: "€" });
    expect(isCurrencyField(cur)).toBe(true);
    expect(currencySymbolOf(cur)).toBe("€");
    expect(inferFieldType(cur)).toBe("currency");
    expect(formatCurrencyValue(1250.5, "€")).toBe("€1,250.50");
    expect(formatCurrencyValue(-42, "$")).toBe("-$42");

    const rat = collectionFieldToFormField({ name: "rating", type: "rating" });
    expect(isRatingField(rat)).toBe(true);
    expect(inferFieldType(rat)).toBe("rating");
    expect(parseRatingValue(4, 5)).toBe(4);
    expect(parseRatingValue(9, 5)).toBe(5);
    expect(parseRatingValue(-2, 5)).toBe(0);

    const prog = collectionFieldToFormField({ name: "progress", type: "progress" });
    expect(isProgressField(prog)).toBe(true);
    expect(inferFieldType(prog)).toBe("progress");
    expect(parseProgressValue("75%")).toBe(75);
    expect(parseProgressValue(130)).toBe(100);
    expect(parseProgressValue("")).toBeNull();
  });

  test("evaluateMetricWidget and evaluateQueryWidget aggregate and search across collections", () => {
    const nodes = [
      mkNode(1, "Ship v0.20", { _collection: "tasks", status: "Done", budget: 400 }, { models: ["Task"], updated_at: "2026-12-15T12:00:00Z" }),
      mkNode(2, "Fix bug", { _collection: "tasks", status: "Blocked", budget: 250 }, { models: ["Task"], body_md: "Needs #urgent triage", updated_at: "2026-12-15T14:00:00Z" }),
      mkNode(3, "Design hub", { _collection: "tasks", status: "Done", budget: 350 }, { models: ["Task"], updated_at: "2026-12-14T09:00:00Z" }),
      mkNode(4, "Trashed task", { _collection: "tasks", status: "Done", budget: 9999, _trashed: "1" }, { models: ["Task"] }),
      mkNode(5, "World Lore", { _collection: "wiki", status: "Active" }, { models: ["Article"] }),
    ];

    const sumRes = evaluateMetricWidget(nodes, { collection_tag: "tasks", metric: "sum", field: "budget", prefix: "$" });
    expect(sumRes.value).toBe(1000);
    expect(sumRes.formatted).toBe("$1,000");
    expect(sumRes.count).toBe(3);

    const pctRes = evaluateMetricWidget(nodes, { collection_tag: "tasks", metric: "pct_done" });
    expect(pctRes.value).toBe(67);
    expect(pctRes.formatted).toBe("67%");
    expect(pctRes.percent).toBe(67);

    const blockedRes = evaluateMetricWidget(nodes, {
      collection_tag: "tasks",
      metric: "count",
      filter_field: "status",
      filter_op: "is",
      filter_value: "Blocked",
    });
    expect(blockedRes.value).toBe(1);

    const queryRes = evaluateQueryWidget(nodes, { query: "#urgent status:blocked", sort: "updated_desc", limit: "5" });
    expect(queryRes.totalMatches).toBe(1);
    expect(queryRes.items[0]?.id).toBe(2);

    const allSorted = evaluateQueryWidget(nodes, { model: "Task", sort: "title_asc", limit: "2" });
    expect(allSorted.totalMatches).toBe(3);
    expect(allSorted.items.map((n) => n.title)).toEqual(["Design hub", "Fix bug"]);
  });
});
