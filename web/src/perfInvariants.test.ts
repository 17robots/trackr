import { describe, expect, test } from "bun:test";
import { createEffect, createRoot, createSignal, flush } from "solid-js";
import {
  computeBacklinks,
  computeOutgoingUnlinkedMentions,
  getNodeByIdMap,
  getNodesByParentMap,
  getNodeTitleMap,
  getNodeTitleSet,
  getVaultStructureIndex,
  linkStructuralNodes,
  parseFlatDcf,
  parseFlatDcfReadonly,
  type Attachment,
  type FormField,
  type Model,
  type ModelForm,
  type PageBlock,
  type TrackrNode,
} from "./api";
import { applyOfflineOpsToNodes, hasOfflineOps } from "./app/offlineEdits";
import {
  bodyLinksVersion,
  clearNodeBodyStore,
  evictColdBodiesInStore,
  isBodyOnlyNodeUpdate,
  isNodeBodyOmitted,
  peekBodyLinksVersion,
  resolveNodeBody,
  setNodeBodyEntry,
} from "./app/nodeBodyStore";
import {
  computeRelayWriteDiff,
  createEmptyLocalRelayState,
  deleteLocalRelayVaultData,
  getRelayDirtySet,
  recordPendingChange,
  writeLocalRelayState,
} from "./app/relayLocalStore";
import { diffSnapshotEntities } from "./app/vaultSnapshotCache";
import { createWorkspaceData } from "./app/workspaceData";
import {
  ATTACHMENT_CACHE_TTL_MS,
  getCachedAttachments,
  getCachedAttachmentsEntry,
  invalidateAttachmentCache,
  resetViewStateMemoryForTests,
  setCachedAttachments,
} from "./app/viewStateMemory";
import {
  bodyRows,
  normalizeBlockMarkers,
  proseOutsideRows,
  stripAllEmbedMarkers,
} from "./docEmbeds";
import {
  getLocalCollabClientId,
  isCollabActiveForNode,
  setCollabActiveForNode,
  setLocalCollabClientId,
} from "./editor/collabEvents";
import { RICH_BLOCK_DELIM_RE } from "./editor/richBlocks";
import { evaluateComputedField, getCompiledFormMeta, getNodeTreeIndex } from "./formulas";
import {
  checklistStatsOf,
  clearChecklistStatsCache,
  getChecklistStatsCacheUsage,
  isPlainPillLabel,
} from "./markdownHelpers";
import { createSetSelector } from "./reactive";
import { buildWorkspaceGraph, hasMatchingVaultTitle } from "./vaultGraph";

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
    updated_at: "2026-04-01T00:00:00Z",
    ...extra,
  };
}

function mkModel(id: number, name: string, scopeNodeId: number | null = null): Model {
  return {
    id,
    workspace_id: 1,
    name,
    version: 1,
    schema_dcf: "",
    updated_at: "2026-04-01T00:00:00Z",
    scope_node_id: scopeNodeId,
  };
}

function mkForm(name: string): ModelForm {
  return {
    model: name,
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
        choices: ["Open", "Done"],
      },
    ],
  };
}

describe("createSetSelector", () => {
  test("notifies only toggled keys and never re-runs unaffected rows", () => {
    const dispose = createRoot((d) => {
      const [selected, setSelected] = createSignal<Set<number>>(new Set());
      const isSelected = createSetSelector(selected);
      const runs = new Map<number, number>();
      const values = new Map<number, boolean>();

      for (const id of [1, 2, 3, 4, 5]) {
        runs.set(id, 0);
        createEffect(
          () => isSelected(id),
          (val) => {
            runs.set(id, (runs.get(id) ?? 0) + 1);
            values.set(id, val);
          },
        );
      }

      flush();
      expect(Array.from(runs.values())).toEqual([1, 1, 1, 1, 1]);
      expect(values.get(2)).toBe(false);

      // Select row 2 only
      setSelected(new Set([2]));
      flush();
      expect(values.get(2)).toBe(true);
      expect(runs.get(2)).toBe(2);
      expect(runs.get(1)).toBe(1);
      expect(runs.get(3)).toBe(1);
      expect(runs.get(4)).toBe(1);
      expect(runs.get(5)).toBe(1);

      // Add row 4 while keeping row 2 selected
      setSelected(new Set([2, 4]));
      flush();
      expect(values.get(4)).toBe(true);
      expect(runs.get(4)).toBe(2);
      expect(runs.get(2)).toBe(2);
      expect(runs.get(1)).toBe(1);

      // Deselect row 2 (large-set branch too: set size >= subs size)
      setSelected(new Set([4, 10, 11, 12, 13, 14]));
      flush();
      expect(values.get(2)).toBe(false);
      expect(runs.get(2)).toBe(3);
      expect(runs.get(4)).toBe(2);
      expect(runs.get(1)).toBe(1);

      return d;
    });
    dispose();
  });
});

describe("formsForScope and modelsForScope reference stability", () => {
  test("returns stable references for global-only models and scoped models", () => {
    const dispose = createRoot((d) => {
      const [sidebarOrder] = createSignal<number[]>([]);
      const ws = createWorkspaceData({ sidebarOrder });

      const root = mkNode(1, "Root");
      const child = mkNode(2, "Child", { parent_id: 1 });
      ws.setRawNodes([root, child]);

      const globalTask = mkModel(10, "Task", null);
      const taskForm = mkForm("Task");
      ws.setModels([globalTask]);
      ws.setFormsByModelId({ 10: taskForm });
      flush();

      // Global-only fast path: exact same reference across scopes
      const f1 = ws.formsForScope(1);
      const f2 = ws.formsForScope(2);
      const fGlobal = ws.formsByModel();
      expect(f1).toBe(fGlobal);
      expect(f2).toBe(fGlobal);
      expect(ws.modelsForScope(1)).toBe(ws.modelsForScope(2));

      // Add a scoped model under Root (id 1): cache per scopeNodeId keeps stable refs
      const scopedNote = mkModel(11, "Note", 1);
      const noteForm = mkForm("Note");
      ws.setModels([globalTask, scopedNote]);
      ws.setFormsByModelId({ 10: taskForm, 11: noteForm });
      flush();

      const scopedA1 = ws.formsForScope(1);
      const scopedA2 = ws.formsForScope(1);
      const scopedChild1 = ws.formsForScope(2);
      const scopedChild2 = ws.formsForScope(2);
      const scopedNull = ws.formsForScope(null);

      expect(scopedA1).toBe(scopedA2);
      expect(scopedChild1).toBe(scopedChild2);
      expect(Object.keys(scopedA1).sort()).toEqual(["Note", "Task"]);
      expect(Object.keys(scopedChild1).sort()).toEqual(["Note", "Task"]);
      expect(Object.keys(scopedNull)).toEqual(["Task"]);
      expect(ws.modelsForScope(1)).toBe(ws.modelsForScope(1));

      return d;
    });
    dispose();
  });
});

describe("viewStateMemory attachment cache TTL", () => {
  test("tracks freshness within TTL and invalidates cleanly", () => {
    resetViewStateMemoryForTests();
    const att: Attachment = {
      id: 1,
      workspace_id: 1,
      node_id: 42,
      filename: "spec.pdf",
      mime_type: "application/pdf",
      size_bytes: 1024,
      hash: "abc123",
      url: "/files/spec.pdf",
      created_at: "2026-04-01T00:00:00Z",
    };

    const t0 = 1_000_000;
    setCachedAttachments(42, [att], t0);
    expect(getCachedAttachments(42)).toEqual([att]);

    const freshHit = getCachedAttachmentsEntry(42, t0 + ATTACHMENT_CACHE_TTL_MS - 1);
    expect(freshHit?.fresh).toBe(true);
    expect(freshHit?.items).toEqual([att]);

    const staleHit = getCachedAttachmentsEntry(42, t0 + ATTACHMENT_CACHE_TTL_MS + 1);
    expect(staleHit?.fresh).toBe(false);
    expect(staleHit?.items).toEqual([att]);

    invalidateAttachmentCache(42);
    expect(getCachedAttachmentsEntry(42, t0)).toBeUndefined();
    resetViewStateMemoryForTests();
  });
});

describe("buildWorkspaceGraph structural link-signature cache", () => {
  test("reuses cached graph across prose-only autosaves and rebuilds when links change", () => {
    const a = mkNode(1, "Alpha", { body_md: "Links to [[Beta]]." });
    const b = mkNode(2, "Beta", { body_md: "Plain text." });
    const c = mkNode(3, "Gamma", { body_md: "Another page." });
    const structural = [a, b, c];

    const g0 = buildWorkspaceGraph(structural);
    expect(g0.edges).toEqual([{ source: 1, target: 2, kind: "wikilink" }]);

    // Prose-only edit on Alpha (still only links to [[Beta]])
    const aProse = { ...a, body_md: "Updated prose still linking to [[Beta]]!" };
    const snap1 = [aProse, b, c];
    linkStructuralNodes(snap1, structural, new Map([[1, aProse]]));
    const g1 = buildWorkspaceGraph(snap1);
    expect(g1).toBe(g0);

    // Link-changing edit on Alpha (now also links to [[Gamma]])
    const aLinked = { ...a, body_md: "Links to [[Beta]] and [[Gamma]]." };
    const snap2 = [aLinked, b, c];
    linkStructuralNodes(snap2, structural, new Map([[1, aLinked]]));
    const g2 = buildWorkspaceGraph(snap2);
    expect(g2).not.toBe(g0);
    expect(g2.edges).toHaveLength(2);

    // Subsequent prose-only edit preserving [[Beta]] and [[Gamma]] reuses g2
    const aLinkedProse = { ...a, body_md: "More prose with [[Beta]] and [[Gamma]] kept." };
    const snap3 = [aLinkedProse, b, c];
    linkStructuralNodes(snap3, structural, new Map([[1, aLinkedProse]]));
    const g3 = buildWorkspaceGraph(snap3);
    expect(g3).toBe(g2);
  });
});

describe("docEmbeds pure-text fast paths & zero-dep collab events", () => {
  test("pure-text fast paths match marker behavior", () => {
    const pure = "# Title\n\nParagraph 1\n\n\n\nParagraph 2";
    expect(bodyRows(pure)).toEqual([]);
    expect(normalizeBlockMarkers(pure, [])).toBe(pure);
    expect(stripAllEmbedMarkers(pure)).toBe("# Title\n\nParagraph 1\n\nParagraph 2");
    expect(proseOutsideRows(pure)).toBe("# Title\n\nParagraph 1\n\nParagraph 2");
  });

  test("collabEvents tracks client id and active nodes without CodeMirror", () => {
    setLocalCollabClientId("peer_test_1");
    expect(getLocalCollabClientId()).toBe("peer_test_1");
    setCollabActiveForNode(99, true);
    expect(isCollabActiveForNode(99)).toBe(true);
    setCollabActiveForNode(99, false);
    expect(isCollabActiveForNode(99)).toBe(false);
  });
});

describe("Formula/rollup WeakMap cache, compiled form metadata, and cycle guard", () => {
  const mkField = (name: string, doc: string, widget: FormField["widget"] = "text"): FormField => ({
    name,
    widget,
    dcf_type: "string",
    format: "",
    doc,
    required: false,
    default: "",
    min: "",
    max: "",
    choices: [],
  });

  test("caches evaluateComputedField per (allNodes, node, field) and guards circular references", () => {
    const totalField = mkField("total", "@formula(qty * price)");
    const cycA = mkField("a", "@formula(b + 1)");
    const cycB = mkField("b", "@formula(a + 1)");
    const form: ModelForm = {
      model: "Order",
      version: 1,
      fields: [totalField, cycA, cycB],
    };
    const meta1 = getCompiledFormMeta(form);
    const meta2 = getCompiledFormMeta(form);
    expect(meta1).toBe(meta2);
    expect(meta1.get("total")?.isFormula).toBe(true);
    expect(meta1.get("total")?.formulaExpr).toBe("qty * price");

    const order = mkNode(1, "Order 1", {
      models: ["Order"],
      props: { qty: 4, price: 25 },
    });
    const allNodes = [order];
    const formsByModel = { Order: form };

    const res1 = evaluateComputedField(order, totalField, allNodes, formsByModel, meta1.get("total"));
    const res2 = evaluateComputedField(order, totalField, allNodes, formsByModel, meta1.get("total"));
    expect(res1?.display).toBe("100");
    expect(res2).toBe(res1); // exact cached object identity

    // Circular formula A -> B -> A must terminate cleanly without stack overflow.
    const cycRes = evaluateComputedField(order, cycA, allNodes, formsByModel, meta1.get("a"));
    expect(cycRes).not.toBeNull();
  });
});

describe("checklistStatsCache tight byte cap", () => {
  test("bounds entries <= 128, chars <= 512 KB, and skips caching >64 KB docs in LRU", () => {
    clearChecklistStatsCache();
    // Insert 200 distinct 8 KB docs (would be 1.6 MB uncapped).
    const pad = "x".repeat(8 * 1024);
    for (let i = 0; i < 200; i++) {
      const stats = checklistStatsOf(`- [x] task ${i}\n- [ ] open ${i}\n${pad}`);
      expect(stats).toEqual({ done: 1, total: 2 });
    }
    const usage = getChecklistStatsCacheUsage();
    expect(usage.entries).toBeLessThanOrEqual(128);
    expect(usage.chars).toBeLessThanOrEqual(512 * 1024);

    // A >64 KB document is computed accurately via single-slot cache and not added to LRU map.
    const before = getChecklistStatsCacheUsage();
    const huge = `- [x] done\n${"y".repeat(70 * 1024)}`;
    expect(checklistStatsOf(huge)).toEqual({ done: 1, total: 1 });
    expect(checklistStatsOf(huge)).toEqual({ done: 1, total: 1 });
    expect(getChecklistStatsCacheUsage().chars).toBe(before.chars);
    clearChecklistStatsCache();
  });
});

describe("parseFlatDcfReadonly zero-copy & 4096-entry LRU", () => {
  test("returns shared object identity for read-only calls, caches >512 entries, and isolates parseFlatDcf", () => {
    const samples: string[] = [];
    for (let i = 0; i < 650; i++) {
      const src = `title = "Collection ${i}"\nscope = local`;
      samples.push(src);
      const parsed = parseFlatDcfReadonly(src);
      expect(parsed.title).toBe(`Collection ${i}`);
    }
    // Entry #0 must still be cached (would have been evicted at old 512 cap).
    const firstA = parseFlatDcfReadonly(samples[0]);
    const firstB = parseFlatDcfReadonly(samples[0]);
    expect(firstA).toBe(firstB);

    // Mutable parseFlatDcf returns an isolated copy so mutating it never poisons the cache.
    const copy = parseFlatDcf(samples[0]);
    expect(copy).not.toBe(firstA);
    copy.title = "MUTATED";
    expect(parseFlatDcfReadonly(samples[0]).title).toBe("Collection 0");
  });
});

describe("RICH_BLOCK_DELIM_RE wikilink non-invalidation", () => {
  test("ignores plain [[wikilink]] prose while still matching embeds and TOC", () => {
    expect(RICH_BLOCK_DELIM_RE.test("See [[Project Roadmap]] and [[Daily Note]].")).toBe(false);
    expect(RICH_BLOCK_DELIM_RE.test("![[Embedded Page]]")).toBe(true);
    expect(RICH_BLOCK_DELIM_RE.test("![[photo.png|300]]")).toBe(true);
    expect(RICH_BLOCK_DELIM_RE.test("[[_TOC_]]")).toBe(true);
    expect(RICH_BLOCK_DELIM_RE.test("[TOC]")).toBe(true);
  });
});

describe("offlineEdits O(1) empty fast path", () => {
  test("returns exact nodes array identity when no offline ops exist", () => {
    const url = "https://fastpath.example.test";
    const nodes = [mkNode(1, "Alpha"), mkNode(2, "Beta")];
    expect(hasOfflineOps(url, 1)).toBe(false);
    const out = applyOfflineOpsToNodes(url, 1, nodes);
    expect(out).toBe(nodes);
  });
});

describe("SelectPillLabel plain fast path & outgoing unlinked mentions line numbers", () => {
  test("detects plain labels without wikilinks cleanly", () => {
    expect(isPlainPillLabel("")).toBe(true);
    expect(isPlainPillLabel("In Progress")).toBe(true);
    expect(isPlainPillLabel("High Priority")).toBe(true);
    expect(isPlainPillLabel("[[Sprint 1]]")).toBe(false);
    expect(isPlainPillLabel("[[Sprint 1|S1]]")).toBe(false);
  });

  test("computeOutgoingUnlinkedMentions tracks incremental line numbers accurately", () => {
    const target = mkNode(2, "Design System");
    const doc = mkNode(1, "Notes", {
      body_md: [
        "Line 1 intro",
        "Line 2 mentions Design System here",
        "Line 3 has `Design System` in inline code",
        "Line 4 has [[Design System]] already linked",
        "Line 5 mentions Design System again",
      ].join("\n"),
    });
    const hits = computeOutgoingUnlinkedMentions(doc, [doc, target]);
    expect(hits.map((h) => h.line)).toEqual([2, 5]);
  });
});

describe("nodeBodyStore O(1) update isolation & bodyLinksVersion", () => {
  test("notifies only the edited nodeId, keeps rawNodes untouched, and bumps bodyLinksVersion only on link changes", () => {
    clearNodeBodyStore();
    const dispose = createRoot((d) => {
      const nodeA = mkNode(101, "Alpha", { body_md: "Initial prose." });
      const nodeB = mkNode(102, "Beta", { body_md: "Untouched sibling." });
      const allNodes = [nodeA, nodeB];

      let runsA = 0;
      let runsB = 0;
      let linkRuns = 0;
      let latestA = "";
      let latestB = "";

      createEffect(
        () => resolveNodeBody(nodeA),
        (v) => {
          runsA += 1;
          latestA = v;
        },
      );
      createEffect(
        () => resolveNodeBody(nodeB),
        (v) => {
          runsB += 1;
          latestB = v;
        },
      );
      createEffect(
        () => bodyLinksVersion(),
        () => {
          linkRuns += 1;
        },
      );

      flush();
      expect(runsA).toBe(1);
      expect(runsB).toBe(1);
      expect(linkRuns).toBe(1);
      const linksRevBefore = peekBodyLinksVersion();

      // Plain prose edit on Alpha: ONLY Alpha's observer re-runs; Beta & bodyLinksVersion do NOT!
      setNodeBodyEntry(101, "Updated plain prose without links.", false, "2026-04-02T00:00:00Z", nodeA);
      flush();
      expect(runsA).toBe(2);
      expect(runsB).toBe(1);
      expect(linkRuns).toBe(1);
      expect(peekBodyLinksVersion()).toBe(linksRevBefore);
      expect(latestA).toBe("Updated plain prose without links.");
      expect(latestB).toBe("Untouched sibling.");
      expect(nodeA.body_md).toBe("Updated plain prose without links.");

      // Adding a [[Beta]] wikilink on Alpha: Alpha updates AND bodyLinksVersion bumps!
      setNodeBodyEntry(101, "Now links to [[Beta]].", false, "2026-04-03T00:00:00Z", nodeA);
      flush();
      expect(runsA).toBe(3);
      expect(runsB).toBe(1);
      expect(linkRuns).toBe(2);
      expect(peekBodyLinksVersion()).toBe(linksRevBefore + 1);

      // Backlinks & workspace graph immediately see the new [[Beta]] link despite identical `allNodes` array ref!
      expect(computeBacklinks(nodeB, allNodes, {}).map((b) => b.node.id)).toEqual([101]);
      expect(buildWorkspaceGraph(allNodes).edges).toEqual([{ source: 101, target: 102, kind: "wikilink" }]);

      // Subsequent plain prose edit preserving [[Beta]] does NOT bump bodyLinksVersion!
      const graphBeforeProse = buildWorkspaceGraph(allNodes);
      setNodeBodyEntry(101, "Still links to [[Beta]] with more prose.", false, "2026-04-04T00:00:00Z", nodeA);
      flush();
      expect(runsA).toBe(4);
      expect(runsB).toBe(1);
      expect(linkRuns).toBe(2);
      expect(buildWorkspaceGraph(allNodes)).toBe(graphBeforeProse);

      // Evicting cold bodies in store updates body_omitted in O(k) without touching pinned nodes.
      const largeById = new Map<number, TrackrNode>();
      for (let i = 1; i <= 510; i++) {
        const n = mkNode(i, `Note ${i}`, { body_md: `Body ${i}`, body_omitted: false });
        largeById.set(i, n);
        if (i <= 210) setNodeBodyEntry(i, `Body ${i}`, false, undefined, n);
      }
      const pinned = new Set<number>([1, 2]);
      const evictedCount = evictColdBodiesInStore(510, largeById, pinned, (id) => id === 3, 200, 500);
      expect(evictedCount).toBeGreaterThan(0);
      expect(isNodeBodyOmitted(largeById.get(1))).toBe(false);
      expect(isNodeBodyOmitted(largeById.get(3))).toBe(false);
      expect(isNodeBodyOmitted(largeById.get(4))).toBe(true);
      expect(largeById.get(4)?.body_md).toBe("");

      // isBodyOnlyNodeUpdate distinguishes body-only vs structural updates cleanly.
      const base = mkNode(999, "Title", { body_md: "old", props: { status: "Open" } });
      expect(isBodyOnlyNodeUpdate(base, { ...base, body_md: "new", updated_at: "2026-05-01T00:00:00Z" })).toBe(true);
      expect(isBodyOnlyNodeUpdate(base, { ...base, title: "Renamed" })).toBe(false);
      expect(isBodyOnlyNodeUpdate(base, { ...base, props: { status: "Done" } })).toBe(false);

      clearNodeBodyStore();
      return d;
    });
    dispose();
  });
});

describe("getVaultStructureIndex unified Map identity", () => {
  test("shares identical byId, byParent, titleMap, titleSet, and aliasIndex across api/graph, vaultGraph, formulas, and workspaceData", () => {
    const dispose = createRoot((d) => {
      const root = mkNode(1, "Workspace Home", { props: { aliases: "Home, Start" } });
      const childA = mkNode(2, "Projects", { parent_id: 1 });
      const childB = mkNode(3, "Design System", { parent_id: 2, props: { aliases: '["DS", "UI Kit"]' } });
      const list = [root, childA, childB];

      const idx = getVaultStructureIndex(list);
      // api/graph.ts helpers share exact Map/Set identities
      expect(getNodeByIdMap(list)).toBe(idx.byId);
      expect(getNodesByParentMap(list)).toBe(idx.byParent);
      expect(getNodeTitleMap(list)).toBe(idx.titleMap);
      expect(getNodeTitleSet(list)).toBe(idx.titleSet);
      // No trashed nodes -> aliasIndex shares the exact same Map instance as titleMap!
      expect(idx.aliasIndex).toBe(idx.titleMap);

      // formulas.ts getNodeTreeIndex shares exact byId & byParent Maps
      const treeIdx = getNodeTreeIndex(list);
      expect(treeIdx.byId).toBe(idx.byId);
      expect(treeIdx.byParent).toBe(idx.byParent);

      // vaultGraph.ts resolves titles & aliases via shared index
      expect(hasMatchingVaultTitle("UI Kit", list)).toBe(true);
      expect(hasMatchingVaultTitle("Start", list)).toBe(true);
      expect(hasMatchingVaultTitle("Nonexistent", list)).toBe(false);

      // workspaceData shares exact byId Map when nodes === structuralNodes
      const [sidebarOrder] = createSignal<number[]>([]);
      const ws = createWorkspaceData({ sidebarOrder });
      ws.setRawNodes(list);
      flush();
      const wsIdx = getVaultStructureIndex(ws.structuralNodes());
      expect(ws.structuralNodesById()).toBe(wsIdx.byId);
      expect(ws.nodesById()).toBe(wsIdx.byId);

      return d;
    });
    dispose();
  });
});

describe("token-indexed computeOutgoingUnlinkedMentions parity", () => {
  test("matches multi-word titles, aliases, case-insensitivity, punctuation, longest-match preference, and skips all excluded spans", () => {
    const design = mkNode(10, "Design");
    const designSystem = mkNode(11, "Design System", { props: { aliases: "UI Kit, Design Language" } });
    const designSystemArch = mkNode(12, "Design System Architecture");
    const cpp = mkNode(13, "C++");
    const nodeJs = mkNode(14, "Node.js");
    const dotNet = mkNode(15, ".NET");
    const trashed = mkNode(16, "Archived Spec", { props: { _trashed: "1" } });
    const template = mkNode(17, "Meeting Template", { props: { _page_template: "true" } });

    const doc = mkNode(1, "Engineering Notes", {
      props: { aliases: "Eng Notes" },
      body_md: [
        "---",
        "title: Design System frontmatter must be ignored",
        "---",
        "Intro about design system architecture and design system and Design.",
        "Also mentions ui kit (alias) and Engineering Notes (self must be skipped) and Eng Notes.",
        "Word boundaries: Redesign and Systemic must NOT match, but C++, Node.js, and .NET must match!",
        "Excluded: [[Design System]], [Design System](https://example.com), https://example.com/Design-System,",
        "`Design System` inline, %%Design System comment%%, and Archived Spec / Meeting Template.",
        "```ts",
        "const x = 'Design System C++ Node.js';",
        "```",
        "~~~",
        "Design System inside tilde fence",
        "~~~",
        "Final line mentions DESIGN LANGUAGE cleanly.",
      ].join("\n"),
    });

    const all = [doc, design, designSystem, designSystemArch, cpp, nodeJs, dotNet, trashed, template];
    const hits = computeOutgoingUnlinkedMentions(doc, all, 100);

    expect(
      hits.map((h) => ({ id: h.targetNode.id, text: h.matchedText, line: h.line })),
    ).toEqual([
      { id: 12, text: "design system architecture", line: 4 },
      { id: 11, text: "design system", line: 4 },
      { id: 10, text: "Design", line: 4 },
      { id: 11, text: "ui kit", line: 5 },
      { id: 13, text: "C++", line: 6 },
      { id: 14, text: "Node.js", line: 6 },
      { id: 15, text: ".NET", line: 6 },
      { id: 11, text: "DESIGN LANGUAGE", line: 15 },
    ]);
  });

  test("scales in O(bodyLen) on a 2,000-node vault with cached token index", () => {
    const vault: TrackrNode[] = [];
    for (let i = 1; i <= 2000; i++) {
      vault.push(mkNode(i, `Project Milestone ${i}`, { props: { aliases: `MS-${i}` } }));
    }
    const doc = mkNode(9999, "Summary", {
      body_md: `${"Plain filler prose paragraph without matches. ".repeat(200)}See Project Milestone 1450 and MS-888.`,
    });
    vault.push(doc);

    const hits = computeOutgoingUnlinkedMentions(doc, vault);
    expect(hits.map((h) => h.targetNode.id)).toEqual([1450, 888]);
  });
});

describe("Normalized IndexedDB incremental diffing (relayLocalStore & vaultSnapshotCache)", () => {
  test("relayLocalStore computes O(k) entity write diffs after initial persist", async () => {
    const uid = "perf-normalized-relay-diff";
    await deleteLocalRelayVaultData(uid);
    const state = createEmptyLocalRelayState({
      vaultUid: uid,
      name: "Normalized Test Vault",
      relayUrl: "http://127.0.0.1:19999",
      token: "tok",
      deviceId: 4,
      saltHex: "000102030405060708090a0b0c0d0e0f",
      keyCheckHex: "2e07e0c9b5840cd7b01b5ac8529e33b3",
      masterKeyHex: "00".repeat(32),
    });

    for (let i = 1; i <= 200; i++) {
      state.nodes[String(i)] = {
        id: i,
        workspace_id: 1,
        parent_id: null,
        kind: "page",
        title: `Page ${i}`,
        body_md: `Body ${i}`,
        view_mode: "text",
        updated_at: "2026-04-01T00:00:00Z",
      };
    }

    // First write: full write of all 200 nodes
    const initialDiff = computeRelayWriteDiff(uid, state);
    expect(initialDiff.isFullWrite).toBe(true);
    expect(initialDiff.putNodes.length).toBe(200);
    await writeLocalRelayState(state, { immediate: true });

    // Mutate ONLY 1 node out of 200
    state.nodes["42"].body_md = "Edited single page body";
    state.nodes["42"].updated_at = "2026-04-02T00:00:00Z";
    recordPendingChange(state, "nodes", [42], state.nodes["42"], null, false);
    expect(getRelayDirtySet(uid)?.dirtyNodeIds.has("42")).toBe(true);

    const singleEditDiff = computeRelayWriteDiff(uid, state);
    expect(singleEditDiff.isFullWrite).toBe(false);
    expect(singleEditDiff.putNodes.map(([k]) => k)).toEqual(["42"]);
    expect(singleEditDiff.delNodes).toEqual([]);
    expect(singleEditDiff.putBlocks).toEqual([]);
    expect(singleEditDiff.putProps).toEqual([]);
    await writeLocalRelayState(state, { immediate: true });
    expect(getRelayDirtySet(uid)).toBeUndefined();

    // Delete ONLY 1 node out of 200
    delete state.nodes["99"];
    recordPendingChange(state, "nodes", [99], null, null, false);
    const deleteDiff = computeRelayWriteDiff(uid, state);
    expect(deleteDiff.isFullWrite).toBe(false);
    expect(deleteDiff.putNodes).toEqual([]);
    expect(deleteDiff.delNodes).toEqual(["99"]);

    await deleteLocalRelayVaultData(uid);
  });

  test("vaultSnapshotCache diffSnapshotEntities isolates changed/deleted nodes and blocks in O(k)", () => {
    const prevNodes = new Map<number, TrackrNode>();
    const nextNodes: TrackrNode[] = [];
    for (let i = 1; i <= 300; i++) {
      const n = mkNode(i, `Note ${i}`, { body_md: `Content ${i}` });
      prevNodes.set(i, n);
      if (i === 50) continue; // deleted
      if (i === 120) {
        nextNodes.push({ ...n, body_md: "Updated content 120", updated_at: "2026-04-02T00:00:00Z" });
      } else {
        nextNodes.push(n);
      }
    }
    nextNodes.push(mkNode(301, "Brand New Note", { body_md: "Hello" }));

    const prevBlocks = new Map<number, PageBlock>([
      [1, { id: 1, workspace_id: 1, container_id: 1, kind: "collection", config_dcf: "view = table" }],
      [2, { id: 2, workspace_id: 1, container_id: 1, kind: "metric", config_dcf: "label = KPI" }],
    ]);
    const nextBlocks: PageBlock[] = [
      { id: 1, workspace_id: 1, container_id: 1, kind: "collection", config_dcf: "view = board" },
    ];

    const diff = diffSnapshotEntities(prevNodes, nextNodes, prevBlocks, nextBlocks);
    expect(diff.putNodes.map((n) => n.id)).toEqual([120, 301]);
    expect(diff.deleteNodeIds).toEqual([50]);
    expect(diff.putBlocks.map((b) => b.id)).toEqual([1]);
    expect(diff.deleteBlockIds).toEqual([2]);
  });
});

describe("Core 10WH Frontend Perf Invariants (TF-1, TF-2, TF-3)", () => {
  test("TF-1: compileFilterPlan matches rowHolds/matchesFilters and uses exact civil-day math", async () => {
    const { compileFilterPlan, daysFromCivil, evalCompiledPlan, factsMatch, fixedClock } =
      await import("./filterEval");
    const { compileCollectionFilterPlan, matchesCompiledFilters, matchesFilters } = await import(
      "./collectionEngine"
    );

    // Pure integer civil-day math matches Date.UTC across leap years and pre-1970 dates
    for (const [y, m, d] of [
      [1969, 12, 31],
      [1970, 1, 1],
      [1900, 3, 1],
      [2000, 2, 29],
      [2024, 2, 29],
      [2026, 12, 30],
      [2100, 3, 1],
    ] as const) {
      expect(daysFromCivil(y, m, d)).toBe(Math.floor(Date.UTC(y, m - 1, d) / 86400000));
    }

    const clock = fixedClock(Date.UTC(2026, 4, 15, 12, 0, 0) / 1000, 0);
    const filters = [
      { field: "status", op: "is_any_of" as const, value: "todo, in_progress" },
      { field: "owner", op: "is" as const, value: "{{user}}" },
      { field: "due", op: "before" as const, value: "today + 7 days" },
      { field: "due", op: "after" as const, value: "2026-05-01" },
    ];
    const plan = compileCollectionFilterPlan(filters, { clock, currentUsername: "alice", hostPage: null });
    expect(plan.plan.needsRecurrence).toBe(false);

    const sampleNodes = [
      mkNode(1, "Match", { props: { status: "todo", owner: "alice", due: "2026-05-18" } }),
      mkNode(2, "Wrong owner", { props: { status: "todo", owner: "bob", due: "2026-05-18" } }),
      mkNode(3, "Too late", { props: { status: "in_progress", owner: "alice", due: "2026-05-30" } }),
      mkNode(4, "Done", { props: { status: "done", owner: "alice", due: "2026-05-16" } }),
    ];
    for (const n of sampleNodes) {
      const a = matchesCompiledFilters(n, plan, sampleNodes);
      const b = matchesFilters(n, filters, sampleNodes, undefined, undefined, clock, undefined, "alice", null);
      expect(a).toBe(b);
    }
    expect(matchesCompiledFilters(sampleNodes[0], plan, sampleNodes)).toBe(true);
    expect(matchesCompiledFilters(sampleNodes[1], plan, sampleNodes)).toBe(false);

    const sharedPlan = compileFilterPlan(
      [{ field: "due", op: "is_today", value: "" }],
      { clock },
    );
    expect(sharedPlan.needsRecurrence).toBe(true);
    const fact = {
      id: 1,
      title: "Recurring",
      updated_at: "2026-05-15T00:00:00Z",
      props: { due: "2026-05-08", recurrence: "weekly" },
    };
    expect(evalCompiledPlan(sharedPlan, fact)).toBe(
      factsMatch(fact, [{ field: "due", op: "is_today", value: "" }], clock),
    );
    expect(evalCompiledPlan(sharedPlan, fact)).toBe(true);
  });

  test("TF-2: searchEngine lazy posting index (>1k nodes) preserves substring, infix, phrase, regex, and case-sensitive recall", async () => {
    const { searchWorkspaceMatches } = await import("./searchEngine");
    const vault: TrackrNode[] = [];
    for (let i = 1; i <= 1150; i++) {
      vault.push(
        mkNode(i, `Doc ${i}`, {
          body_md:
            i === 777
              ? "Architecture uses HyperspaceEngine with exact \"quantum flux\" routing and 日本語 notes."
              : i === 888
                ? "Lowercase hyperspaceengine mention here."
                : `Routine filler content for entry ${i}.`,
        }),
      );
    }

    // Infix substring inside compound word (0 recall loss)
    expect(searchWorkspaceMatches(vault, "spaceeng").map((h) => h.node.id).sort((a, b) => a - b)).toEqual([777, 888]);
    // Case-sensitive exact match
    expect(searchWorkspaceMatches(vault, "HyperspaceEngine", { caseSensitive: true }).map((h) => h.node.id)).toEqual([777]);
    // Quoted phrase
    expect(searchWorkspaceMatches(vault, '"quantum flux"').map((h) => h.node.id)).toEqual([777]);
    // Non-ASCII fallback
    expect(searchWorkspaceMatches(vault, "日本語").map((h) => h.node.id)).toEqual([777]);
    // Regex fallback
    expect(searchWorkspaceMatches(vault, "/quantum\\s+flux/i").map((h) => h.node.id)).toEqual([777]);
    // Zero-hit fast path
    expect(searchWorkspaceMatches(vault, "zzzznotpresent")).toEqual([]);
  });

  test("TF-3: findUnlinkedMentions posting index matches multi-word titles, aliases, short-token fallback, and respects exclusions", async () => {
    const { findUnlinkedMentions } = await import("./vaultGraph");
    const target = mkNode(1, "Quantum Drive", { props: { aliases: "QDrive" } });
    const shortTokenTarget = mkNode(2, "A B");
    const notes: TrackrNode[] = [
      target,
      shortTokenTarget,
      mkNode(3, "Already Linked", { body_md: "See [[Quantum Drive]] and `Quantum Drive`." }),
      mkNode(4, "Plain Mention", { body_md: "We tested the Quantum Drive yesterday." }),
      mkNode(5, "Alias Mention", { body_md: "Upgrade QDrive firmware soon." }),
      mkNode(6, "Short Token Mention", { body_md: "Compare A B options carefully." }),
    ];

    const hits = findUnlinkedMentions(target, notes, 10);
    expect(hits.map((h) => h.node.id)).toEqual([4, 5]);
    const shortHits = findUnlinkedMentions(shortTokenTarget, notes, 10);
    expect(shortHits.map((h) => h.node.id)).toEqual([6]);
  });
});
