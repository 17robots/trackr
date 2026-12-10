import type { Accessor } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type ContainerBlock } from "../api";
import type { GridCanvasProps } from "../GridCanvas";
import { hasOpenOverlayBackdrop, isTypingTarget } from "../shortcuts";
import type { CollectionBlockActions } from "./collectionBlocks";
import type { LayoutActions } from "./layoutActions";
import { isCollectionPage } from "../pageView";
import { isPageTile } from "../pageTile";
import { runPageKey, type PageKeyActions } from "../pageKeys";
import { reportIdOfButton } from "../reports";

// Window-level keyboard handling for a layout page: Escape to dismiss, block
// focus navigation (arrows, hjkl, gg/G), Alt+arrow moves, Enter to open, z/Space
// to collapse, n/a/i on a selected collection, Delete, Shift+W/P, and the keys
// every page has (pageKeys.ts). GridCanvas passes its state in and registers
// `handleCanvasKeyDown` on window.
export function createCanvasKeyboard(deps: CanvasKeyboardDeps) {
  const {
    props,
    pageKeys,
    canvasRoot,
    slashInsertOpen,
    setSlashInsertOpen,
    blockMenu,
    setBlockMenu,
    spaceIntroOpen,
    setSpaceIntroOpen,
    spaceBodyDraft,
    setSpaceBodyDraft,
    spaceIntroProse,
    hasSpaceIntro,
    focusSpaceIntro,
    focusProperties,
    propsInPath,
    togglePropsCollapsed,
    focusedPropSlot,
    focusedBlockId,
    setFocusedBlockId,
    focusBlockById,
    titleFocused,
    setTitleFocused,
    focusTitle,
    editTitle,
    expandedBlock,
    isFullPageDb,
    isFullWidth,
    orderedVisibleBlocks,
    visibleGridRows,
    cfgOf,
    collections,
    layout,
  } = deps;
  const {
    linkedContainerForBlock,
    pasteIntoCollectionBlock,
    isCollapsibleCollectionBlock,
    triggerAddNewForCollectionBlock,
    toggleBlockCollapsed,
  } = collections;
  const { moveFocusedBlockVertical, moveFocusedBlockHorizontal } = layout;

  let lastGridGAt = 0;

  // A block that adds rows of its own: a collection, or a tile of a collection page.
  function isCollectionBlock(b: ContainerBlock): boolean {
    if (b.kind === "collection" || b.kind === "containers" || b.kind === "hoist") return true;
    return isPageTile(b) && isCollectionPage(linkedContainerForBlock(cfgOf(b)));
  }

  function activateFocusedBlock(b: ContainerBlock, shiftKey = false) {
    const cfg = parseFlatDcf(b.config_dcf);
    if (b.kind === "section") {
      toggleBlockCollapsed(b);
      return;
    }
    if (isCollapsibleCollectionBlock(b) && !shiftKey && cfg.collapsed === "true") {
      toggleBlockCollapsed(b);
      return;
    }
    if (isPageTile(b)) {
      const target = linkedContainerForBlock(cfg);
      if (props.onOpenDocTile) props.onOpenDocTile(b, false);
      else if (target) props.onOpenNode(target);
      else props.onExpandBlock(b.id);
      return;
    }
    if (b.kind === "collection" || b.kind === "hoist" || b.kind === "containers") {
      if (shiftKey || cfg.display === "page") {
        props.onExpandBlock(b.id);
      } else {
        // Focus directly into the inline collection so arrow keys + `n` work right away!
        const scope: ParentNode = canvasRoot() ?? document;
        const el = scope.querySelector(`[data-block-id="${b.id}"] .base-wrap`);
        if (el instanceof HTMLElement) {
          setFocusedBlockId(null);
          el.focus();
          if (el.querySelector(".calendar-view")) {
            el.dispatchEvent(new CustomEvent("trackr:enter-calendar"));
          } else {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
          }
        } else {
          props.onExpandBlock(b.id);
        }
      }
      return;
    }
    if (b.kind === "button") {
      const action = cfg.action || "create";
      if (action === "automation" && Number(cfg.automation_id || 0) > 0) {
        props.onRunAutomation(Number(cfg.automation_id));
      } else if (reportIdOfButton(cfg) > 0) {
        props.onRunReportById?.(reportIdOfButton(cfg));
      } else if (action === "daily") {
        props.onOpenDailyNote?.();
      } else if (action === "open" && Number(cfg.target_node_id || 0) > 0) {
        const target = props.allNodes.find((n) => n.id === Number(cfg.target_node_id));
        if (target) props.onOpenNode(target);
      } else {
        props.onCreateChild({
          kind: (cfg.kind as "container" | "doc" | "item") || "item",
          model: cfg.model || undefined,
        });
      }
    }
  }

  function handleCanvasKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if (props.paneActive === false) return;

    if (e.key === "Escape") {
      if (slashInsertOpen()) {
        e.preventDefault();
        setSlashInsertOpen(false);
        return;
      }
      if (blockMenu() !== null) {
        e.preventDefault();
        setBlockMenu(null);
        return;
      }
      if (spaceIntroOpen() && !(spaceBodyDraft() ?? spaceIntroProse()).trim()) {
        e.preventDefault();
        setSpaceIntroOpen(false);
        setSpaceBodyDraft(null);
        return;
      }
      if (titleFocused()) {
        e.preventDefault();
        setTitleFocused(false);
        return;
      }
      if (focusedBlockId() !== null) {
        setFocusedBlockId(null);
        return;
      }
    }

    // On a collection page the rows take the keys (collection/triageKeys.ts); a highlighted
    // title keeps Enter to edit it and lets go on any other key.
    if (isFullPageDb() && titleFocused() && expandedBlock() === null && !isTypingTarget(e.target)) {
      if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        editTitle();
        return;
      }
      setTitleFocused(false);
    }

    // Container keyboard navigation (Arrow keys, Alt+Arrows to reorder, Enter to open/toggle, Delete to remove)
    if (
      expandedBlock() !== null ||
      isFullPageDb() ||
      slashInsertOpen() ||
      blockMenu() !== null ||
      hasOpenOverlayBackdrop()
    ) {
      return;
    }
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (isTypingTarget(target)) {
      return;
    }
    // Don't steal keys when user is inside a focused Collection, inline editor, or diagram
    if (
      (target && target.closest(".base-wrap, .cm-editor, .cd-viewport")) ||
      (document.activeElement instanceof HTMLElement &&
        document.activeElement.closest(".base-wrap, .cm-editor, .cd-viewport"))
    ) {
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      if (
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "v" &&
        (props.copiedItemCount ?? 0) > 0 &&
        props.onPasteNodes
      ) {
        const list = orderedVisibleBlocks();
        const curId = focusedBlockId();
        const curBlk = curId !== null ? list.find((x) => x.id === curId) ?? null : null;
        if (
          curBlk &&
          (curBlk.kind === "collection" ||
            curBlk.kind === "containers" ||
            (isPageTile(curBlk) &&
              isCollectionPage(linkedContainerForBlock(cfgOf(curBlk)))))
        ) {
          e.preventDefault();
          e.stopPropagation();
          void pasteIntoCollectionBlock(curBlk);
          return;
        }
      }
      if (e.key === "Enter" && e.shiftKey && !e.altKey) {
        const list = orderedVisibleBlocks();
        const curId = focusedBlockId();
        const curBlk = curId !== null ? list.find((x) => x.id === curId) ?? null : null;
        if (curBlk) {
          e.preventDefault();
          if (isPageTile(curBlk)) {
            const target = linkedContainerForBlock(cfgOf(curBlk));
            if (props.onOpenDocTile) props.onOpenDocTile(curBlk, true);
            else if (target && props.onOpenNodeNewTab) props.onOpenNodeNewTab(target);
            else if (target) props.onOpenNode(target);
          } else if (props.onOpenBlockNewTab) {
            props.onOpenBlockNewTab(curBlk);
          } else {
            props.onExpandBlock(curBlk.id);
          }
        } else if (props.onOpenNodeNewTab) {
          e.preventDefault();
          props.onOpenNodeNewTab(props.container);
        }
      }
      return;
    }

    const low = e.key.toLowerCase();

    // The title highlight: j goes down into the page, k stays, Enter edits.
    if (titleFocused() && !e.altKey && !e.shiftKey) {
      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        const first = orderedVisibleBlocks()[0];
        if (focusProperties("first")) return;
        if (hasSpaceIntro()) {
          focusSpaceIntro("start");
        } else if (first) {
          focusBlockById(first.id);
        }
        return;
      }
      if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        editTitle();
        return;
      }
    }

    // Delete on the highlighted title deletes the page, as on a text page.
    if (titleFocused() && e.key === "Delete" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      pageKeys().deletePage();
      return;
    }

    // A selected collection block keeps n / a / i (with or without Shift) for adding to
    // it; every other page key means what it means on any page.
    const selectedId = focusedBlockId();
    const selected = selectedId !== null ? orderedVisibleBlocks().find((b) => b.id === selectedId) ?? null : null;
    const collectionTakesKey =
      selected !== null && (low === "n" || low === "a" || low === "i") && isCollectionBlock(selected);
    if (!collectionTakesKey && !e.altKey && runPageKey(e, pageKeys())) return;

    // Shift+W -> Toggle Standard / Full width on Layout canvas
    if (e.shiftKey && !e.altKey && low === "w" && !isFullPageDb()) {
      e.preventDefault();
      e.stopPropagation();
      const nextFull = !isFullWidth();
      const colDefault = props.defaultFullWidth === true;
      props.onQuickPropChange(
        props.container,
        "full_width",
        nextFull === colDefault ? "" : nextFull,
      );
      return;
    }

    // p -> Toggle properties section visibility when this layout node has properties
    if (!e.shiftKey && !e.altKey && low === "p" && !isFullPageDb()) {
      if (propsInPath()) {
        e.preventDefault();
        e.stopPropagation();
        togglePropsCollapsed();
        return;
      }
    }

    // Shift+P -> Jump directly into Layout view properties
    if (e.shiftKey && !e.altKey && low === "p" && !isFullPageDb()) {
      if (focusProperties("first")) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    // G jumps to the bottom (last block, else the page text end, else the last property row).
    // gg jumps to the top block; from the top block, or with nothing below the text, to the first
    // property row or the start of the page text.
    if (!e.altKey && e.key === "G" && e.shiftKey) {
      lastGridGAt = 0;
      const blocks = orderedVisibleBlocks();
      const last = blocks[blocks.length - 1];
      if (last) {
        e.preventDefault();
        focusBlockById(last.id);
      } else if (hasSpaceIntro()) {
        e.preventDefault();
        focusSpaceIntro("end");
      } else if (focusProperties("last")) {
        e.preventDefault();
      }
      return;
    }
    if (!e.altKey && e.key === "g" && !e.shiftKey) {
      const now = Date.now();
      if (now - lastGridGAt >= 500) {
        lastGridGAt = now;
        return;
      }
      lastGridGAt = 0;
      const blocks = orderedVisibleBlocks();
      const curId = focusedBlockId();
      if (blocks[0] && curId !== null && curId !== blocks[0].id) {
        e.preventDefault();
        focusBlockById(blocks[0].id);
      } else if (focusProperties("first")) {
        e.preventDefault();
      } else if (hasSpaceIntro()) {
        e.preventDefault();
        focusSpaceIntro("start");
      } else if (blocks[0]) {
        e.preventDefault();
        focusBlockById(blocks[0].id);
      }
      return;
    }
    lastGridGAt = 0;

    // When a property row is focused, PagePropertiesPanel handles j/k/h/l/Enter/Esc
    if (focusedPropSlot() >= 0) return;

    const list = orderedVisibleBlocks();
    if (list.length === 0) {
      if (!e.altKey && !e.shiftKey && (e.key === "ArrowUp" || low === "k")) {
        if (hasSpaceIntro()) {
          e.preventDefault();
          focusSpaceIntro("end");
        } else if (focusProperties("last") || focusTitle()) {
          e.preventDefault();
        }
      } else if (!e.altKey && !e.shiftKey && (e.key === "ArrowDown" || low === "j")) {
        if (focusProperties("first")) {
          e.preventDefault();
        } else if (hasSpaceIntro()) {
          e.preventDefault();
          focusSpaceIntro("start");
        }
      }
      return;
    }
    const curId = focusedBlockId();
    const curIdx = curId !== null ? list.findIndex((x) => x.id === curId) : -1;
    const curBlk = curIdx >= 0 ? list[curIdx] : null;

    if (e.altKey && curBlk && (e.key === "ArrowUp" || e.key === "ArrowDown" || low === "k" || low === "j")) {
      e.preventDefault();
      moveFocusedBlockVertical(curBlk, e.key === "ArrowUp" || low === "k" ? -1 : 1);
      return;
    }
    if (e.altKey && curBlk && (e.key === "ArrowLeft" || e.key === "ArrowRight" || low === "h" || low === "l")) {
      e.preventDefault();
      moveFocusedBlockHorizontal(curBlk, e.key === "ArrowLeft" || low === "h" ? -1 : 1);
      return;
    }
    if (e.altKey) return;

    const grid = visibleGridRows();
    let gRow = -1;
    let gCol = -1;
    let gStack = -1;
    if (curId !== null) {
      outer: for (let r = 0; r < grid.length; r += 1) {
        for (let c = 0; c < grid[r].length; c += 1) {
          const s = grid[r][c].findIndex((x) => x.id === curId);
          if (s >= 0) {
            gRow = r;
            gCol = c;
            gStack = s;
            break outer;
          }
        }
      }
    }

    if (e.key === "ArrowDown" || (low === "j" && !e.shiftKey)) {
      e.preventDefault();
      if (gRow < 0) {
        // Nothing focused yet: start at the top, as k and pages without blocks do.
        if (focusProperties("first")) return;
        if (hasSpaceIntro() && focusSpaceIntro("start")) return;
        if (list[0]) focusBlockById(list[0].id);
        return;
      }
      const curColArr = grid[gRow][gCol];
      if (gStack + 1 < curColArr.length) {
        focusBlockById(curColArr[gStack + 1].id);
      } else if (gRow + 1 < grid.length) {
        const nextRow = grid[gRow + 1];
        const targetCol = nextRow[Math.min(gCol, nextRow.length - 1)];
        if (targetCol?.[0]) focusBlockById(targetCol[0].id);
      }
      return;
    }
    if (e.key === "ArrowUp" || (low === "k" && !e.shiftKey)) {
      e.preventDefault();
      if (gRow < 0) {
        if (focusProperties("first")) return;
        if (hasSpaceIntro()) {
          focusSpaceIntro("start");
        } else if (list[0]) {
          focusBlockById(list[0].id);
        }
        return;
      }
      const curColArr = grid[gRow][gCol];
      if (gStack > 0) {
        focusBlockById(curColArr[gStack - 1].id);
      } else if (gRow > 0) {
        const prevRow = grid[gRow - 1];
        const targetCol = prevRow[Math.min(gCol, prevRow.length - 1)];
        if (targetCol && targetCol.length > 0) {
          focusBlockById(targetCol[targetCol.length - 1].id);
        }
      } else if (hasSpaceIntro()) {
        // Stepping up from the very top row flows seamlessly into the Container's Markdown text
        focusSpaceIntro("end");
      } else if (!focusProperties("last")) {
        focusTitle();
      }
      return;
    }
    if (!curBlk) return;

    if (e.key === "ArrowLeft" || (low === "h" && !e.shiftKey)) {
      if (gRow >= 0 && gCol > 0) {
        e.preventDefault();
        const leftCol = grid[gRow][gCol - 1];
        const target = leftCol[Math.min(gStack, leftCol.length - 1)];
        if (target) focusBlockById(target.id);
      } else if (
        (curBlk.kind === "section" || isCollapsibleCollectionBlock(curBlk)) &&
        cfgOf(curBlk).collapsed !== "true"
      ) {
        e.preventDefault();
        const cfg = parseFlatDcf(curBlk.config_dcf);
        cfg.collapsed = "true";
        props.onCommitBlock({ ...curBlk, config_dcf: encodeFlatDcf(cfg) });
      } else if (curIdx > 0) {
        e.preventDefault();
        focusBlockById(list[curIdx - 1].id);
      }
      return;
    }
    if (e.key === "ArrowRight" || (low === "l" && !e.shiftKey)) {
      if (gRow >= 0 && gCol + 1 < grid[gRow].length) {
        e.preventDefault();
        const rightCol = grid[gRow][gCol + 1];
        const target = rightCol[Math.min(gStack, rightCol.length - 1)];
        if (target) focusBlockById(target.id);
      } else if (curIdx < list.length - 1) {
        // At the end of a row → / l moves on; it never expands a collapsed block
        // (Enter does), so walking right can't open one by accident.
        e.preventDefault();
        focusBlockById(list[curIdx + 1].id);
      }
      return;
    }
    // n / a / i -> inline quick-add in the focused collection; Shift+N -> its Create modal
    if (!e.altKey && (low === "n" || low === "a" || low === "i")) {
      // Scoped to this canvas: with a split view the same block can be open in both panes.
      const scope: ParentNode = canvasRoot() ?? document;
      const colRoot = scope.querySelector(`[data-block-id="${curBlk.id}"] .base-wrap`);
      if (colRoot instanceof HTMLElement) {
        e.preventDefault();
        e.stopPropagation();
        colRoot.dispatchEvent(
          new CustomEvent("trackr:collection-add", { detail: { mode: e.shiftKey ? "modal" : "quick" } }),
        );
        return;
      }
      if (triggerAddNewForCollectionBlock(curBlk)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    if (
      !e.shiftKey &&
      !e.altKey &&
      (low === "z" || e.key === " ") &&
      (curBlk.kind === "section" || isCollapsibleCollectionBlock(curBlk))
    ) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      toggleBlockCollapsed(curBlk);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      activateFocusedBlock(curBlk, e.shiftKey);
      return;
    }
    if (e.key === "Delete") {
      e.preventDefault();
      const fallbackNext = list[curIdx + 1]?.id ?? list[curIdx - 1]?.id ?? null;
      props.onDeleteBlock(curBlk.id);
      setFocusedBlockId(fallbackNext);
    }
  }

  return { handleCanvasKeyDown };
}

interface CanvasKeyboardDeps {
  props: GridCanvasProps;
  pageKeys: () => PageKeyActions;
  canvasRoot: () => HTMLElement | undefined;
  slashInsertOpen: Accessor<boolean>;
  setSlashInsertOpen: (open: boolean) => void;
  blockMenu: Accessor<unknown>;
  setBlockMenu: (menu: null) => void;
  spaceIntroOpen: Accessor<boolean>;
  setSpaceIntroOpen: (open: boolean) => void;
  spaceBodyDraft: Accessor<string | null>;
  setSpaceBodyDraft: (draft: string | null) => void;
  spaceIntroProse: () => string;
  hasSpaceIntro: () => boolean;
  focusSpaceIntro: (edge?: "start" | "end", vimInsert?: "i" | "a" | "o") => boolean;
  focusProperties: (edge?: "first" | "last") => boolean;
  propsInPath: () => boolean;
  togglePropsCollapsed: () => void;
  focusedPropSlot: Accessor<number>;
  focusedBlockId: Accessor<number | null>;
  setFocusedBlockId: (id: number | null) => void;
  focusBlockById: (id: number | null) => void;
  titleFocused: Accessor<boolean>;
  setTitleFocused: (on: boolean) => void;
  focusTitle: () => boolean;
  editTitle: () => boolean;
  expandedBlock: Accessor<ContainerBlock | null>;
  isFullPageDb: () => boolean;
  isFullWidth: () => boolean;
  orderedVisibleBlocks: Accessor<ContainerBlock[]>;
  visibleGridRows: Accessor<ContainerBlock[][][]>;
  cfgOf: (b: ContainerBlock) => Record<string, string>;
  collections: CollectionBlockActions;
  layout: LayoutActions;
}
