import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setupMobileTestMocks } from "./setupMocks";

setupMobileTestMocks();

const { computePinchStep } = await import("../src/canvasHelpers");
const {
  buildBatchedCanvasEdgePaths,
  computeCanvasGestureDeltaTransform,
} = await import("../src/CanvasEditor");
const {
  LIGHTBOX_EMBEDDED_PAGE_SIZE,
  MATRIX_COL_PAGE_SIZE,
  MATRIX_EMBEDDED_ROW_PAGE_SIZE,
  TIMELINE_EMBEDDED_PAGE_SIZE,
  TRACKER_EMBEDDED_PAGE_SIZE,
  TREE_EMBEDDED_PAGE_SIZE,
  sampleTimelineEraRulerGroups,
} = await import("../src/CollectionExtraViews");

describe("Native Mobile Canvas & Collection Views Performance", () => {
  test("computeCanvasGestureDeltaTransform maps arbitrary world points identically to live pan & focal pinch-zoom", () => {
    const stageSize = { width: 390, height: 480 };
    const committedPan = { x: 42, y: -18 };
    const committedZoom = 0.85;

    // 1. Identity when live equals committed
    const id = computeCanvasGestureDeltaTransform(
      committedPan,
      committedZoom,
      committedPan,
      committedZoom,
      stageSize,
    );
    expect(id).toEqual({ tx: 0, ty: 0, scale: 1 });

    // 2. Pure 1-finger pan
    const livePanOnly = { x: 185, y: -120 };
    const panDelta = computeCanvasGestureDeltaTransform(
      committedPan,
      committedZoom,
      livePanOnly,
      committedZoom,
      stageSize,
    );
    expect(panDelta).toEqual({ tx: 143, ty: -102, scale: 1 });

    // 3. Two-finger focal-point pinch + pan via computePinchStep
    const stepped = computePinchStep(
      100,
      160,
      210,
      165,
      182,
      235,
      committedZoom,
      committedPan,
    );
    const pinchDelta = computeCanvasGestureDeltaTransform(
      committedPan,
      committedZoom,
      stepped.pan,
      stepped.zoom,
      stageSize,
    );

    // Verify React Native's center-origin transform maps every world point to exact target screen point
    const cx = stageSize.width / 2;
    const cy = stageSize.height / 2;
    const testPoints = [
      { wx: 0, wy: 0 },
      { wx: 240, wy: -150 },
      { wx: -310, wy: 420 },
      { wx: 520, wy: 310 },
    ];
    for (const { wx, wy } of testPoints) {
      const committedScreenX = wx * committedZoom + committedPan.x;
      const committedScreenY = wy * committedZoom + committedPan.y;
      const transformedX = cx + (committedScreenX - cx) * pinchDelta.scale + pinchDelta.tx;
      const transformedY = cy + (committedScreenY - cy) * pinchDelta.scale + pinchDelta.ty;
      const expectedX = wx * stepped.zoom + stepped.pan.x;
      const expectedY = wy * stepped.zoom + stepped.pan.y;
      expect(Math.abs(transformedX - expectedX)).toBeLessThan(1e-6);
      expect(Math.abs(transformedY - expectedY)).toBeLessThan(1e-6);
    }
  });

  test("buildBatchedCanvasEdgePaths batches 120 default edges into 1 stroke Path + 1 arrow Path and preserves focus/style buckets", () => {
    const geom = (i: number) => ({
      path: `M ${i * 10}.0 0.0 C ${i * 10 + 40}.0 0.0, ${i * 10 + 60}.0 80.0, ${i * 10 + 100}.0 80.0`,
      x1: i * 10,
      y1: 0,
      x2: i * 10 + 100,
      y2: 80,
      mx: i * 10 + 50,
      my: 40,
      toAngle: 0,
      fromAngle: Math.PI,
    });

    // 120 uniform edges -> single batched stroke Path + single batched arrow Path
    const uniform = Array.from({ length: 120 }, (_, i) => ({
      edge: {
        id: `e-${i}`,
        fromNode: `n-${i}`,
        toNode: `n-${i + 1}`,
        toEnd: "arrow" as const,
      },
      geom: geom(i),
    }));
    const batchedUniform = buildBatchedCanvasEdgePaths(
      uniform,
      null,
      1.0,
      "#6366f1",
      "rgba(255,255,255,0.36)",
    );
    expect(batchedUniform.strokes).toHaveLength(1);
    expect(batchedUniform.arrows).toHaveLength(1);
    expect(batchedUniform.labels).toHaveLength(0);
    expect(batchedUniform.strokes[0].d.split("M ").length - 1).toBe(120);
    expect(batchedUniform.arrows[0].d.split(" Z").length - 1).toBe(120);

    // Selecting n-5 splits into focused (2 connected edges) + dimmed (118 unconnected edges)
    const batchedSelected = buildBatchedCanvasEdgePaths(
      uniform,
      "n-5",
      1.0,
      "#6366f1",
      "rgba(255,255,255,0.36)",
    );
    expect(batchedSelected.strokes).toHaveLength(2);
    expect(batchedSelected.arrows).toHaveLength(2);
    const focusedStroke = batchedSelected.strokes.find((s) => s.stroke === "#6366f1");
    const dimmedStroke = batchedSelected.strokes.find((s) => s.opacity === 0.25);
    expect(focusedStroke?.opacity).toBe(1);
    expect(focusedStroke?.strokeWidth).toBeGreaterThan(dimmedStroke?.strokeWidth ?? 0);
    expect(dimmedStroke).toBeDefined();
    expect((dimmedStroke?.d.split("M ").length ?? 0) - 1).toBe(118);

    // Mixed line styles, bidirectional arrows, no-arrow, and labels stay accurate
    const mixed = [
      {
        edge: {
          id: "m1",
          fromNode: "a",
          toNode: "b",
          lineStyle: "dashed" as const,
          fromEnd: "arrow" as const,
          toEnd: "arrow" as const,
          label: "depends",
        },
        geom: geom(1),
      },
      {
        edge: {
          id: "m2",
          fromNode: "b",
          toNode: "c",
          lineStyle: "dotted" as const,
          toEnd: "none" as const,
        },
        geom: geom(2),
      },
    ];
    const batchedMixed = buildBatchedCanvasEdgePaths(
      mixed,
      null,
      1.0,
      "#6366f1",
      "#888888",
    );
    expect(batchedMixed.strokes).toHaveLength(2);
    expect(batchedMixed.strokes.map((s) => s.strokeDasharray).sort()).toEqual(["2,5", "8,5"]);
    // m1 has 2 arrowheads (from + to), m2 has 0 arrowheads
    expect(batchedMixed.arrows).toHaveLength(1);
    expect(batchedMixed.arrows[0].d.split(" Z").length - 1).toBe(2);
    expect(batchedMixed.labels).toHaveLength(1);
    expect(batchedMixed.labels[0].label).toBe("depends");
  });

  test("sampleTimelineEraRulerGroups caps large year sets while preserving endpoints and monotonicity", () => {
    const small = Array.from({ length: 12 }, (_, i) => i + 2000);
    expect(sampleTimelineEraRulerGroups(small, 60)).toEqual(small);

    const huge = Array.from({ length: 500 }, (_, i) => i + 1000);
    const sampled = sampleTimelineEraRulerGroups(huge, 60);
    expect(sampled).toHaveLength(60);
    expect(sampled[0]).toBe(1000);
    expect(sampled[sampled.length - 1]).toBe(1499);
    for (let i = 1; i < sampled.length; i += 1) {
      expect(sampled[i]).toBeGreaterThan(sampled[i - 1]);
    }

    // Embedded pagination limits stay bounded to protect RN mount budgets
    expect(LIGHTBOX_EMBEDDED_PAGE_SIZE).toBeLessThanOrEqual(16);
    expect(MATRIX_COL_PAGE_SIZE).toBeLessThanOrEqual(20);
    expect(MATRIX_EMBEDDED_ROW_PAGE_SIZE).toBeLessThanOrEqual(20);
    expect(TREE_EMBEDDED_PAGE_SIZE).toBeLessThanOrEqual(50);
    expect(TRACKER_EMBEDDED_PAGE_SIZE).toBeLessThanOrEqual(30);
    expect(TIMELINE_EMBEDDED_PAGE_SIZE).toBeLessThanOrEqual(40);
  });

  test("source-level performance guards remain intact across CanvasEditor, CollectionExtraViews, and CollectionView", () => {
    const srcDir = resolve(import.meta.dir, "../src");
    const canvasSrc = readFileSync(resolve(srcDir, "CanvasEditor.tsx"), "utf8");
    const extraSrc = readFileSync(resolve(srcDir, "collection/views/LightboxView.tsx"), "utf8");
    const collectionSrc = readFileSync(resolve(srcDir, "CollectionView.tsx"), "utf8");

    // CanvasEditor: no per-pixel setResizeDelta state, uses CanvasEdgeLayer + GPU gesture Animated.Values
    expect(canvasSrc).not.toContain("setResizeDelta");
    expect(canvasSrc).toContain("const CanvasEdgeLayer = React.memo(");
    expect(canvasSrc).toContain("gestureTxAnim");
    expect(canvasSrc).toContain("gestureScaleAnim");
    expect(canvasSrc).toContain("buildBatchedCanvasEdgePaths");

    // CollectionExtraViews: Lightbox virtualizes via FlatList with windowSize={3} & maxToRenderPerBatch={2}
    expect(extraSrc).toContain("windowSize={3}");
    expect(extraSrc).toContain("maxToRenderPerBatch={2}");
    expect(extraSrc).toContain("removeClippedSubviews");
    expect(extraSrc).toContain("getItemLayout");

    // CollectionView: closed config/properties/views/labels/peek sheets stay unmounted until opened
    expect(collectionSrc).toContain("{viewsSheetOpen && (");
    expect(collectionSrc).toContain("{propsSheetOpen && (");
    expect(collectionSrc).toContain("{configSheetOpen && (");
    expect(collectionSrc).toContain("{labelsSheetOpen && (");
    expect(collectionSrc).toContain("{!disablePeek && peekRowId !== null && (");
    expect(collectionSrc).toContain("{bulkPropSheetOpen && (");
    expect(collectionSrc).toContain("{bulkMoveSheetOpen && (");
  });
});
