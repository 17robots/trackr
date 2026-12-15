import { describe, expect, it } from "bun:test";
import {
  encodeFlatDcf,
  resolveCollectionNodes,
  resolveCollectionSources,
  type PageBlock,
  type TrackrNode,
} from "../src/api";
import { boardGrouping, fieldValueOf, matchesFilters } from "../src/collectionEngine";
import { buildChartSeries } from "../src/collection/chartSeries";

function mkNode(
  id: number,
  title: string,
  parent_id: number | null,
  props: Record<string, string | number | boolean> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id,
    kind: "page",
    title,
    body_md: "",
    view_mode: "text",
    models: [],
    props,
    updated_at: "2026-12-15T12:00:00Z",
  };
}

function mkBlock(id: number, container_id: number, cfg: Record<string, string>): PageBlock {
  return {
    id,
    workspace_id: 1,
    container_id,
    kind: "collection",
    config_dcf: encodeFlatDcf(cfg),
  };
}

describe("v0.20.6 virtual collection source field & multi-series stacked/grouped charts", () => {
  it("resolves distinct source collection names for sibling collections on the same page", () => {
    const hub = mkNode(1, "Engineering Hub", null);
    const t1 = mkNode(10, "Ship auth", 1, { _collection: "tasks", status: "Done", points: 5 });
    const t2 = mkNode(11, "Write docs", 1, { _collection: "tasks", status: "Open", points: 3 });
    const b1 = mkNode(12, "Fix crash", 1, { _collection: "bugs", status: "Open", points: 8 });
    const b2 = mkNode(13, "Patch leak", 1, { _collection: "bugs", status: "Done", points: 2 });
    const allNodes = [hub, t1, t2, b1, b2];

    const tasksBlk = mkBlock(100, 1, { title: "Tasks", scope: "local", collection_tag: "tasks" });
    const bugsBlk = mkBlock(101, 1, { title: "Bugs", scope: "local", collection_tag: "bugs" });
    const rollupBlk = mkBlock(102, 1, {
      title: "All Work",
      scope: "none",
      source_collections: "100,101",
    });
    const allBlocks = [tasksBlk, bugsBlk, rollupBlk];

    const items = resolveCollectionNodes(rollupBlk, allNodes, allBlocks);
    expect(items.map((n) => n.id)).toEqual([10, 11, 12, 13]);

    const srcMap = resolveCollectionSources(rollupBlk, allNodes, allBlocks);
    expect(srcMap.get(10)).toBe("Tasks");
    expect(srcMap.get(11)).toBe("Tasks");
    expect(srcMap.get(12)).toBe("Bugs");
    expect(srcMap.get(13)).toBe("Bugs");

    // Works through fieldValueOf, matchesFilters, and boardGrouping
    expect(fieldValueOf(t1, "collection", allNodes, undefined, undefined, srcMap)).toBe("Tasks");
    expect(fieldValueOf(b1, "collection", allNodes, undefined, undefined, srcMap)).toBe("Bugs");
    expect(
      matchesFilters(
        b1,
        [{ id: "f1", field: "collection", op: "is", value: "Bugs" }],
        allNodes,
        undefined,
        undefined,
        undefined,
        srcMap,
      ),
    ).toBe(true);
    expect(
      matchesFilters(
        t1,
        [{ id: "f1", field: "collection", op: "is", value: "Bugs" }],
        allNodes,
        undefined,
        undefined,
        undefined,
        srcMap,
      ),
    ).toBe(false);

    const board = boardGrouping(items, undefined, "collection", allNodes, srcMap);
    expect(board.isEditableProp).toBe(false);
    expect(board.columns.map(([k, list]) => [k, list.length])).toEqual([
      ["Tasks", 2],
      ["Bugs", 2],
    ]);
  });

  it("disambiguates tied-in collections that share the same title across different pages", () => {
    const pA = mkNode(1, "Alpha", null);
    const pB = mkNode(2, "Beta", null);
    const n1 = mkNode(10, "A-1", 1, { _collection: "a_tasks" });
    const n2 = mkNode(11, "B-1", 2, { _collection: "b_tasks" });
    const allNodes = [pA, pB, n1, n2];

    const blkA = mkBlock(100, 1, { title: "Tasks", scope: "local", collection_tag: "a_tasks" });
    const blkB = mkBlock(101, 2, { title: "Tasks", scope: "local", collection_tag: "b_tasks" });
    const rollup = mkBlock(102, 1, { title: "Combined", scope: "none", source_collections: "100,101" });
    const allBlocks = [blkA, blkB, rollup];

    const srcMap = resolveCollectionSources(rollup, allNodes, allBlocks);
    expect(srcMap.get(10)).toBe("Alpha › Tasks");
    expect(srcMap.get(11)).toBe("Beta › Tasks");
  });

  it("builds stacked and grouped multi-series chart data across tied-in collections", () => {
    const hub = mkNode(1, "Hub", null);
    const nodes = [
      mkNode(10, "Ship auth", 1, { _collection: "tasks", status: "Done", points: 5 }),
      mkNode(11, "Write docs", 1, { _collection: "tasks", status: "Open", points: 3 }),
      mkNode(12, "Fix crash", 1, { _collection: "bugs", status: "Open", points: 8 }),
      mkNode(13, "Patch leak", 1, { _collection: "bugs", status: "Done", points: 2 }),
      mkNode(14, "Triage UI", 1, { _collection: "bugs", status: "Open", points: 4 }),
    ];
    const srcMap = new Map<number, string>([
      [10, "Tasks"],
      [11, "Tasks"],
      [12, "Bugs"],
      [13, "Bugs"],
      [14, "Bugs"],
    ]);
    const labelOf = (n: TrackrNode, field: string) =>
      fieldValueOf(n, field, [hub, ...nodes], undefined, undefined, srcMap);

    // Count by collection, split by status
    const countRes = buildChartSeries({
      nodes,
      groupBy: "collection",
      splitBy: "status",
      metric: "count",
      valueField: "",
      labelOf,
    });
    expect(countRes.hasSplit).toBe(true);
    expect(countRes.series.map((s) => [s.key, s.total])).toEqual([
      ["Done", 2],
      ["Open", 3],
    ]);
    expect(countRes.buckets.map((b) => [b.label, b.stackedTotal])).toEqual([
      ["Tasks", 2],
      ["Bugs", 3],
    ]);
    expect(countRes.maxStackedVal).toBe(3);
    expect(countRes.maxSegmentVal).toBe(2); // Bugs · Open = 2

    // Sum(points) by collection, split by status
    const sumRes = buildChartSeries({
      nodes,
      groupBy: "collection",
      splitBy: "status",
      metric: "sum",
      valueField: "points",
      labelOf,
    });
    expect(sumRes.buckets.map((b) => [b.label, b.stackedTotal])).toEqual([
      ["Tasks", 8],
      ["Bugs", 14],
    ]);
    const bugsBucket = sumRes.buckets.find((b) => b.label === "Bugs")!;
    expect(bugsBucket.segments.map((s) => [s.series, s.value])).toEqual([
      ["Done", 2],
      ["Open", 12],
    ]);
    expect(sumRes.maxStackedVal).toBe(14);
    expect(sumRes.maxSegmentVal).toBe(12);
  });
});
