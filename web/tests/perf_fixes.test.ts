import { describe, expect, test } from "bun:test";
import {
  descendantIdSet,
  getNodeByIdMap,
  getNodesByParentMap,
  getNodeTitleSet,
  linkStructuralNodes,
  resolveCollectionNodes,
  resolveCollectionSources,
  resolveRelationNode,
  type ModelForm,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../src/api";
import { createBodySaveQueue } from "../src/app/bodySaveQueue";
import { createNodeEditActions } from "../src/app/nodeEdits";
import { RelayLocalClient } from "../src/app/relayLocalClient";
import {
  buildHydrateIndex,
  clearLocalRelayBlobCache,
  createEmptyLocalRelayState,
  getLocalRelayBlob,
  hasLocalRelayBlob,
  hydrateNode,
  hydrateNodes,
  putLocalRelayBlob,
  readLocalRelayState,
  writeLocalRelayState,
  type RawNodeRow,
} from "../src/app/relayLocalStore";
import { startServiceWorkerUpdateWatcher } from "../src/app/versionWatcher";
import {
  BODY_LRU_MAX_HYDRATED,
  BODY_LRU_NODE_THRESHOLD,
  evictColdBodies,
} from "../src/app/workspaceData";
import {
  flattenGroupedTableItems,
  VIRTUAL_TABLE_MIN_ROWS,
  virtualSliceWindow,
} from "../src/collection/collectionHelpers";
import { fieldValueOf } from "../src/collectionEngine";
import { buildCollectionGraph } from "../src/collectionViewsEngine";
import { getNodeTreeIndex } from "../src/formulas";

function mkNode(
  id: number,
  title: string,
  opts: Partial<TrackrNode> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: opts.parent_id ?? null,
    kind: "page",
    title,
    body_md: opts.body_md ?? "",
    body_omitted: opts.body_omitted,
    view_mode: opts.view_mode ?? "text",
    updated_at: opts.updated_at ?? "2026-12-17T00:00:00Z",
    models: opts.models ?? [],
    props: opts.props ?? {},
  };
}

describe("Tier 1 & Tier 2 frontend performance and memory fixes", () => {
  test("nodeEdits.handleQuickRename uses local backlink index without listNodes or touching unrelated [[links]]", async () => {
    const target = mkNode(1, "Alpha", { body_md: "Main page" });
    const linker1 = mkNode(2, "Note A", { body_md: "See [[Alpha]] and [[alpha|alias]]" });
    const linker2 = mkNode(3, "Note B", { body_md: "Jump to [[Alpha#Heading]]" });
    const unrelated = mkNode(4, "Note C", { body_md: "Links to [[Gamma]] and [[Delta]] only" });
    const trashedLinker = mkNode(5, "Trashed", {
      body_md: "Old [[Alpha]]",
      props: { _trashed: "true" },
    });

    let allNodes = [target, linker1, linker2, unrelated, trashedLinker];
    let listNodesCalls = 0;
    let searchNodesCalls = 0;
    const fetchedIds: number[] = [];
    const updatedBodies = new Map<number, string>();

    const fakeClient = {
      baseUrl: "http://127.0.0.1:7331",
      listNodes: async () => {
        listNodesCalls++;
        return { nodes: allNodes };
      },
      searchNodes: async () => {
        searchNodesCalls++;
        return { nodes: [] };
      },
      getNode: async (_wsId: number, id: number) => {
        fetchedIds.push(id);
        const found = allNodes.find((n) => n.id === id);
        if (!found) throw new Error("not found");
        return found;
      },
      updateNode: async (_wsId: number, id: number, patch: { title?: string; body_md?: string }) => {
        allNodes = allNodes.map((n) => {
          if (n.id !== id) return n;
          const next = {
            ...n,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.body_md !== undefined ? { body_md: patch.body_md } : {}),
            updated_at: "2026-12-17T00:01:00Z",
          };
          if (patch.body_md !== undefined) updatedBodies.set(id, patch.body_md);
          return next;
        });
        return allNodes.find((n) => n.id === id)!;
      },
    } as unknown as TrackrClient;

    const ws: Workspace = {
      id: 1,
      slug: "main",
      name: "Main",
      settings_dcf: "",
      created_at: "2026-01-01T00:00:00Z",
    };

    const actions = createNodeEditActions({
      client: () => fakeClient,
      workspace: () => ws,
      models: () => [],
      setModels: () => [],
      setFormsByModelId: () => ({}),
      commitBlock: async () => {},
      showToast: () => {},
      setGlobalError: () => "",
      allBlocks: () => [],
      formsByModel: () => ({}),
      setNodes: () => {},
      handleQuickBodyChange: async () => {},
      nodesById: () => new Map(allNodes.map((n) => [n.id, n])),
      nodes: () => allNodes,
      setNodeSettingsId: () => null,
      setExpandedBlockId: () => {},
      setExpanded: () => ({}),
      patchFocusedPaneTab: () => {},
      focusedTab: () => null,
      peekNode: () => null,
      markLocalMutation: () => {},
      pushHistory: () => {},
      bodySaves: createBodySaveQueue<TrackrNode>({ onSaved: () => {}, onError: () => {} }),
      saveBody: async () => null,
      setRawNodes: (updater: unknown) => {
        if (typeof updater === "function") {
          allNodes = (updater as (prev: TrackrNode[]) => TrackrNode[])(allNodes);
        }
        return allNodes;
      },
      refreshPageBlocks: async () => {},
    });

    await actions.handleQuickRename(target, "Beta");

    expect(listNodesCalls).toBe(0);
    expect(searchNodesCalls).toBe(0);
    // Only linker1 (2) and linker2 (3) should be fetched; unrelated (4) and trashed (5) skipped!
    expect(new Set(fetchedIds)).toEqual(new Set([2, 3]));
    expect(updatedBodies.get(2)).toBe("See [[Beta]] and [[Beta|alias]]");
    expect(updatedBodies.get(3)).toBe("Jump to [[Beta#Heading]]");
    expect(updatedBodies.has(4)).toBe(false);
  });

  test("nodeEdits.handleQuickRename uses searchNodes and bounds concurrency (<= 6) when bodies are omitted", async () => {
    const target = mkNode(1, "Topic");
    const serverNodes = new Map<number, TrackrNode>([[1, target]]);
    const localNodes: TrackrNode[] = [target];
    for (let i = 2; i <= 20; i++) {
      const full = mkNode(i, `Page ${i}`, { body_md: `Mentions [[Topic]] #${i}` });
      serverNodes.set(i, full);
      localNodes.push(mkNode(i, `Page ${i}`, { body_md: "", body_omitted: true }));
    }

    let listNodesCalls = 0;
    let searchNodesCalls = 0;
    let inFlight = 0;
    let peakInFlight = 0;

    const fakeClient = {
      baseUrl: "http://127.0.0.1:7331",
      listNodes: async () => {
        listNodesCalls++;
        return { nodes: Array.from(serverNodes.values()) };
      },
      searchNodes: async (_wsId: number, q: string) => {
        searchNodesCalls++;
        expect(q).toBe("Topic");
        return {
          nodes: Array.from(serverNodes.values()).filter((n) => n.id >= 2),
        };
      },
      getNode: async (_wsId: number, id: number) => {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        inFlight--;
        return serverNodes.get(id)!;
      },
      updateNode: async (_wsId: number, id: number, patch: { title?: string; body_md?: string }) => {
        const cur = serverNodes.get(id)!;
        const next = {
          ...cur,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.body_md !== undefined ? { body_md: patch.body_md } : {}),
        };
        serverNodes.set(id, next);
        return next;
      },
    } as unknown as TrackrClient;

    const ws: Workspace = {
      id: 1,
      slug: "main",
      name: "Main",
      settings_dcf: "",
      created_at: "2026-01-01T00:00:00Z",
    };

    const actions = createNodeEditActions({
      client: () => fakeClient,
      workspace: () => ws,
      models: () => [],
      setModels: () => [],
      setFormsByModelId: () => ({}),
      commitBlock: async () => {},
      showToast: () => {},
      setGlobalError: () => "",
      allBlocks: () => [],
      formsByModel: () => ({}),
      setNodes: () => {},
      handleQuickBodyChange: async () => {},
      nodesById: () => new Map(localNodes.map((n) => [n.id, n])),
      nodes: () => localNodes,
      setNodeSettingsId: () => null,
      setExpandedBlockId: () => {},
      setExpanded: () => ({}),
      patchFocusedPaneTab: () => {},
      focusedTab: () => null,
      peekNode: () => null,
      markLocalMutation: () => {},
      pushHistory: () => {},
      bodySaves: createBodySaveQueue<TrackrNode>({ onSaved: () => {}, onError: () => {} }),
      saveBody: async () => null,
      setRawNodes: () => [],
      refreshPageBlocks: async () => {},
    });

    await actions.handleQuickRename(target, "RenamedTopic");

    expect(listNodesCalls).toBe(0);
    expect(searchNodesCalls).toBe(1);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(6);
    expect(serverNodes.get(2)?.body_md).toBe("Mentions [[RenamedTopic]] #2");
    expect(serverNodes.get(20)?.body_md).toBe("Mentions [[RenamedTopic]] #20");
  });

  test("collectionEngine.fieldValueOf resolves relations via O(1) map and descendantIdSet uses BFS", () => {
    const allNodes: TrackrNode[] = [];
    for (let i = 1; i <= 1000; i++) {
      allNodes.push(
        mkNode(i, `Item ${i}`, {
          parent_id: i === 1 ? null : Math.floor(i / 2),
          props: { owner: String(((i * 7) % 1000) + 1) },
        }),
      );
    }
    const form: ModelForm = {
      model: "task",
      version: 1,
      fields: [
        {
          name: "owner",
          widget: "relation",
          relation_model: "any",
          dcf_type: "i64",
          format: "",
          required: false,
          default: "",
          choices: [],
          min: "",
          max: "",
          doc: "@relation(any)",
        },
      ],
    };

    // Relation resolution matches exact target titles via O(1) map
    expect(fieldValueOf(allNodes[0], "owner", allNodes, form)).toBe("Item 8");
    expect(fieldValueOf(allNodes[99], "owner", allNodes, form)).toBe("Item 701");
    expect(resolveRelationNode(getNodeByIdMap(allNodes), "500")?.title).toBe("Item 500");

    // descendantIdSet BFS on binary tree (root 1 -> all 1000 nodes; subtree 2 -> 500 nodes)
    const allUnder1 = descendantIdSet(1, allNodes);
    expect(allUnder1.size).toBe(1000);
    const under2 = descendantIdSet(2, allNodes);
    expect(under2.has(2)).toBe(true);
    expect(under2.has(4)).toBe(true);
    expect(under2.has(5)).toBe(true);
    expect(under2.has(3)).toBe(false);

    // Cycle safety in descendantIdSet
    const cyclic = [
      mkNode(1, "A", { parent_id: 2 }),
      mkNode(2, "B", { parent_id: 1 }),
      mkNode(3, "C", { parent_id: 2 }),
    ];
    expect(descendantIdSet(1, cyclic)).toEqual(new Set([1, 2, 3]));
  });

  test("structural WeakMap caches stay warm across body autosaves while collection body edits propagate", () => {
    const colBlock: PageBlock = {
      id: 100,
      workspace_id: 1,
      container_id: 1,
      kind: "collection",
      config_dcf: 'scope = "local"\n',
    };
    const otherBlock: PageBlock = {
      id: 101,
      workspace_id: 1,
      container_id: 2,
      kind: "collection",
      config_dcf: 'scope = "local"\n',
    };
    const blocks = [colBlock, otherBlock];

    const v1 = [
      mkNode(1, "Host A"),
      mkNode(2, "Host B"),
      mkNode(3, "Row A1", { parent_id: 1, body_md: "- [ ] todo" }),
      mkNode(4, "Row B1", { parent_id: 2, body_md: "unchanged" }),
    ];
    // Simulate a 600ms body autosave on node 3 (only body_md & updated_at change)
    const v2 = v1.map((n) =>
      n.id === 3 ? { ...n, body_md: "- [x] todo", updated_at: "2026-12-17T00:05:00Z" } : n,
    );
    linkStructuralNodes(v2, v1);

    // Pure structural caches return the exact same object references!
    expect(getNodeTitleSet(v2)).toBe(getNodeTitleSet(v1));
    expect(getNodesByParentMap(v2)).toBe(getNodesByParentMap(v1));
    expect(getNodeTreeIndex(v2)).toBe(getNodeTreeIndex(v1));
    expect(resolveCollectionSources(colBlock, v2, blocks)).toBe(
      resolveCollectionSources(colBlock, v1, blocks),
    );

    // Unaffected collection (Host B) returns the exact same cached array reference!
    const colB_v1 = resolveCollectionNodes(otherBlock, v1, blocks);
    const colB_v2 = resolveCollectionNodes(otherBlock, v2, blocks);
    expect(colB_v2).toBe(colB_v1);

    // Affected collection (Host A) overlays the updated body_md for Row A1!
    const colA_v1 = resolveCollectionNodes(colBlock, v1, blocks);
    const colA_v2 = resolveCollectionNodes(colBlock, v2, blocks);
    expect(colA_v1[0].body_md).toBe("- [ ] todo");
    expect(colA_v2[0].body_md).toBe("- [x] todo");
  });

  test("evictColdBodies enforces bounded LRU on >500-node vaults and preserves pinned/dirty pages", () => {
    const smallVault = Array.from({ length: BODY_LRU_NODE_THRESHOLD }, (_, i) =>
      mkNode(i + 1, `P${i + 1}`, { body_md: "body", body_omitted: false }),
    );
    const smallLru = new Set(smallVault.map((n) => n.id));
    expect(evictColdBodies(smallVault, smallLru, new Set([1]), () => false)).toBe(smallVault);

    const totalHydrated = BODY_LRU_MAX_HYDRATED + 40;
    const largeVault = Array.from({ length: BODY_LRU_NODE_THRESHOLD + 50 }, (_, i) =>
      mkNode(i + 1, `P${i + 1}`, { body_md: `body-${i + 1}`, body_omitted: false }),
    );
    const lru = new Set<number>();
    for (let i = 1; i <= totalHydrated; i++) lru.add(i);
    const pinned = new Set<number>([1, 2]);
    const isDirty = (id: number) => id === 3;

    const after = evictColdBodies(largeVault, lru, pinned, isDirty, BODY_LRU_MAX_HYDRATED);
    // Oldest non-pinned, non-dirty entries (4..40) should be evicted
    expect(after.find((n) => n.id === 1)?.body_omitted).toBe(false);
    expect(after.find((n) => n.id === 2)?.body_omitted).toBe(false);
    expect(after.find((n) => n.id === 3)?.body_omitted).toBe(false);
    expect(after.find((n) => n.id === 4)?.body_omitted).toBe(true);
    expect(after.find((n) => n.id === 4)?.body_md).toBe("");
    // Most recent BODY_LRU_MAX_HYDRATED entries (41..totalHydrated) remain hydrated
    expect(after.find((n) => n.id === 41)?.body_omitted).toBe(false);
    expect(after.find((n) => n.id === totalHydrated)?.body_omitted).toBe(false);
  });

  test("relayLocalStore indexed hydration matches hydrateNode and strips blobs out of monolithic state", async () => {
    clearLocalRelayBlobCache();
    const state = createEmptyLocalRelayState({
      vaultUid: "perf-relay-test",
      name: "Perf Vault",
      relayUrl: "http://127.0.0.1:19999",
      token: "tok",
      deviceId: 2,
      saltHex: "000102030405060708090a0b0c0d0e0f",
      keyCheckHex: "2e07e0c9b5840cd7b01b5ac8529e33b3",
      masterKeyHex: "00".repeat(32),
    });

    state.models["1"] = {
      id: 1,
      workspace_id: 1,
      scope_node_id: null,
      name: "task",
      schema_dcf: "",
      version: 1,
      updated_at: "2026-12-17T00:00:00Z",
    };

    const rawRows: RawNodeRow[] = [];
    for (let i = 1; i <= 500; i++) {
      const row: RawNodeRow = {
        id: i,
        workspace_id: 1,
        parent_id: null,
        kind: "container",
        title: `Relay Note ${i}`,
        body_md: `Body ${i}`,
        view_mode: "text",
        updated_at: "2026-12-17T00:00:00Z",
      };
      state.nodes[String(i)] = row;
      rawRows.push(row);
      state.node_models[`${i}:1`] = { node_id: i, model_id: 1 };
      for (let p = 0; p < 4; p++) {
        const key = `prop_${p}`;
        state.node_props[`${i}:${key}`] = {
          node_id: i,
          workspace_id: 1,
          key,
          val_type: p === 0 ? "number" : "string",
          val_text: p === 0 ? String(i) : `v_${i}_${p}`,
          val_num: p === 0 ? i : null,
          val_bool: null,
          val_dcf: String(i),
        };
      }
    }

    const idx = buildHydrateIndex(state);
    const bulk = hydrateNodes(state, rawRows);
    expect(bulk.length).toBe(500);
    expect(bulk[0]).toEqual(hydrateNode(state, rawRows[0]));
    expect(bulk[249]).toEqual(hydrateNode(state, rawRows[249], idx));
    expect(bulk[499].models).toEqual(["task"]);
    expect(bulk[499].props.prop_0).toBe(500);

    // Blob separation: inline legacy blob is migrated out of monolithic state on writeLocalRelayState
    const hash = "a".repeat(64);
    const payload = new Uint8Array([10, 20, 30, 40]);
    state.blobs[hash] = payload;
    await writeLocalRelayState(state);

    const reloaded = await readLocalRelayState("perf-relay-test");
    expect(reloaded).not.toBeNull();
    expect(Object.keys(reloaded!.blobs)).toEqual([]);
    expect(await hasLocalRelayBlob("perf-relay-test", hash)).toBe(true);
    expect(Array.from((await getLocalRelayBlob("perf-relay-test", hash))!)).toEqual([10, 20, 30, 40]);

    // Direct blob put/get works cleanly
    const hash2 = "b".repeat(64);
    await putLocalRelayBlob("perf-relay-test", hash2, new Uint8Array([99, 100]));
    expect(Array.from((await getLocalRelayBlob("perf-relay-test", hash2))!)).toEqual([99, 100]);
  });

  test("RelayLocalClient bounds created Object URLs and revokes evicted entries", async () => {
    const state = createEmptyLocalRelayState({
      vaultUid: "url-lru-vault",
      name: "URL Vault",
      relayUrl: "http://127.0.0.1:19999",
      token: "tok",
      deviceId: 3,
      saltHex: "000102030405060708090a0b0c0d0e0f",
      keyCheckHex: "2e07e0c9b5840cd7b01b5ac8529e33b3",
      masterKeyHex: "00".repeat(32),
    });
    state.workspaces["1"] = {
      id: 1,
      slug: "default",
      name: "Default",
      settings_dcf: "",
      created_at: "2026-12-17T00:00:00Z",
    };
    await writeLocalRelayState(state);

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let seq = 0;
    const revoked: string[] = [];
    URL.createObjectURL = () => `blob:test-${++seq}`;
    URL.revokeObjectURL = (u: string) => {
      revoked.push(u);
    };

    try {
      const client = new RelayLocalClient("relay://url-lru-vault");
      // Upload 105 distinct blobs -> 5 oldest Object URLs should be evicted & revoked
      for (let i = 0; i < 105; i++) {
        const blob = new Blob([`payload-${i}`], { type: "text/plain" });
        await client.uploadBlob(1, blob, `file-${i}.txt`);
      }
      expect(revoked.length).toBe(5);
      expect(revoked[0]).toBe("blob:test-1");
      expect(revoked[4]).toBe("blob:test-5");

      // Explicit cleanup revokes remaining 100 URLs
      client.revokeObjectUrls();
      expect(revoked.length).toBe(105);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  test("grouped TableView virtualization flattens and windows >= 120 grouped rows", () => {
    const groups: [string, TrackrNode[]][] = [
      ["Todo", Array.from({ length: 100 }, (_, i) => mkNode(i + 1, `Todo ${i + 1}`))],
      ["Done", Array.from({ length: 100 }, (_, i) => mkNode(i + 101, `Done ${i + 1}`))],
    ];
    const flatOpen = flattenGroupedTableItems(groups, {});
    expect(flatOpen.length).toBe(202); // 2 headers + 200 rows

    const win = virtualSliceWindow(flatOpen, 600, 0, -1, VIRTUAL_TABLE_MIN_ROWS);
    expect(win.items.length).toBeLessThan(flatOpen.length);
    expect(win.topPad).toBe(0);
    expect(win.bottomPad).toBeGreaterThan(0);

    // Collapsing a group drops its rows while keeping its header
    const flatCollapsed = flattenGroupedTableItems(groups, { Done: true });
    expect(flatCollapsed.length).toBe(102); // 2 headers + 100 Todo rows
    expect(flatCollapsed[flatCollapsed.length - 1]).toMatchObject({
      kind: "group",
      groupLabel: "Done",
      count: 100,
    });
  });

  test("buildCollectionGraph scales smoothly for >300 nodes via spatial grid repulsion", () => {
    const nodes = Array.from({ length: 350 }, (_, i) =>
      mkNode(i + 1, `Node ${i + 1}`, {
        body_md: i > 0 ? `Links to [[Node ${i}]]` : "",
      }),
    );
    const graph = buildCollectionGraph({
      nodes,
      layout: "force",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(graph.nodes.length).toBe(350);
    expect(graph.edges.length).toBe(349);
    for (const gn of graph.nodes) {
      expect(Number.isFinite(gn.x)).toBe(true);
      expect(Number.isFinite(gn.y)).toBe(true);
    }
  });

  test("startServiceWorkerUpdateWatcher deduplicates updatefound listeners across visibility changes", async () => {
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const fakeReg = {
      waiting: null,
      installing: null,
      update: async () => {},
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        listeners.get(type)?.delete(fn);
      },
    };

    const origNav = globalThis.navigator;
    const origDoc = globalThis.document;
    const docListeners = new Set<() => void>();

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        serviceWorker: {
          getRegistration: async () => fakeReg,
          controller: {},
        },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        visibilityState: "visible",
        addEventListener: (_type: string, fn: () => void) => docListeners.add(fn),
        removeEventListener: (_type: string, fn: () => void) => docListeners.delete(fn),
      },
    });

    try {
      const stop = startServiceWorkerUpdateWatcher(() => {});
      await new Promise((r) => setTimeout(r, 10));
      // Trigger visibility return 5 times
      for (let i = 0; i < 5; i++) {
        for (const fn of docListeners) fn();
      }
      await new Promise((r) => setTimeout(r, 10));

      expect(listeners.get("updatefound")?.size).toBe(1);

      stop();
      expect(listeners.get("updatefound")?.size).toBe(0);
      expect(docListeners.size).toBe(0);
    } finally {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNav });
      Object.defineProperty(globalThis, "document", { configurable: true, value: origDoc });
    }
  });
});
