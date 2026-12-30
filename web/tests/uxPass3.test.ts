import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createRoot, createSignal, flush } from "solid-js";
import type { SavedBaseView, TrackrNode } from "../src/api";
import {
  computeConflictHunks,
  computeNodeFieldDiffs,
  defaultHunkChoice,
  resolveConflictFields,
  resolveConflictHunks,
  type HunkChoice,
} from "../src/conflicts";
import {
  getQuickDatePresets,
  parseNaturalDateInput,
} from "../src/collection/naturalDate";
import {
  computePostDeleteBoardFocus,
  computeRangeSelectionIds,
  createTriageKeyHandler,
} from "../src/collection/triageKeys";
import type { CollectionCtx } from "../src/collection/context";

function makeNode(
  id: number,
  title: string,
  overrides: Partial<TrackrNode> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-30T00:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function makeKeyEvent(
  key: string,
  init: Partial<{
    code: string;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    target: unknown;
  }> = {},
): KeyboardEvent & { defaultPrevented: boolean } {
  let prevented = false;
  return {
    key,
    code: init.code ?? "",
    altKey: Boolean(init.altKey),
    ctrlKey: Boolean(init.ctrlKey),
    metaKey: Boolean(init.metaKey),
    shiftKey: Boolean(init.shiftKey),
    target: init.target ?? null,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {},
    stopImmediatePropagation() {},
  } as unknown as KeyboardEvent & { defaultPrevented: boolean };
}

describe("Pass 3: Conflict hunk splitting & clean per-hunk merge resolution", () => {
  test("splits 2-way diff into same and conflict hunks and resolves cleanly without git markers", () => {
    const serverBody = "# Plan\nShip v1\nKeep me\nServer footer";
    const localBody = "# Plan\nShip v2\nKeep me\nLocal footer";

    const hunks = computeConflictHunks(serverBody, localBody);
    const conflicts = hunks.filter((h) => h.kind === "conflict");
    expect(conflicts).toHaveLength(2);
    expect(conflicts[0].originalLines).toEqual(["Ship v1"]);
    expect(conflicts[0].copyLines).toEqual(["Ship v2"]);
    expect(conflicts[1].originalLines).toEqual(["Server footer"]);
    expect(conflicts[1].copyLines).toEqual(["Local footer"]);

    // Default merge keeps both sides cleanly with ZERO <<<<<<< markers
    const defaultMerged = resolveConflictHunks(hunks, {});
    expect(defaultMerged).toBe("# Plan\nShip v1\nShip v2\nKeep me\nServer footer\nLocal footer");
    expect(defaultMerged).not.toContain("<<<<<<<");
    expect(defaultMerged).not.toContain("=======");
    expect(defaultMerged).not.toContain(">>>>>>>");

    // Per-hunk choices: take Local on hunk 1, Server on hunk 2
    const perHunk = resolveConflictHunks(hunks, {
      [conflicts[0].id]: "copy",
      [conflicts[1].id]: "original",
    });
    expect(perHunk).toBe("# Plan\nShip v2\nKeep me\nServer footer");
    expect(perHunk).not.toContain("<<<<<<<");

    // Explicit fallback inserts markers only when requested
    const withMarkers = resolveConflictHunks(
      hunks,
      { [conflicts[0].id]: "markers", [conflicts[1].id]: "copy" },
      { originalLabel: "Server", copyLabel: "Laptop" },
    );
    expect(withMarkers).toContain("<<<<<<< Server");
    expect(withMarkers).toContain(">>>>>>> Laptop");
    expect(withMarkers).toContain("Local footer");
  });

  test("3-way computeConflictHunks auto-resolves non-overlapping edits and flags only overlapping hunks", () => {
    const base = "Line 1\nLine 2\nLine 3\nLine 4\nLine 5";
    const server = "Line 1 server\nLine 2\nLine 3 server\nLine 4\nLine 5";
    const local = "Line 1\nLine 2\nLine 3 local\nLine 4\nLine 5 local";

    const hunks = computeConflictHunks(server, local, base);
    const conflicts = hunks.filter((h) => h.kind === "conflict");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].originalLines).toEqual(["Line 3 server"]);
    expect(conflicts[0].copyLines).toEqual(["Line 3 local"]);

    const choices: Record<number, HunkChoice> = { [conflicts[0].id]: "copy" };
    const resolved = resolveConflictHunks(hunks, choices);
    expect(resolved).toBe("Line 1 server\nLine 2\nLine 3 local\nLine 4\nLine 5 local");
    expect(resolved).not.toContain("<<<<<<<");
  });

  test("defaultHunkChoice prefers non-destructive choice for pure additions and pure deletions", () => {
    const hunks = computeConflictHunks("A\nB", "A\nB\nC");
    const conflict = hunks.find((h) => h.kind === "conflict")!;
    expect(defaultHunkChoice(conflict)).toBe("copy");
    expect(resolveConflictHunks(hunks, {})).toBe("A\nB\nC");
  });

  test("resolveConflictFields applies per-field original vs copy selections", () => {
    const server = makeNode(10, "Roadmap", {
      props: { status: "In Progress", priority: "High", _icon: "📄" },
    });
    const local = makeNode(10, "Roadmap Q1", {
      props: { status: "Done", priority: "Low", _icon: "🚀" },
    });

    const diffs = computeNodeFieldDiffs(server, local);
    const resolved = resolveConflictFields(server, local, diffs, {
      title: "copy",
      status: "copy",
      priority: "original",
      _icon: "original",
    });
    expect(resolved.title).toBe("Roadmap Q1");
    expect(resolved.propsPatch).toEqual({ status: "Done" });
  });
});

describe("Pass 3: Natural-language & preset Date Picker parsing", () => {
  // Wednesday, 2026-12-30 (local time)
  const wed = new Date(2026, 11, 30, 12, 0, 0);

  test("parses natural-language keywords, offsets, weekdays, eow/eom, and ISO dates", () => {
    expect(parseNaturalDateInput("today", wed)).toBe("2026-12-30");
    expect(parseNaturalDateInput("tomorrow", wed)).toBe("2026-12-31");
    expect(parseNaturalDateInput("yesterday", wed)).toBe("2026-12-29");
    expect(parseNaturalDateInput("+3d", wed)).toBe("2027-01-02");
    expect(parseNaturalDateInput("+2w", wed)).toBe("2027-01-13");
    expect(parseNaturalDateInput("-1d", wed)).toBe("2026-12-29");
    expect(parseNaturalDateInput("in 5 days", wed)).toBe("2027-01-04");
    expect(parseNaturalDateInput("next mon", wed)).toBe("2027-01-04");
    expect(parseNaturalDateInput("eow", wed)).toBe("2027-01-01");
    expect(parseNaturalDateInput("eom", wed)).toBe("2026-12-31");
    expect(parseNaturalDateInput("2027-02-14", wed)).toBe("2027-02-14");
    expect(parseNaturalDateInput("@+1w", wed)).toBe("2027-01-06");
  });

  test("rejects invalid dates and unrecognized strings", () => {
    expect(parseNaturalDateInput("", wed)).toBeNull();
    expect(parseNaturalDateInput("2026-02-30", wed)).toBeNull();
    expect(parseNaturalDateInput("not a date", wed)).toBeNull();
  });

  test("getQuickDatePresets returns Today, Tomorrow, Next Mon, +1w", () => {
    const presets = getQuickDatePresets(wed);
    expect(presets.map((p) => p.label)).toEqual(["Today", "Tomorrow", "Next Mon", "+1w"]);
    expect(presets.map((p) => p.iso)).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-04",
      "2027-01-06",
    ]);
  });
});

describe("Pass 3: Collection triageKeys (Board Alt+h/l, post-delete focus, Shift+J/K, Mod+A, Backspace)", () => {
  const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const origHtmlElDesc = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
  beforeEach(() => {
    if (!(globalThis as { document?: unknown }).document) {
      Object.defineProperty(globalThis, "document", {
        value: { querySelector: () => null, activeElement: null },
        configurable: true,
        writable: true,
      });
    }
    if (!(globalThis as { HTMLElement?: unknown }).HTMLElement) {
      Object.defineProperty(globalThis, "HTMLElement", {
        value: class MockHTMLElement {},
        configurable: true,
        writable: true,
      });
    }
  });
  afterEach(() => {
    if (origDocDesc) Object.defineProperty(globalThis, "document", origDocDesc);
    else delete (globalThis as { document?: unknown }).document;
    if (origHtmlElDesc) Object.defineProperty(globalThis, "HTMLElement", origHtmlElDesc);
    else delete (globalThis as { HTMLElement?: unknown }).HTMLElement;
  });
  function createMockTriageCtx(opts: {
    viewType: "table" | "board" | "list" | "cards";
    nodes: TrackrNode[];
    columns?: Array<[string, TrackrNode[]]>;
    initialFocusId?: number | null;
    initialColIdx?: number;
    hasPageKeys?: boolean;
  }) {
    const [focusedNodeId, setFocusedNodeId] = createSignal<number | null>(opts.initialFocusId ?? null);
    const [focusedColIdx, setFocusedColIdx] = createSignal<number>(opts.initialColIdx ?? 0);
    const [selectedIds, setSelectedIds] = createSignal<number[]>([]);
    const propChanges: Array<{ id: number; key: string; val: unknown }> = [];
    const deletedNodes: TrackrNode[] = [];
    const bulkDeleted: TrackrNode[][] = [];
    let parentOpened = 0;

    const view: SavedBaseView = {
      id: "v1",
      name: "Main",
      type: opts.viewType,
      colOrder: ["status", "priority"],
      filters: [],
      sortField: "title",
      sortDir: "asc",
    };

    const boardCols = opts.columns ?? [
      ["Todo", opts.nodes.filter((n) => n.props.status === "Todo")],
      ["Doing", opts.nodes.filter((n) => n.props.status === "Doing")],
      ["Done", opts.nodes.filter((n) => n.props.status === "Done")],
    ];

    const deps = {
      props: {
        nodes: opts.nodes,
        onOpenNode: () => {},
        onChangeViews: () => {},
        onQuickPropChange: (node: TrackrNode, key: string, val: unknown) => {
          propChanges.push({ id: node.id, key, val });
        },
        onDeleteNode: (node: TrackrNode) => {
          deletedNodes.push(node);
        },
        onBulkDeleteNodes: (nodes: TrackrNode[]) => {
          bulkDeleted.push(nodes);
        },
        pageKeys: opts.hasPageKeys
          ? () => ({
              openParent: () => {
                parentOpened += 1;
              },
            })
          : undefined,
      },
      refs: {},
      openMenu: () => null,
      setOpenMenu: () => {},
      extraShown: () => 0,
      setExtraShown: () => {},
      editingCell: () => null,
      setEditingCell: () => {},
      renamingNode: () => null,
      setRenamingNode: () => {},
      colMenu: () => null,
      setColMenu: () => {},
      addPropMenu: () => null,
      setAddPropMenu: () => {},
      optionPicker: () => null,
      setOptionPicker: () => {},
      boardOptMenu: () => null,
      setBoardOptMenu: () => {},
      quickAddCol: () => null,
      setQuickAddCol: () => {},
      searchOpen: () => false,
      setSearchOpen: () => {},
      searchQuery: () => "",
      setSearchQuery: () => {},
      selectedIds,
      setSelectedIds,
      tableRangeSel: () => null,
      setTableRangeSel: () => {},
      rowMenu: () => null,
      setRowMenu: () => {},
      tplMenuOpen: () => false,
      setTplMenuOpen: () => {},
      focusedNodeId,
      setFocusedNodeId,
      focusedColIdx,
      setFocusedColIdx,
      isSharedModelField: () => false,
      poolNodes: () => opts.nodes,
      effectiveModelForm: () => undefined,
      fieldByCol: () => undefined,
      viewsList: () => [view],
      activeView: () => view,
      allColumns: () => ["status", "priority"],
      visibleColumns: () => ["status", "priority"],
      listPreviewCols: () => ["status", "priority"],
      visibleNodes: () => opts.nodes,
      totalRowCount: () => opts.nodes.length,
      activePageLimit: () => 100,
      supportsPageLimit: () => false,
      remainingCount: () => 0,
      board: () => ({
        groupKey: "status",
        choices: ["Todo", "Doing", "Done"],
        isRelation: false,
        groupRawValues: new Map(),
        isEditableProp: true,
        columns: boardCols,
      }),
      navRows: () => opts.nodes,
      openColEditPopover: () => {},
      openAddPropFromKeyboard: () => {},
      expandMoreAndFocusNext: () => {},
      focusLoadMoreBar: () => false,
      refocusCollection: () => {},
      setLeaveTick: () => {},
      focusItemId: (id: number | null, colIdx?: number) => {
        setFocusedNodeId(id);
        if (colIdx !== undefined) setFocusedColIdx(colIdx);
      },
      measureCardsPerRow: () => 3,
      activateFocusedCell: () => {},
      resolveCopyTargets: () => [],
      pasteIntoActiveView: async () => {},
      toggleSelectRow: (id: number) => {
        setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      },
      moveVisibleColumnOrder: () => false,
      toggleMenu: () => {},
      triggerToolbarAddNew: () => {},
      triggerQuickAddFocus: () => {},
    } as unknown as CollectionCtx;

    const { handleTriageKeyDown } = createTriageKeyHandler(deps);
    return {
      handleTriageKeyDown,
      focusedNodeId,
      focusedColIdx,
      selectedIds,
      propChanges,
      deletedNodes,
      bulkDeleted,
      getParentOpened: () => parentOpened,
    };
  }

  test("computePostDeleteBoardFocus retains neighbor card in column or adjacent column", () => {
    const c1 = makeNode(1, "A");
    const c2 = makeNode(2, "B");
    const c3 = makeNode(3, "C");
    const c4 = makeNode(4, "D");
    const cols: Array<[string, TrackrNode[]]> = [
      ["Todo", [c1, c2]],
      ["Doing", [c3]],
      ["Done", [c4]],
    ];

    // Deleting first card moves focus to next card in same column
    expect(computePostDeleteBoardFocus(cols, 0, 0, new Set([1]))).toBe(2);
    // Deleting last card in column moves focus to previous card in same column
    expect(computePostDeleteBoardFocus(cols, 0, 1, new Set([2]))).toBe(1);
    // Deleting sole card in middle column moves focus to adjacent column
    expect(computePostDeleteBoardFocus(cols, 1, 0, new Set([3]))).toBe(4);
    // Deleting all cards returns null
    expect(computePostDeleteBoardFocus(cols, 0, 0, new Set([1, 2, 3, 4]))).toBeNull();
  });

  test("computeRangeSelectionIds builds inclusive ranges cleanly", () => {
    expect(computeRangeSelectionIds([10, 20, 30, 40], 20, 40)).toEqual([20, 30, 40]);
    expect(computeRangeSelectionIds([10, 20, 30, 40], 30, 10)).toEqual([10, 20, 30]);
  });

  test("Board Alt+h and Alt+l move focused card across columns (including macOS KeyH/KeyL)", () => {
    createRoot((dispose) => {
      const n1 = makeNode(1, "Card 1", { props: { status: "Doing" } });
      const ctx = createMockTriageCtx({
        viewType: "board",
        nodes: [n1],
        initialFocusId: 1,
      });

      // Alt+l moves Doing -> Done
      ctx.handleTriageKeyDown(makeKeyEvent("¬", { altKey: true, code: "KeyL" }));
      expect(ctx.propChanges).toEqual([{ id: 1, key: "status", val: "Done" }]);

      // Alt+h moves Doing -> Todo
      ctx.handleTriageKeyDown(makeKeyEvent("h", { altKey: true, code: "KeyH" }));
      expect(ctx.propChanges[1]).toEqual({ id: 1, key: "status", val: "Todo" });
      dispose();
    });
  });

  test("Board Delete retains keyboard focus on surviving neighbor card", () => {
    createRoot((dispose) => {
      const n1 = makeNode(1, "Card 1", { props: { status: "Todo" } });
      const n2 = makeNode(2, "Card 2", { props: { status: "Todo" } });
      const ctx = createMockTriageCtx({
        viewType: "board",
        nodes: [n1, n2],
        initialFocusId: 1,
      });

      ctx.handleTriageKeyDown(makeKeyEvent("Delete"));
      flush();
      expect(ctx.deletedNodes.map((n) => n.id)).toEqual([1]);
      expect(ctx.focusedNodeId()).toBe(2);
      dispose();
    });
  });

  test("Shift+J / Shift+K extends and shrinks range selection, and Mod+A selects all", () => {
    createRoot((dispose) => {
      const nodes = [
        makeNode(1, "Row 1"),
        makeNode(2, "Row 2"),
        makeNode(3, "Row 3"),
        makeNode(4, "Row 4"),
      ];
      const ctx = createMockTriageCtx({
        viewType: "table",
        nodes,
        initialFocusId: 1,
      });

      // Shift+J selects 1 -> 2
      ctx.handleTriageKeyDown(makeKeyEvent("J", { shiftKey: true }));
      flush();
      expect(ctx.focusedNodeId()).toBe(2);
      expect(ctx.selectedIds()).toEqual([1, 2]);

      // Shift+ArrowDown extends to 1 -> 3
      ctx.handleTriageKeyDown(makeKeyEvent("ArrowDown", { shiftKey: true }));
      flush();
      expect(ctx.focusedNodeId()).toBe(3);
      expect(ctx.selectedIds()).toEqual([1, 2, 3]);

      // Shift+K shrinks back to 1 -> 2
      ctx.handleTriageKeyDown(makeKeyEvent("K", { shiftKey: true }));
      flush();
      expect(ctx.focusedNodeId()).toBe(2);
      expect(ctx.selectedIds()).toEqual([1, 2]);

      // Mod+A selects all visible rows
      ctx.handleTriageKeyDown(makeKeyEvent("a", { ctrlKey: true }));
      flush();
      expect(ctx.selectedIds()).toEqual([1, 2, 3, 4]);
      dispose();
    });
  });

  test("Table Backspace clears focused property cell instead of leaving page; row Backspace & Alt+ArrowUp open parent", () => {
    createRoot((dispose) => {
      const n1 = makeNode(1, "Task 1", { props: { status: "Todo", priority: "High" } });
      const ctx = createMockTriageCtx({
        viewType: "table",
        nodes: [n1],
        initialFocusId: 1,
        initialColIdx: 1, // focused on "status" cell
        hasPageKeys: true,
      });

      // Backspace on property cell clears cell, does NOT navigate to parent
      ctx.handleTriageKeyDown(makeKeyEvent("Backspace"));
      expect(ctx.getParentOpened()).toBe(0);
      expect(ctx.propChanges).toEqual([{ id: 1, key: "status", val: "" }]);

      // Alt+ArrowUp explicitly opens parent even when a cell is focused
      ctx.handleTriageKeyDown(makeKeyEvent("ArrowUp", { altKey: true }));
      expect(ctx.getParentOpened()).toBe(1);

      // Backspace when focused on row title (colIdx === 0) navigates to parent
      const rowCtx = createMockTriageCtx({
        viewType: "table",
        nodes: [n1],
        initialFocusId: 1,
        initialColIdx: 0,
        hasPageKeys: true,
      });
      rowCtx.handleTriageKeyDown(makeKeyEvent("Backspace"));
      expect(rowCtx.getParentOpened()).toBe(1);
      dispose();
    });
  });
});
