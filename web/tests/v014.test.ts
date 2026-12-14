import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import { evaluateFormula } from "../src/formulas";
import {
  computeLineDiff,
  findConflictsForNode,
  mergeConflictBodies,
  parseConflictCopyTitle,
} from "../src/conflicts";

function mkNode(partial: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    id: partial.id,
    workspace_id: 1,
    parent_id: partial.parent_id ?? null,
    kind: "page",
    title: partial.title,
    body_md: partial.body_md ?? "",
    view_mode: partial.view_mode ?? "text",
    updated_at: "2026-12-14T00:00:00Z",
    models: partial.models ?? [],
    props: partial.props ?? {},
  };
}

describe("v0.14.0 inline formula rollups & child rollups", () => {
  const project = mkNode({ id: 10, title: "Launch", props: { Budget: 1000 } });
  const t1 = mkNode({ id: 11, parent_id: 10, title: "Design", props: { Project: 10, Done: true, Cost: 250 } });
  const t2 = mkNode({ id: 12, parent_id: 10, title: "Build", props: { Project: 10, Done: false, Cost: 450 } });
  const t3 = mkNode({ id: 13, parent_id: 10, title: "Ship", props: { Project: 10, Done: true, Cost: 100 } });
  const all = [project, t1, t2, t3];

  test("rollup() computes count, count_done, percent_done, sum, avg, min, max, and join over linked pages", () => {
    expect(evaluateFormula(project, 'rollup("Project", "count")', all).numeric).toBe(3);
    expect(evaluateFormula(project, 'rollup("Project", "Done", "count_done")', all).numeric).toBe(2);
    expect(evaluateFormula(project, 'rollup("Project", "Done", "percent_done")', all).numeric).toBe(67);
    expect(evaluateFormula(project, 'rollup("Project", "Cost", "sum")', all).numeric).toBe(800);
    expect(evaluateFormula(project, 'Budget - rollup("Project", "Cost", "sum")', all).numeric).toBe(200);
    expect(evaluateFormula(project, 'rollup("Project", "Cost", "min")', all).numeric).toBe(100);
    expect(evaluateFormula(project, 'rollup("Project", "Cost", "max")', all).numeric).toBe(450);
    expect(evaluateFormula(project, 'rollup("Project", "title", "join")', all).display).toBe("Design, Build, Ship");
  });

  test("rollup() also follows forward multi-id relation lists on the source node", () => {
    const bundle = mkNode({ id: 20, title: "Bundle", props: { Items: "11, 13" } });
    expect(evaluateFormula(bundle, 'rollup("Items", "Cost", "sum")', [...all, bundle]).numeric).toBe(350);
  });

  test("children_rollup() aggregates direct child pages", () => {
    expect(evaluateFormula(project, 'children_rollup("count")', all).numeric).toBe(3);
    expect(evaluateFormula(project, 'children_rollup("Cost", "sum")', all).numeric).toBe(800);
    expect(evaluateFormula(project, 'children_rollup("Done", "percent_done")', all).numeric).toBe(67);
  });
});

describe("v0.14.0 sync conflict detection & line diffing", () => {
  test("parses conflict titles and finds original <-> copy pairs both ways", () => {
    expect(parseConflictCopyTitle("Plan v2 (conflicted copy from laptop)")).toEqual({
      baseTitle: "Plan v2",
      source: "laptop",
    });
    expect(parseConflictCopyTitle("Normal note")).toBeNull();

    const orig = mkNode({ id: 1, title: "Plan v2", body_md: "Line 1\nOriginal line\nLine 3" });
    const copy = mkNode({
      id: 2,
      title: "Plan v2 (conflicted copy from laptop)",
      body_md: "Line 1\nLaptop line\nLine 3",
    });
    const fromOrig = findConflictsForNode(orig, [orig, copy]);
    expect(fromOrig?.role).toBe("original");
    expect(fromOrig?.copy.id).toBe(2);
    expect(fromOrig?.source).toBe("laptop");

    const fromCopy = findConflictsForNode(copy, [orig, copy]);
    expect(fromCopy?.role).toBe("copy");
    expect(fromCopy?.original?.id).toBe(1);
  });

  test("computes accurate line diffs and clean merges", () => {
    const diff = computeLineDiff("A\nB\nC", "A\nB2\nC\nD");
    expect(diff.same).toBe(2);
    expect(diff.removed).toBe(1);
    expect(diff.added).toBe(2);
    expect(diff.lines.map((l) => `${l.kind}:${l.text}`)).toEqual([
      "same:A",
      "del:B",
      "add:B2",
      "same:C",
      "add:D",
    ]);

    const merged = mergeConflictBodies("Original", "Copy text", "laptop");
    expect(merged).toContain("Original");
    expect(merged).toContain("Merged from conflicted copy (laptop)");
    expect(merged).toContain("Copy text");
  });
});
