import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import {
  buildCollectionGraph,
  buildMatrixGrid,
  buildTreeHierarchy,
  buildYearHeatmap,
  matrixCellKey,
  resolveAtlasPins,
  resolveLightboxMedia,
} from "../src/collectionViewsEngine";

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
    updated_at: "2026-06-15T12:00:00Z",
    models: [],
    props,
    ...extra,
  };
}

describe("collectionViewsEngine (v0.19.0 views)", () => {
  test("buildMatrixGrid groups on 2 axes and computes Pivot metrics & totals", () => {
    const nodes = [
      mkNode(1, "A", { priority: "High", status: "Todo", points: 5 }),
      mkNode(2, "B", { priority: "High", status: "Done", points: 8 }),
      mkNode(3, "C", { priority: "High", status: "Done", points: 2 }),
      mkNode(4, "D", { priority: "Low", status: "Todo", points: 3 }),
    ];
    const res = buildMatrixGrid({
      nodes,
      rowField: "priority",
      colField: "status",
      rowChoices: ["High", "Low"],
      colChoices: ["Todo", "Done"],
      labelOf: (n, f) => String(n.props[f] ?? ""),
      numberOf: (n, f) => (typeof n.props[f] === "number" ? (n.props[f] as number) : undefined),
      metric: "sum",
      valueField: "points",
    });
    expect(res.rowKeys).toEqual(["High", "Low"]);
    expect(res.colKeys).toEqual(["Todo", "Done"]);
    expect(res.cells.get(matrixCellKey("High", "Done"))?.items.length).toBe(2);
    expect(res.cells.get(matrixCellKey("High", "Done"))?.metricValue).toBe(10);
    expect(res.cells.get(matrixCellKey("High", "Done"))?.intensity).toBe(1);
    expect(res.rowTotals.get("High")).toBe(15);
    expect(res.colTotals.get("Todo")).toBe(8);
    expect(res.grandTotal).toBe(18);
  });

  test("buildTreeHierarchy nests by parent_id and by self-relation prop while breaking cycles", () => {
    const world = mkNode(1, "Aurelia");
    const region = mkNode(2, "Eastern Reach", { parent_ref: "1" }, { parent_id: 1 });
    const city = mkNode(3, "Oasia", { parent_ref: "Eastern Reach" }, { parent_id: 2 });
    const outpost = mkNode(4, "North Outpost", { parent_ref: "Oasia" }, { parent_id: 3 });

    const byParentId = buildTreeHierarchy([world, region, city, outpost], "");
    expect(byParentId.map((r) => [r.node.title, r.depth])).toEqual([
      ["Aurelia", 0],
      ["Eastern Reach", 1],
      ["Oasia", 2],
      ["North Outpost", 3],
    ]);

    const collapsed = buildTreeHierarchy([world, region, city, outpost], "parent_ref", new Set([2]));
    expect(collapsed.map((r) => r.node.title)).toEqual(["Aurelia", "Eastern Reach"]);

    // Cycle safety: A -> B -> A must not infinite-loop or drop nodes
    const cycA = mkNode(10, "CycA", { p: "CycB" });
    const cycB = mkNode(11, "CycB", { p: "CycA" });
    const cycRows = buildTreeHierarchy([cycA, cycB], "p");
    expect(cycRows.length).toBe(2);
  });

  test("buildCollectionGraph extracts wikilinks, relations, and supports force & hierarchy layouts", () => {
    const n1 = mkNode(1, "Oasia", { rival: "Iron Syndicate" }, { body_md: "Protected by [[Captain Vael]]." });
    const n2 = mkNode(2, "Captain Vael");
    const n3 = mkNode(3, "Iron Syndicate");

    const force = buildCollectionGraph({
      nodes: [n1, n2, n3],
      layout: "force",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(force.nodes.length).toBe(3);
    expect(force.edges.some((e) => e.sourceId === 1 && e.targetId === 2 && e.kind === "wikilink")).toBe(true);

    const relOnly = buildCollectionGraph({
      nodes: [n1, n2, n3],
      edgeField: "rival",
      layout: "hierarchy",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(relOnly.edges.length).toBe(1);
    expect(relOnly.edges[0].sourceId).toBe(1);
    expect(relOnly.edges[0].targetId).toBe(3);
    const pos1 = relOnly.nodes.find((g) => g.node.id === 1)!;
    const pos3 = relOnly.nodes.find((g) => g.node.id === 3)!;
    expect(pos3.y).toBeGreaterThan(pos1.y);
  });

  test("buildYearHeatmap aggregates dates, completed_dates, streaks, and totals", () => {
    const nodes = [
      mkNode(1, "Session 1", { date: "2026-03-10" }),
      mkNode(2, "Session 2", { date: "2026-03-11" }),
      mkNode(3, "Session 3", { date: "2026-03-12" }),
      mkNode(4, "Session 4", { date: "2026-03-12" }),
    ];
    const hm = buildYearHeatmap({
      nodes,
      year: 2026,
      dateField: "date",
      metric: "count",
    });
    expect(hm.totalEntries).toBe(4);
    expect(hm.activeDays).toBe(3);
    expect(hm.longestStreak).toBe(3);
    expect(hm.maxValue).toBe(2);
    const mar12 = hm.cells.find((c) => c.inYear && c.iso === "2026-03-12");
    expect(mar12?.items.length).toBe(2);
    expect(mar12?.level).toBe(4);

    // Habit completed_dates support
    const habit = mkNode(5, "Run", { completed_dates: "2026-01-01,2026-01-02,2026-01-04" });
    const hHm = buildYearHeatmap({
      nodes: [habit],
      year: 2026,
      dateField: "completed_dates",
      metric: "count",
    });
    expect(hHm.activeDays).toBe(3);
    expect(hHm.longestStreak).toBe(2);
  });

  test("resolveAtlasPins splits placed vs unplaced and clamps coordinates", () => {
    const nodes = [
      mkNode(1, "Oasia", { map_x: 47.5, map_y: 62 }),
      mkNode(2, "Unplaced City", {}),
      mkNode(3, "Edge", { map_x: 150, map_y: -5 }),
    ];
    const { placed, unplaced } = resolveAtlasPins({
      nodes,
      xField: "map_x",
      yField: "map_y",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(placed.length).toBe(2);
    expect(unplaced.map((n) => n.title)).toEqual(["Unplaced City"]);
    expect(placed[1].xPct).toBe(99);
    expect(placed[1].yPct).toBe(1);
  });

  test("resolveLightboxMedia resolves custom image field, cover gradient, and first body image", () => {
    const nodes = [
      mkNode(1, "Custom", { art: "/api/v1/blobs/a.png" }),
      mkNode(2, "BodyImg", {}, { body_md: "Look:\n\n![citadel](https://example.com/c.jpg)" }),
      mkNode(3, "Gradient", { cover: "gradient:aurora" }),
    ];
    const items = resolveLightboxMedia(nodes, "art", "http://127.0.0.1:7331");
    expect(items[0].cover?.kind).toBe("image");
    expect(items[1].cover?.kind).toBe("image");
    expect(items[2].cover?.kind).toBe("gradient");
  });
});
