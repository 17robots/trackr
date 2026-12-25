import { describe, expect, it } from "bun:test";
import {
  cardsInsideMobileGroup,
  computePinchStep,
  duplicateMobileNode,
  extractMobileSemanticSummary,
  fitMobileGroupToContents,
  flipMobileEdgeDirection,
  hiddenIdsByCollapsedGroups,
  layoutMobileCanvasNodes,
  moveNodeWithGroupChildren,
  parseCardPreviewLines,
  toggleMobileGroupCollapsed,
  type MobileCanvasDocLike,
} from "../src/canvasHelpers";

describe("Mobile Canvas Parity Helpers", () => {
  const sampleDoc = (): MobileCanvasDocLike => ({
    nodes: [
      { id: "g1", type: "group", label: "Phase 1", x: 0, y: 0, width: 420, height: 280 },
      { id: "c1", type: "text", text: "# Plan\n- [ ] Build", x: 30, y: 50, width: 160, height: 90 },
      { id: "c2", type: "file", file: "Spec.md", x: 220, y: 60, width: 160, height: 90 },
      { id: "c3", type: "text", text: "Outside", x: 520, y: 60, width: 160, height: 90 },
    ],
    edges: [
      { id: "e1", fromNode: "c1", toNode: "c2", fromSide: "right", toSide: "left", toEnd: "arrow" },
    ],
  });

  it("collapses and expands groups while hiding contained cards", () => {
    const collapsed = toggleMobileGroupCollapsed(sampleDoc(), "g1");
    expect(collapsed.nodes[0].collapsed).toBe(true);
    expect(collapsed.nodes[0].height).toBe(48);
    expect(collapsed.nodes[0].expandedHeight).toBe(280);

    const hidden = hiddenIdsByCollapsedGroups(collapsed.nodes);
    expect(hidden.has("c1")).toBe(true);
    expect(hidden.has("c2")).toBe(true);
    expect(hidden.has("c3")).toBe(false);

    const expanded = toggleMobileGroupCollapsed(collapsed, "g1");
    expect(expanded.nodes[0].collapsed).toBe(false);
    expect(expanded.nodes[0].height).toBe(280);
    expect(hiddenIdsByCollapsedGroups(expanded.nodes).size).toBe(0);
  });

  it("moves contained cards together when dragging a group", () => {
    const moved = moveNodeWithGroupChildren(sampleDoc(), "g1", 100, 60);
    expect(moved.nodes[0].x).toBe(100);
    expect(moved.nodes[0].y).toBe(60);
    expect(moved.nodes[1].x).toBe(130);
    expect(moved.nodes[1].y).toBe(110);
    expect(moved.nodes[2].x).toBe(320);
    expect(moved.nodes[2].y).toBe(120);
    // Card outside the group stays put
    expect(moved.nodes[3].x).toBe(520);
    expect(moved.nodes[3].y).toBe(60);
  });

  it("fits a group frame tightly around its contained cards", () => {
    const fitted = fitMobileGroupToContents(sampleDoc(), "g1");
    const grp = fitted.nodes[0];
    expect(grp.x).toBe(2); // 30 - 28
    expect(grp.y).toBe(2); // 50 - 48
    expect(grp.width).toBe(406); // (380 - 30) + 56
    expect(grp.height).toBe(176); // (150 - 50) + 76
    expect(cardsInsideMobileGroup(grp, fitted.nodes)).toEqual(["c1", "c2"]);
  });

  it("duplicates nodes and flips edge direction cleanly", () => {
    const dup = duplicateMobileNode(sampleDoc(), "c1", "c1_copy");
    expect(dup.clonedId).toBe("c1_copy");
    expect(dup.doc.nodes).toHaveLength(5);
    expect(dup.doc.nodes[4].x).toBe(66);
    expect(dup.doc.nodes[4].y).toBe(86);

    const flipped = flipMobileEdgeDirection(sampleDoc(), "e1");
    expect(flipped.edges[0].fromNode).toBe("c2");
    expect(flipped.edges[0].toNode).toBe("c1");
    expect(flipped.edges[0].fromSide).toBe("left");
    expect(flipped.edges[0].toSide).toBe("right");
    expect(flipped.edges[0].fromEnd).toBe("arrow");
  });

  it("computes focal-point pinch zoom and pan step", () => {
    const next = computePinchStep(100, 200, 200, 150, 210, 200, 1.0, { x: 0, y: 0 });
    expect(next.zoom).toBe(1.5);
    // Point at (200,200) moved to (210,200) and zoomed 1.5x around (210,200):
    // pannedX = 10; nextX = 210 - (210 - 10) * 1.5 = -90
    expect(next.pan.x).toBe(-90);
    expect(next.pan.y).toBe(-100);
  });

  it("parses compact Markdown preview lines for mobile cards", () => {
    const lines = parseCardPreviewLines(
      "# Architecture\n- [ ] Add [[Pinch Zoom|pinch]]\n- [x] Groups\n- Bullet **bold**\n> Note\nPlain text",
    );
    expect(lines).toEqual([
      { kind: "heading", level: 1, text: "Architecture" },
      { kind: "task", done: false, text: "Add pinch" },
      { kind: "task", done: true, text: "Groups" },
      { kind: "bullet", text: "Bullet bold" },
      { kind: "quote", text: "Note" },
      { kind: "text", text: "Plain text" },
    ]);
  });

  it("extracts mobile semantic zoom summary and computes tidy tree/flow/grid layouts", () => {
    const sum = extractMobileSemanticSummary({
      id: "x",
      type: "text",
      text: "~~[[Outpost 3]]~~\nWatchpost · Garrison",
      x: 0,
      y: 0,
      width: 240,
      height: 160,
    });
    expect(sum.title).toBe("Outpost 3");
    expect(sum.subtitle).toBe("Watchpost · Garrison");
    expect(sum.struck).toBe(true);

    const tree = layoutMobileCanvasNodes(sampleDoc(), "tree");
    const c1 = tree.nodes.find((n) => n.id === "c1")!;
    const c2 = tree.nodes.find((n) => n.id === "c2")!;
    expect(c1.y).toBeLessThan(c2.y);

    const flow = layoutMobileCanvasNodes(sampleDoc(), "flow");
    expect(flow.nodes.find((n) => n.id === "c1")!.x).toBeLessThan(flow.nodes.find((n) => n.id === "c2")!.x);

    const grid = layoutMobileCanvasNodes(sampleDoc(), "grid");
    expect(grid.nodes).toHaveLength(4);
  });
});
