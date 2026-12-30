import { beforeEach, describe, expect, test } from "bun:test";
import { createSignal, flush } from "solid-js";
import type { Attachment, TrackrClient, TrackrNode, Workspace } from "../src/api";
import { createAppKeyHandler, type AppKeyDeps } from "../src/app/keyboard";
import { createNavigationActions } from "../src/app/navigation";
import {
  consumeFreshNamedPage,
  isSameLogicalNode,
  markFreshNamedPage,
  registerOptimisticCreate,
  resetOptimisticNodesForTests,
  resolveNodeId,
  waitForRealNodeId,
} from "../src/app/optimisticNodes";
import {
  clearPageViewStateForTab,
  getCachedAttachments,
  invalidateAttachmentCache,
  loadPageViewState,
  reconcileViewStateNodeId,
  resetViewStateMemoryForTests,
  savePageViewState,
  setCachedAttachments,
} from "../src/app/viewStateMemory";
import { rankSidebarFilterHits } from "../src/paletteHelpers";

function makeNode(id: number, title: string, extra: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-22T00:00:00Z",
    models: [],
    props: {},
    ...extra,
  };
}

describe("optimisticNodes", () => {
  beforeEach(() => {
    resetOptimisticNodesForTests();
  });

  test("resolves tempId to realId and preserves logical identity & fresh focus flag", async () => {
    let finish!: (id: number | null) => void;
    const p = new Promise<number | null>((r) => {
      finish = r;
    });
    markFreshNamedPage(-10);
    registerOptimisticCreate(-10, p);

    expect(resolveNodeId(-10)).toBe(-10);
    expect(isSameLogicalNode(-10, 42)).toBe(false);

    const waiting = waitForRealNodeId(-10);
    finish(42);
    expect(await waiting).toBe(42);

    expect(resolveNodeId(-10)).toBe(42);
    expect(isSameLogicalNode(-10, 42)).toBe(true);
    expect(isSameLogicalNode(42, -10)).toBe(true);
    expect(consumeFreshNamedPage(42)).toBe(true);
    expect(consumeFreshNamedPage(42)).toBe(false);
  });

  test("waitForRealNodeId returns null when creation fails", async () => {
    registerOptimisticCreate(-11, Promise.reject(new Error("boom")));
    expect(await waitForRealNodeId(-11)).toBeNull();
    expect(resolveNodeId(-11)).toBe(-11);
  });
});

describe("viewStateMemory", () => {
  beforeEach(() => {
    resetOptimisticNodesForTests();
    resetViewStateMemoryForTests();
  });

  test("stores, reconciles, and clears per-tab scroll & cursor state", () => {
    savePageViewState("tab-1", -5, { scrollTop: 320, cursorHead: 84 });
    savePageViewState("tab-2", 99, { scrollTop: 120, cursorHead: 10 });

    reconcileViewStateNodeId(-5, 500);
    expect(loadPageViewState("tab-1", 500)).toEqual({ scrollTop: 320, cursorHead: 84 });

    clearPageViewStateForTab("tab-1");
    expect(loadPageViewState("tab-1", 500)).toBeUndefined();
    expect(loadPageViewState("tab-2", 99)).toEqual({ scrollTop: 120, cursorHead: 10 });
  });

  test("caches and invalidates per-node attachments", () => {
    const att: Attachment = {
      id: 1,
      workspace_id: 1,
      node_id: 7,
      hash: "abc123",
      filename: "notes.pdf",
      mime_type: "application/pdf",
      size_bytes: 1024,
      url: "/blobs/1",
      created_at: "2026-12-22T00:00:00Z",
    };
    setCachedAttachments(7, [att]);
    expect(getCachedAttachments(7)).toEqual([att]);

    invalidateAttachmentCache(7);
    expect(getCachedAttachments(7)).toBeUndefined();

    setCachedAttachments(8, [att]);
    invalidateAttachmentCache();
    expect(getCachedAttachments(8)).toBeUndefined();
  });
});

describe("rankSidebarFilterHits", () => {
  test("fuzzy matches titles, ranks best hits first, and skips templates & trashed pages", () => {
    const nodes = [
      makeNode(1, "Quarterly Architecture Review"),
      makeNode(2, "Meeting Notes"),
      makeNode(3, "My Notes Template", { props: { _template: "1" } }),
      makeNode(4, "Meeting Notes (Trashed)", { props: { _trashed: "1" } }),
      makeNode(5, "Mountain Trip"),
    ];
    const hits = rankSidebarFilterHits(nodes, "mtn");
    // Word-boundary match "Meeting Notes" (M..t..N) ranks above "Mountain Trip",
    // and templates + trashed pages are excluded.
    expect(hits.map((n) => n.id)).toEqual([2, 5]);
  });
});

describe("unified keyboard shortcuts", () => {
  function makeDeps(overrides: Partial<AppKeyDeps> = {}) {
    const calls: string[] = [];
    const deps: AppKeyDeps = {
      intakeFormId: () => null,
      sidebarCollapsed: () => false,
      setSidebarCollapsed: () => calls.push("sidebar"),
      rightSidebarOpen: () => false,
      setRightSidebarOpen: (next) => calls.push(`rightSidebar:${next}`),
      zenMode: () => false,
      setZenMode: () => {},
      toggleZenMode: () => calls.push("zen"),
      theme: () => "dark",
      selectTheme: () => {},
      setVaultOpen: () => {},
      vaultOpen: () => false,
      setAppSettingsOpen: () => {},
      appSettingsOpen: () => false,
      setAppSettingsSection: () => {},
      allBlocks: () => [],
      nodes: () => [],
      nodesById: () => new Map(),
      trashOpen: () => false,
      setTrashOpen: () => {},
      activeTabId: () => "t1",
      splitTabId: () => null,
      activePane: () => "primary",
      newTabPickerOpen: () => false,
      setNewTabPickerOpen: () => {},
      splitPickerOpen: () => false,
      setSplitPickerOpen: () => {},
      activeTab: () => ({ id: "t1", containerId: 1, containerTab: "page", expandedBlockId: null, openNodeId: null }),
      focusedTab: () => ({ id: "t1", containerId: 1, containerTab: "page", expandedBlockId: null, openNodeId: null }),
      patchTabById: () => {},
      openBlankTab: () => calls.push("newTab"),
      closeSplitPane: () => calls.push("closeSplit"),
      closeTab: (id) => calls.push(`closeTab:${id}`),
      activatePrimaryTabByIndex: (i) => {
        calls.push(`tab:${i + 1}`);
        return true;
      },
      stepOpenTab: (delta) => calls.push(`stepTab:${delta}`),
      swapSplitPanes: () => {},
      toggleActivePaneFocus: () => {},
      toggleSplitView: () => calls.push("split"),
      openGraphView: () => {},
      closeGraphView: () => {},
      handleReopenClosedTab: () => calls.push("reopenTab"),
      setNewItemOpen: (v) => calls.push(`newItem:${String(v)}`),
      newItemOpen: () => false,
      setMoveNodeTarget: (n) => {
        const val = typeof n === "function" ? n(null) : n;
        calls.push(`move:${val?.id ?? "null"}`);
      },
      moveNodeTarget: () => null,
      moveParentTarget: () => null,
      setMoveParentTarget: () => {},
      openDailyNote: async () => {
        calls.push("daily");
      },
      nodeSettingsId: () => null,
      setNodeSettingsId: () => {},
      setSettingsSection: () => {},
      autoModal: () => null,
      setAutoModal: () => {},
      runAutoPrompt: () => null,
      setRunAutoPrompt: () => {},
      runReportModal: () => null,
      setRunReportModal: () => {},
      setPaletteMode: () => {},
      paletteMode: () => null,
      paletteOpen: () => false,
      setPaletteOpen: () => {},
      setGlobalSearchOpen: () => {},
      globalSearchOpen: () => false,
      navJumpBack: () => calls.push("back"),
      navJumpForward: () => calls.push("forward"),
      vimMode: () => false,
      setShortcutsOpen: () => {},
      shortcutsOpen: () => false,
      editBlockModal: () => null,
      setEditBlockModal: () => {},
      addBlockKind: () => null,
      setAddBlockKind: () => {},
      openAddBlock: () => {},
      newPageModal: () => null,
      setNewPageModal: () => {},
      createModal: () => null,
      setCreateModal: () => {},
      modelModal: () => null,
      setModelModal: () => {},
      peekState: () => null,
      setPeekState: () => {},
      blueprintModal: () => null,
      setBlueprintModal: () => {},
      pageMenu: () => null,
      setPageMenu: () => {},
      showToast: () => {},
      performUndo: async () => {},
      performRedo: async () => {},
      hasOpenModal: () => false,
      openNode: () => {},
      peekNode: () => null,
      handleDeletePageNode: async () => {},
      ...overrides,
    };
    return { handler: createAppKeyHandler(deps), calls };
  }

  function fireKey(
    handler: (e: KeyboardEvent) => void,
    init: Omit<Partial<KeyboardEvent>, "target"> & { target?: unknown },
  ) {
    let prevented = false;
    const ev = {
      key: "",
      code: "",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
      target: null as unknown,
      preventDefault() {
        prevented = true;
        ev.defaultPrevented = true;
      },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...init,
    };
    handler(ev as unknown as KeyboardEvent);
    return prevented;
  }

  test("Ctrl/Cmd+N, T, W, Shift+T, 1-9, Tab cycling, D, M, Shift+S, Shift+\\, 0, and Ctrl+Alt+Arrows work everywhere", () => {
    const p1 = makeNode(1, "Active");
    const { handler, calls } = makeDeps({
      nodes: () => [p1],
      nodesById: () => new Map([[1, p1]]),
    });
    expect(fireKey(handler, { key: "n", code: "KeyN", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "t", code: "KeyT", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "w", code: "KeyW", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "T", code: "KeyT", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(fireKey(handler, { key: "3", code: "Digit3", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "Tab", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "Tab", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(fireKey(handler, { key: "{", code: "BracketLeft", metaKey: true, shiftKey: true })).toBe(true);
    expect(fireKey(handler, { key: "}", code: "BracketRight", metaKey: true, shiftKey: true })).toBe(true);
    expect(fireKey(handler, { key: "d", code: "KeyD", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "m", code: "KeyM", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "S", code: "KeyS", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(fireKey(handler, { key: "|", code: "Backslash", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(fireKey(handler, { key: "\\", code: "Backslash", ctrlKey: true })).toBe(true);
    expect(fireKey(handler, { key: "ArrowLeft", ctrlKey: true, altKey: true })).toBe(true);
    expect(fireKey(handler, { key: "ArrowRight", ctrlKey: true, altKey: true })).toBe(true);
    expect(calls).toEqual([
      "newItem:true",
      "newTab",
      "closeTab:t1",
      "reopenTab",
      "tab:3",
      "stepTab:1",
      "stepTab:-1",
      "stepTab:-1",
      "stepTab:1",
      "daily",
      "move:1",
      "split",
      "rightSidebar:true",
      "sidebar",
      "back",
      "forward",
    ]);
  });

  test("preserves Ctrl+D and Ctrl+W inside CodeMirror when Vim mode is enabled, while Cmd/Alt still work", () => {
    const { handler, calls } = makeDeps({ vimMode: () => true });
    const fakeCmTarget = {
      closest: (sel: string) => (sel === ".cm-editor" ? {} : null),
    };
    const origHtmlElement = globalThis.HTMLElement;
    (globalThis as Record<string, unknown>).HTMLElement = Object;
    try {
      expect(fireKey(handler, { key: "w", code: "KeyW", ctrlKey: true, target: fakeCmTarget })).toBe(false);
      expect(fireKey(handler, { key: "d", code: "KeyD", ctrlKey: true, target: fakeCmTarget })).toBe(false);
      expect(fireKey(handler, { key: "w", code: "KeyW", metaKey: true, target: fakeCmTarget })).toBe(true);
      expect(fireKey(handler, { key: "d", code: "KeyD", metaKey: true, target: fakeCmTarget })).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).HTMLElement = origHtmlElement;
    }
    expect(calls).toEqual(["closeTab:t1", "daily"]);
  });

  test("Alt+N and Alt+D work even when typing inside an input (and Quick Capture shortcuts are gone)", () => {
    const { handler, calls } = makeDeps();
    const fakeInput = { tagName: "INPUT", isContentEditable: false, closest: () => null };
    expect(fireKey(handler, { key: "n", code: "KeyN", altKey: true, target: fakeInput })).toBe(true);
    expect(fireKey(handler, { key: "d", code: "KeyD", altKey: true, target: fakeInput })).toBe(true);
    expect(fireKey(handler, { key: "j", code: "KeyJ", ctrlKey: true, target: fakeInput })).toBe(false);
    expect(fireKey(handler, { key: "q", code: "KeyQ", altKey: true, target: fakeInput })).toBe(false);
    expect(calls).toEqual(["newItem:true", "daily"]);
  });

  test("lets Ctrl/Cmd+N pass through when typing a title in EmptyTabView search input", () => {
    const { handler, calls } = makeDeps();
    const filledEmptyInput = {
      classList: { contains: (c: string) => c === "empty-tab-search-input" },
      value: "New Spec",
    };
    const blankEmptyInput = {
      classList: { contains: (c: string) => c === "empty-tab-search-input" },
      value: "   ",
    };
    expect(fireKey(handler, { key: "n", code: "KeyN", ctrlKey: true, target: filledEmptyInput })).toBe(false);
    expect(calls).toEqual([]);
    expect(fireKey(handler, { key: "n", code: "KeyN", ctrlKey: true, target: blankEmptyInput })).toBe(true);
    expect(calls).toEqual(["newItem:true"]);
  });

  test("preserves Ctrl+W inside CodeMirror when Vim mode is enabled, while Alt+W still closes tab", () => {
    const { handler, calls } = makeDeps({ vimMode: () => true });
    const fakeCmTarget = {
      closest: (sel: string) => (sel === ".cm-editor" ? {} : null),
    };
    const origHtmlElement = globalThis.HTMLElement;
    (globalThis as Record<string, unknown>).HTMLElement = Object;
    try {
      expect(fireKey(handler, { key: "w", code: "KeyW", ctrlKey: true, target: fakeCmTarget })).toBe(false);
      expect(fireKey(handler, { key: "w", code: "KeyW", altKey: true, target: fakeCmTarget })).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).HTMLElement = origHtmlElement;
    }
    expect(calls).toEqual(["closeTab:t1"]);
  });
});

describe("navigation history & optimistic wikilinks", () => {
  beforeEach(() => {
    resetOptimisticNodesForTests();
  });

  test("tracks canGoBack and canGoForward cleanly across jumps", () => {
    const p1 = makeNode(1, "One");
    const p2 = makeNode(2, "Two");
    const p3 = makeNode(3, "Three");
    const [nodes, setNodes] = createSignal<TrackrNode[]>([p1, p2, p3]);
    let activeContainerId = 1;

    const nav = createNavigationActions({
      patchFocusedPaneTab: () => {},
      openInNewTab: () => {},
      openTargetInSplit: () => {},
      setPeekState: () => {},
      patchActiveTab: (patch) => {
        if (patch.containerId !== undefined) activeContainerId = patch.containerId;
      },
      recordRecent: () => {},
      splitTabId: () => null,
      activePane: () => "primary",
      workspace: () => ({ id: 1, name: "Personal" } as Workspace),
      nodes,
      client: () => ({} as TrackrClient),
      setNodes: (u) => setNodes((prev) => (typeof u === "function" ? u(prev) : u)),
      commitBlock: async () => {},
      peekState: () => null,
      peekNode: () => null,
      setPaletteOpen: () => {},
      activeTab: () => ({ id: "t1", containerId: activeContainerId, containerTab: "page", expandedBlockId: null, openNodeId: null }),
      setPendingHeadingTarget: () => {},
      currentPage: () => nodes().find((n) => n.id === activeContainerId) ?? null,
      showToast: () => {},
      setGlobalError: () => {},
      setPeekReturnFocusEl: () => {},
    });

    expect(nav.canGoBack()).toBe(false);
    expect(nav.canGoForward()).toBe(false);

    nav.openNode(p2);
    flush();
    expect(activeContainerId).toBe(2);
    expect(nav.canGoBack()).toBe(true);
    expect(nav.canGoForward()).toBe(false);

    nav.openNode(p3);
    flush();
    expect(activeContainerId).toBe(3);

    nav.navJumpBack();
    flush();
    expect(activeContainerId).toBe(2);
    expect(nav.canGoBack()).toBe(true);
    expect(nav.canGoForward()).toBe(true);

    nav.navJumpForward();
    flush();
    expect(activeContainerId).toBe(3);
    expect(nav.canGoForward()).toBe(false);
  });

  test("openWikilink creates missing page optimistically on frame 0 and reconciles ID", async () => {
    const p1 = makeNode(1, "Home");
    const [nodes, setNodes] = createSignal<TrackrNode[]>([p1]);
    let activeContainerId = 1;
    let nextTemp = -1;
    let resolveServer!: (n: TrackrNode) => void;
    const reconciled: Array<[number, number]> = [];

    const nav = createNavigationActions({
      patchFocusedPaneTab: () => {},
      openInNewTab: () => {},
      openTargetInSplit: () => {},
      setPeekState: () => {},
      patchActiveTab: (patch) => {
        if (patch.containerId !== undefined) activeContainerId = patch.containerId;
      },
      recordRecent: () => {},
      splitTabId: () => null,
      activePane: () => "primary",
      workspace: () => ({ id: 1, name: "Personal" } as Workspace),
      nodes,
      client: () =>
        ({
          createNode: () =>
            new Promise<TrackrNode>((r) => {
              resolveServer = r;
            }),
        }) as unknown as TrackrClient,
      setNodes: (u) => setNodes((prev) => (typeof u === "function" ? u(prev) : u)),
      commitBlock: async () => {},
      peekState: () => null,
      peekNode: () => null,
      setPaletteOpen: () => {},
      activeTab: () => ({ id: "t1", containerId: activeContainerId, containerTab: "page", expandedBlockId: null, openNodeId: null }),
      setPendingHeadingTarget: () => {},
      currentPage: () => nodes().find((n) => n.id === activeContainerId) ?? null,
      showToast: () => {},
      setGlobalError: () => {},
      setPeekReturnFocusEl: () => {},
      takeOptimisticId: () => nextTemp--,
      reconcileOptimisticNodeId: (oldId, newId) => {
        reconciled.push([oldId, newId]);
        if (activeContainerId === oldId) activeContainerId = newId;
      },
    });

    const pending = nav.openWikilink("Brand New Idea");
    flush();
    // Before the server responds, the optimistic page is already inserted and open!
    expect(activeContainerId).toBe(-1);
    expect(nodes().some((n) => n.id === -1 && n.title === "Brand New Idea")).toBe(true);

    // Simulate user typing into the optimistic page before the POST resolves.
    setNodes((prev) =>
      prev.map((n) => (n.id === -1 ? { ...n, body_md: "# Brand New Idea\n\nAlready typing!" } : n)),
    );
    flush();

    resolveServer(makeNode(88, "Brand New Idea", { parent_id: 1, body_md: "# Brand New Idea\n\n" }));
    await pending;
    flush();

    expect(reconciled).toEqual([[-1, 88]]);
    expect(activeContainerId).toBe(88);
    expect(nodes().find((n) => n.id === 88)?.body_md).toBe("# Brand New Idea\n\nAlready typing!");
    expect(consumeFreshNamedPage(88)).toBe(true);
  });
});
