import { describe, expect, test } from "bun:test";
import { createMemo, createRoot, createSignal, flush } from "solid-js";
import type { ModelForm, PageBlock, SavedBaseView, TrackrClient, TrackrNode, Workspace } from "../src/api";
import { nextCollabReconnectDelayMs } from "../src/app/collabClient";
import { RelayLocalClient } from "../src/app/relayLocalClient";
import {
  setActiveCollectionQueryRunner,
  type CollectionQueryInput,
  type CollectionQueryResult,
} from "../src/app/serverQuery";
import {
  jitteredBackoffMs,
  nextReconnectDelayMs,
  RECONNECT_BACKOFF_MS,
} from "../src/app/serverSync";
import {
  createVaultConnectionActions,
  disposeClientIfNeeded,
} from "../src/app/vaultConnection";
import {
  flattenGroupedTableItems,
  getGroupedRowIndexById,
  getRowIndexById,
  VIRTUAL_TABLE_MIN_ROWS,
  virtualGroupedRowWindow,
  virtualRowWindow,
  virtualSliceWindow,
} from "../src/collection/collectionHelpers";
import {
  createCollectionState,
  SERVER_QUERY_DEFAULT_PAGE_SIZE,
  SERVER_QUERY_MAX_PAGE_LIMIT,
} from "../src/collection/collectionState";
import { getCachedNodePropKeys } from "../src/collectionEngine";
import { createTableVirtualization } from "../src/collection/tableVirtualization";
import type { CollectionProps } from "../src/CollectionViews";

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

function makeQueryResult(
  allRows: TrackrNode[],
  offset: number,
  limit: number,
): CollectionQueryResult {
  const slice = allRows.slice(offset, offset + limit);
  return {
    total: allRows.length,
    offset,
    limit,
    has_more: offset + slice.length < allRows.length,
    summary: { count: allRows.length, num_count: 0 },
    groups: [],
    nodes: slice,
  };
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

describe("Scale collection pagination, virtualization, sync jitter, and client disposal", () => {
  test("collectionState paginates incrementally past 1,000 rows, caps interim preview, and resets on query change", async () => {
    const totalCount = 2600;
    // Deliberately reverse-ordered locally so we can verify interim preview avoids a full 5k/2.6k client sort
    const localRows: TrackrNode[] = Array.from({ length: totalCount }, (_, i) =>
      mkNode(i + 1, `Row ${String(totalCount - i).padStart(4, "0")}`, {
        props: { status: i % 2 === 0 ? "Open" : "Closed", score: i },
      }),
    );
    const serverSortedRows = [...localRows].sort((a, b) => a.title.localeCompare(b.title));

    const calls: Array<{ blockId: number; input: CollectionQueryInput }> = [];
    let holdFirstResolve: ((res: CollectionQueryResult) => void) | null = null;
    let holdFirst = true;

    setActiveCollectionQueryRunner(async (blockId, input) => {
      calls.push({ blockId, input });
      const offset = input.offset ?? 0;
      const limit = Math.min(SERVER_QUERY_MAX_PAGE_LIMIT, input.limit ?? SERVER_QUERY_DEFAULT_PAGE_SIZE);
      const pool = input.sort_desc ? [...serverSortedRows].reverse() : serverSortedRows;
      const filtered = input.search
        ? pool.filter((n) => n.title.toLowerCase().includes(input.search!.toLowerCase()))
        : pool;
      const result = makeQueryResult(filtered, offset, limit);
      if (holdFirst) {
        holdFirst = false;
        return new Promise<CollectionQueryResult>((resolve) => {
          holdFirstResolve = resolve;
        });
      }
      return result;
    });

    try {
      await createRoot(async (dispose) => {
        try {
          const [nodes] = createSignal<TrackrNode[]>(localRows);
          const [views, setViews] = createSignal<SavedBaseView[]>([
            {
              id: "v1",
              name: "Table",
              type: "table",
              filters: [],
              sortField: "title",
              sortDir: "asc",
            },
          ]);
          const [blockId, setBlockId] = createSignal<number>(42);

          const props: CollectionProps = {
            get nodes() {
              return nodes();
            },
            get views() {
              return views();
            },
            activeViewId: "v1",
            get sourceBlockId() {
              return blockId();
            },
            onChangeViews: () => {},
            onOpenNode: () => {},
          };

          const state = createCollectionState(props);
          flush();

          // While initial server query is in-flight:
          // 1. Server query is active and fired offset=0, limit=200
          expect(state.canUseServerQuery()).toBe(true);
          expect(state.isServerQueryActive()).toBe(true);
          expect(calls.length).toBe(1);
          expect(calls[0].blockId).toBe(42);
          expect(calls[0].input.offset).toBe(0);
          expect(calls[0].input.limit).toBe(SERVER_QUERY_DEFAULT_PAGE_SIZE);

          // 2. Interim preview renders bounded 200 rows immediately without blank flash or full 2.6k JS sort
          const interim = state.displayedNodes();
          expect(interim.length).toBe(SERVER_QUERY_DEFAULT_PAGE_SIZE);
          expect(interim[0].id).toBe(localRows[0].id);

          // Resolve initial page
          holdFirstResolve!(makeQueryResult(serverSortedRows, 0, SERVER_QUERY_DEFAULT_PAGE_SIZE));
          await flushMicrotasks();
          flush();

          expect(state.displayedNodes().length).toBe(200);
          expect(state.displayedNodes()[0].title).toBe("Row 0001");
          expect(state.totalRowCount()).toBe(totalCount);
          expect(state.remainingCount()).toBe(totalCount - 200);

          // Click "Load more" (+200): must fetch ONLY offset=200, limit=200 (not offset=0, limit=400)
          state.setExtraShown(200);
          flush();
          await flushMicrotasks();
          flush();

          expect(calls.length).toBe(2);
          expect(calls[1].input.offset).toBe(200);
          expect(calls[1].input.limit).toBe(200);
          expect(state.displayedNodes().length).toBe(400);
          expect(state.displayedNodes()[399].title).toBe("Row 0400");

          // Expand past 1,000 rows (target = 1400): canUseServerQuery MUST remain true and page limit <= 1000
          state.setExtraShown(1200);
          flush();
          await flushMicrotasks();
          flush();

          expect(state.canUseServerQuery()).toBe(true);
          expect(state.isServerQueryActive()).toBe(true);
          expect(calls.length).toBe(3);
          expect(calls[2].input.offset).toBe(400);
          expect(calls[2].input.limit).toBe(SERVER_QUERY_MAX_PAGE_LIMIT);
          expect(state.displayedNodes().length).toBe(1400);
          expect(state.displayedNodes()[1399].title).toBe("Row 1400");

          // Expand across multiple 1,000-row chunks (target = 2500 -> offset 1400 limit 1000, offset 2400 limit 100)
          state.setExtraShown(2300);
          flush();
          await flushMicrotasks();
          flush();

          expect(state.canUseServerQuery()).toBe(true);
          expect(calls.length).toBe(5);
          expect(calls[3].input.offset).toBe(1400);
          expect(calls[3].input.limit).toBe(1000);
          expect(calls[4].input.offset).toBe(2400);
          expect(calls[4].input.limit).toBe(100);
          expect(state.displayedNodes().length).toBe(2500);
          expect(state.remainingCount()).toBe(100);

          // "Show less" trims synchronously with zero network calls
          const callsBeforeTrim = calls.length;
          state.setExtraShown(0);
          flush();
          await flushMicrotasks();
          flush();

          expect(calls.length).toBe(callsBeforeTrim);
          expect(state.displayedNodes().length).toBe(200);
          expect(state.remainingCount()).toBe(totalCount - 200);

          // Expand again, then change sort -> resets pagination cleanly to offset 0, limit 200
          state.setExtraShown(400);
          flush();
          await flushMicrotasks();
          flush();
          expect(state.displayedNodes().length).toBe(600);

          const callsBeforeSortChange = calls.length;
          setViews([
            {
              id: "v1",
              name: "Table",
              type: "table",
              filters: [],
              sortField: "title",
              sortDir: "desc",
            },
          ]);
          flush();
          await flushMicrotasks();
          flush();

          expect(state.extraShown()).toBe(0);
          expect(calls.length).toBe(callsBeforeSortChange + 1);
          expect(calls[calls.length - 1].input.offset).toBe(0);
          expect(calls[calls.length - 1].input.limit).toBe(200);
          expect(calls[calls.length - 1].input.sort_desc).toBe(true);
          expect(state.displayedNodes().length).toBe(200);
          expect(state.displayedNodes()[0].title).toBe(`Row ${String(totalCount).padStart(4, "0")}`);

          // Changing blockId also resets cleanly to offset 0
          state.setExtraShown(200);
          flush();
          await flushMicrotasks();
          flush();
          const callsBeforeBlockChange = calls.length;
          setBlockId(99);
          flush();
          await flushMicrotasks();
          flush();

          expect(state.extraShown()).toBe(0);
          expect(calls.length).toBe(callsBeforeBlockChange + 1);
          expect(calls[calls.length - 1].blockId).toBe(99);
          expect(calls[calls.length - 1].input.offset).toBe(0);
          expect(calls[calls.length - 1].input.limit).toBe(200);
        } finally {
          dispose();
        }
      });
    } finally {
      setActiveCollectionQueryRunner(null);
    }
  });

  test("allColumns and numericColumns reuse WeakMap prop-key cache and avoid downstream churn on single-row edits", () => {
    createRoot((dispose) => {
      try {
        const localRows: TrackrNode[] = Array.from({ length: 1000 }, (_, i) =>
          mkNode(i + 1, `Row ${i + 1}`, {
            props: { status: i % 2 === 0 ? "Open" : "Closed", score: i, _internal: "hidden" },
          }),
        );
        const [nodes, setNodes] = createSignal<TrackrNode[]>(localRows);
        const [views] = createSignal<SavedBaseView[]>([
          {
            id: "v1",
            name: "Table",
            type: "table",
            filters: [],
            sortField: "title",
            sortDir: "asc",
          },
        ]);

        const state = createCollectionState({
          get nodes() {
            return nodes();
          },
          get views() {
            return views();
          },
          activeViewId: "v1",
          onChangeViews: () => {},
          onOpenNode: () => {},
        });

        let allColRuns = 0;
        let numColRuns = 0;
        const trackAllCols = createMemo(() => {
          allColRuns += 1;
          return state.allColumns();
        });
        const trackNumCols = createMemo(() => {
          numColRuns += 1;
          return state.numericColumns();
        });

        const initialAllCols = trackAllCols();
        const initialNumCols = trackNumCols();
        expect(initialAllCols).toEqual(["status", "score"]);
        expect(initialNumCols).toEqual(["score"]);
        expect(allColRuns).toBe(1);
        expect(numColRuns).toBe(1);

        // WeakMap cache returns identical entry reference for unchanged node.props
        const cachedBefore = getCachedNodePropKeys(localRows[1].props);
        expect(getCachedNodePropKeys(localRows[1].props)).toBe(cachedBefore);

        // Edit a single node's existing property value (same keys/types) -> zero downstream invalidation
        const editedSameSchema = localRows.map((n, idx) =>
          idx === 0 ? { ...n, props: { ...n.props, status: "Closed", score: 9999 } } : n,
        );
        setNodes(editedSameSchema);
        flush();
        expect(trackAllCols()).toBe(initialAllCols);
        expect(trackNumCols()).toBe(initialNumCols);
        expect(allColRuns).toBe(1);
        expect(numColRuns).toBe(1);
        expect(getCachedNodePropKeys(editedSameSchema[1].props)).toBe(cachedBefore);

        // Add a brand-new numeric property to one node -> both memos update accurately
        const editedNewCol = editedSameSchema.map((n, idx) =>
          idx === 0 ? { ...n, props: { ...n.props, budget: 42 } } : n,
        );
        setNodes(editedNewCol);
        flush();
        expect(trackAllCols()).toContain("budget");
        expect(trackNumCols()).toEqual(["score", "budget"]);
        expect(allColRuns).toBe(2);
        expect(numColRuns).toBe(2);
      } finally {
        dispose();
      }
    });
  });

  test("virtualRowWindow and virtualGroupedRowWindow match findIndex parity with O(1) WeakMap cache", () => {
    const rows: TrackrNode[] = Array.from({ length: 5000 }, (_, i) =>
      mkNode(i + 1, `Row ${i + 1}`, { props: { status: i % 5 === 0 ? "Todo" : "Done" } }),
    );

    // Flat table parity across scroll offsets and focused IDs
    const indexMap1 = getRowIndexById(rows);
    const indexMap2 = getRowIndexById(rows);
    expect(indexMap2).toBe(indexMap1); // Cached by array reference!
    expect(indexMap1.get(1)).toBe(0);
    expect(indexMap1.get(4999)).toBe(4998);

    const probes: Array<{ scrollTop: number; focusedId: number | null }> = [
      { scrollTop: 0, focusedId: null },
      { scrollTop: 0, focusedId: 4500 },
      { scrollTop: 80_000, focusedId: 2500 },
      { scrollTop: 150_000, focusedId: 12 },
      { scrollTop: 20_000, focusedId: 999_999 }, // missing ID
    ];

    for (const { scrollTop, focusedId } of probes) {
      const expectedFocusIdx = focusedId !== null ? rows.findIndex((r) => r.id === focusedId) : -1;
      const expected = virtualSliceWindow(rows, 800, scrollTop, expectedFocusIdx, VIRTUAL_TABLE_MIN_ROWS + 1);
      const actual = virtualRowWindow(rows, 800, scrollTop, focusedId);
      const actualWithIdx = virtualRowWindow(rows, 800, scrollTop, focusedId, expectedFocusIdx);

      expect(actual).toEqual(expected);
      expect(actualWithIdx).toEqual(expected);
      if (focusedId !== null && expectedFocusIdx >= 0) {
        expect(actual.items.some((r) => r.id === focusedId)).toBe(true);
      }
    }

    // Grouped table parity & O(1) cache reuse
    const groups: [string, TrackrNode[]][] = [
      ["Todo", rows.filter((_, i) => i % 5 === 0)],
      ["Done", rows.filter((_, i) => i % 5 !== 0)],
    ];
    const flatGrouped = flattenGroupedTableItems(groups, {});
    const grpMap1 = getGroupedRowIndexById(flatGrouped);
    const grpMap2 = getGroupedRowIndexById(flatGrouped);
    expect(grpMap2).toBe(grpMap1);

    for (const { scrollTop, focusedId } of probes) {
      const expectedFocusIdx =
        focusedId !== null
          ? flatGrouped.findIndex((it) => it.kind === "row" && it.node.id === focusedId)
          : -1;
      const expected = virtualSliceWindow(
        flatGrouped,
        800,
        scrollTop,
        expectedFocusIdx,
        VIRTUAL_TABLE_MIN_ROWS,
      );
      const actual = virtualGroupedRowWindow(flatGrouped, 800, scrollTop, focusedId);
      expect(actual).toEqual(expected);
      if (focusedId !== null && expectedFocusIdx >= 0) {
        expect(actual.items.some((it) => it.kind === "row" && it.node.id === focusedId)).toBe(true);
      }
    }

    // Integration with createTableVirtualization's reactive memos
    createRoot((dispose) => {
      const [activeView] = createSignal<SavedBaseView>({
        id: "v1",
        name: "Table",
        type: "table",
        filters: [],
        sortField: "title",
        sortDir: "asc",
        groupBy: "status",
      });
      const [displayedNodes] = createSignal<TrackrNode[]>(rows);
      const [focusedNodeId, setFocusedNodeId] = createSignal<number | null>(4800);
      const [activeRowGroups] = createSignal<[string, TrackrNode[]][] | null>(groups);
      const [collapsedGroups] = createSignal<Record<string, boolean>>({});

      const virt = createTableVirtualization({
        activeView,
        displayedNodes,
        focusedNodeId,
        activeRowGroups,
        collapsedGroups,
      });

      const flatWin = virt.virtualTableWindow();
      expect(flatWin.items.some((n) => n.id === 4800)).toBe(true);

      const grpWin = virt.virtualGroupedTableWindow();
      expect(grpWin.items.some((it) => it.kind === "row" && it.node.id === 4800)).toBe(true);

      setFocusedNodeId(25);
      flush();
      expect(virt.virtualGroupedTableWindow().items.some((it) => it.kind === "row" && it.node.id === 25)).toBe(true);

      dispose();
    });
  });

  test("jitteredBackoffMs, nextReconnectDelayMs, and nextCollabReconnectDelayMs enforce bounded deterministic jitter", () => {
    // Exact ±20% bounds with injected RNG
    expect(jitteredBackoffMs(3000, () => 0)).toBe(2400);
    expect(jitteredBackoffMs(3000, () => 0.5)).toBe(3000);
    expect(jitteredBackoffMs(3000, () => 1)).toBe(3600);

    // Out-of-range RNG and invalid baseMs clamping
    expect(jitteredBackoffMs(10_000, () => -5)).toBe(8000);
    expect(jitteredBackoffMs(10_000, () => 9)).toBe(12_000);
    expect(jitteredBackoffMs(0, () => 0.5)).toBe(0);
    expect(jitteredBackoffMs(-100, () => 0.5)).toBe(0);
    expect(jitteredBackoffMs(Number.NaN, () => 0.5)).toBe(0);

    // Default Math.random stays strictly within [0.8 * base, 1.2 * base]
    for (let i = 0; i < 100; i++) {
      const sample = jitteredBackoffMs(5000);
      expect(sample).toBeGreaterThanOrEqual(4000);
      expect(sample).toBeLessThanOrEqual(6000);
    }

    // RECONNECT_BACKOFF_MS: exact base without RNG, bounded ±20% with RNG
    for (let attempt = 0; attempt < RECONNECT_BACKOFF_MS.length; attempt++) {
      const base = RECONNECT_BACKOFF_MS[attempt];
      expect(nextReconnectDelayMs(attempt)).toBe(base);
      expect(nextReconnectDelayMs(attempt, () => 0)).toBe(Math.round(base * 0.8));
      expect(nextReconnectDelayMs(attempt, () => 0.5)).toBe(base);
      expect(nextReconnectDelayMs(attempt, () => 1)).toBe(Math.round(base * 1.2));
    }

    // Collab WebSocket backoff: min(15_000, 1500 * 1.6^attempt) with ±20% jitter
    expect(nextCollabReconnectDelayMs(0, () => 0)).toBe(1200);
    expect(nextCollabReconnectDelayMs(0, () => 0.5)).toBe(1500);
    expect(nextCollabReconnectDelayMs(0, () => 1)).toBe(1800);
    expect(nextCollabReconnectDelayMs(1, () => 0.5)).toBe(2400);
    expect(nextCollabReconnectDelayMs(10, () => 0)).toBe(12_000);
    expect(nextCollabReconnectDelayMs(10, () => 0.5)).toBe(15_000);
    expect(nextCollabReconnectDelayMs(10, () => 1)).toBe(18_000);
  });

  test("vaultConnection calls dispose() on RelayLocalClient to clean up BroadcastChannel, storage listener, and object URLs", async () => {
    let bcClosedCount = 0;
    const storageListeners = new Set<EventListenerOrEventListenerObject>();

    class FakeBroadcastChannel {
      name: string;
      closed = false;
      constructor(name: string) {
        this.name = name;
      }
      addEventListener() {}
      removeEventListener() {}
      postMessage() {}
      close() {
        if (!this.closed) {
          this.closed = true;
          bcClosedCount += 1;
        }
      }
    }

    const fakeWindow = {
      location: { origin: "http://127.0.0.1:7331", hash: "" },
      addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        if (type === "storage") storageListeners.add(fn);
      },
      removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        if (type === "storage") storageListeners.delete(fn);
      },
      dispatchEvent() {
        return true;
      },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };

    const origBCDesc = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
    const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "BroadcastChannel", {
      configurable: true,
      writable: true,
      value: FakeBroadcastChannel,
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: fakeWindow,
    });

    try {
      // 1. Direct disposeClientIfNeeded test on RelayLocalClient
      const relayClient = new RelayLocalClient("relay://dispose-test-vault");
      expect(storageListeners.size).toBe(1);
      let revokeCalls = 0;
      const origRevoke = relayClient.revokeObjectUrls.bind(relayClient);
      relayClient.revokeObjectUrls = () => {
        revokeCalls += 1;
        origRevoke();
      };

      disposeClientIfNeeded(relayClient);
      expect(bcClosedCount).toBe(1);
      expect(storageListeners.size).toBe(0);
      expect(revokeCalls).toBe(1);

      // 2. Fallback to revokeObjectUrls() when a client has no dispose()
      let legacyRevoked = 0;
      disposeClientIfNeeded({
        revokeObjectUrls() {
          legacyRevoked += 1;
        },
      } as unknown as TrackrClient);
      expect(legacyRevoked).toBe(1);

      // 3. Switching vaults via createVaultConnectionActions.connectTo() calls dispose() on previous RelayLocalClient
      const prevRelay = new RelayLocalClient("relay://switch-away-vault");
      expect(storageListeners.size).toBe(1);
      let disposeCalledOnPrev = 0;
      const origDispose = prevRelay.dispose.bind(prevRelay);
      prevRelay.dispose = () => {
        disposeCalledOnPrev += 1;
        origDispose();
      };

      let cachedClient: TrackrClient = prevRelay;
      const [vaults, setVaults] = createSignal([]);
      const [activeUrl, setActiveUrl] = createSignal("relay://switch-away-vault");
      const [connected, setConnected] = createSignal(false);
      const [workspace, setWorkspace] = createSignal<Workspace | null>(null);
      const [serverWorkspaces, setServerWorkspaces] = createSignal<Workspace[]>([]);
      const [allBlocks, setAllBlocks] = createSignal<PageBlock[]>([]);
      const [nodes, setRawNodes] = createSignal<TrackrNode[]>([]);
      const [, setModels] = createSignal([]);
      const [, setFormsByModelId] = createSignal<Record<number, ModelForm>>({});
      const [, setTabs] = createSignal([]);
      const [, setActiveTabId] = createSignal("");
      const [, setConnecting] = createSignal(false);
      const [, setGlobalError] = createSignal("");
      const [, setServerVersion] = createSignal("");
      const [, setBlocksLoaded] = createSignal(false);
      const [, setPinnedIdsRaw] = createSignal<number[]>([]);
      const [, setDefaultPageTemplateIdRaw] = createSignal("");
      const [, setTemplatesNodeIdRaw] = createSignal<number | null>(null);
      const [, setSidebarOrderRaw] = createSignal<number[]>([]);
      const [, setVimMode] = createSignal(false);
      const [, setSplitTabId] = createSignal<string | null>(null);
      const [, setSplitRatio] = createSignal(0.5);
      const [, setActivePane] = createSignal<"primary" | "split">("primary");
      const [, setVaultOpen] = createSignal(false);
      const [, setAppSettingsOpen] = createSignal(false);

      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        throw new Error("offline-in-test");
      }) as unknown as typeof fetch;

      try {
        const actions = createVaultConnectionActions({
          vaults,
          setVaults: setVaults as never,
          setVaultOpen,
          setAppSettingsOpen,
          showToast: () => {},
          activeUrl,
          setActiveUrl,
          connected,
          setConnected,
          workspace,
          setWorkspace,
          serverWorkspaces,
          setServerWorkspaces,
          allBlocks,
          setAllBlocks,
          setModels: setModels as never,
          setFormsByModelId,
          setTabs: setTabs as never,
          setActiveTabId,
          client: () => cachedClient,
          setRawNodes,
          setConnecting,
          setGlobalError,
          setServerVersion,
          setBlocksLoaded,
          setPinnedIdsRaw,
          loadRecent: () => {},
          setDefaultPageTemplateIdRaw,
          setTemplatesNodeIdRaw,
          setSidebarOrderRaw,
          setVimMode,
          persistWorkspaceSettings: () => {},
          drainEventCursor: async () => 0,
          nodes,
          recentIds: () => [],
          pinnedIds: () => [],
          pruneNodeIdsFromHistory: () => {},
          setSplitTabId,
          setSplitRatio,
          setActivePane,
          openNode: () => {},
          getCachedClient: () => cachedClient,
          setCachedClient: (c) => {
            cachedClient = c;
          },
          setEventCursorReady: () => {},
          setLastSyncedEventSeq: () => {},
          setSuppressHashPush: () => {},
        });

        await actions.connectTo("http://127.0.0.1:19999");

        expect(disposeCalledOnPrev).toBe(1);
        expect(bcClosedCount).toBe(2);
        expect(storageListeners.size).toBe(0);
        expect(cachedClient).not.toBe(prevRelay);
      } finally {
        globalThis.fetch = origFetch;
      }
    } finally {
      if (origBCDesc) {
        Object.defineProperty(globalThis, "BroadcastChannel", origBCDesc);
      } else {
        delete (globalThis as Record<string, unknown>).BroadcastChannel;
      }
      if (origWindowDesc) {
        Object.defineProperty(globalThis, "window", origWindowDesc);
      } else {
        delete (globalThis as Record<string, unknown>).window;
      }
    }
  });
});
