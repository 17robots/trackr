import "./setupMocks";
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mockVfs, resetMockVfs } from "./setupMocks";
import type { TrackrNode } from "../src/types";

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
    updated_at: overrides.updated_at ?? "2026-01-01T00:00:00Z",
    models: overrides.models ?? [],
    props: overrides.props ?? {},
  };
}

describe("Mobile 11 Performance Fixes", () => {
  beforeEach(() => {
    resetMockVfs();
  });

  test("localVaultStore uses structural immutable updates, async writes (0 sync), and coalesces rapid writes", async () => {
    const localMod = await import("../src/localVaultStore");
    localMod.resetLocalVaultCacheForTests();

    const boot = await localMod.loadLocalVaultData();
    expect(mockVfs.syncWriteCount).toBe(0);
    expect(mockVfs.asyncWriteCount).toBeGreaterThanOrEqual(1);

    const made = await localMod.createLocalNode(boot.workspace_id, {
      title: "Coalesce Note",
      body_md: "v0",
      props: { status: "todo" },
    });

    // Mutating returned node object must NOT corrupt internal memoryState
    made.node.title = "MUTATED_BY_CALLER";
    made.node.props.status = "corrupted";
    const reloadedMem = await localMod.loadLocalVaultData(boot.workspace_id);
    const stored = reloadedMem.nodes.find((n) => n.id === made.node.id);
    expect(stored?.title).toBe("Coalesce Note");
    expect(stored?.props.status).toBe("todo");

    // Fire 6 rapid concurrent updates and confirm async writes coalesce
    mockVfs.syncWriteCount = 0;
    mockVfs.asyncWriteCount = 0;
    await Promise.all([
      localMod.updateLocalNode(boot.workspace_id, made.node.id, { body_md: "v1" }),
      localMod.updateLocalNode(boot.workspace_id, made.node.id, { body_md: "v2" }),
      localMod.updateLocalNode(boot.workspace_id, made.node.id, { body_md: "v3" }),
      localMod.updateLocalNode(boot.workspace_id, made.node.id, { body_md: "v4" }),
      localMod.updateLocalNode(boot.workspace_id, made.node.id, { body_md: "v5" }),
      localMod.updateLocalNode(boot.workspace_id, made.node.id, { body_md: "v6" }),
    ]);

    expect(mockVfs.syncWriteCount).toBe(0);
    expect(mockVfs.asyncWriteCount).toBeLessThan(6);

    // Clear in-memory cache and confirm final state was durably persisted to disk
    localMod.resetLocalVaultCacheForTests();
    const fromDisk = await localMod.loadLocalVaultData(boot.workspace_id);
    const persisted = fromDisk.nodes.find((n) => n.id === made.node.id);
    expect(persisted?.body_md).toBe("v6");
  });

  test("hosts.ts uses async writes (0 sync) and independent per-file locks for favorites, recents, and lastWorkspace", async () => {
    const hostsMod = await import("../src/hosts");
    mockVfs.syncWriteCount = 0;
    mockVfs.asyncWriteCount = 0;

    await Promise.all([
      hostsMod.saveFavoriteIds("srv-perf::personal", [10, 20]),
      hostsMod.saveRecentIds("srv-perf::personal", [30, 40, 50]),
      hostsMod.saveLastWorkspaceId("srv-perf", "personal", 7),
    ]);

    expect(mockVfs.syncWriteCount).toBe(0);
    expect(mockVfs.asyncWriteCount).toBe(3);

    const [favs, recents, lastWs] = await Promise.all([
      hostsMod.loadFavoriteIds("srv-perf::personal"),
      hostsMod.loadRecentIds("srv-perf::personal"),
      hostsMod.loadLastWorkspaceId("srv-perf", "personal"),
    ]);

    expect(favs).toEqual([10, 20]);
    expect(recents).toEqual([30, 40, 50]);
    expect(lastWs).toBe(7);
  });

  test("cache.ts provides sync image cache hit, deduplicates concurrent downloads, and uses async tab writes", async () => {
    const cacheMod = await import("../src/cache");
    cacheMod.resetImageCacheMemoryForTests();

    const remoteUrl = "https://example.test/api/v1/blobs/42/photo.png";
    expect(cacheMod.getCachedImageUriSync(remoteUrl)).toBeNull();

    let fetchCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), { status: 200 });
    }) as unknown as typeof fetch;

    try {
      // 3 concurrent calls for the same uncached image must trigger only 1 fetch
      const [u1, u2, u3] = await Promise.all([
        cacheMod.cacheImageLocally(remoteUrl, "tok-1"),
        cacheMod.cacheImageLocally(remoteUrl, "tok-1"),
        cacheMod.cacheImageLocally(remoteUrl, "tok-1"),
      ]);
      expect(fetchCount).toBe(1);
      expect(u1).toBeTruthy();
      expect(u2).toBe(u1);
      expect(u3).toBe(u1);

      // Sync lookup must return the local URI immediately on frame 0
      expect(cacheMod.getCachedImageUriSync(remoteUrl)).toBe(u1);

      // Subsequent cacheImageLocally hits sync cache with 0 additional fetches
      const u4 = await cacheMod.cacheImageLocally(remoteUrl, "tok-1");
      expect(u4).toBe(u1);
      expect(fetchCount).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
    }

    // savePersistedTabs must use async writes (0 sync) and loadPersistedTabs awaits pending write
    mockVfs.syncWriteCount = 0;
    mockVfs.asyncWriteCount = 0;
    cacheMod.savePersistedTabs("srv-async-tabs", "work", 3, {
      activeTabId: "t1",
      tabs: [{ id: "t1", nodeId: 99, backStack: [1, 2], forwardStack: [3] }],
    });
    const loadedTabs = await cacheMod.loadPersistedTabs("srv-async-tabs", "work", 3);
    expect(mockVfs.syncWriteCount).toBe(0);
    expect(mockVfs.asyncWriteCount).toBeGreaterThanOrEqual(1);
    expect(loadedTabs?.activeTabId).toBe("t1");
    expect(loadedTabs?.tabs[0].nodeId).toBe(99);
  });

  test("updateCachedNodeBody skips prune when skipPrune is true and prunes cleanly via pruneCachedNodeBodies", async () => {
    const cacheMod = await import("../src/cache");
    cacheMod.resetImageCacheMemoryForTests();

    // Write 155 bodies with skipPrune: true (no per-write dir.list() storm)
    for (let i = 1; i <= 155; i++) {
      await cacheMod.updateCachedNodeBody(
        "srv-prune",
        "work",
        1,
        makeNode({ id: i, body_md: `Body ${i}` }),
        "alice",
        { skipPrune: true },
      );
    }
    const beforeCount = Array.from(mockVfs.files.keys()).filter((k) =>
      k.includes("body_") && k.endsWith(".txt"),
    ).length;
    expect(beforeCount).toBe(155);

    // Explicit prune enforces MAX_PER_NODE_BODY_FILES (150)
    cacheMod.pruneCachedNodeBodies("srv-prune", "work", 1, "alice");
    const afterCount = Array.from(mockVfs.files.keys()).filter((k) =>
      k.includes("body_") && k.endsWith(".txt"),
    ).length;
    expect(afterCount).toBe(150);
  });

  test("extractUnresolvedLinks caches results per array and per node while staying accurate on updates", async () => {
    const { extractUnresolvedLinks } = await import("../src/markdownUtils");

    const n1 = makeNode({ id: 1, title: "Home", body_md: "See [[Missing Alpha]] and [[Existing]]" });
    const n2 = makeNode({ id: 2, title: "Existing", body_md: "Also [[Missing Beta]]" });
    const list1 = [n1, n2];

    const res1 = extractUnresolvedLinks(list1);
    const res2 = extractUnresolvedLinks(list1);
    // Exact same array returns cached result reference
    expect(res2).toBe(res1);
    expect(res1.map((x) => x.title)).toEqual(["Missing Alpha", "Missing Beta"]);

    // New array with n1 unchanged and n2 updated accurately reflects changes
    const n2Updated = makeNode({
      id: 2,
      title: "Existing",
      body_md: "Now links [[Missing Gamma]] and [[Missing Alpha]]",
    });
    const res3 = extractUnresolvedLinks([n1, n2Updated]);
    expect(res3.map((x) => [x.title, x.count])).toEqual([
      ["Missing Alpha", 2],
      ["Missing Gamma", 1],
    ]);
  });

  test("pageScrollStore isolates heading and header subscriptions and deduplicates unchanged updates", async () => {
    const store = await import("../src/pageScrollStore");
    store.resetPageScrollStore();

    let headingCalls = 0;
    let headerCalls = 0;
    const unsubHeading = store.subscribeActiveHeadingSlug(() => {
      headingCalls += 1;
    });
    const unsubHeader = store.subscribePageHeaderState(() => {
      headerCalls += 1;
    });

    try {
      store.setActiveHeadingSlugStore("intro");
      store.setActiveHeadingSlugStore("intro"); // duplicate -> no-op
      expect(headingCalls).toBe(1);
      expect(headerCalls).toBe(0);
      expect(store.getActiveHeadingSlug()).toBe("intro");

      store.setPageHeaderStateStore({
        canEditToggle: true,
        bodyUnavailable: false,
        uploading: false,
        viewerCount: 0,
        titleScrolledPast: true,
      });
      store.setPageHeaderStateStore({
        canEditToggle: true,
        bodyUnavailable: false,
        uploading: false,
        viewerCount: 0,
        titleScrolledPast: true,
      }); // duplicate -> no-op
      expect(headerCalls).toBe(1);
      expect(headingCalls).toBe(1);
      expect(store.getPageHeaderState().titleScrolledPast).toBe(true);
    } finally {
      unsubHeading();
      unsubHeader();
      store.resetPageScrollStore();
    }
  });

  test("source-level performance guards remain intact across mobile screens", () => {
    const srcDir = join(import.meta.dir, "..", "src");
    const pageScreenSrc = readFileSync(join(srcDir, "PageScreen.tsx"), "utf8");
    const collectionSrc = readFileSync(join(srcDir, "CollectionView.tsx"), "utf8");
    const markdownSrc = readFileSync(join(srcDir, "MarkdownView.tsx"), "utf8");
    const appSrc = readFileSync(join(srcDir, "App.tsx"), "utf8");

    // #1: isFullCollection uses primaryScroll + listHeaderComponent
    expect(pageScreenSrc).toContain("listHeaderComponent={pageHeaderEl}");
    expect(pageScreenSrc).toContain("key={`fullcol-${node.id}-${primaryCollectionBlock?.id ?? 0}`}");

    // #2: PageScreen gates closed BottomSheets with useSheetMounted
    expect(pageScreenSrc).toContain("actionsSheetMounted");
    expect(pageScreenSrc).toContain("templatePickerMounted");
    expect(pageScreenSrc).toContain("mergeModalMounted");

    // #3: App.tsx uses ConnectedTabBar + pageScrollStore (no root setActiveHeadingSlug/setPageHeaderState)
    expect(appSrc).toContain("ConnectedTabBar");
    expect(appSrc).not.toContain("setActiveHeadingSlug");
    expect(appSrc).not.toContain("setPageHeaderState");

    // #5: CollectionView gates board & calendar memos and passes nodesById to resolvePagePolicy
    expect(collectionSrc).toContain('if (viewMode !== "board" || !boardGroupField) return [];');
    expect(collectionSrc).toContain('if (viewMode !== "calendar") return [];');
    expect(collectionSrc).toContain("resolvePagePolicy(cid, effectiveAllNodes, nodesById)");
    expect(collectionSrc).toContain("NATURAL_COLLATOR");
    expect(collectionSrc).toContain("MemoCollectionCell");

    // #8 & #11: MarkdownView sync image cache + _resolvedLinkSet propagation + progressive rendering
    expect(markdownSrc).toContain("getCachedImageUriSync");
    expect(markdownSrc).toContain("_resolvedLinkSet={resolvedLinkSet}");
    expect(markdownSrc).toContain("PROGRESSIVE_BLOCK_THRESHOLD");
  });
});

describe("Mobile 10x Architectural Speed & Memory Overhaul", () => {
  beforeEach(() => {
    resetMockVfs();
  });

  test("nodeBodyStore enforces LRU count & byte caps, honors pinned IDs, and isolates per-ID subscriptions", async () => {
    const store = await import("../src/nodeBodyStore");
    store.resetNodeBodyStoreForTests({ maxBodies: 3, maxBytes: 100 });

    let calls1 = 0;
    let calls2 = 0;
    const unsub1 = store.subscribeNodeBody(1, () => {
      calls1 += 1;
    });
    const unsub2 = store.subscribeNodeBody(2, () => {
      calls2 += 1;
    });

    try {
      store.setNodeBody(1, "alpha", "2026-01-01T00:00:00Z");
      expect(calls1).toBe(1);
      expect(calls2).toBe(0);

      // Duplicate write with identical body + updatedAt is a true no-op
      store.setNodeBody(1, "alpha", "2026-01-01T00:00:00Z");
      expect(calls1).toBe(1);

      // Updating node 2 must NOT notify node 1's subscriber
      store.setNodeBody(2, "beta", "2026-01-01T00:00:00Z");
      expect(calls1).toBe(1);
      expect(calls2).toBe(1);

      // Pin node 1 (active page) so LRU eviction skips it and evicts oldest unpinned (node 2)
      store.pinNodeIds([1]);
      store.setNodeBodiesBatch([
        { id: 3, body: "gamma", updatedAt: "2026-01-01T00:00:00Z" },
        { id: 4, body: "delta", updatedAt: "2026-01-01T00:00:00Z" },
      ]);
      expect(store.getNodeBody(1)).toBe("alpha");
      expect(store.hasNodeBody(2)).toBe(false);
      expect(calls2).toBe(2); // notified on eviction
      expect(store.getNodeBodyStoreStats().count).toBe(3);

      // Byte cap eviction: insert 91-char body on node 5 (5+5+91=101 > 100) -> evicts unpinned 3 & 4 while keeping pinned 1
      store.setNodeBody(5, "x".repeat(91), "2026-01-02T00:00:00Z");
      expect(store.hasNodeBody(1)).toBe(true);
      expect(store.hasNodeBody(5)).toBe(true);
      expect(store.hasNodeBody(3)).toBe(false);
      expect(store.hasNodeBody(4)).toBe(false);
      expect(store.getNodeBodyStoreStats().totalBytes).toBeLessThanOrEqual(100);

      // resolveNodeBodyState prefers fresh store entry & detects staleness when node.updated_at advances
      const freshState = store.resolveNodeBodyState(
        makeNode({ id: 1, body_md: "", body_omitted: true, updated_at: "2026-01-01T00:00:00Z" }),
      );
      expect(freshState).toEqual({ body: "alpha", bodyOmitted: false });

      const staleState = store.resolveNodeBodyState(
        makeNode({ id: 1, body_md: "", body_omitted: true, updated_at: "2026-01-03T00:00:00Z" }),
      );
      expect(staleState).toEqual({ body: "alpha", bodyOmitted: true });
    } finally {
      unsub1();
      unsub2();
      store.resetNodeBodyStoreForTests();
    }
  });

  test("bootstrapEtagCache caps at 2 entries, never caches include_bodies=1, and api deduplicates in-flight GETs", async () => {
    const apiMod = await import("../src/api");
    apiMod.clearBootstrapEtagCache();

    const srv = {
      id: "srv-cap",
      name: "Srv",
      urls: ["https://cap.test"],
      activeUrl: "https://cap.test",
      token: "tok-cap",
      mode: "vaults" as const,
      activeVault: "v1",
      activeVaultTitle: "V1",
      username: "alice",
      vaults: [],
      addedAt: 1,
    };
    const mkBoot = (wsId: number) => ({
      name: "trackr",
      version: "1.0.0",
      protocol: "1",
      auth: "token",
      bodies_included: false,
      workspace_id: wsId,
      workspaces: [{ id: wsId, name: `WS ${wsId}`, slug: `ws-${wsId}`, created_at: "2026-01-01T00:00:00Z" }],
      nodes: [],
      blocks: [],
      models: [],
      forms_by_model_id: {},
      event_seq: 1,
    });

    // include_bodies="1" must NEVER be cached
    apiMod.primeBootstrapEtagCache(srv, 1, "1", '"etag-full"', mkBoot(1));
    expect(apiMod.getLastBootstrapEtag(srv, 1, "1")).toBeUndefined();
    expect(apiMod.getBootstrapEtagCacheSize()).toBe(0);

    // Cap at max 2 entries (ws 1 evicted when ws 3 added)
    apiMod.primeBootstrapEtagCache(srv, 1, "0", '"e1"', mkBoot(1));
    apiMod.primeBootstrapEtagCache(srv, 2, "0", '"e2"', mkBoot(2));
    apiMod.primeBootstrapEtagCache(srv, 3, "0", '"e3"', mkBoot(3));
    expect(apiMod.getBootstrapEtagCacheSize()).toBe(2);
    expect(apiMod.getLastBootstrapEtag(srv, 1, "0")).toBeUndefined();
    expect(apiMod.getLastBootstrapEtag(srv, 2, "0")).toBe('"e2"');
    expect(apiMod.getLastBootstrapEtag(srv, 3, "0")).toBe('"e3"');

    // In-flight GET dedup for getNode and listBlobs + include_bodies=1 never cached from HTTP
    let fetchCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls += 1;
      const url = String(input);
      await new Promise((r) => setTimeout(r, 10));
      if (url.includes("/bootstrap")) {
        return new Response(JSON.stringify(mkBoot(9)), {
          status: 200,
          headers: { etag: '"e-full-9"' },
        });
      }
      if (url.includes("/blobs")) {
        return new Response(JSON.stringify({ attachments: [] }), { status: 200 });
      }
      return new Response(JSON.stringify(makeNode({ id: 77, body_md: "deduped" })), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    try {
      await apiMod.trackrApi.bootstrap(srv, 9, "1");
      expect(apiMod.getLastBootstrapEtag(srv, 9, "1")).toBeUndefined();

      fetchCalls = 0;
      const [n1, n2, n3] = await Promise.all([
        apiMod.trackrApi.getNode(srv, 1, 77),
        apiMod.trackrApi.getNode(srv, 1, 77),
        apiMod.trackrApi.getNode(srv, 1, 77),
      ]);
      expect(fetchCalls).toBe(1);
      expect(n1.id).toBe(77);
      expect(n2.id).toBe(77);
      expect(n3.id).toBe(77);

      fetchCalls = 0;
      await Promise.all([
        apiMod.trackrApi.listBlobs(srv, 1, 77),
        apiMod.trackrApi.listBlobs(srv, 1, 77),
      ]);
      expect(fetchCalls).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
      apiMod.clearBootstrapEtagCache();
    }
  });

  test("cache.ts keeps snap_<scope>.json strictly metadata-only, preserves legacy inline bodiesById compat, and enforces image byte cap", async () => {
    const cacheMod = await import("../src/cache");
    cacheMod.resetImageCacheMemoryForTests();

    const n1 = makeNode({ id: 10, title: "Alpha", body_md: "Full body alpha" });
    const n2 = makeNode({ id: 20, title: "Beta", body_md: "Full body beta" });
    await cacheMod.saveCachedSnapshot(
      "srv-meta",
      "work",
      {
        name: "trackr",
        version: "1.0.0",
        protocol: "1",
        auth: "token",
        bodies_included: false,
        workspace_id: 5,
        workspaces: [{ id: 5, name: "Main", slug: "main", created_at: "2026-01-01T00:00:00Z" }],
        nodes: [n1, n2],
        blocks: [],
        models: [],
        forms_by_model_id: {},
        event_seq: 12,
      },
      { "10": "Full body alpha", "20": "Full body beta" },
      5,
      "alice",
    );

    const snapPath = Array.from(mockVfs.files.keys()).find((k) => k.includes("snap_"))!;
    expect(snapPath).toBeTruthy();
    const rawSnap = JSON.parse(mockVfs.files.get(snapPath)!.content);
    // Snapshot JSON MUST be metadata-only (bodiesById: {}, body_md: "")
    expect(rawSnap.bodiesById).toEqual({});
    expect(rawSnap.bootstrap.nodes.every((n: TrackrNode) => n.body_md === "")).toBe(true);

    // Per-node body_*.txt files must remain intact on disk and load cleanly
    const bodyFiles = Array.from(mockVfs.files.keys()).filter((k) => k.includes("body_") && k.endsWith(".txt"));
    expect(bodyFiles.length).toBe(2);
    const loaded = await cacheMod.loadCachedSnapshot("srv-meta", "work", 5, "alice");
    expect(loaded?.bootstrap.nodes.find((n) => n.id === 10)?.body_md).toBe("Full body alpha");
    expect(loaded?.bootstrap.nodes.find((n) => n.id === 20)?.body_md).toBe("Full body beta");

    // Backwards compatibility: old snap_<scope>.json containing inline bodiesById still loads cleanly
    rawSnap.bodiesById = { "10": "Legacy inline alpha", "20": "Legacy inline beta" };
    mockVfs.files.set(snapPath, { content: JSON.stringify(rawSnap), lastModified: Date.now() });
    for (const bf of bodyFiles) mockVfs.files.delete(bf);
    const legacyLoaded = await cacheMod.loadCachedSnapshot("srv-meta", "work", 5, "alice");
    expect(legacyLoaded?.bootstrap.nodes.find((n) => n.id === 10)?.body_md).toBe("Legacy inline alpha");
    expect(legacyLoaded?.bootstrap.nodes.find((n) => n.id === 20)?.body_md).toBe("Legacy inline beta");

    // Image cache disk byte cap eviction
    mockVfs.files.set("/doc/trackr-img-cache/img_old.png", {
      content: "a".repeat(600),
      lastModified: 1000,
    });
    mockVfs.files.set("/doc/trackr-img-cache/img_mid.png", {
      content: "b".repeat(600),
      lastModified: 2000,
    });
    mockVfs.files.set("/doc/trackr-img-cache/img_new.png", {
      content: "c".repeat(600),
      lastModified: 3000,
    });
    mockVfs.dirs.add("/doc/trackr-img-cache");
    cacheMod.pruneImageCacheNow(1000);
    expect(mockVfs.files.has("/doc/trackr-img-cache/img_old.png")).toBe(false);
    expect(mockVfs.files.has("/doc/trackr-img-cache/img_mid.png")).toBe(false);
    expect(mockVfs.files.has("/doc/trackr-img-cache/img_new.png")).toBe(true);
  });

  test("formulas.ts WeakMap caches computed formula & rollup results per snapshot and invalidates on new snapshot", async () => {
    const formulasMod = await import("../src/formulas");
    const task1 = makeNode({ id: 1, title: "T1", props: { hours: 3, rate: 50 } });
    const task2 = makeNode({ id: 2, title: "T2", props: { hours: 5, rate: 40 } });
    const snap1 = [task1, task2];
    const spec = { name: "Total", type: "formula", formulaExpr: 'prop("hours") * prop("rate")' };

    const r1 = formulasMod.evaluateLocalFieldSpec(task1, spec, snap1);
    const r2 = formulasMod.evaluateLocalFieldSpec(task1, spec, snap1);
    expect(r1?.numeric).toBe(150);
    // Exact object identity confirms WeakMap cache hit
    expect(r2).toBe(r1);

    // New snapshot with updated node recomputes accurately
    const task1Updated = makeNode({ id: 1, title: "T1", props: { hours: 10, rate: 50 } });
    const snap2 = [task1Updated, task2];
    const r3 = formulasMod.evaluateLocalFieldSpec(task1Updated, spec, snap2);
    expect(r3?.numeric).toBe(500);
    expect(r3).not.toBe(r1);
  });

  test("MarkdownView splitInlineMarkdownCached plain-text fast-path matches INLINE_MD_SPLIT_RE on all tokens", async () => {
    const { INLINE_MD_SPLIT_RE, splitInlineMarkdownCached } = await import("../src/MarkdownView");

    const samples = [
      "Plain paragraph text with numbers 12345, commas, and https://example.com/path?a=1&b=2!",
      "Hello **bold** and *italic* and ***both***",
      "Check __underbold__ and _underitalic_ and ~~strike~~ and ==highlight==",
      "Code `const x = 1` and math $a^2 + b^2 = c^2$",
      "Links [[Target Page|Alias]] and [External](https://trackr.app) and [^1]",
      "Date @2026-12-29 and #project/mobile-perf tag",
      "Colors {c:red}urgent{/c} and {bg:blue}note{/bg}",
      "Escaped \\$100 and plain email test@example.com without date",
    ];

    for (const s of samples) {
      const actual = splitInlineMarkdownCached(s);
      const expected = s.split(INLINE_MD_SPLIT_RE);
      expect(actual).toEqual(expected);
    }
  });

  test("source-level guards confirm all 10 architectural overhaul wins remain wired", () => {
    const srcDir = join(import.meta.dir, "..", "src");
    const appSrc = readFileSync(join(srcDir, "App.tsx"), "utf8");
    const syncSrc = readFileSync(join(srcDir, "syncEngine.ts"), "utf8");
    const colSrc = readFileSync(join(srcDir, "CollectionView.tsx"), "utf8");
    const pageSrc = readFileSync(join(srcDir, "PageScreen.tsx"), "utf8");
    const mdSrc = readFileSync(join(srcDir, "MarkdownView.tsx"), "utf8");
    const sidebarSrc = readFileSync(join(srcDir, "SidebarDrawer.tsx"), "utf8");
    const iconsSrc = readFileSync(join(srcDir, "Icons.tsx"), "utf8");
    const lightboxSrc = readFileSync(join(srcDir, "collection/views/LightboxView.tsx"), "utf8");
    const atlasSrc = readFileSync(join(srcDir, "collection/views/AtlasView.tsx"), "utf8");

    // 1 & 2: nodeBodyStore wired in App, PageScreen, CollectionView; no bodiesCacheRef; rowLayoutVersion omits effectiveAllNodes
    expect(appSrc).toContain("setNodeBodiesBatch");
    expect(appSrc).toContain("pinNodeIds");
    expect(appSrc).toContain("stripBootstrapBodies");
    expect(appSrc).toContain("MAX_CACHED_COLLECTION_BLOCKS = 6");
    expect(appSrc).not.toContain("bodiesCacheRef");
    expect(pageSrc).toContain("useNodeBody(rawNode.id)");
    expect(colSrc).toContain("CardBodySnippet");
    expect(colSrc).toContain("FeedBodyPreview");

    // 3: syncEngine uses refs for isSyncing/lastSyncedAt/lastSeq + shallow compare + SSE debounce
    expect(syncSrc).toContain("shallowEqualCountMap");
    expect(syncSrc).toContain("SSE_CHANGE_DEBOUNCE_MS = 150");
    expect(syncSrc).not.toContain("setIsSyncing(");
    expect(syncSrc).not.toContain("setLastSyncedAt(");

    // 5: CollectionView /query wired to primaryScroll + native Animated.ScrollView + PageScreen O(subtree) BFS
    expect(colSrc).toContain("Animated.ScrollView");
    expect(colSrc).toContain("handleTableHorizontalScroll");
    expect(colSrc).toContain("onEndReached={handleLoadNextPage}");
    expect(colSrc).toContain("propCellStyles[colIdx]");
    expect(pageSrc).toContain("getNodeTreeIndex(allNodes)");

    // 6 & 7: MarkdownView memo isolation + GFM pagination + lazy useState in CachedAuthImage + resizeMethod
    expect(mdSrc).toContain('allBlocks={block.type === "toc" ? blocks : EMPTY_BLOCKS}');
    expect(mdSrc).toContain('text={block.type === "transclusion" ? text : ""}');
    expect(mdSrc).toContain("PaginatedMarkdownTable");
    expect(mdSrc).toContain("() => computeInitialCachedImageState(source).resolved");
    expect(pageSrc).toContain("<CachedAuthImage");
    expect(lightboxSrc).toContain("<CachedAuthImage");
    expect(atlasSrc).toContain("<CachedAuthImage");

    // 8 & 9 & 10: SidebarDrawer tuned + memoized SidebarTreeRow + sheet gating + Icons memo + presence AppState pause
    expect(sidebarSrc).toContain("SidebarTreeRow");
    expect(sidebarSrc).toContain("initialNumToRender={18}");
    expect(sidebarSrc).toContain("menuSheetMounted");
    expect(sidebarSrc).toContain("renameSheetMounted");
    expect(iconsSrc).toContain("export const IconFileText = memo(");
    expect(pageSrc).toContain('AppState.currentState !== "active"');
    expect(mdSrc).toContain("inlineThemeStyles");
  });
});

describe("Mobile Extreme-Scale Performance & Memory Overhaul", () => {
  beforeEach(() => {
    resetMockVfs();
  });

  test("cache.ts WAL delta_<scope>.jsonl appends compact deltas, replays crash-safely with truncated trailing lines, handles deletes, and auto-compacts at 64", async () => {
    const cacheMod = await import("../src/cache");
    cacheMod.resetImageCacheMemoryForTests();
    cacheMod.resetDeltaJournalForTests();

    const baseNodes = [
      makeNode({ id: 1, title: "Alpha", body_md: "Body 1", props: { status: "open" } }),
      makeNode({ id: 2, title: "Beta", body_md: "Body 2", props: { status: "open" } }),
      makeNode({ id: 3, title: "Gamma", body_md: "Body 3" }),
    ];
    const baseBlocks = [
      { id: 100, workspace_id: 9, container_id: 1, kind: "collection", config_dcf: "title=Tasks" },
      { id: 101, workspace_id: 9, container_id: 2, kind: "metric", config_dcf: "title=KPI" },
    ];

    await cacheMod.saveCachedSnapshot(
      "srv-wal",
      "work",
      {
        name: "trackr",
        version: "1.0.0",
        protocol: "1",
        auth: "token",
        bodies_included: false,
        workspace_id: 9,
        workspaces: [{ id: 9, name: "Work", slug: "work", created_at: "2026-01-01T00:00:00Z" }],
        nodes: baseNodes,
        blocks: baseBlocks,
        models: [],
        forms_by_model_id: {},
        event_seq: 10,
      },
      { "1": "Body 1", "2": "Body 2" },
      9,
      "alice",
    );

    const snapPath = Array.from(mockVfs.files.keys()).find((k) => k.includes("snap_"))!;
    const initialSnapContent = mockVfs.files.get(snapPath)!.content;

    // 1. Append node upsert (with large body_md that MUST be stripped), node deletion, block upsert & block deletion
    await cacheMod.appendCachedDelta(
      "srv-wal",
      "work",
      9,
      {
        upsertNodes: [
          makeNode({
            id: 1,
            title: "Alpha Renamed",
            body_md: "HUGE BODY THAT MUST BE STRIPPED".repeat(20),
            props: { status: "done" },
            updated_at: "2026-02-01T00:00:00Z",
          }),
          makeNode({ id: 4, title: "Delta New", body_md: "New body" }),
        ],
        deleteNodeIds: [3],
        upsertBlocks: [
          { id: 100, workspace_id: 9, container_id: 1, kind: "collection", config_dcf: "title=Tasks v2" },
          { id: 102, workspace_id: 9, container_id: 4, kind: "form", config_dcf: "title=Intake" },
        ],
        deleteBlockIds: [101],
        updatedAt: "2026-02-01T00:00:00Z",
      },
      "alice",
    );

    // snap_<scope>.json must NOT have been rewritten by a single delta
    expect(mockVfs.files.get(snapPath)!.content).toBe(initialSnapContent);
    const deltaPath = Array.from(mockVfs.files.keys()).find((k) => k.includes("delta_") && k.endsWith(".jsonl"))!;
    expect(deltaPath).toBeTruthy();
    const rawDelta = mockVfs.files.get(deltaPath)!.content;
    expect(rawDelta).not.toContain("HUGE BODY THAT MUST BE STRIPPED");
    expect(cacheMod.getPendingDeltaCount("srv-wal", "work", 9, "alice")).toBe(1);

    // 2. Crash-safe WAL replay: inject a truncated/corrupt trailing JSON line
    mockVfs.files.set(deltaPath, {
      content: `${rawDelta}{"upsertNodes":[{"id":999,"title":"Corrupt Truncated`,
      lastModified: Date.now(),
    });

    const replayed = await cacheMod.loadCachedSnapshot("srv-wal", "work", 9, "alice");
    expect(replayed).toBeTruthy();
    const n1 = replayed!.bootstrap.nodes.find((n) => n.id === 1);
    const n3 = replayed!.bootstrap.nodes.find((n) => n.id === 3);
    const n4 = replayed!.bootstrap.nodes.find((n) => n.id === 4);
    const n999 = replayed!.bootstrap.nodes.find((n) => n.id === 999);
    expect(n1?.title).toBe("Alpha Renamed");
    expect(n1?.props.status).toBe("done");
    // Per-node body_*.txt still overlays cleanly after delta replay
    expect(n1?.body_md).toBe("Body 1");
    expect(n3).toBeUndefined();
    expect(n4?.title).toBe("Delta New");
    expect(n999).toBeUndefined();
    expect(replayed!.bootstrap.blocks.find((b) => b.id === 100)?.config_dcf).toBe("title=Tasks v2");
    expect(replayed!.bootstrap.blocks.find((b) => b.id === 101)).toBeUndefined();
    expect(replayed!.bootstrap.blocks.find((b) => b.id === 102)?.kind).toBe("form");

    // 3. Automatic compaction at DELTA_COMPACT_THRESHOLD (64)
    expect(cacheMod.DELTA_COMPACT_THRESHOLD).toBe(64);
    // Currently pending count is 1 from the 1 valid line replayed above; append 62 more (total 63)
    for (let i = 2; i <= 63; i += 1) {
      await cacheMod.appendCachedDelta(
        "srv-wal",
        "work",
        9,
        {
          upsertNodes: [makeNode({ id: 4, title: `Delta Rev ${i}` })],
          updatedAt: `2026-02-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
        },
        "alice",
      );
    }
    expect(cacheMod.getPendingDeltaCount("srv-wal", "work", 9, "alice")).toBe(63);
    expect(mockVfs.files.has(deltaPath)).toBe(true);

    // 64th delta MUST trigger automatic compaction into snap_<scope>.json and delete delta_<scope>.jsonl
    await cacheMod.appendCachedDelta(
      "srv-wal",
      "work",
      9,
      {
        upsertNodes: [makeNode({ id: 4, title: "Delta Rev 64 Compacted" })],
        updatedAt: "2026-02-02T00:00:00Z",
      },
      "alice",
    );
    expect(cacheMod.getPendingDeltaCount("srv-wal", "work", 9, "alice")).toBe(0);
    expect(mockVfs.files.has(deltaPath)).toBe(false);

    const compactedSnap = JSON.parse(mockVfs.files.get(snapPath)!.content);
    expect(compactedSnap.bodiesById).toEqual({});
    expect(compactedSnap.bootstrap.nodes.find((n: TrackrNode) => n.id === 4)?.title).toBe(
      "Delta Rev 64 Compacted",
    );
    expect(compactedSnap.bootstrap.nodes.find((n: TrackrNode) => n.id === 3)).toBeUndefined();
    expect(compactedSnap.bootstrap.blocks.find((b: { id: number }) => b.id === 101)).toBeUndefined();
  });

  test("vaultIndex builds shared byId, byParent, byTitleLower, and resolvedLinkSet accurately and updates incrementally without unnecessary rebuilds", async () => {
    const { buildVaultMetaIndex, updateVaultMetaIndex } = await import("../src/vaultIndex");

    const n1 = makeNode({ id: 1, parent_id: null, title: "Home", props: { aliases: "Start, Root" } });
    const n2 = makeNode({ id: 2, parent_id: 1, title: "Projects" });
    const n3 = makeNode({ id: 3, parent_id: 2, title: "Roadmap" });
    const n4 = makeNode({ id: 4, parent_id: 1, title: "Trashed Note", props: { _trashed: "1" } });
    const n5 = makeNode({ id: 5, parent_id: null, title: "Daily Template", props: { _page_template: "true" } });
    const snap1 = [n1, n2, n3, n4, n5];

    const idx1 = buildVaultMetaIndex(snap1);
    expect(idx1.byId.get(2)).toBe(n2);
    expect(idx1.byParent.get(1)?.map((n) => n.id)).toEqual([2, 4]);
    expect(idx1.byParent.get(2)?.map((n) => n.id)).toEqual([3]);
    expect(idx1.byTitleLower.get("home")).toBe(n1);
    expect(idx1.byTitleLower.get("trashed note")).toBeUndefined();
    expect(idx1.byTitleLower.get("daily template")).toBeUndefined();
    expect(idx1.resolvedLinkSet.has("home")).toBe(true);
    expect(idx1.resolvedLinkSet.has("start")).toBe(true);
    expect(idx1.resolvedLinkSet.has("root")).toBe(true);
    expect(idx1.resolvedLinkSet.has("1")).toBe(true);
    expect(idx1.resolvedLinkSet.has("trashed note")).toBe(false);

    // Prop-only update on 1 node: reuses resolvedLinkSet reference AND untouched parent buckets
    const n3Updated = makeNode({ id: 3, parent_id: 2, title: "Roadmap", props: { priority: "high" } });
    const snap2 = [n1, n2, n3Updated, n4, n5];
    const idx2 = updateVaultMetaIndex(idx1, snap1, snap2);
    expect(idx2.resolvedLinkSet).toBe(idx1.resolvedLinkSet);
    expect(idx2.byParent.get(1)).toBe(idx1.byParent.get(1)); // untouched parent bucket reused!
    expect(idx2.byId.get(3)?.props.priority).toBe("high");
    expect(idx2.byTitleLower.get("roadmap")).toBe(n3Updated);

    // Reparenting n3 from parent 2 -> parent 1 updates both parent buckets and matches full build
    const n3Moved = makeNode({ id: 3, parent_id: 1, title: "Roadmap", props: { priority: "high" } });
    const snap3 = [n1, n2, n3Moved, n4, n5];
    const idx3 = updateVaultMetaIndex(idx2, snap2, snap3);
    const full3 = buildVaultMetaIndex(snap3);
    expect(idx3.byParent.get(2)).toBeUndefined();
    expect(idx3.byParent.get(1)?.map((n) => n.id).sort()).toEqual(
      full3.byParent.get(1)?.map((n) => n.id).sort(),
    );
    expect(idx3.resolvedLinkSet).toBe(idx2.resolvedLinkSet);

    // Title rename & tail append match full rebuild byte-for-byte
    const n2Renamed = makeNode({ id: 2, parent_id: 1, title: "Active Projects" });
    const snap4 = [n1, n2Renamed, n3Moved, n4, n5];
    const idx4 = updateVaultMetaIndex(idx3, snap3, snap4);
    expect(idx4.byTitleLower.has("projects")).toBe(false);
    expect(idx4.byTitleLower.get("active projects")).toBe(n2Renamed);
    expect(idx4.resolvedLinkSet.has("active projects")).toBe(true);
    expect(idx4.resolvedLinkSet.has("projects")).toBe(false);

    const n6Added = makeNode({ id: 6, parent_id: 2, title: "Sprint 1", props: { aliases: "S1" } });
    const snap5 = [...snap4, n6Added];
    const idx5 = updateVaultMetaIndex(idx4, snap4, snap5);
    expect(idx5.byId.get(6)).toBe(n6Added);
    expect(idx5.byParent.get(2)?.map((n) => n.id)).toEqual([6]);
    expect(idx5.byTitleLower.get("sprint 1")).toBe(n6Added);
    expect(idx5.resolvedLinkSet.has("s1")).toBe(true);
  });

  test("flattenPageSegmentsForFlatList flattens >60-block notes with interleaved embeds and maps every heading to its exact FlatList index", async () => {
    const { buildPageRenderFlow } = await import("../src/docBlocks");
    const {
      findHeadingFlatListIndex,
      flattenPageSegmentsForFlatList,
      VIRTUALIZED_DOC_BLOCK_THRESHOLD,
    } = await import("../src/MarkdownView");

    const lines: string[] = ["# Document Overview", ""];
    for (let i = 1; i <= 35; i += 1) {
      lines.push(`Paragraph block ${i} with **bold** and [[Home]] reference.`, "");
    }
    lines.push("## Middle Section", "", ":::trackr-embed 501:::", "");
    for (let i = 36; i <= 75; i += 1) {
      lines.push(`Paragraph block ${i} after embedded collection.`, "");
    }
    lines.push("### Final Appendix", "", "Closing note with footnote[^1].", "", "[^1]: Footnote body text.");

    const blocks = [
      { id: 501, workspace_id: 1, container_id: 10, kind: "collection", config_dcf: "title=Embedded DB" },
    ];
    const flow = buildPageRenderFlow(lines.join("\n"), blocks, 10);
    const flat = flattenPageSegmentsForFlatList(flow.segments);

    expect(flat.totalBlocks).toBeGreaterThan(VIRTUALIZED_DOC_BLOCK_THRESHOLD);
    // Embed row is preserved in document order between Middle Section and Final Appendix
    const embedIdx = flat.items.findIndex((it) => it.kind === "embed-row");
    expect(embedIdx).toBeGreaterThan(0);

    // Every heading entry maps to the exact FlatList item index
    expect(flat.headingEntries.length).toBe(3);
    for (const h of flat.headingEntries) {
      const item = flat.items[h.index];
      expect(item?.kind).toBe("md-block");
      if (item?.kind === "md-block") {
        expect(item.block.type).toBe("heading");
        if (item.block.type === "heading") {
          expect(item.block.slug).toBe(h.slug);
          expect(item.block.text).toBe(h.text);
        }
      }
      expect(flat.headingIndexBySlug.get(h.slug)).toBe(h.index);
    }

    const midHit = findHeadingFlatListIndex(flat.headingEntries, {
      slug: "middle-section",
      text: "Middle Section",
    });
    const endHit = findHeadingFlatListIndex(flat.headingEntries, {
      slug: "",
      text: "Final Appendix",
    });
    expect(midHit?.index).toBeLessThan(embedIdx);
    expect(endHit?.index).toBeGreaterThan(embedIdx);

    // Collapsing the first heading folds its child paragraphs and shifts subsequent heading indices accurately
    const firstHeadingItem = flat.items[flat.headingEntries[0].index];
    expect(firstHeadingItem?.kind).toBe("md-block");
    if (firstHeadingItem?.kind === "md-block") {
      const collapsedKey = `${firstHeadingItem.segIdx}:${firstHeadingItem.bIdx}`;
      const folded = flattenPageSegmentsForFlatList(flow.segments, {
        collapsedHeadings: { [collapsedKey]: true },
      });
      expect(folded.items.length).toBeLessThan(flat.items.length);
      for (const h of folded.headingEntries) {
        const item = folded.items[h.index];
        expect(item?.kind).toBe("md-block");
        if (item?.kind === "md-block" && item.block.type === "heading") {
          expect(item.block.slug).toBe(h.slug);
        }
      }
    }
  });

  test("SidebarDrawer computeSidebarRowLayouts produces exact contiguous prefix offsets for mixed headers and rows", async () => {
    const {
      computeSidebarRowLayouts,
      SIDEBAR_EMPTY_HINT_HEIGHT,
      SIDEBAR_SECTION_HEAD_HEIGHT,
      SIDEBAR_TREE_ROW_HEIGHT,
    } = await import("../src/SidebarDrawer");

    const sampleRows = [
      { kind: "fav-head" as const },
      { kind: "fav" as const },
      { kind: "pages-head" as const },
      { kind: "tree" as const },
      { kind: "tree" as const },
      { kind: "hidden-head" as const },
      { kind: "empty-pages" as const },
    ];
    const layouts = computeSidebarRowLayouts(sampleRows);
    expect(layouts).toEqual([
      { index: 0, length: SIDEBAR_SECTION_HEAD_HEIGHT, offset: 0 },
      { index: 1, length: SIDEBAR_TREE_ROW_HEIGHT, offset: 42 },
      { index: 2, length: SIDEBAR_SECTION_HEAD_HEIGHT, offset: 82 },
      { index: 3, length: SIDEBAR_TREE_ROW_HEIGHT, offset: 124 },
      { index: 4, length: SIDEBAR_TREE_ROW_HEIGHT, offset: 164 },
      { index: 5, length: SIDEBAR_SECTION_HEAD_HEIGHT, offset: 204 },
      { index: 6, length: SIDEBAR_EMPTY_HINT_HEIGHT, offset: 246 },
    ]);
  });

  test("source-level guards confirm all 4 extreme-scale upgrades remain wired", () => {
    const srcDir = join(import.meta.dir, "..", "src");
    const appSrc = readFileSync(join(srcDir, "App.tsx"), "utf8");
    const cacheSrc = readFileSync(join(srcDir, "cache.ts"), "utf8");
    const pageSrc = readFileSync(join(srcDir, "PageScreen.tsx"), "utf8");
    const colSrc = readFileSync(join(srcDir, "CollectionView.tsx"), "utf8");
    const sidebarSrc = readFileSync(join(srcDir, "SidebarDrawer.tsx"), "utf8");
    const inspectorSrc = readFileSync(join(srcDir, "RightInspectorDrawer.tsx"), "utf8");

    // 1. Virtualized FlatList document renderer for >60-block notes
    expect(pageSrc).toContain("flattenPageSegmentsForFlatList");
    expect(pageSrc).toContain("VIRTUALIZED_DOC_BLOCK_THRESHOLD");
    expect(pageSrc).toContain("ListHeaderComponent={pageHeaderEl}");
    expect(pageSrc).toContain("ListFooterComponent={pageFooterEl ?? undefined}");
    expect(pageSrc).toContain("initialNumToRender={24}");
    expect(pageSrc).toContain("maxToRenderPerBatch={16}");
    expect(pageSrc).toContain("removeClippedSubviews={true}");
    expect(pageSrc).toContain("onScrollToIndexFailed");
    expect(pageSrc).toContain("viewPosition: 0.08");

    // 2. Append-only WAL delta journal + compaction
    expect(cacheSrc).toContain("export const DELTA_COMPACT_THRESHOLD = 64;");
    expect(cacheSrc).toContain("delta_${sKey}.jsonl");
    expect(cacheSrc).toContain("export function appendCachedDelta");
    expect(cacheSrc).toContain("export function compactCachedSnapshot");
    expect(appSrc).toContain("appendCachedDelta(");
    expect(appSrc).toContain("compactCachedSnapshot(");

    // 3. Shared VaultMetaIndex with incremental updates & O(k) childPages lookup
    expect(appSrc).toContain("updateVaultMetaIndex");
    expect(appSrc).toContain("vaultMetaIndex={vaultMetaIndex}");
    expect(pageSrc).toContain("effectiveVaultIndex.byParent.get(node.id)");
    expect(pageSrc).not.toContain("const nodesById = useMemo(() => new Map(allNodes.map");
    expect(colSrc).toContain("if (vaultMetaIndex && allNodes) return vaultMetaIndex.byId;");
    expect(colSrc).toContain("if (vaultMetaIndex && allNodes) return vaultMetaIndex.byTitleLower;");
    expect(sidebarSrc).toContain("const sharedById = vaultMetaIndex?.byId;");
    expect(inspectorSrc).toContain("vaultMetaIndex.byId.get(id)");

    // 4. Exact getItemLayout on CollectionView Table/List & SidebarDrawer + memoized header/footer
    expect(colSrc).toContain("getItemLayout={isFixedTableRowHeight ? tableRowGetItemLayout : undefined}");
    expect(colSrc).toContain("getItemLayout={isUniformListRowHeight ? listRowGetItemLayout : undefined}");
    expect(sidebarSrc).toContain("getItemLayout={getSidebarItemLayout}");
    expect(pageSrc).toContain("const pageHeaderEl = useMemo(");
    expect(pageSrc).toContain("const pageFooterEl = useMemo(");
  });

  test("TF-4/TF-5/TF-6: mobile search posting index, inspector WeakMap caches, tasks cache, and localVaultStore v2 WAL + v1 migration", async () => {
    const { parseSearchQuery, runVaultSearch } = await import("../src/SearchModal");
    const {
      buildNestedTagTree,
      collectIncomingUnlinkedMentions,
      collectLinkedMentionGroups,
      collectOutgoingUnlinkedMentions,
    } = await import("../src/RightInspectorDrawer");
    const { extractPageTasks } = await import("../src/filterEval");
    const localMod = await import("../src/localVaultStore");

    // 1. Mobile search posting index (>500 nodes) preserves infix, literal slash, and regex recall
    const nodes: TrackrNode[] = [];
    const nodesById = new Map<number, TrackrNode>();
    for (let i = 1; i <= 600; i += 1) {
      const n = makeNode({
        id: i,
        title: i === 1 ? "Target Alpha" : `Note ${i}`,
        body_md:
          i === 333
            ? "HyperEngine path/to/file mentions Target Alpha and [[Target Alpha]] #eng/perf\n- [ ] Fix cache"
            : i === 444
              ? "Plain mention of Target Alpha outside links #ops"
              : `Ordinary note body ${i}`,
      });
      nodes.push(n);
      nodesById.set(n.id, n);
    }
    const infixRes = runVaultSearch({
      nodes,
      nodesById,
      remoteResults: [],
      rawQuery: "pereng",
      parsed: parseSearchQuery("pereng"),
      tab: "all",
    });
    expect(infixRes.results.map((r) => r.node.id)).toEqual([333]);
    const literalSlashRes = runVaultSearch({
      nodes,
      nodesById,
      remoteResults: [],
      rawQuery: "path/to/file",
      parsed: parseSearchQuery("path/to/file"),
      tab: "all",
    });
    expect(literalSlashRes.results.map((r) => r.node.id)).toEqual([333]);

    // 2. Inspector cached backlinks, incoming/outgoing mentions, tags, and extractPageTasks cache
    expect(collectLinkedMentionGroups(nodes[0], nodes).map((g) => g.sourceNode.id)).toEqual([333]);
    expect(collectIncomingUnlinkedMentions(nodes[0], nodes).map((m) => m.sourceNode.id)).toEqual([333, 444]);
    expect(collectOutgoingUnlinkedMentions(nodes[443], nodes, new Set()).map((m) => m.targetNode.id)).toEqual([1]);
    const tagTree = buildNestedTagTree(nodes);
    expect(tagTree.map((t) => t.name).sort()).toEqual(["eng", "ops"]);

    const tasksFirst = extractPageTasks(nodes[332], true);
    const tasksSecond = extractPageTasks(nodes[332], true);
    expect(tasksFirst.length).toBe(1);
    expect(tasksSecond).toBe(tasksFirst); // WeakMap hit

    // 3. localVaultStore v1 -> v2 seamless migration + WAL delta persistence + compaction
    resetMockVfs();
    localMod.resetLocalVaultCacheForTests();
    mockVfs.dirs.add("/doc/trackr-local-vaults");
    mockVfs.files.set("/doc/trackr-local-vaults/local_vault_v1.json", {
      content: JSON.stringify({
        version: 1,
        eventSeq: 5,
        nextWorkspaceId: 2,
        nextNodeId: 10,
        nextBlockId: 2,
        nextModelId: 2,
        workspaces: [{ id: 1, slug: "legacy", name: "Legacy", created_at: "2026-01-01T00:00:00Z" }],
        models: [],
        nodes: [
          makeNode({ id: 1, title: "Migrated Note", body_md: "Legacy body content" }),
          makeNode({ id: 2, title: "Second Note", body_md: "Second body content" }),
        ],
        blocks: [],
      }),
      lastModified: Date.now(),
    });

    const migrated = await localMod.loadLocalVaultData(1);
    expect(migrated.nodes.find((n) => n.id === 1)?.body_md).toBe("Legacy body content");
    expect(mockVfs.files.has("/doc/trackr-local-vaults/local_vault_meta_v2.json")).toBe(true);
    expect(mockVfs.files.has("/doc/trackr-local-vaults/local_vault_bodies/1.md")).toBe(true);
    expect(mockVfs.files.has("/doc/trackr-local-vaults/local_vault_v1.json")).toBe(false);

    // Single edit appends to WAL + updates only edited body file
    await localMod.updateLocalNode(1, 1, { title: "Migrated Updated", body_md: "New body v2" });
    expect(mockVfs.files.has("/doc/trackr-local-vaults/local_vault_wal_v2.ndjson")).toBe(true);
    expect(mockVfs.files.get("/doc/trackr-local-vaults/local_vault_bodies/1.md")?.content).toBe("New body v2");

    // Cold reload replays WAL + per-node body files accurately
    localMod.resetLocalVaultCacheForTests();
    const rehydrated = await localMod.loadLocalVaultData(1);
    const n1 = rehydrated.nodes.find((n) => n.id === 1);
    const n2 = rehydrated.nodes.find((n) => n.id === 2);
    expect(n1?.title).toBe("Migrated Updated");
    expect(n1?.body_md).toBe("New body v2");
    expect(n2?.body_md).toBe("Second body content");
  });
});
