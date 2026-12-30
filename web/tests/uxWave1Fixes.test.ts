import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  encodeFlatDcf,
  parseCollectionFields,
  parseFlatDcf,
  type FormField,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../src/api";
import { createCollectionFieldActions } from "../src/app/collectionFields";
import { createAppKeyHandler, type AppKeyDeps } from "../src/app/keyboard";
import type { HistoryEntry } from "../src/app/modalState";
import {
  defaultFilterOpForField,
  filterOperatorsForField,
  formatFilterValueDisplay,
  inferFilterFieldKind,
} from "../src/collection/filterOperators";

const SRC = join(import.meta.dir, "..", "src");

function readSrc(rel: string): string {
  return readFileSync(join(SRC, rel), "utf8");
}

function makeNode(id: number, title: string, props: Record<string, string | number | boolean> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: 10,
    kind: "page",
    title,
    body_md: "",
    view_mode: "text",
    updated_at: "2026-01-01T00:00:00Z",
    models: [],
    props,
  };
}

function makeField(name: string, widget: FormField["widget"], dcf_type = "string", relation_model?: string): FormField {
  return {
    name,
    widget,
    dcf_type,
    relation_model,
    format: "",
    doc: "",
    required: false,
    default: "",
    min: "",
    max: "",
    choices: widget === "select" ? ["Todo", "Done"] : [],
  };
}

describe("Wave 1 UX fixes", () => {
  test("[TD1] Escape runs in bubble phase and defers to guarded modals", () => {
    const appSrc = readSrc("App.tsx");
    expect(appSrc).toContain('window.addEventListener("keydown", onKeyDownCapture, true)');
    expect(appSrc).toContain('window.addEventListener("keydown", onKeyDownEscapeBubble, false)');

    let closedOffline = false;
    let closedAccounts = false;
    let closedAddBlock = false;
    const baseDeps = {
      resolvingOfflineConflict: () => ({ id: 1 }),
      setResolvingOfflineConflict: () => {
        closedOffline = true;
      },
      accountsModal: () => null,
      setAccountsModal: () => {
        closedAccounts = true;
      },
      addBlockKind: () => null,
      setAddBlockKind: () => {
        closedAddBlock = true;
      },
      intakeFormId: () => null,
      sidebarCollapsed: () => false,
      setSidebarCollapsed: () => {},
      zenMode: () => false,
      setZenMode: () => {},
      toggleZenMode: () => {},
      theme: () => "light",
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
      activeTab: () => null,
      focusedTab: () => null,
      patchTabById: () => {},
      openBlankTab: () => {},
      closeSplitPane: () => {},
      closeTab: () => {},
      activatePrimaryTabByIndex: () => false,
      stepOpenTab: () => {},
      swapSplitPanes: () => {},
      toggleActivePaneFocus: () => {},
      toggleSplitView: () => {},
      openGraphView: () => {},
      closeGraphView: () => {},
      handleReopenClosedTab: () => {},
      setNewItemOpen: () => {},
      newItemOpen: () => false,
      setMoveNodeTarget: () => {},
      moveNodeTarget: () => null,
      moveParentTarget: () => null,
      setMoveParentTarget: () => {},
      openDailyNote: async () => {},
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
      navJumpBack: () => {},
      navJumpForward: () => {},
      vimMode: () => false,
      setShortcutsOpen: () => {},
      shortcutsOpen: () => false,
      editBlockModal: () => null,
      setEditBlockModal: () => {},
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
      hasOpenModal: () => true,
      openNode: () => {},
      peekNode: () => null,
      handleDeletePageNode: async () => {},
    } as unknown as AppKeyDeps;

    const escEvent = {
      key: "Escape",
      code: "Escape",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
      target: null,
      preventDefault() {},
      stopPropagation() {},
    } as unknown as KeyboardEvent;

    const prevHTMLElement = globalThis.HTMLElement;
    if (typeof globalThis.HTMLElement === "undefined") {
      (globalThis as unknown as { HTMLElement: new () => object }).HTMLElement = class {};
    }
    try {
      createAppKeyHandler(baseDeps)(escEvent);
      expect(closedOffline).toBe(false);

      createAppKeyHandler({
        ...baseDeps,
        resolvingOfflineConflict: () => null,
        accountsModal: () => ({ origin: "https://example.com" }),
      })(escEvent);
      expect(closedAccounts).toBe(false);

      createAppKeyHandler({
        ...baseDeps,
        resolvingOfflineConflict: () => null,
        accountsModal: () => null,
        addBlockKind: () => "collection",
      })(escEvent);
      expect(closedAddBlock).toBe(false);
    } finally {
      globalThis.HTMLElement = prevHTMLElement;
    }

    for (const file of [
      "modals/ConflictDiffModal.tsx",
      "modals/ServerAccountsModal.tsx",
      "modals/AddBlockModal.tsx",
    ]) {
      const src = readSrc(file);
      expect(src).toContain("askConfirm");
      expect(src).toContain("requestClose");
      expect(src).toContain("backdropCloser(() => void requestClose())");
    }
    const vaultSrc = readSrc("modals/VaultSwitcherPopover.tsx");
    expect(vaultSrc).toContain("e.preventDefault();");
    expect(vaultSrc).toContain("e.stopPropagation();");
  });

  test("[TD2-1] ColumnMenuPopover has single Delete button; deleteExtraFieldOnBlock confirms with row count and supports batch undo/redo", async () => {
    const colMenuSrc = readSrc("collection/ColumnMenuPopover.tsx");
    expect(colMenuSrc.match(/onDeleteProperty\?\.\(/g)?.length).toBe(1);

    const ws: Workspace = { id: 1, slug: "main", name: "Main", created_at: "2026-01-01T00:00:00Z" };
    let blockState: PageBlock = {
      id: 99,
      workspace_id: 1,
      container_id: 10,
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "Tasks",
        scope: "local",
        fields_json: JSON.stringify([{ name: "priority", type: "select", options: ["High", "Low"] }]),
        extra_fields: "priority",
        views_json: JSON.stringify([
          {
            id: "default",
            name: "Table",
            type: "table",
            filters: [{ id: "f1", field: "priority", op: "is", value: "High" }],
            sortField: "priority",
            sortDir: "asc",
          },
        ]),
      }),
    };
    let nodeList: TrackrNode[] = [
      makeNode(1, "Task A", { priority: "High" }),
      makeNode(2, "Task B", { priority: "Low" }),
      makeNode(3, "Task C", {}),
    ];
    const updates: Array<{ id: number; props: Record<string, unknown> }> = [];
    const history: HistoryEntry[] = [];
    const toasts: Array<{ msg: string; canUndo?: boolean }> = [];
    const confirmCalls: Array<{ title: string; message: string; confirmLabel?: string }> = [];
    let confirmResponse = false;

    const actions = createCollectionFieldActions({
      allBlocks: () => [blockState],
      workspace: () => ws,
      nodes: () => nodeList,
      setNodes: (next) => {
        nodeList = typeof next === "function" ? next(nodeList) : next;
      },
      commitBlock: async (next) => {
        blockState = next;
      },
      client: () =>
        ({
          updateNode: async (_wsId: number, id: number, patch: { props?: Record<string, unknown> }) => {
            updates.push({ id, props: patch.props ?? {} });
            return nodeList.find((n) => n.id === id)!;
          },
        }) as unknown as TrackrClient,
      showToast: (msg, canUndo) => toasts.push({ msg, canUndo }),
      askConfirm: async (opts) => {
        confirmCalls.push(opts);
        return confirmResponse;
      },
      pushHistory: (entry) => history.push(entry),
    });

    // Cancel confirmation -> nothing deleted
    await actions.deleteExtraFieldOnBlock(blockState, "priority");
    expect(confirmCalls.length).toBe(1);
    expect(confirmCalls[0].message).toContain("2 rows");
    expect(nodeList[0].props.priority).toBe("High");
    expect(parseCollectionFields(parseFlatDcf(blockState.config_dcf)).length).toBe(1);
    expect(history.length).toBe(0);

    // Approve confirmation -> deletes field + clears 2 rows + records single batch undo + Undo toast
    confirmResponse = true;
    await actions.deleteExtraFieldOnBlock(blockState, "priority");
    expect(nodeList[0].props.priority).toBeUndefined();
    expect(nodeList[1].props.priority).toBeUndefined();
    expect(parseCollectionFields(parseFlatDcf(blockState.config_dcf)).length).toBe(0);
    expect(history.length).toBe(1);
    expect(toasts.at(-1)?.canUndo).toBe(true);

    // Undo restores field spec, views, AND both rows' values
    await history[0].undo();
    expect(parseCollectionFields(parseFlatDcf(blockState.config_dcf)).map((f) => f.name)).toEqual(["priority"]);
    expect(nodeList[0].props.priority).toBe("High");
    expect(nodeList[1].props.priority).toBe("Low");
    expect(nodeList[2].props.priority).toBeUndefined();

    // Redo removes them again
    await history[0].redo();
    expect(parseCollectionFields(parseFlatDcf(blockState.config_dcf)).length).toBe(0);
    expect(nodeList[0].props.priority).toBeUndefined();
    expect(nodeList[1].props.priority).toBeUndefined();
  });

  test("[TD2-6] BulkActionBar preserves selection after property edits and clears only on Move/Delete/Clear", () => {
    const src = readSrc("collection/BulkActionBar.tsx");
    const applyStart = src.indexOf("function applyBulkPropertyEdit()");
    const applyEnd = src.indexOf("return (", applyStart);
    const applyBody = src.slice(applyStart, applyEnd);
    expect(applyBody).not.toContain("setSelectedIds([])");
    expect(src.match(/setSelectedIds\(\[\]\)/g)?.length).toBe(3);
  });

  test("[TD2-7] RowContextMenu Move to page is searchable and scrollable with no 12-item slice", () => {
    const src = readSrc("collection/RowContextMenu.tsx");
    expect(src).not.toContain(".slice(0, 12)");
    expect(src).toContain("Search destination page");
    expect(src).toContain("overflow-y: auto");
  });

  test("[TD2] Active filter strip shows unpinned rules & scripts; empty Table/List/Cards offer Clear filters CTA", () => {
    const toolbarSrc = readSrc("collection/CollectionToolbar.tsx");
    expect(toolbarSrc).not.toContain("const pinnedFilters = () => activeView().filters.filter((f) => f.pinned)");
    expect(toolbarSrc).toContain("Clear all");
    expect(toolbarSrc).toContain("activeFilterScriptText()");

    for (const viewFile of [
      "collection/TableView.tsx",
      "collection/ListView.tsx",
      "collection/CardsView.tsx",
    ]) {
      expect(readSrc(viewFile)).toContain("Clear filters");
    }
  });

  test("[TD2-8] FilterPopover filters operators by field type, labels dynamic tokens cleanly, and guards Script conversion", () => {
    const sampleNodes = [makeNode(1, "Alpha", { due: "2026-05-01", done: true, score: 42 })];

    const checkOps = filterOperatorsForField("done", makeField("done", "checkbox", "bool"), sampleNodes).map(
      (o) => o.value,
    );
    expect(checkOps).toEqual(["is", "is_not", "is_empty", "is_not_empty"]);
    expect(defaultFilterOpForField("done", makeField("done", "checkbox", "bool"), sampleNodes)).toBe("is");

    const textOps = filterOperatorsForField("title", undefined, sampleNodes).map((o) => o.value);
    expect(textOps).toContain("contains");
    expect(textOps).not.toContain("is_overdue");
    expect(textOps).not.toContain("gt");

    const numOps = filterOperatorsForField("score", makeField("score", "number", "number"), sampleNodes).map(
      (o) => o.value,
    );
    expect(numOps).toContain("gt");
    expect(numOps).toContain("lte");
    expect(numOps).not.toContain("is_today");
    expect(numOps).not.toContain("contains");

    const dateOps = filterOperatorsForField("due", makeField("due", "date", "date"), sampleNodes).map(
      (o) => o.value,
    );
    expect(dateOps).toContain("is_overdue");
    expect(dateOps).toContain("before");
    expect(dateOps).not.toContain("gt");
    expect(dateOps).not.toContain("contains");

    // Existing saved op remains selectable as fallback
    const fallbackOps = filterOperatorsForField("done", makeField("done", "checkbox", "bool"), sampleNodes, "contains").map(
      (o) => o.value,
    );
    expect(fallbackOps).toContain("contains");

    expect(inferFilterFieldKind("owner", makeField("owner", "relation", "string", "Person"), sampleNodes)).toBe("relation");
    expect(formatFilterValueDisplay("{{self}}")).toBe("This page");
    expect(formatFilterValueDisplay("{{user}}")).toBe("Me");
    expect(formatFilterValueDisplay("Done")).toBe("Done");

    const popoverSrc = readSrc("collection/FilterPopover.tsx");
    expect(popoverSrc).toContain("confirmConvert");
    expect(popoverSrc).toContain("Restore rules");
    expect(popoverSrc).toContain("This page");
    expect(popoverSrc).toContain("Me — me()");
    expect(popoverSrc).toMatch(/>\s*Me\s*<\/button>/);
  });
});
