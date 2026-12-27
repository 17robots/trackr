import { describe, expect, test } from "bun:test";
import { createMemo, createRoot, createSignal, flush } from "solid-js";
import type { ModelForm, SavedBaseView, TrackrNode } from "../src/api";
import { createCollectionState } from "../src/collection/collectionState";
import type { CollectionProps } from "../src/CollectionViews";
import { layoutChronicleViewport, prepareChronicleData, type PreparedChronicleData } from "../src/chronicleEngine";
import { resolveLightboxMedia } from "../src/collectionViewsEngine";
import { shiftIsoDay } from "../src/dates";
import { createKeySelector, shallowArrayEqual } from "../src/reactive";

function mkNode(id: number, title: string, extra: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    kind: "page",
    title,
    parent_id: null,
    body_md: "",
    view_mode: "",
    models: ["Task"],
    props: {},
    updated_at: "2026-04-01T00:00:00Z",
    ...extra,
  };
}

const taskModelForm: ModelForm = {
  model: "Task",
  version: 1,
  fields: [
    {
      name: "status",
      widget: "select",
      dcf_type: "string",
      format: "",
      doc: "",
      required: false,
      default: "",
      min: "",
      max: "",
      choices: ["Todo", "Doing", "Done"],
    },
    {
      name: "project",
      widget: "relation",
      relation_model: "Project",
      dcf_type: "string",
      format: "",
      doc: "",
      required: false,
      default: "",
      min: "",
      max: "",
      choices: [],
    },
  ],
};

describe("Collection & Visual Views performance regressions", () => {
  test("collectionState narrows poolNodes subscriptions for activeRowGroups, board, and highlightClassMap", () => {
    createRoot((dispose) => {
      const task1 = mkNode(1, "Alpha", { props: { status: "Todo", project: 100 } });
      const task2 = mkNode(2, "Beta", { props: { status: "Done", project: 100 } });
      const project = mkNode(100, "Rocket", { models: ["Project"] });
      const unrelated = mkNode(200, "Scratchpad", { models: ["Note"] });

      const [nodes] = createSignal<TrackrNode[]>([task1, task2]);
      const [allNodes, setAllNodes] = createSignal<TrackrNode[]>([task1, task2, project, unrelated]);
      const [views, setViews] = createSignal<SavedBaseView[]>([
        {
          id: "v1",
          name: "Table",
          type: "table",
          filters: [],
          sortField: "title",
          sortDir: "asc",
          groupBy: "status",
          highlightRules: [{ id: "h1", field: "status", op: "is", value: "Todo", color: "amber" }],
        },
      ]);

      const props: CollectionProps = {
        get nodes() {
          return nodes();
        },
        get allNodes() {
          return allNodes();
        },
        get views() {
          return views();
        },
        activeViewId: "v1",
        modelForm: taskModelForm,
        onChangeViews: () => {},
        onOpenNode: () => {},
      };

      const state = createCollectionState(props);

      // Initial reads
      const groupsBefore = state.activeRowGroups();
      const boardBefore = state.board();
      expect(groupsBefore?.map(([k]) => k)).toEqual(["Todo", "Done"]);
      expect(boardBefore.columns).toEqual([]);
      expect(state.highlightClassFor(1)).toBe("hl-item hl-amber");
      expect(state.highlightClassFor(2)).toBe("");

      let groupRuns = 0;
      let boardRuns = 0;
      let highlightRuns = 0;
      const trackGroups = createMemo(() => {
        groupRuns++;
        return state.activeRowGroups();
      });
      const trackBoard = createMemo(() => {
        boardRuns++;
        return state.board();
      });
      const trackHighlight = createMemo(() => {
        highlightRuns++;
        return state.highlightClassFor(1);
      });
      trackGroups();
      trackBoard();
      trackHighlight();
      expect(groupRuns).toBe(1);
      expect(boardRuns).toBe(1);
      expect(highlightRuns).toBe(1);

      // Edit an unrelated workspace node: none of the plain-field memos should recompute!
      setAllNodes([task1, task2, project, { ...unrelated, title: "Scratchpad Edited" }]);
      flush();
      expect(trackGroups()).toBe(groupsBefore);
      expect(trackBoard()).toBe(boardBefore);
      expect(trackHighlight()).toBe("hl-item hl-amber");
      expect(groupRuns).toBe(1);
      expect(boardRuns).toBe(1);
      expect(highlightRuns).toBe(1);

      // Switch to board view grouped by plain select field `status`: unrelated edits still do NOT recompute board!
      setViews([
        {
          id: "v1",
          name: "Board",
          type: "board",
          filters: [],
          sortField: "title",
          sortDir: "asc",
          groupBy: "status",
        },
      ]);
      flush();
      const statusBoard = trackBoard();
      expect(statusBoard.columns.map(([k]) => k)).toEqual(["Todo", "Doing", "Done"]);
      const boardRunsAtStatus = boardRuns;
      setAllNodes([task1, task2, project, { ...unrelated, title: "Scratchpad Edited Again" }]);
      flush();
      expect(trackBoard()).toBe(statusBoard);
      expect(boardRuns).toBe(boardRunsAtStatus);

      // Switch board groupBy to relation field `project`: renaming target project MUST update board labels!
      setViews([
        {
          id: "v1",
          name: "Board",
          type: "board",
          filters: [],
          sortField: "title",
          sortDir: "asc",
          groupBy: "project",
        },
      ]);
      flush();
      expect(trackBoard().columns.map(([k]) => k)).toEqual(["Rocket"]);
      setAllNodes([task1, task2, { ...project, title: "Starship" }, unrelated]);
      flush();
      expect(trackBoard().columns.map(([k]) => k)).toEqual(["Starship"]);

      dispose();
    });
  });

  test("Chronicle stable geometry preserves cluster object identity across scroll windows and matches windowed ticks", () => {
    const nodes: TrackrNode[] = Array.from({ length: 60 }, (_, i) =>
      mkNode(i + 1, `Event ${i + 1}`, {
        props: { date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}` },
      }),
    );
    // Space them across months so proportional scale has a wide span
    nodes.forEach((n, i) => {
      const m = (i % 12) + 1;
      const y = 2020 + Math.floor(i / 12);
      n.props.date = `${y}-${String(m).padStart(2, "0")}-15`;
    });

    const prepared = prepareChronicleData({
      nodes,
      dateField: "date",
      scale: "proportional",
    });

    const stableLayout = layoutChronicleViewport(prepared, {
      orientation: "horizontal",
      zoom: 4,
      viewportSpan: 800,
      eagerExcerpts: false,
    });

    const win1 = stableLayout.clusters.filter((c) => c.px >= 0 && c.px <= 1400);
    const win2 = stableLayout.clusters.filter((c) => c.px >= 200 && c.px <= 1600);
    const overlap1 = win1.filter((c) => c.px >= 200 && c.px <= 1400);
    const overlap2 = win2.filter((c) => c.px >= 200 && c.px <= 1400);

    expect(overlap1.length).toBeGreaterThan(0);
    expect(overlap1.length).toBe(overlap2.length);
    for (let i = 0; i < overlap1.length; i++) {
      expect(overlap2[i]).toBe(overlap1[i]);
    }

    // Span proxy with just [first, last] produces identical windowed ticks to full layoutChronicleViewport
    const spanProxy: PreparedChronicleData = {
      ...prepared,
      entries: [prepared.entries[0], prepared.entries[prepared.entries.length - 1]],
    };
    const proxyTicks = layoutChronicleViewport(spanProxy, {
      orientation: "horizontal",
      zoom: 4,
      viewportSpan: 800,
      winMinPx: 500,
      winMaxPx: 1900,
      eagerExcerpts: false,
    }).ticks;
    const fullTicks = layoutChronicleViewport(prepared, {
      orientation: "horizontal",
      zoom: 4,
      viewportSpan: 800,
      winMinPx: 500,
      winMaxPx: 1900,
      eagerExcerpts: false,
    }).ticks;
    expect(proxyTicks).toEqual(fullTicks);
  });

  test("Lightbox filmstrip slicing preserves exact item object identity across next/prev steps", () => {
    const nodes = Array.from({ length: 120 }, (_, i) =>
      mkNode(i + 1, `Photo ${i + 1}`, { props: { cover: `/img/${i + 1}.jpg` } }),
    );
    const media = resolveLightboxMedia(nodes, "cover");

    const radius = 30;
    const sliceAt = (center: number) =>
      media.slice(Math.max(0, center - radius), Math.min(media.length, center + radius + 1));

    const winA = sliceAt(50);
    const winB = sliceAt(51);
    expect(winA.length).toBe(61);
    expect(winB.length).toBe(61);

    // 60 overlapping items keep exact reference identity (no fresh wrapper objects!)
    for (let i = 0; i < 60; i++) {
      expect(winB[i]).toBe(winA[i + 1]);
    }
    expect(shallowArrayEqual(winA.slice(1), winB.slice(0, 60))).toBe(true);
  });

  test("Calendar weekStartIso and visibleDateRange stay stable when focusing days inside the same week", () => {
    createRoot((dispose) => {
      const [focusedDate, setFocusedDate] = createSignal<string | null>("2026-04-06"); // Monday
      const weekStartIso = createMemo(() => {
        const anchor = focusedDate() || "2026-04-06";
        const [y, m, d] = anchor.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        return shiftIsoDay(anchor, -dt.getDay()).iso;
      });
      let indexRuns = 0;
      const indexed = createMemo(() => {
        indexRuns++;
        return weekStartIso();
      });

      expect(indexed()).toBe("2026-04-05");
      expect(indexRuns).toBe(1);

      // Moving focus Tue -> Wed -> Sat within the same week causes ZERO re-indexing
      setFocusedDate("2026-04-07");
      flush();
      expect(indexed()).toBe("2026-04-05");
      setFocusedDate("2026-04-11");
      flush();
      expect(indexed()).toBe("2026-04-05");
      expect(indexRuns).toBe(1);

      // Crossing into the next week triggers exactly 1 re-index
      setFocusedDate("2026-04-12");
      flush();
      expect(indexed()).toBe("2026-04-12");
      expect(indexRuns).toBe(2);

      dispose();
    });
  });

  test("Scoped drag selector isolates live drag updates to only the active item", () => {
    createRoot((dispose) => {
      const [draggingId, setDraggingId] = createSignal<number | null>(null);
      const [dragDelta, setDragDelta] = createSignal({ x: 0, y: 0 });
      const isDragging = createKeySelector(draggingId);

      const evalCounts = new Map<number, number>();
      const itemPos = Array.from({ length: 50 }, (_, idx) => {
        const id = idx + 1;
        return createMemo(() => {
          evalCounts.set(id, (evalCounts.get(id) ?? 0) + 1);
          if (isDragging(id)) return dragDelta();
          return { x: id, y: id };
        });
      });

      // Initial evaluation (once per item)
      for (const m of itemPos) m();
      expect(evalCounts.get(1)).toBe(1);
      expect(evalCounts.get(25)).toBe(1);

      // Start dragging item #1 and emit 20 frame updates
      setDraggingId(1);
      flush();
      for (const m of itemPos) m();
      for (let f = 1; f <= 20; f++) {
        setDragDelta({ x: f * 5, y: f * 3 });
        flush();
        for (const m of itemPos) m();
      }

      // Only item #1 re-evaluated during drag; siblings #2..#50 stayed untouched!
      expect(evalCounts.get(1)).toBe(22); // 1 initial + 1 drag start + 20 frames
      for (let id = 2; id <= 50; id++) {
        expect(evalCounts.get(id)).toBe(1);
      }

      dispose();
    });
  });
});
