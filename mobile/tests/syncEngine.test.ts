import { beforeEach, describe, expect, test } from "bun:test";
import type { SavedServer, TrackrNode, WorkspaceBootstrapResponse } from "../src/types";
import { MockDirectory, mockVfs, resetMockVfs, setupMobileTestMocks } from "./setupMocks";

function baseName(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx < 0 ? p : p.slice(idx + 1);
}

setupMobileTestMocks();

const { trackrApi } = await import("../src/api");
const {
  loadCachedSnapshot,
  offlineCacheDir,
  saveCachedSnapshot,
  updateCachedNodeBody,
} = await import("../src/cache");
const {
  allocateTempNodeId,
  applyQueuedMutationsToWorkspace,
  buildConflictFieldDiffs,
  clearMutationQueue,
  enqueueMutation,
  executeSyncTick,
  filterDeltaForProtectedNodes,
  flushMutationQueue,
  getPendingCountByVault,
  getPendingSummaryForServer,
  getQueuePersistenceError,
  loadMutationQueue,
  markMutationConflict,
  QueuePersistenceError,
  resetQueueCacheForTests,
  subscribeQueuePersistenceError,
} = await import("../src/syncEngine");

function makeServer(overrides: Partial<SavedServer> = {}): SavedServer {
  return {
    id: "srv-1",
    name: "Home Server",
    activeUrl: "https://trackr.local",
    urls: ["https://trackr.local"],
    mode: "vaults",
    activeVault: "work",
    activeVaultTitle: "Work",
    vaults: [
      { name: "work", title: "Work", path: "/v/work", role: "owner" },
      { name: "personal", title: "Personal", path: "/v/personal", role: "owner" },
    ],
    token: "tok-1",
    username: "alice",
    addedAt: 1000,
    ...overrides,
  };
}

function makeNode(overrides: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id: 1,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: "Note",
    body_md: "Hello",
    body_omitted: false,
    view_mode: "document",
    updated_at: "2026-12-01T10:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function makeBootstrap(nodes: TrackrNode[], wsId = 1): WorkspaceBootstrapResponse {
  return {
    name: "Test",
    version: "1.0.0",
    protocol: "1",
    auth: "ok",
    workspace_id: wsId,
    event_seq: 10,
    bodies_included: true,
    workspaces: [{ id: wsId, slug: "main", name: "Main", created_at: "2026-01-01T00:00:00Z" }],
    models: [],
    forms_by_model_id: {},
    nodes,
    blocks: [],
  };
}

beforeEach(() => {
  resetMockVfs();
  resetQueueCacheForTests();
});

describe("Wave 1C: Mobile Sync Engine, Offline Queue & Cache", () => {
  test("executeSyncTick flushes active mutation queue BEFORE pulling remote deltas", async () => {
    const server = makeServer();
    await enqueueMutation({
      type: "updateNode",
      serverId: server.id,
      vault: "work",
      wsId: 1,
      nodeId: 10,
      baseUpdatedAt: "2026-12-01T10:00:00Z",
      payload: { body_md: "local edit" },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: server.id,
      vault: "personal",
      wsId: 2,
      nodeId: 20,
      payload: { body_md: "other vault edit" },
    });

    const callOrder: string[] = [];
    const outcome = await executeSyncTick(server, 1, 5, {
      flushActive: async () => {
        callOrder.push("flushActive");
        return { synced: 1, conflicts: 0, remaining: 0, failed: false, authExpired: false };
      },
      fetchDelta: async () => {
        callOrder.push("fetchDelta");
        return { seq: 6, mode: "noop" };
      },
      flushOthers: async () => {
        callOrder.push("flushOthers");
        return { synced: 1, conflicts: 0, failed: false, authExpired: false };
      },
    });

    expect(outcome.ok).toBe(true);
    expect(callOrder).toEqual(["flushActive", "fetchDelta", "flushOthers"]);
    expect(outcome.otherVaultsSynced).toBe(1);
  });

  test("executeSyncTick aborts before pulling deltas if flush fails or auth expires", async () => {
    const server = makeServer();
    await enqueueMutation({
      type: "updateNode",
      serverId: server.id,
      vault: "work",
      wsId: 1,
      nodeId: 10,
      payload: { body_md: "offline edit" },
    });

    let deltaCalled = false;
    const offlineOutcome = await executeSyncTick(server, 1, 5, {
      flushActive: async () => ({
        synced: 0,
        conflicts: 0,
        remaining: 1,
        failed: true,
        authExpired: false,
      }),
      fetchDelta: async () => {
        deltaCalled = true;
        return { seq: 6, mode: "noop" };
      },
    });
    expect(offlineOutcome.ok).toBe(false);
    expect(offlineOutcome.authExpired).toBe(false);
    expect(deltaCalled).toBe(false);

    const authOutcome = await executeSyncTick(server, 1, 5, {
      flushActive: async () => ({
        synced: 0,
        conflicts: 0,
        remaining: 1,
        failed: true,
        authExpired: true,
      }),
      fetchDelta: async () => {
        deltaCalled = true;
        return { seq: 6, mode: "noop" };
      },
    });
    expect(authOutcome.ok).toBe(false);
    expect(authOutcome.authExpired).toBe(true);
    expect(deltaCalled).toBe(false);
  });

  test("filterDeltaForProtectedNodes prevents remote deltas from overwriting unsynced local edits or deletes", async () => {
    const server = makeServer();
    const mEdit = await enqueueMutation({
      type: "updateNode",
      serverId: server.id,
      vault: "work",
      wsId: 1,
      nodeId: 10,
      payload: { body_md: "unsynced edit" },
    });
    await markMutationConflict(mEdit.id, mEdit.rev);

    await enqueueMutation({
      type: "trashNode",
      serverId: server.id,
      vault: "work",
      wsId: 1,
      nodeId: 11,
      payload: { nodeId: 11 },
    });

    const queue = await loadMutationQueue();
    const { safeChangedNodes, safeDeletedIds } = filterDeltaForProtectedNodes(
      [
        makeNode({ id: 10, body_md: "remote overwrite" }),
        makeNode({ id: 11, body_md: "remote un-trash" }),
        makeNode({ id: 12, body_md: "safe remote update" }),
      ],
      [10, 12],
      queue,
      { serverId: server.id, vault: "work", wsId: 1 },
    );

    expect(safeChangedNodes.map((n) => n.id)).toEqual([12]);
    // Node 10 has a pending/conflicted local edit so remote delete is held back until flush resolves it
    expect(safeDeletedIds).toEqual([12]);
  });

  test("clearMutationQueue scopes strictly to serverId + vault + wsId without wiping other vaults/workspaces", async () => {
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 1,
      payload: { title: "Work WS1" },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 2,
      nodeId: 2,
      payload: { title: "Work WS2" },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "personal",
      wsId: 1,
      nodeId: 3,
      payload: { title: "Personal WS1" },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-2",
      vault: "work",
      wsId: 1,
      nodeId: 4,
      payload: { title: "Other Server" },
    });

    const removed = await clearMutationQueue({ serverId: "srv-1", vault: "work", wsId: 1 });
    expect(removed).toBe(1);

    const remaining = await loadMutationQueue();
    expect(remaining.length).toBe(3);
    expect(remaining.map((m) => `${m.serverId}:${m.vault}:${m.wsId}`).sort()).toEqual([
      "srv-1:personal:1",
      "srv-1:work:2",
      "srv-2:work:1",
    ]);
  });

  test("persistQueue surfaces disk write failures without silently mutating memory cache or throwing unhandled rejections", async () => {
    // Seed one valid persisted mutation first
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 1,
      payload: { title: "Persisted" },
    });

    const observedErrors: Array<string | null> = [];
    const unsub = subscribeQueuePersistenceError((err) => observedErrors.push(err));

    mockVfs.failAllWrites = true;
    mockVfs.failAsyncWriteWithRejection = true;

    await expect(
      enqueueMutation({
        type: "updateNode",
        serverId: "srv-1",
        vault: "work",
        wsId: 1,
        nodeId: 2,
        payload: { title: "Should Fail" },
      }),
    ).rejects.toBeInstanceOf(QueuePersistenceError);

    expect(getQueuePersistenceError()).toContain("disk full");
    expect(observedErrors.length).toBe(1);
    expect(observedErrors[0]).toContain("disk full");

    // Memory cache must NOT contain the failed mutation (nodeId 2)
    const queue = await loadMutationQueue();
    expect(queue.map((m) => m.nodeId)).toEqual([1]);

    // Recovery clears error state
    mockVfs.failAllWrites = false;
    mockVfs.failAsyncWriteWithRejection = false;
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 3,
      payload: { title: "Recovered" },
    });
    expect(getQueuePersistenceError()).toBeNull();
    unsub();
  });

  test("trashNode cancels queued updateNode mutations and completely cancels unsynced offline temp createPage", async () => {
    // 1. Real server node with queued update + block edit
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 42,
      payload: { body_md: "edited before trash" },
    });
    await enqueueMutation({
      type: "upsertBlock",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      payload: { id: 9, container_id: 42, kind: "collection", config_dcf: "title: X" },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 99,
      payload: { body_md: "unrelated page" },
    });

    await enqueueMutation({
      type: "trashNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 42,
      payload: { nodeId: 42 },
    });

    let queue = await loadMutationQueue();
    expect(queue.some((m) => m.type === "updateNode" && m.nodeId === 42)).toBe(false);
    expect(queue.some((m) => m.type === "upsertBlock" && m.payload.container_id === 42)).toBe(false);
    expect(queue.some((m) => m.type === "trashNode" && m.nodeId === 42)).toBe(true);
    expect(queue.some((m) => m.type === "updateNode" && m.nodeId === 99)).toBe(true);

    // 2. Offline-created temp node: edits coalesce into createPage, and trashNode cancels everything
    const tempId = allocateTempNodeId();
    expect(tempId).toBeLessThan(0);

    await enqueueMutation({
      type: "createPage",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: tempId,
      payload: { title: "Offline Draft", body_md: "v1", props: { status: "draft", dropMe: "yes" } },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: tempId,
      payload: { title: "Offline Draft v2", body_md: "v2", props: { status: "ready", dropMe: null } },
    });

    queue = await loadMutationQueue();
    const created = queue.find((m) => m.type === "createPage" && m.nodeId === tempId);
    expect(created).toBeDefined();
    if (created?.type === "createPage") {
      expect(created.payload.title).toBe("Offline Draft v2");
      expect(created.payload.body_md).toBe("v2");
      expect(created.payload.props).toEqual({ status: "ready" });
    }
    expect(queue.some((m) => m.type === "updateNode" && m.nodeId === tempId)).toBe(false);

    // Now trash the unsynced temp node -> createPage is removed and NO trashNode is queued
    await enqueueMutation({
      type: "trashNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: tempId,
      payload: { nodeId: tempId },
    });

    queue = await loadMutationQueue();
    expect(queue.some((m) => m.nodeId === tempId)).toBe(false);
  });

  test("flushMutationQueue maps offline temp ID to real ID and remaps dependent child mutations", async () => {
    const server = makeServer();
    const parentTempId = allocateTempNodeId();
    const childTempId = allocateTempNodeId();

    await enqueueMutation({
      type: "createPage",
      serverId: server.id,
      vault: "work",
      wsId: 1,
      nodeId: parentTempId,
      ts: 1000,
      payload: { title: "Parent Offline", body_md: "parent body" },
    });
    await enqueueMutation({
      type: "createPage",
      serverId: server.id,
      vault: "work",
      wsId: 1,
      nodeId: childTempId,
      ts: 1001,
      payload: { title: "Child Offline", parent_id: parentTempId, body_md: "child body" },
    });

    const createdPayloads: Array<Record<string, unknown>> = [];
    const origCreatePage = trackrApi.createPage;
    let nextRealId = 500;
    trackrApi.createPage = (async (_srv, _ws, input) => {
      createdPayloads.push(input as unknown as Record<string, unknown>);
      const id = nextRealId++;
      return {
        node: makeNode({
          id,
          parent_id: input.parent_id ?? null,
          title: input.title,
          body_md: input.body_md ?? "",
        }),
        pages: [],
        blocks: [],
      };
    }) as typeof trackrApi.createPage;

    const mappedPairs: Array<[number, number]> = [];
    try {
      const res = await flushMutationQueue(
        server,
        1,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        (tempId, realNode) => {
          mappedPairs.push([tempId, realNode.id]);
        },
      );
      expect(res.synced).toBe(2);
      expect(res.remaining).toBe(0);
      expect(mappedPairs).toEqual([
        [parentTempId, 500],
        [childTempId, 501],
      ]);
      // Child createPage received remapped real parent_id = 500 instead of negative tempId!
      expect(createdPayloads[1].parent_id).toBe(500);
    } finally {
      trackrApi.createPage = origCreatePage;
    }
  });

  test("applyQueuedMutationsToWorkspace overlays createPage, updateNode, trashNode, and upsertBlock", async () => {
    const tempId = allocateTempNodeId();
    await enqueueMutation({
      type: "createPage",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: tempId,
      ts: 1000,
      payload: { title: "New Offline Page", body_md: "Fresh text" },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 1,
      ts: 1001,
      payload: { title: "Updated Title" },
    });
    await enqueueMutation({
      type: "upsertBlock",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      ts: 1002,
      payload: { id: 77, container_id: 1, kind: "collection", config_dcf: "view: board" },
    });

    const queue = await loadMutationQueue();
    const res = applyQueuedMutationsToWorkspace(
      [makeNode({ id: 1, title: "Old Title" })],
      [{ id: 77, workspace_id: 1, container_id: 1, kind: "collection", config_dcf: "view: table" }],
      { "1": "Hello" },
      queue,
      { serverId: "srv-1", vault: "work", wsId: 1 },
    );

    expect(res.nodes.find((n) => n.id === 1)?.title).toBe("Updated Title");
    expect(res.nodes.find((n) => n.id === tempId)?.title).toBe("New Offline Page");
    expect(res.bodiesById[String(tempId)]).toBe("Fresh text");
    expect(res.blocks.find((b) => b.id === 77)?.config_dcf).toBe("view: board");
  });

  test("conflict retry preserves conflict status without resolveConflict and updates baseUpdatedAt on explicit resolution", async () => {
    const initial = await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 55,
      baseUpdatedAt: "2026-12-01T10:00:00Z",
      payload: { body_md: "mine v1" },
    });
    await markMutationConflict(initial.id, initial.rev);

    // Non-resolution edit/retry must NOT reset status back to "pending" with stale baseUpdatedAt
    const stillConflicted = await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 55,
      baseUpdatedAt: "2026-12-01T10:00:00Z",
      payload: { body_md: "mine v2" },
    });
    expect(stillConflicted.status).toBe("conflict");
    expect(stillConflicted.baseUpdatedAt).toBe("2026-12-01T10:00:00Z");

    // Explicit user resolution (Keep mine / Merge) updates baseUpdatedAt to remoteUpdatedAt and transitions to pending
    const resolved = await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 55,
      baseUpdatedAt: "2026-12-01T12:00:00Z",
      resolveConflict: true,
      payload: { body_md: "merged final" },
    });
    expect(resolved.status).toBe("pending");
    expect(resolved.baseUpdatedAt).toBe("2026-12-01T12:00:00Z");
    expect(resolved.type).toBe("updateNode");
    if (resolved.type === "updateNode") {
      expect(resolved.payload.body_md).toBe("merged final");
    }
  });

  test("cache stores snapshots & bodies under Paths.document and migrates legacy Paths.cache files seamlessly", async () => {
    expect(offlineCacheDir().uri).toBe("/doc/trackr-vault-cache");

    // 1. Fresh save writes into Paths.document/trackr-vault-cache (NOT /cache)
    const node1 = makeNode({ id: 1, title: "Doc Note", body_md: "Safe in documents" });
    await saveCachedSnapshot("srv-1", "work", makeBootstrap([node1], 1), { "1": "Safe in documents" }, 1, "alice");
    await updateCachedNodeBody("srv-1", "work", 1, makeNode({ id: 2, body_md: "Body two" }), "alice");

    const docFiles = [...mockVfs.files.keys()].filter((p) => p.startsWith("/doc/trackr-vault-cache/"));
    const cacheFiles = [...mockVfs.files.keys()].filter((p) => p.startsWith("/cache/"));
    expect(docFiles.length).toBeGreaterThanOrEqual(2);
    expect(cacheFiles.length).toBe(0);

    // 2. Seed a legacy snapshot + body file directly under Paths.cache/trackr-offline-cache
    mockVfs.files.clear();
    const legacyDir = new MockDirectory("/cache", "trackr-offline-cache");
    legacyDir.create({ intermediates: true, idempotent: true });

    // Save once via primary to discover exact scope key, then relocate into legacy dir
    const legacyNode = makeNode({ id: 7, title: "Legacy Note", body_md: "" });
    await saveCachedSnapshot("srv-legacy", "notes", makeBootstrap([legacyNode], 3), {}, 3, "bob");
    const createdSnapPath = [...mockVfs.files.keys()].find((p) => p.includes("snap_"))!;
    const snapName = baseName(createdSnapPath);
    const snapContent = mockVfs.files.get(createdSnapPath)!.content;
    const scopePart = snapName.slice("snap_".length, -".json".length);

    // Move snapshot to legacy Paths.cache/trackr-offline-cache and add legacy body_*.txt
    mockVfs.files.delete(createdSnapPath);
    mockVfs.files.set(`/cache/trackr-offline-cache/${snapName}`, {
      content: snapContent,
      lastModified: Date.now(),
    });
    mockVfs.files.set(`/cache/trackr-offline-cache/body_${scopePart}__7.txt`, {
      content: "Migrated body from legacy cache",
      lastModified: Date.now(),
    });

    const loaded = await loadCachedSnapshot("srv-legacy", "notes", 3, "bob");
    expect(loaded).not.toBeNull();
    expect(loaded?.bootstrap.nodes[0].body_md).toBe("Migrated body from legacy cache");
    // Verify it migrated into Paths.document/trackr-vault-cache and cleaned up legacy cache
    expect(mockVfs.files.has(`/doc/trackr-vault-cache/${snapName}`)).toBe(true);
    expect(mockVfs.files.has(`/cache/trackr-offline-cache/${snapName}`)).toBe(false);
  });

  test("getPendingCountByVault and getPendingSummaryForServer aggregate per-vault counts accurately", async () => {
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 1,
      nodeId: 1,
      payload: { title: "A" },
    });
    const m2 = await enqueueMutation({
      type: "updateNode",
      serverId: "srv-1",
      vault: "work",
      wsId: 2,
      nodeId: 2,
      payload: { title: "B" },
    });
    await markMutationConflict(m2.id, m2.rev);
    await enqueueMutation({
      type: "createPage",
      serverId: "srv-1",
      vault: "personal",
      wsId: 1,
      nodeId: allocateTempNodeId(),
      payload: { title: "C" },
    });
    await enqueueMutation({
      type: "updateNode",
      serverId: "srv-2",
      vault: "work",
      wsId: 1,
      nodeId: 9,
      payload: { title: "Other Server" },
    });

    const byVault = await getPendingCountByVault("srv-1");
    expect(byVault).toEqual({ work: 2, personal: 1 });

    const summary = await getPendingSummaryForServer("srv-1");
    expect(summary.total).toBe(3);
    expect(summary.byVault).toEqual({ work: 2, personal: 1 });
    expect(summary.conflictsByVault).toEqual({ work: 1 });
  });

  test("buildConflictFieldDiffs extracts explicit diffs for title, models, and props", () => {
    const diffs = buildConflictFieldDiffs({
      nodeId: 10,
      title: "Local Title",
      localBody: "same body",
      remoteBody: "same body",
      remoteUpdatedAt: "2026-12-01T12:00:00Z",
      conflictFields: ["title", "models", "prop:status", "prop:priority"],
      localPatch: {
        title: "Local Title",
        models: ["Task", "Sprint"],
        props: { status: "Done", priority: null },
      },
      remoteNode: makeNode({
        id: 10,
        title: "Server Title",
        models: ["Task"],
        props: { status: "In Progress", priority: "High" },
      }),
    });

    expect(diffs).toEqual([
      { key: "title", label: "Title", localValue: "Local Title", remoteValue: "Server Title" },
      { key: "models", label: "Models", localValue: "Task, Sprint", remoteValue: "Task" },
      { key: "prop:status", label: "Property: status", localValue: "Done", remoteValue: "In Progress" },
      { key: "prop:priority", label: "Property: priority", localValue: "(removed)", remoteValue: "High" },
    ]);
  });

  test("Wave 2C: saveCachedSnapshot uses async atomic writes and coalesces rapid writes per scope key", async () => {
    const srv = makeServer();
    mockVfs.syncWriteCount = 0;
    mockVfs.asyncWriteCount = 0;

    // Fire 5 rapid snapshot saves for the same scope key before the async yield flushes
    const writes = [1, 2, 3, 4, 5].map((ver) => {
      const node = makeNode({ id: 100, title: `Version ${ver}`, body_md: `Body v${ver}` });
      return saveCachedSnapshot(
        srv.id,
        srv.activeVault,
        makeBootstrap([node], 1),
        { "100": `Body v${ver}` },
        1,
        srv.username,
      );
    });
    await Promise.all(writes);

    // Zero synchronous JS-thread disk writes, and all 5 calls coalesced into a single
    // metadata-only snapshot write + a single per-node body_*.txt write (2 total, not 10)
    expect(mockVfs.syncWriteCount).toBe(0);
    expect(mockVfs.asyncWriteCount).toBe(2);

    const loaded = await loadCachedSnapshot(srv.id, srv.activeVault, 1, srv.username);
    expect(loaded).not.toBeNull();
    expect(loaded?.bootstrap.nodes[0].title).toBe("Version 5");
    expect(loaded?.bootstrap.nodes[0].body_md).toBe("Body v5");

    // Disk write failures are caught cleanly without throwing unhandled rejections
    mockVfs.failAllWrites = true;
    mockVfs.failAsyncWriteWithRejection = true;
    await expect(
      saveCachedSnapshot(
        srv.id,
        srv.activeVault,
        makeBootstrap([makeNode({ id: 100, title: "Fail" })], 1),
        {},
        1,
        srv.username,
      ),
    ).resolves.toBeUndefined();
  });

  test("Wave 2C: overlayPerNodeBodies reads body_*.txt in bounded parallel batches (max 20) with primary precedence", async () => {
    const srv = makeServer({ id: "srv-parallel" });
    const nodes = Array.from({ length: 45 }, (_, idx) =>
      makeNode({ id: idx + 1, title: `Note ${idx + 1}`, body_md: "", body_omitted: true }),
    );
    await saveCachedSnapshot(srv.id, srv.activeVault, makeBootstrap(nodes, 2), {}, 2, srv.username);

    const snapPath = [...mockVfs.files.keys()].find((p) => p.includes("snap_"))!;
    const snapName = baseName(snapPath);
    const scopePart = snapName.slice("snap_".length, -".json".length);

    // Seed legacy body for node #1 (should be overridden by primary Paths.document/trackr-vault-cache)
    const legacyDir = new MockDirectory("/cache", "trackr-offline-cache");
    legacyDir.create({ intermediates: true, idempotent: true });
    mockVfs.files.set(`/cache/trackr-offline-cache/body_${scopePart}__1.txt`, {
      content: "STALE LEGACY BODY",
      lastModified: Date.now() - 5000,
    });

    // Seed 45 per-node body files in primary cache dir
    for (let i = 1; i <= 45; i += 1) {
      mockVfs.files.set(`/doc/trackr-vault-cache/body_${scopePart}__${i}.txt`, {
        content: `Fresh parallel body #${i}`,
        lastModified: Date.now() + i,
      });
    }

    mockVfs.bodyReadDelayMs = 4;
    mockVfs.inFlightBodyReads = 0;
    mockVfs.maxConcurrentBodyReads = 0;

    const loaded = await loadCachedSnapshot(srv.id, srv.activeVault, 2, srv.username);
    expect(loaded).not.toBeNull();
    expect(loaded?.bootstrap.nodes).toHaveLength(45);
    expect(loaded?.bootstrap.nodes[0].body_md).toBe("Fresh parallel body #1");
    expect(loaded?.bootstrap.nodes[44].body_md).toBe("Fresh parallel body #45");
    expect(loaded?.bootstrap.nodes.every((n) => n.body_omitted === false)).toBe(true);

    // Must execute in parallel (>1 concurrent read) and stay strictly bounded to batch size 20
    expect(mockVfs.maxConcurrentBodyReads).toBeGreaterThan(1);
    expect(mockVfs.maxConcurrentBodyReads).toBeLessThanOrEqual(20);
  });

  test("localVaultStore seeds starter data and supports full local CRUD", async () => {
    const localMod = await import("../src/localVaultStore");
    localMod.resetLocalVaultCacheForTests();
    const boot = await localMod.loadLocalVaultData();
    expect(boot.workspace_id).toBeGreaterThan(0);
    expect(boot.workspaces.length).toBeGreaterThanOrEqual(1);
    expect(boot.nodes.length).toBeGreaterThanOrEqual(3);
    expect(boot.blocks.length).toBeGreaterThanOrEqual(1);

    const made = await localMod.createLocalNode(boot.workspace_id, {
      title: "Offline Scratchpad",
      body_md: "- [ ] First local task",
    });
    expect(made.node.id).toBeGreaterThan(0);

    const updated = await localMod.updateLocalNode(boot.workspace_id, made.node.id, {
      body_md: "- [x] First local task",
    });
    expect(updated.body_md).toBe("- [x] First local task");

    const blk = await localMod.createLocalBlock(boot.workspace_id, {
      container_id: made.node.id,
      kind: "tasks",
      config_dcf: "title: My Tasks\n",
    });
    expect(blk.kind).toBe("tasks");

    const trashed = await localMod.trashLocalNode(boot.workspace_id, made.node.id);
    expect(trashed.nodes.some((n) => n.id === made.node.id && n.props._trashed === true)).toBe(true);

    const restored = await localMod.restoreLocalNode(boot.workspace_id, made.node.id);
    expect(restored.nodes.some((n) => n.id === made.node.id && !n.props._trashed)).toBe(true);

    const purged = await localMod.purgeLocalNode(boot.workspace_id, made.node.id);
    expect(purged.deleted).toBeGreaterThanOrEqual(1);

    // Block deletion, model save, workspace CRUD, and emptyLocalTrash
    const second = await localMod.createLocalNode(boot.workspace_id, {
      title: "Trash Batch",
      body_md: "",
    });
    const blk2 = await localMod.createLocalBlock(boot.workspace_id, {
      container_id: second.node.id,
      kind: "metric",
      config_dcf: "title: Count\n",
    });
    const delBlk = await localMod.deleteLocalBlock(boot.workspace_id, blk2.id);
    expect(delBlk.deleted).toBe(true);

    const savedModel = await localMod.saveLocalModel(boot.workspace_id, {
      name: "Idea",
      schema_dcf: "status?: draft | active = draft",
    });
    expect(savedModel.name).toBe("Idea");

    await localMod.trashLocalNode(boot.workspace_id, second.node.id);
    const emptied = await localMod.emptyLocalTrash(boot.workspace_id);
    expect(emptied.deleted).toBeGreaterThanOrEqual(1);

    const extraWs = await localMod.createLocalWorkspace("Side Project");
    const renamedWs = await localMod.renameLocalWorkspace(extraWs.id, { name: "Side Lab" });
    expect(renamedWs.name).toBe("Side Lab");
    const deletedWs = await localMod.deleteLocalWorkspace(extraWs.id);
    expect(deletedWs.deleted).toBe(true);
  });

  test("tab persistence round-trips per scope and offline attachment staging survives clearOfflineCache", async () => {
    const cacheMod = await import("../src/cache");
    const apiMod = await import("../src/api");
    const hostsMod = await import("../src/hosts");

    const localSrv = await hostsMod.ensureLocalServer();
    expect(localSrv.id).toBe(hostsMod.LOCAL_SERVER_ID);
    expect(localSrv.activeUrl).toBe(hostsMod.LOCAL_SERVER_URL);
    expect(hostsMod.isLocalServer(localSrv)).toBe(true);
    expect(hostsMod.isLocalServer(makeServer({ id: "srv-remote" }))).toBe(false);

    cacheMod.savePersistedTabs("srv-tabs", "personal", 1, {
      activeTabId: "tab-2",
      tabs: [
        { id: "tab-1", nodeId: 10, backStack: [1, 2] },
        { id: "tab-2", nodeId: 20, backStack: [10], forwardStack: [30], expandedBlockId: 5 },
      ],
    });
    const loaded = await cacheMod.loadPersistedTabs("srv-tabs", "personal", 1);
    expect(loaded).not.toBeNull();
    expect(loaded?.activeTabId).toBe("tab-2");
    expect(loaded?.tabs.length).toBe(2);
    expect(loaded?.tabs[0].forwardStack).toEqual([]);
    expect(loaded?.tabs[1].forwardStack).toEqual([30]);
    expect(loaded?.tabs[1].expandedBlockId).toBe(5);

    const stats = cacheMod.getOfflineCacheStats();
    expect(typeof stats.fileCount).toBe("number");
    expect(typeof stats.totalBytes).toBe("number");
    expect(typeof stats.bodyCount).toBe("number");
    expect(typeof stats.imageCount).toBe("number");

    const staged = await cacheMod.stageOfflineAttachmentFile(
      "file:///tmp/photo-test.jpg",
      "photo-test.jpg",
      "image/jpeg",
    );
    expect(staged.offlineUrl).toBe(`trackr-offline://${staged.attId}`);
    expect(cacheMod.getOfflineAttachmentLocalUri(staged.attId)).toBeTruthy();

    await cacheMod.clearOfflineCache();
    expect(cacheMod.getOfflineAttachmentLocalUri(staged.attId)).toBeTruthy();

    const imgSrc = apiMod.authenticatedImageSource(makeServer({ id: "srv-1" }), staged.offlineUrl);
    expect(imgSrc?.uri).toBeTruthy();
    expect(imgSrc?.headers).toBeUndefined();

    cacheMod.removeOfflineAttachmentFile(staged.attId);
  });
});
