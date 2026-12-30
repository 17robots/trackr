import { describe, expect, test } from "bun:test";
import { EditorState, Text } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import { computeIncomingRelations, TrackrClient, type ModelForm, type PageBlock, type TrackrNode } from "../src/api";
import { mergeDeltaBlocks } from "../src/app/serverSync";
import {
  BODY_LRU_MAX_HYDRATED,
  BODY_LRU_NODE_THRESHOLD,
  clearPinnedViewBodyIds,
  collectPinnedBodyIds,
  createBatchedBodyHydrator,
  evictColdBodies,
  setPinnedViewBodyIds,
} from "../src/app/workspaceData";
import { mergeSearchHitsWithServerFts } from "../src/searchEngine";
import {
  buildCollectionGraph,
  computeGraphSpatialCellSize,
  computeGraphSpread,
  computeGraphViewportBounds,
  FlatSpatialGrid,
  GRAPH_CANVAS_EDGE_THRESHOLD,
  GRAPH_CANVAS_NODE_THRESHOLD,
  isEdgeInViewport,
  isNodeInViewport,
} from "../src/collectionViewsEngine";
import {
  buildWorkspaceGraph,
  extractLocalSubgraph,
  extractVaultUnresolvedLinks,
} from "../src/vaultGraph";
import { docRows } from "../src/editor/embedBlocks";
import {
  buildCodeFenceMap,
  codeFenceMapField,
  computeHeadingFoldRange,
  computeListFoldRange,
  isLineInCodeFence,
} from "../src/editor/headingFold";
import { canMapRichBlocksIncrementally, RICH_BLOCK_DELIM_RE } from "../src/editor/richBlocks";
import { getSearchIndex } from "../src/searchEngine";

function mkNode(id: number, title: string, extra: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    kind: "page",
    title,
    parent_id: null,
    body_md: "",
    view_mode: "",
    models: [],
    props: {},
    updated_at: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

describe("Wave 2B — Pillar A Web Performance & Large-Vault Fixes", () => {
  describe("headingFold O(1) fence state across multi-fence documents", () => {
    test("matches exact fence membership for backticks, tildes, and nested mismatched fences", () => {
      const lines = [
        "# Top Heading",         // 1: outside
        "Paragraph",             // 2: outside
        "```ts",                 // 3: fence open (`)
        "# Fake Heading Inside", // 4: inside
        "~~~",                   // 5: still inside backtick fence!
        "- fake list",           // 6: inside
        "```",                   // 7: fence close (`)
        "## Real H2",            // 8: outside
        "~~~python",             // 9: fence open (~)
        "```",                   // 10: still inside tilde fence!
        "# Fake Inside Tilde",   // 11: inside
        "~~~",                   // 12: fence close (~)
        "- Parent item",         // 13: outside
        "  - Child item",        // 14: outside
        "## Closing H2",         // 15: outside
      ];
      const doc = Text.of(lines);
      const map = buildCodeFenceMap(doc);

      expect(isLineInCodeFence(doc, 1, map)).toBe(false);
      expect(isLineInCodeFence(doc, 2, map)).toBe(false);
      expect(isLineInCodeFence(doc, 3, map)).toBe(true);
      expect(isLineInCodeFence(doc, 4, map)).toBe(true);
      expect(isLineInCodeFence(doc, 5, map)).toBe(true);
      expect(isLineInCodeFence(doc, 6, map)).toBe(true);
      expect(isLineInCodeFence(doc, 7, map)).toBe(true);
      expect(isLineInCodeFence(doc, 8, map)).toBe(false);
      expect(isLineInCodeFence(doc, 9, map)).toBe(true);
      expect(isLineInCodeFence(doc, 10, map)).toBe(true);
      expect(isLineInCodeFence(doc, 11, map)).toBe(true);
      expect(isLineInCodeFence(doc, 12, map)).toBe(true);
      expect(isLineInCodeFence(doc, 13, map)).toBe(false);
      expect(isLineInCodeFence(doc, 14, map)).toBe(false);
      expect(isLineInCodeFence(doc, 15, map)).toBe(false);

      // Headings/lists inside fences must not fold; real ones outside must fold cleanly.
      expect(computeHeadingFoldRange(doc, 4, map)).toBeNull();
      expect(computeHeadingFoldRange(doc, 11, map)).toBeNull();
      expect(computeHeadingFoldRange(doc, 8, map)).toEqual({
        from: doc.line(8).to,
        to: doc.line(14).to,
      });
      expect(computeListFoldRange(doc, 13, map)).toEqual({
        from: doc.line(13).to,
        to: doc.line(14).to,
      });
    });

    test("codeFenceMapField updates incrementally on prose edits, Enter, and fence toggles", () => {
      let state = EditorState.create({
        doc: "# H1\nHello\n```\ncode\n```\nAfter",
        extensions: [codeFenceMapField],
      });
      const initialMap = state.field(codeFenceMapField);
      expect(initialMap[3]).toBe(2);
      expect(initialMap[4]).toBe(1);
      expect(initialMap[5]).toBe(2);
      expect(initialMap[6]).toBe(0);

      // Single-line prose edit reuses exact same Uint8Array instance (O(1) fast path).
      state = state.update({ changes: { from: 10, insert: " world" } }).state;
      expect(state.field(codeFenceMapField)).toBe(initialMap);

      // Pressing Enter in prose shifts fence lines cleanly without rescanning fences.
      state = state.update({ changes: { from: 10, insert: "\nnew line" } }).state;
      const afterEnter = state.field(codeFenceMapField);
      expect(afterEnter[4]).toBe(2);
      expect(afterEnter[5]).toBe(1);
      expect(afterEnter[6]).toBe(2);
      expect(afterEnter[7]).toBe(0);

      // Deleting the closing fence recomputes and marks trailing lines inside fence.
      const closeLine = state.doc.line(6);
      state = state.update({ changes: { from: closeLine.from, to: closeLine.to, insert: "" } }).state;
      expect(isLineInCodeFence(state.doc, 7, state.field(codeFenceMapField))).toBe(true);
    });

    test("handles 5,000-line document with dozens of headings in linear time", () => {
      const lines: string[] = [];
      for (let i = 0; i < 500; i++) {
        lines.push(`## Section ${i}`);
        lines.push("```js");
        lines.push("const x = 1;");
        lines.push("# comment");
        lines.push("```");
        lines.push("Body paragraph line 1");
        lines.push("Body paragraph line 2");
        lines.push("- item");
        lines.push("  - subitem");
        lines.push("");
      }
      const doc = Text.of(lines);
      const t0 = performance.now();
      let folds = 0;
      for (let ln = 4700; ln <= 5000; ln++) {
        if (computeHeadingFoldRange(doc, ln)) folds++;
      }
      const elapsed = performance.now() - t0;
      expect(folds).toBeGreaterThan(20);
      expect(elapsed).toBeLessThan(150);
    });
  });

  describe("richBlocks incremental fast-path on prose colons and Enter", () => {
    const emptyBlocks = { decos: Decoration.none, regions: [] as [number, number][], hasToc: false };

    test("keeps incremental path for colons, URLs, timestamps, and pressing Enter in prose", () => {
      expect(RICH_BLOCK_DELIM_RE.test("Meeting at 10:30 — see https://example.com/a:b")).toBe(false);
      expect(RICH_BLOCK_DELIM_RE.test("Note: 50% complete for $100 [todo]!")).toBe(false);

      const state = EditorState.create({
        doc: "Note: 10:30 meeting\nLink https://example.com\nPlain paragraph",
      });
      // Typing a colon in prose
      const trColon = state.update({ changes: { from: state.doc.length, insert: ": done" } });
      expect(canMapRichBlocksIncrementally(emptyBlocks, trColon)).toBe(true);

      // Pressing Enter inside prose next to lines containing colons
      const trEnter = state.update({ changes: { from: 19, insert: "\n" } });
      expect(canMapRichBlocksIncrementally(emptyBlocks, trEnter)).toBe(true);
    });

    test("triggers full rebuild on actual rich-block delimiters", () => {
      const state = EditorState.create({ doc: "Plain line\nSecond line" });
      const delims = [":::trackr-embed 1:::", "```mermaid", "$$x^2$$", "| a | b |", "![img](x.png)", "[[_TOC_]]", "> [!note]-", "<details>"];
      for (const d of delims) {
        const tr = state.update({ changes: { from: state.doc.length, insert: `\n${d}` } });
        expect(canMapRichBlocksIncrementally(emptyBlocks, tr)).toBe(false);
      }
    });
  });

  describe("embedBlocks.docRows early return", () => {
    test("returns empty array immediately without calling doc.toString() when validIds is empty", () => {
      const doc = Text.of(["Hello world", ":::trackr-embed 42:::"]);
      let toStringCalls = 0;
      const proxiedDoc = new Proxy(doc, {
        get(target, prop, receiver) {
          if (prop === "toString") {
            return () => {
              toStringCalls++;
              return target.toString();
            };
          }
          const v = Reflect.get(target, prop, receiver);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      expect(docRows(proxiedDoc, [])).toEqual([]);
      expect(toStringCalls).toBe(0);
    });
  });

  describe("GraphModal & collectionViewsEngine spatial grid scaling", () => {
    test("scales initial spread with sqrt(N) and matches cellSize to cutoff radius", () => {
      const spreadSmall = computeGraphSpread(10);
      const spread10k = computeGraphSpread(10_000);
      expect(spreadSmall).toBe(340);
      expect(spread10k).toBe(6500);

      const smallCell = computeGraphSpatialCellSize(400);
      const largeCell = computeGraphSpatialCellSize(10_000);
      expect(smallCell.cutoffDist2).toBe(smallCell.cellSize * smallCell.cellSize);
      expect(largeCell.cutoffDist2).toBe(largeCell.cellSize * largeCell.cellSize);
      expect(largeCell.cellSize).toBeLessThan(smallCell.cellSize);

      // Viewport frustum culling excludes off-screen nodes and edges
      const bounds = computeGraphViewportBounds(0, 0, 1, 800, 600, 20);
      expect(isNodeInViewport(0, 0, 10, bounds)).toBe(true);
      expect(isNodeInViewport(2000, 2000, 10, bounds)).toBe(false);
      expect(isEdgeInViewport(-2000, 0, -1000, 0, bounds)).toBe(false);
      expect(isEdgeInViewport(-600, 0, 600, 0, bounds)).toBe(true);
    });

    test("buildCollectionGraph scales canvas area and finishes 1,000-node force layout rapidly", () => {
      const nodes = Array.from({ length: 1000 }, (_, i) => mkNode(i + 1, `Item ${i + 1}`));
      const t0 = performance.now();
      const res = buildCollectionGraph({
        nodes,
        layout: "force",
        labelOf: () => "",
      });
      const elapsed = performance.now() - t0;
      expect(res.nodes.length).toBe(1000);
      expect(res.width).toBeGreaterThan(2000);
      expect(res.height).toBeGreaterThan(1500);
      expect(elapsed).toBeLessThan(800);
    });

    test("FlatSpatialGrid handles negative coordinates, reuse across clear(), and dispose()", () => {
      const grid = new FlatSpatialGrid();
      grid.ensureCapacity(64);
      grid.clear();
      grid.insert(0, -12, -7);
      grid.insert(1, -12, -7);
      grid.insert(2, 15, 22);

      const negHits: number[] = [];
      let cur = grid.headOf(-12, -7);
      while (cur !== -1) {
        negHits.push(cur);
        cur = grid.nextOf(cur);
      }
      expect(negHits.sort((a, b) => a - b)).toEqual([0, 1]);
      expect(grid.headOf(15, 22)).toBe(2);
      expect(grid.headOf(0, 0)).toBe(-1);

      grid.clear();
      expect(grid.headOf(-12, -7)).toBe(-1);
      expect(grid.headOf(15, 22)).toBe(-1);
      grid.insert(3, 0, 0);
      expect(grid.headOf(0, 0)).toBe(3);

      grid.dispose();
      expect(grid.headOf(0, 0)).toBe(-1);
    });

    test("vaultGraph memoizes buildWorkspaceGraph and extractVaultUnresolvedLinks by snapshot", () => {
      const vault = [
        mkNode(1, "Alpha", { body_md: "See [[Beta]] and [[Missing Page]]" }),
        mkNode(2, "Beta", { body_md: "Links to [[Gamma]]" }),
        mkNode(3, "Gamma", { body_md: "Leaf" }),
      ];
      const g1 = buildWorkspaceGraph(vault);
      const g2 = buildWorkspaceGraph(vault);
      expect(g2).toBe(g1);

      const u1 = extractVaultUnresolvedLinks(vault);
      const u2 = extractVaultUnresolvedLinks(vault);
      expect(u2).toBe(u1);
      expect(u1.map((r) => r.target)).toEqual(["Missing Page"]);

      const sub = extractLocalSubgraph(g1, 1, 2);
      expect(sub.vertices.map((v) => v.id).sort((a, b) => a - b)).toEqual([1, 2, 3]);

      expect(GRAPH_CANVAS_NODE_THRESHOLD).toBeLessThanOrEqual(100);
      expect(GRAPH_CANVAS_EDGE_THRESHOLD).toBeLessThanOrEqual(250);
    });
  });

  describe("GlobalSearchModal WeakMap cache preservation with server FTS overlay", () => {
    test("preserves getSearchIndex WeakMap entry while surfacing server FTS hits for body_omitted nodes", () => {
      const nodes: TrackrNode[] = Array.from({ length: 200 }, (_, i) =>
        mkNode(i + 1, `Note ${i + 1}`, {
          body_md: i === 5 ? "Local alpha match here" : "",
          body_omitted: i !== 5,
        }),
      );
      const indexBefore = getSearchIndex(nodes);
      const ftsExtra: TrackrNode[] = [
        mkNode(42, "Note 42", { body_md: "Server FTS alpha match in omitted body", body_omitted: false }),
      ];
      const ftsRanks = new Map<number, number>([[42, 0], [6, 1]]);

      const hits = mergeSearchHitsWithServerFts(
        nodes,
        "alpha",
        { caseSensitive: false, viewFilter: "all", modelFilter: "" },
        ftsExtra,
        ftsRanks,
      );

      // Exact same cached WeakMap index object is preserved!
      expect(getSearchIndex(nodes)).toBe(indexBefore);
      // Both server FTS hit (ranked #0) and local hit (ranked #1) are present with snippets!
      expect(hits.map((h) => h.node.id)).toEqual([42, 6]);
      expect(hits[0].matches[0].text).toContain("Server FTS alpha match");
    });

    test("surfaces conceptual semantic hits in hybrid and semantic modes without dropping non-literal matches", () => {
      const nodes: TrackrNode[] = [
        mkNode(1, "Budget Forecast", { body_md: "Exact budget forecast notes", body_omitted: false }),
        mkNode(2, "Q3 Financial Projections", { body_md: "Revenue outlook and cash flow runway", body_omitted: false }),
      ];
      const serverRows: TrackrNode[] = [nodes[1], nodes[0]];
      const ranks = new Map<number, number>([[2, 0], [1, 1]]);

      const hybridHits = mergeSearchHitsWithServerFts(
        nodes,
        "budget forecast",
        { caseSensitive: false, viewFilter: "all", modelFilter: "" },
        serverRows,
        ranks,
        "hybrid",
      );
      expect(hybridHits.map((h) => h.node.id)).toEqual([2, 1]);
      expect(hybridHits[0].semanticMatch).toBe(true);
      expect(hybridHits[0].matches[0].text).toContain("Revenue outlook");
      expect(hybridHits[1].semanticMatch).toBeUndefined();

      const semanticHits = mergeSearchHitsWithServerFts(
        nodes,
        "budget forecast",
        { caseSensitive: false, viewFilter: "all", modelFilter: "" },
        [nodes[1]],
        new Map([[2, 0]]),
        "semantic",
      );
      expect(semanticHits.map((h) => h.node.id)).toEqual([2]);
      expect(semanticHits[0].semanticMatch).toBe(true);
    });
  });

  describe("workspaceData batched body hydration & LRU active-view pinning", () => {
    test("raises BODY_LRU_MAX_HYDRATED to 200 and pins active view cards against eviction loops", () => {
      expect(BODY_LRU_MAX_HYDRATED).toBe(200);
      const scope = "test:board-pin";
      clearPinnedViewBodyIds(scope);
      try {
        const vault = Array.from({ length: BODY_LRU_NODE_THRESHOLD + 100 }, (_, i) =>
          mkNode(i + 1, `Card ${i + 1}`, { body_md: `body-${i + 1}`, body_omitted: false }),
        );
        const lru = new Set<number>();
        // Hydrate 260 cards in LRU
        for (let i = 1; i <= 260; i++) lru.add(i);
        // Active BoardView pins cards 1..60 (the oldest in LRU!)
        setPinnedViewBodyIds(scope, Array.from({ length: 60 }, (_, i) => i + 1));

        const pinned = collectPinnedBodyIds([260]);
        const after = evictColdBodies(vault, lru, pinned, () => false);

        // None of the pinned active-view cards (1..60) were evicted!
        for (let i = 1; i <= 60; i++) {
          expect(after[i - 1].body_omitted).toBe(false);
        }
        // Only unpinned cards beyond the 200 cap are untouched/evicted cleanly with no storm
        const stillHydrated = after.filter((n) => !n.body_omitted && n.id <= 260).length;
        expect(stillHydrated).toBe(260); // 200 evictable (61..260 = 200, 260 is pinned => 199 evictable <= 200!)
      } finally {
        clearPinnedViewBodyIds(scope);
      }
    });

    test("createBatchedBodyHydrator coalesces same-tick requests into one batch fetch and one state apply", async () => {
      const nodeMap = new Map<number, TrackrNode>();
      for (let i = 1; i <= 60; i++) {
        nodeMap.set(i, mkNode(i, `Card ${i}`, { body_md: "", body_omitted: true }));
      }
      // Node 61 is already hydrated
      nodeMap.set(61, mkNode(61, "Already Hydrated", { body_md: "loaded", body_omitted: false }));

      const fetchBatches: number[][] = [];
      let applyCount = 0;

      const hydrator = createBatchedBodyHydrator({
        getWorkspaceId: () => 7,
        isConnected: () => true,
        getNodeById: (id) => nodeMap.get(id),
        fetchBodies: async (_wsId, ids) => {
          fetchBatches.push([...ids]);
          return ids.map((id) => ({ id, body_md: `hydrated-${id}` }));
        },
        applyBatch: (_wsId, bodyMap) => {
          applyCount++;
          for (const [id, item] of bodyMap) {
            const existing = nodeMap.get(id);
            if (existing) {
              nodeMap.set(id, { ...existing, body_md: item.body_md, body_omitted: false });
            }
          }
        },
      });

      const promises: Promise<TrackrNode | null>[] = [];
      for (let i = 1; i <= 60; i++) promises.push(hydrator.hydrate(i));
      // Duplicate call in same tick + already hydrated node
      promises.push(hydrator.hydrate(1));
      promises.push(hydrator.hydrate(61));

      const results = await Promise.all(promises);
      expect(fetchBatches.length).toBe(1);
      expect(fetchBatches[0].length).toBe(60);
      expect(applyCount).toBe(1);
      expect(results[0]?.body_md).toBe("hydrated-1");
      expect(results[60]?.body_md).toBe("hydrated-1");
      expect(results[61]?.body_md).toBe("loaded");
    });

    test("TrackrClient.getNodeBodies falls back cleanly on local:// URLs", async () => {
      const client = new TrackrClient("local://test-vault");
      const calls: number[] = [];
      client.getNode = async (_wsId, id) => {
        calls.push(id);
        return mkNode(id, `Local ${id}`, { body_md: `body-${id}` });
      };
      const res = await client.getNodeBodies(1, [3, 5, 3, 7]);
      expect(calls.sort((a, b) => a - b)).toEqual([3, 5, 7]);
      expect(res.bodies.map((b) => b.id).sort((a, b) => a - b)).toEqual([3, 5, 7]);
    });

    test("TrackrClient.getNodeBodies parses server Record<string, string> bodies map response", async () => {
      const client = new TrackrClient("http://127.0.0.1:7331");
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            bodies: {
              "707": ":::trackr-row 7:199 5:193:::\n\n:::trackr-embed 201:::\n",
              "1041": "# Kitchen\n",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as unknown as typeof fetch;
      try {
        const res = await client.getNodeBodies(1, [707, 1041]);
        expect(res.bodies).toEqual([
          { id: 707, body_md: ":::trackr-row 7:199 5:193:::\n\n:::trackr-embed 201:::\n" },
          { id: 1041, body_md: "# Kitchen\n" },
        ]);
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  describe("serverSync.mergeDeltaBlocks & computeIncomingRelations candidate sorting opt-out", () => {
    test("mergeDeltaBlocks upserts updated_blocks and removes deleted_block_ids", () => {
      const b1: PageBlock = { id: 1, workspace_id: 1, container_id: 10, kind: "collection", config_dcf: "title: Old" };
      const b2: PageBlock = { id: 2, workspace_id: 1, container_id: 10, kind: "metric", config_dcf: "title: Keep" };
      const b1Upd: PageBlock = { ...b1, config_dcf: "title: New" };
      const b3: PageBlock = { id: 3, workspace_id: 1, container_id: 10, kind: "query", config_dcf: "title: Added" };

      const merged = mergeDeltaBlocks([b1, b2], [b1Upd, b3], [2]);
      expect(merged.map((b) => [b.id, b.config_dcf])).toEqual([
        [1, "title: New"],
        [3, "title: Added"],
      ]);
    });

    test("computeIncomingRelations respects sortCandidates: false without dropping candidates", () => {
      const target = mkNode(1, "Project A", { models: ["Project"] });
      const n2 = mkNode(2, "Zebra Task", { models: ["Task"], props: {} });
      const n3 = mkNode(3, "Alpha Task", { models: ["Task"], props: {} });
      const forms: Record<string, ModelForm> = {
        Task: {
          model: "Task",
          version: 1,
          fields: [
            {
              name: "Project",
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
        },
      };
      const unsorted = computeIncomingRelations(target, [target, n2, n3], forms, [], { sortCandidates: false });
      expect(unsorted.length).toBe(1);
      expect(unsorted[0].candidates.map((c) => c.title)).toEqual(["Zebra Task", "Alpha Task"]);

      const sorted = computeIncomingRelations(target, [target, n2, n3], forms, []);
      expect(sorted[0].candidates.map((c) => c.title)).toEqual(["Alpha Task", "Zebra Task"]);
    });
  });
});
