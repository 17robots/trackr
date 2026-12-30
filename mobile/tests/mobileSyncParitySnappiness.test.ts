import "./setupMocks";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mockVfs, resetMockVfs } from "./setupMocks";
import {
  appendCachedDelta,
  compactCachedSnapshot,
  loadCachedSnapshot,
  resetDeltaJournalForTests,
  resetImageCacheMemoryForTests,
  saveCachedSnapshot,
} from "../src/cache";
import {
  isBodyOnlyNodePatch,
  resetNodeBodyStoreForTests,
  resolveEffectiveNodeBody,
  setNodeBody,
  stripNodeBodyForState,
} from "../src/nodeBodyStore";
import { collectOpenTasks } from "../src/OpenTasksModal";
import { buildGraphData } from "../src/page/KnowledgeGraphModal";
import {
  resolveParentCollectionBlocks,
  shouldFetchNodeAttachments,
} from "../src/PageScreen";
import {
  buildNestedTagTree,
  collectIncomingUnlinkedMentions,
  collectLinkedMentionGroups,
  collectOutgoingUnlinkedMentions,
} from "../src/RightInspectorDrawer";
import {
  parseSearchQuery,
  runVaultSearch,
  SEARCH_DEBOUNCE_MS,
  SEARCH_LOCAL_DEBOUNCE_MS,
  SEARCH_LOCAL_SMALL_VAULT_THRESHOLD,
} from "../src/SearchModal";
import {
  buildOfflineOptimisticPageNode,
  canApplyBootDelta,
  evaluateLiveDelta,
  reconcileDeltaBlocks,
} from "../src/syncEngine";
import {
  parseDefaultPageTemplateNodeId,
  resolveAutoDefaultTemplateId,
  setActiveTemplatesFolder,
  type PageBlock,
  type TrackrNode,
} from "../src/types";

function makeNode(overrides: Partial<TrackrNode> & { id: number }): TrackrNode {
  return {
    id: overrides.id,
    workspace_id: overrides.workspace_id ?? 1,
    parent_id: overrides.parent_id ?? null,
    kind: overrides.kind ?? "page",
    title: overrides.title ?? `Page ${overrides.id}`,
    body_md: overrides.body_md ?? "",
    body_omitted: overrides.body_omitted ?? false,
    view_mode: overrides.view_mode ?? "text",
    updated_at: overrides.updated_at ?? "2026-12-30T00:00:00Z",
    models: overrides.models ?? [],
    props: overrides.props ?? {},
  };
}

function makeBlock(overrides: Partial<PageBlock> & { id: number; container_id: number }): PageBlock {
  return {
    id: overrides.id,
    workspace_id: overrides.workspace_id ?? 1,
    container_id: overrides.container_id,
    kind: overrides.kind ?? "collection",
    config_dcf: overrides.config_dcf ?? "title=Tasks",
  };
}

describe("Mobile Parity, Offline Sync & Snappiness Pass", () => {
  beforeEach(() => {
    resetMockVfs();
    resetNodeBodyStoreForTests();
    resetDeltaJournalForTests();
    resetImageCacheMemoryForTests();
    setActiveTemplatesFolder(null, []);
  });

  afterEach(() => {
    resetNodeBodyStoreForTests();
    setActiveTemplatesFolder(null, []);
  });

  test("resolveEffectiveNodeBody, isBodyOnlyNodePatch & stripNodeBodyForState power all body readers on stripped nodes", () => {
    expect(resolveEffectiveNodeBody(null)).toBe("");
    expect(resolveEffectiveNodeBody(undefined)).toBe("");

    // Stripped nodes in React state with live bodies stored in nodeBodyStore
    const n1 = makeNode({
      id: 1,
      title: "Project Atlas",
      body_md: "",
      body_omitted: true,
      updated_at: "2026-12-30T01:00:00Z",
    });
    const n2 = makeNode({
      id: 2,
      title: "Launch Plan",
      body_md: "",
      body_omitted: true,
      updated_at: "2026-12-30T01:00:00Z",
    });
    const n3 = makeNode({
      id: 3,
      title: "Plain Unstripped",
      body_md: "Direct inline body",
      body_omitted: false,
    });

    expect(resolveEffectiveNodeBody(n1)).toBe("");
    expect(resolveEffectiveNodeBody(n3)).toBe("Direct inline body");

    // Populate external nodeBodyStore without mutating/cloning n1 or n2
    setNodeBody(
      1,
      "Working on Launch Plan and [[Launch Plan]] #ship/v2\n- [ ] Verify offline merge FIX-404",
      "2026-12-30T01:00:00Z",
    );
    setNodeBody(2, "Mentioning Project Atlas in plain prose #ship", "2026-12-30T01:00:00Z");

    expect(resolveEffectiveNodeBody(n1)).toContain("Verify offline merge");
    expect(resolveEffectiveNodeBody(n2)).toContain("Project Atlas");

    // Non-omitted newer node beats stale store entry
    const newerN1 = makeNode({
      id: 1,
      title: "Project Atlas",
      body_md: "Fresh server body",
      body_omitted: false,
      updated_at: "2026-12-30T02:00:00Z",
    });
    expect(resolveEffectiveNodeBody(newerN1)).toBe("Fresh server body");

    // isBodyOnlyNodePatch fast-path classifier
    expect(isBodyOnlyNodePatch({ body_md: "hello" })).toBe(true);
    expect(isBodyOnlyNodePatch({ body_md: "hello", props: {} })).toBe(true);
    expect(isBodyOnlyNodePatch({ body_md: "hello", title: "Renamed" })).toBe(false);
    expect(isBodyOnlyNodePatch({ body_md: "hello", props: { icon: "◆" } })).toBe(false);
    expect(isBodyOnlyNodePatch({ body_md: "hello", models: ["task"] })).toBe(false);
    expect(isBodyOnlyNodePatch({ body_md: "hello", view_mode: "canvas" })).toBe(false);
    expect(isBodyOnlyNodePatch({ body_md: "hello", parent_id: 5 })).toBe(false);
    expect(isBodyOnlyNodePatch({ title: "Only title" })).toBe(false);

    // stripNodeBodyForState strips body & preserves reference if already stripped
    const stripped = stripNodeBodyForState(n3);
    expect(stripped.body_md).toBe("");
    expect(stripped.body_omitted).toBe(true);
    expect(stripNodeBodyForState(stripped)).toBe(stripped);

    const allNodes = [n1, n2, n3];
    const byId = new Map(allNodes.map((n) => [n.id, n]));

    // SearchModal: text, #tag, task:, /regex/ all find stripped nodes via nodeBodyStore
    const textHit = runVaultSearch({
      nodes: allNodes,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "offline merge",
      parsed: parseSearchQuery("offline merge"),
      tab: "all",
    });
    expect(textHit.results.map((r) => r.node.id)).toEqual([1]);

    const tagHit = runVaultSearch({
      nodes: allNodes,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "#ship/v2",
      parsed: parseSearchQuery("#ship/v2"),
      tab: "all",
    });
    expect(tagHit.results.map((r) => r.node.id)).toEqual([1]);

    const taskHit = runVaultSearch({
      nodes: allNodes,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "task-todo:offline",
      parsed: parseSearchQuery("task-todo:offline"),
      tab: "all",
    });
    expect(taskHit.results.map((r) => r.node.id)).toEqual([1]);
    expect(taskHit.results[0].matches[0].isTask).toBe(true);

    const regexHit = runVaultSearch({
      nodes: allNodes,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "/FIX-\\d+/",
      parsed: parseSearchQuery("/FIX-\\d+/"),
      tab: "all",
    });
    expect(regexHit.results.map((r) => r.node.id)).toEqual([1]);

    // OpenTasksModal collects checkbox tasks from stripped nodes
    const tasks = collectOpenTasks(allNodes);
    expect(tasks.some((t) => t.kind === "checkbox" && t.node.id === 1 && t.text.includes("FIX-404"))).toBe(true);

    // RightInspectorDrawer linked mentions, unlinked mentions, and nested tags all work on stripped nodes
    const linked = collectLinkedMentionGroups(n2, allNodes);
    expect(linked.map((g) => g.sourceNode.id)).toEqual([1]);

    const incomingUnlinked = collectIncomingUnlinkedMentions(n1, allNodes);
    expect(incomingUnlinked.map((m) => m.sourceNode.id)).toEqual([2]);

    const outgoingUnlinked = collectOutgoingUnlinkedMentions(n2, allNodes, new Set());
    expect(outgoingUnlinked.map((m) => m.targetNode.id)).toEqual([1]);

    const tags = buildNestedTagTree(allNodes);
    const shipTag = tags.find((t) => t.name === "ship");
    expect(shipTag?.totalCount).toBe(2);
    expect(shipTag?.children.some((c) => c.fullPath === "ship/v2")).toBe(true);

    // KnowledgeGraphModal reads stripped nodes & invalidates WeakMap cache when nodeBodyStore updates
    const g1 = buildGraphData(allNodes);
    expect(g1.edges.some((e) => e.from === 1 && e.to === 2 && e.kind === "link")).toBe(true);

    setNodeBody(2, "Now links [[Plain Unstripped]]", "2026-12-30T01:05:00Z");
    const g2 = buildGraphData(allNodes);
    expect(g2.edges.some((e) => e.from === 2 && e.to === 3 && e.kind === "link")).toBe(true);
  });

  test("Delta-on-Boot, live updated_blocks/deleted_block_ids/meta_sig reconciliation & WAL event_seq persistence", async () => {
    // 1. canApplyBootDelta checks mode, seq > 0, and meta_sig match
    expect(
      canApplyBootDelta(42, "sig-a", { seq: 45, mode: "delta", meta_sig: "sig-a", nodes: [] }),
    ).toBe(true);
    expect(
      canApplyBootDelta(42, "sig-a", { seq: 42, mode: "noop", meta_sig: "sig-a" }),
    ).toBe(true);
    expect(
      canApplyBootDelta(42, "sig-a", { seq: 45, mode: "delta", meta_sig: "sig-b" }),
    ).toBe(false);
    expect(
      canApplyBootDelta(42, "sig-a", { seq: 45, mode: "full", meta_sig: "sig-a" }),
    ).toBe(false);
    expect(
      canApplyBootDelta(0, "sig-a", { seq: 45, mode: "delta", meta_sig: "sig-a" }),
    ).toBe(false);
    // Older server without meta_sig on both sides
    expect(canApplyBootDelta(10, undefined, { seq: 11, mode: "delta" })).toBe(true);
    expect(canApplyBootDelta(10, undefined, { seq: 11, mode: "delta", meta_sig: "sig-new" })).toBe(false);

    // 2. evaluateLiveDelta triggers full refresh on meta_sig mismatch & delivers block-only deltas
    expect(
      evaluateLiveDelta({ seq: 50, mode: "delta", meta_sig: "sig-new", nodes: [] }, "sig-old"),
    ).toEqual({ action: "full" });
    expect(
      evaluateLiveDelta({ seq: 50, mode: "noop", meta_sig: "sig-new" }, "sig-old"),
    ).toEqual({ action: "full" });

    const blockOnlyDelta = evaluateLiveDelta(
      {
        seq: 51,
        mode: "delta",
        meta_sig: "sig-a",
        nodes: [],
        deleted_ids: [],
        updated_blocks: [makeBlock({ id: 20, container_id: 1, config_dcf: "title=Updated" })],
        deleted_block_ids: [19],
      },
      "sig-a",
    );
    expect(blockOnlyDelta.action).toBe("delta");
    if (blockOnlyDelta.action === "delta") {
      expect(blockOnlyDelta.updatedBlocks).toHaveLength(1);
      expect(blockOnlyDelta.deletedBlockIds).toEqual([19]);
    }

    // 3. reconcileDeltaBlocks upserts, appends, and deletes cleanly
    const existingBlocks = [
      makeBlock({ id: 10, container_id: 1, config_dcf: "title=Old" }),
      makeBlock({ id: 11, container_id: 1, config_dcf: "title=RemoveMe" }),
    ];
    expect(reconcileDeltaBlocks(existingBlocks, [], [])).toBe(existingBlocks);
    const reconciled = reconcileDeltaBlocks(
      existingBlocks,
      [
        makeBlock({ id: 10, container_id: 1, config_dcf: "title=New" }),
        makeBlock({ id: 12, container_id: 2, kind: "metric", config_dcf: "title=KPI" }),
      ],
      [11],
    );
    expect(reconciled.map((b) => [b.id, b.config_dcf])).toEqual([
      [10, "title=New"],
      [12, "title=KPI"],
    ]);

    // 4. WAL cache persists & replays eventSeq + metaSig across reload and compaction
    await saveCachedSnapshot(
      "srv-delta",
      "work",
      {
        name: "trackr",
        version: "1.0.0",
        protocol: "1",
        auth: "token",
        bodies_included: false,
        workspace_id: 3,
        event_seq: 100,
        meta_sig: "sig-v1",
        attachment_node_ids: [1],
        workspaces: [{ id: 3, slug: "main", name: "Main", created_at: "2026-01-01T00:00:00Z" }],
        models: [],
        forms_by_model_id: {},
        nodes: [makeNode({ id: 1, title: "Home" })],
        blocks: existingBlocks,
      },
      {},
      3,
      "alice",
    );

    await appendCachedDelta(
      "srv-delta",
      "work",
      3,
      {
        upsertBlocks: [makeBlock({ id: 10, container_id: 1, config_dcf: "title=WAL Updated" })],
        deleteBlockIds: [11],
        eventSeq: 107,
        metaSig: "sig-v1",
        updatedAt: "2026-12-30T03:00:00Z",
      },
      "alice",
    );

    const replayed = await loadCachedSnapshot("srv-delta", "work", 3, "alice", {
      deferPerNodeBodies: true,
    });
    expect(replayed?.bootstrap.event_seq).toBe(107);
    expect(replayed?.bootstrap.meta_sig).toBe("sig-v1");
    expect(replayed?.bootstrap.attachment_node_ids).toEqual([1]);
    expect(replayed?.bootstrap.blocks.map((b) => [b.id, b.config_dcf])).toEqual([
      [10, "title=WAL Updated"],
    ]);

    // Compaction preserves updated event_seq & meta_sig in snap_<scope>.json
    const compacted = await compactCachedSnapshot("srv-delta", "work", 3, "alice");
    expect(compacted).toBe(true);
    const afterCompact = await loadCachedSnapshot("srv-delta", "work", 3, "alice", {
      deferPerNodeBodies: true,
    });
    expect(afterCompact?.bootstrap.event_seq).toBe(107);
    expect(afterCompact?.bootstrap.meta_sig).toBe("sig-v1");
  });

  test("default_page_template auto-apply, Templates folder parent collection exclusion & offline template pre-population", () => {
    const templatesFolder = makeNode({ id: 10, title: "Templates", parent_id: null });
    const subFolder = makeNode({ id: 11, title: "Work", parent_id: 10 });
    const defaultTpl = makeNode({
      id: 12,
      title: "Standard Note",
      parent_id: 10,
      body_md: "",
      body_omitted: true,
      view_mode: "text",
      models: ["note"],
      props: { status: "draft", _page_template: "true" },
    });
    const subTpl = makeNode({
      id: 13,
      title: "Meeting Brief",
      parent_id: 11,
      body_md: "## Agenda",
    });
    const regularParent = makeNode({ id: 20, title: "Projects", parent_id: null });
    const rowInProjects = makeNode({ id: 21, title: "Alpha", parent_id: 20 });

    const allNodes = [templatesFolder, subFolder, defaultTpl, subTpl, regularParent, rowInProjects];
    setActiveTemplatesFolder(10, allNodes);
    setNodeBody(12, "## Summary\n- [ ] First step", "2026-12-30T00:00:00Z");

    // Parses web's canonical `node_<id>` format and plain numeric IDs
    expect(parseDefaultPageTemplateNodeId('default_page_template = "node_12"', allNodes)).toBe(12);
    expect(parseDefaultPageTemplateNodeId("default_page_template = 12", allNodes)).toBe(12);
    expect(parseDefaultPageTemplateNodeId('default_page_template = "node_20"', allNodes)).toBeNull();
    expect(parseDefaultPageTemplateNodeId("", allNodes)).toBeNull();

    // Auto-applies default template for normal blank pages
    expect(resolveAutoDefaultTemplateId({ title: "New Note", parent_id: null }, 12, allNodes)).toBe(12);
    expect(resolveAutoDefaultTemplateId({ title: "Child Note", parent_id: 20, body_md: "" }, 12, allNodes)).toBe(12);

    // Skips when creating inside Templates folder, under a template, or with explicit template/collection/model/canvas/body
    expect(resolveAutoDefaultTemplateId({ title: "New Tpl", parent_id: 10 }, 12, allNodes)).toBeNull();
    expect(resolveAutoDefaultTemplateId({ title: "Nested Tpl", parent_id: 11 }, 12, allNodes)).toBeNull();
    expect(resolveAutoDefaultTemplateId({ title: "Explicit", template: 13 }, 12, allNodes)).toBeNull();
    expect(resolveAutoDefaultTemplateId({ title: "Row", collection_block: 5 }, 12, allNodes)).toBeNull();
    expect(resolveAutoDefaultTemplateId({ title: "Typed", models: ["task"] }, 12, allNodes)).toBeNull();
    expect(resolveAutoDefaultTemplateId({ title: "Board", view_mode: "canvas" }, 12, allNodes)).toBeNull();
    expect(resolveAutoDefaultTemplateId({ title: "Daily", body_md: "## 2026-12-30" }, 12, allNodes)).toBeNull();

    // Parent collection schema exclusion inside Templates folder & template subfolders
    const blocks = [
      makeBlock({ id: 100, container_id: 10, kind: "collection", config_dcf: "title=TemplatesCol" }),
      makeBlock({ id: 101, container_id: 11, kind: "collection", config_dcf: "title=SubCol" }),
      makeBlock({ id: 102, container_id: 20, kind: "collection", config_dcf: "title=ProjectsCol" }),
    ];
    expect(resolveParentCollectionBlocks(defaultTpl, blocks)).toEqual([]);
    expect(resolveParentCollectionBlocks(subTpl, blocks)).toEqual([]);
    expect(resolveParentCollectionBlocks(rowInProjects, blocks).map((b) => b.id)).toEqual([102]);

    // Offline optimistic node pre-populates from local template (reading stripped body from nodeBodyStore!)
    const offlineNode = buildOfflineOptimisticPageNode(
      1,
      -999,
      { title: "Offline Kickoff", parent_id: null, template: 12, props: { priority: "high" } },
      allNodes,
      "2026-12-30T03:00:00Z",
    );
    expect(offlineNode.id).toBe(-999);
    expect(offlineNode.title).toBe("Offline Kickoff");
    expect(offlineNode.body_md).toBe("## Summary\n- [ ] First step");
    expect(offlineNode.models).toEqual(["note"]);
    expect(offlineNode.props).toEqual({ status: "draft", priority: "high" });
    expect(offlineNode.props._page_template).toBeUndefined();
    expect(offlineNode.view_mode).toBe("text");
  });

  test("attachment_node_ids skip logic & snappiness/wiring guards", () => {
    const known = new Set<number>([10, 25]);
    // 0-attachment page skips GET /blobs completely
    expect(
      shouldFetchNodeAttachments({ nodeId: 11, isLocal: false, connected: true, knownAttachmentNodeIds: known }),
    ).toBe(false);
    // Known attachment page fetches when online + remote
    expect(
      shouldFetchNodeAttachments({ nodeId: 10, isLocal: false, connected: true, knownAttachmentNodeIds: known }),
    ).toBe(true);
    // Skips when offline, local-only, or temp negative ID
    expect(
      shouldFetchNodeAttachments({ nodeId: 10, isLocal: false, connected: false, knownAttachmentNodeIds: known }),
    ).toBe(false);
    expect(
      shouldFetchNodeAttachments({ nodeId: 10, isLocal: true, connected: true, knownAttachmentNodeIds: known }),
    ).toBe(false);
    expect(
      shouldFetchNodeAttachments({ nodeId: -5, isLocal: false, connected: true, knownAttachmentNodeIds: null }),
    ).toBe(false);
    // Older server (knownAttachmentNodeIds === null) still fetches when online + remote
    expect(
      shouldFetchNodeAttachments({ nodeId: 11, isLocal: false, connected: true, knownAttachmentNodeIds: null }),
    ).toBe(true);

    // SearchModal debounce constants unchained
    expect(SEARCH_LOCAL_SMALL_VAULT_THRESHOLD).toBe(250);
    expect(SEARCH_LOCAL_DEBOUNCE_MS).toBe(40);
    expect(SEARCH_DEBOUNCE_MS).toBe(150);

    // Source-level wiring guards
    const srcDir = join(import.meta.dir, "..", "src");
    const appSrc = readFileSync(join(srcDir, "App.tsx"), "utf8");
    const pageSrc = readFileSync(join(srcDir, "PageScreen.tsx"), "utf8");
    const modelEditorSrc = readFileSync(join(srcDir, "ModelEditorModal.tsx"), "utf8");

    // Cold-start boot loads cached snapshot BEFORE firing network boot (Delta-on-Boot + primed ETag)
    const cachedLoadIdx = appSrc.indexOf("loadCachedSnapshot(server.id, server.activeVault");
    const bootDeltaIdx = appSrc.indexOf("fetchEventsDelta(srv, cachedWsId, cachedSeq)");
    const bootFullIdx = appSrc.indexOf('trackrApi.bootstrap(srv, resolvedWsId, "0")');
    expect(cachedLoadIdx).toBeGreaterThan(-1);
    expect(bootDeltaIdx).toBeGreaterThan(cachedLoadIdx);
    expect(bootFullIdx).toBeGreaterThan(bootDeltaIdx);

    // Cached boot calls setActiveTemplatesFolder before ensureDefaultNodeSelected
    const cachedTplIdx = appSrc.indexOf("setActiveTemplatesFolder(cachedTplId, strippedCachedNodes)");
    const cachedEnsureIdx = appSrc.indexOf("ensureDefaultNodeSelected(strippedCachedNodes)");
    expect(cachedTplIdx).toBeGreaterThan(-1);
    expect(cachedEnsureIdx).toBeGreaterThan(cachedTplIdx);

    // handleSavePatch captures prevBody before optimistic setNodeBody and uses bodyOnlyPatch fast-path
    const prevBodyIdx = appSrc.indexOf("const prevBody = hasPrevBody ? resolveEffectiveNodeBody");
    const optSetBodyIdx = appSrc.indexOf("setNodeBody(nodeId, patch.body_md");
    expect(prevBodyIdx).toBeGreaterThan(-1);
    expect(optSetBodyIdx).toBeGreaterThan(prevBodyIdx);
    expect(appSrc).toContain("baseBody: prevBody");
    expect(appSrc).toContain("if (!bodyOnlyPatch)");

    // PageScreen guards sendPresence & listBlobs with isLocalServer(server) + connected + knownAttachmentNodeIds
    expect(pageSrc).toContain("if (node.id < 0 || isLocalServer(server) || !connected)");
    expect(pageSrc).toContain("shouldFetchNodeAttachments");
    expect(pageSrc).toContain("Remove default template");
    expect(pageSrc).toContain("Set as default template");

    // Stabilized callbacks on PageScreen and ConnectedTabBar
    expect(appSrc).toContain("onOpenModelsManager={handleOpenModelsManagerCb}");
    expect(appSrc).toContain("onCloseTabsSheet={handleCloseTabsSheetCb}");
    expect(appSrc).toContain("onRetryConnect={handleRetryConnectCb}");

    // Unused scopeNode prop cleaned up in ModelEditorModal
    expect(modelEditorSrc).not.toContain("scopeNode?:");
    expect(mockVfs.files.size).toBeGreaterThanOrEqual(0);
  });
});
