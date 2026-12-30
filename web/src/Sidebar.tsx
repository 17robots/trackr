import { createEffect, createMemo, createSignal, For, lazy, Loading, onCleanup, Show } from "solid-js";
import {
  isSidebarHidden,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "./api";
import { IconChevron, IconChevronsUpDown, IconPlus, IconTrash } from "./Icons";
import { hotkeyHint } from "./hotkeys";
import { extractDocumentHeadings, stripInlineColorMarkup } from "./markdownLeaf";
import type { AccountsTab } from "./modals/ServerAccountsModal";

const VaultSwitcherPopover = lazy(() => import("./modals/VaultSwitcherPopover"), {
  export: "VaultSwitcherPopover",
});
import { createKeySelector, createSetSelector, shallowArrayEqual } from "./reactive";
import { activeNodeDrag, clearNodeDrag, isDragLeavingElement, readDraggedNodeIds } from "./dragTransfer";
import {
  bookmarkMatchesKey,
  BOOKMARKS_CHANGE_EVENT,
  loadBookmarkFolders,
  loadRootBookmarks,
  saveBookmarkFolders,
  saveRootBookmarks,
  type BookmarkFolder,
  type BookmarkFolderItem,
  type ContainerTab,
  type SavedWorkspaceLayout,
} from "./workspacePrefs";
import { pageIcon } from "./pageView";
import { isLoopbackOrigin, savedServerLabel, serverOrigin } from "./servers";
import type { SyncPillState } from "./syncStatus";
import { canEdit } from "./app/access";
import type { SavedSearch } from "./app/workspaceSettings";
import { rankSidebarFilterHits } from "./paletteHelpers";

export interface SidebarProps {
  nodes: TrackrNode[];
  /** Shared O(1) structural node index from App; falls back to building locally if omitted. */
  structuralNodesById?: Map<number, TrackrNode>;
  /** Top-level pages of the tree, in sidebar order. */
  rootPages: TrackrNode[];
  /** Pages and collections hidden from the main sidebar tree (`_sidebar_hidden`). */
  hiddenPages?: TrackrNode[];
  pinnedIds: number[];
  savedSearches?: SavedSearch[];
  onRunSavedSearch?: (query: string) => void;
  onRemoveSavedSearch?: (id: string) => void;
  savedWorkspaces?: SavedWorkspaceLayout[];
  onSaveWorkspaceLayout?: (name: string) => void;
  onLoadWorkspaceLayout?: (layout: SavedWorkspaceLayout) => void;
  onDeleteWorkspaceLayout?: (id: string) => void;
  expanded: Record<number, boolean>;
  currentPageId: number | null;
  containerTab: ContainerTab;
  expandedBlockId: number | null;
  sidebarRenameId: number | null;
  sidebarRenameDraft: string;
  trashCount: number;
  trashOpen: boolean;
  vaultOpen: boolean;
  vaults: VaultConnection[];
  activeUrl: string;
  connected: boolean;
  workspace: Workspace | null;
  serverWorkspaces: Workspace[];
  serverVersion: string;
  /** The open vault's sync state when it is a synced copy or E2EE relay vault, else null. */
  syncState: SyncPillState | null;
  /** True only when the open vault is a home-server replica offline copy. */
  isOfflineCopy?: boolean;
  /** A page's child pages in the tree (collection rows and templates left out). */
  childPages: (parentId: number) => TrackrNode[];
  nodeIconOf: (node: TrackrNode, fallback: string) => string;
  isPinned: (id: number) => boolean;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab: (node: TrackrNode) => void;
  onOpenBookmarkTarget?: (node: TrackrNode, subpath?: string, inNewTab?: boolean) => void;
  onTogglePin: (id: number, title: string) => void;
  onToggleExpanded: (id: number) => void;
  onStartRename: (id: number, title: string) => void;
  onRenameDraftChange: (val: string) => void;
  onCancelRename: () => void;
  onCommitRename: (page: TrackrNode, nextTitle: string) => void;
  onOpenContextMenu: (page: TrackrNode, left: number, top: number) => void;
  onPageDrop: (srcId: number, targetId: number, pos: "before" | "inside" | "after") => void;
  /** Rows dragged out of a collection onto a page. */
  onDropNodesToPage?: (nodeIds: number[], page: TrackrNode) => void;
  /** Creates a new page under the parent (or top level for null). Shift-click opens the view/template picker. */
  onNewPage: (parent: TrackrNode | null, openPicker?: boolean) => void;
  onDeletePage: (page: TrackrNode) => void;
  onOpenTrash: () => void;
  onToggleVaultOpen: () => void;
  onCloseVault: () => void;
  onConnectTo: (url: string, wsId?: number) => void;
  onOpenVaultSettings: () => void;
  onAddServer: (label: string, url: string) => void;
  onRemoveServer: (origin: string) => void;
  onOpenAccounts: (tab: AccountsTab, vault: { name: string; title: string }, origin?: string) => void;
  onVaultRenamed?: (vaultUrl: string, newTitle: string) => void;
  onResizeWidth?: (nextWidth: number) => void;
  onResetWidth?: () => void;
  onResizingChange?: (active: boolean) => void;
  onCollapseAll?: () => void;
  onExpandAll?: () => void;
  onRevealActive?: () => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
}

export function Sidebar(props: SidebarProps) {
  const [hiddenOpen, setHiddenOpen] = createSignal(false);
  const [treeFilter, setTreeFilter] = createSignal("");
  const [sidebarSort, setSidebarSortRaw] = createSignal<"manual" | "az" | "recent">(
    (() => {
      try {
        const v = localStorage.getItem("trackr.sidebarSort");
        return v === "az" || v === "recent" ? v : "manual";
      } catch {
        return "manual";
      }
    })(),
  );
  const cycleSidebarSort = () => {
    const order: Array<"manual" | "az" | "recent"> = ["manual", "az", "recent"];
    const next = order[(order.indexOf(sidebarSort()) + 1) % order.length];
    setSidebarSortRaw(next);
    try {
      localStorage.setItem("trackr.sidebarSort", next);
    } catch {
      // ignore
    }
  };
  const sortPages = (list: TrackrNode[]): TrackrNode[] => {
    const mode = sidebarSort();
    if (mode === "manual") return list;
    const copy = list.slice();
    if (mode === "az") {
      copy.sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
    } else {
      copy.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
    }
    return copy;
  };
  const sortedRootPages = createMemo(() => sortPages(props.rootPages));
  const [bookmarkFolders, setBookmarkFolders] = createSignal<BookmarkFolder[]>(loadBookmarkFolders());
  const [rootBookmarks, setRootBookmarks] = createSignal<BookmarkFolderItem[]>(loadRootBookmarks());
  const [addingFolder, setAddingFolder] = createSignal(false);
  const [folderDraft, setFolderDraft] = createSignal("");
  const [renamingFolderId, setRenamingFolderId] = createSignal<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = createSignal("");
  const [addBookmarkTarget, setAddBookmarkTarget] = createSignal<string | "root" | null>(null);
  const [addBookmarkKind, setAddBookmarkKind] = createSignal<"node" | "heading" | "block" | "search">("heading");
  const [addBookmarkValue, setAddBookmarkValue] = createSignal("");
  const [addBookmarkLabel, setAddBookmarkLabel] = createSignal("");
  const [dragBookmark, setDragBookmark] = createSignal<{ sourceFolderId: string | null; item: BookmarkFolderItem } | null>(null);
  const [dropFolderId, setDropFolderId] = createSignal<string | null>(null);
  const [workspacesOpen, setWorkspacesOpen] = createSignal(false);
  const [savingWs, setSavingWs] = createSignal(false);
  const [wsDraft, setWsDraft] = createSignal("");
  let asideEl: HTMLElement | undefined;

  if (typeof window !== "undefined") {
    const syncBookmarks = () => {
      setBookmarkFolders(loadBookmarkFolders());
      setRootBookmarks(loadRootBookmarks());
    };
    window.addEventListener(BOOKMARKS_CHANGE_EVENT, syncBookmarks);
    onCleanup(() => window.removeEventListener(BOOKMARKS_CHANGE_EVENT, syncBookmarks));
  }

  createEffect(
    () => [props.workspace?.id, props.activeUrl] as const,
    () => {
      setBookmarkFolders(loadBookmarkFolders());
      setRootBookmarks(loadRootBookmarks());
    },
  );

  let activeResizeCleanup: (() => void) | null = null;
  onCleanup(() => {
    activeResizeCleanup?.();
    activeResizeCleanup = null;
  });

  function startSidebarResize(e: PointerEvent) {
    if (!props.onResizeWidth || e.button !== 0) return;
    e.preventDefault();
    activeResizeCleanup?.();
    const startX = e.clientX;
    const startW = asideEl?.getBoundingClientRect().width ?? 256;
    let rafId: number | null = null;
    let pendingW: number | null = null;
    props.onResizingChange?.(true);
    const flushWidth = () => {
      rafId = null;
      if (pendingW !== null) {
        const w = pendingW;
        pendingW = null;
        props.onResizeWidth?.(w);
      }
    };
    const onMove = (ev: PointerEvent) => {
      pendingW = Math.max(180, Math.min(440, Math.round(startW + (ev.clientX - startX))));
      if (rafId === null) rafId = window.requestAnimationFrame(flushWidth);
    };
    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pendingW !== null) {
        const w = pendingW;
        pendingW = null;
        props.onResizeWidth?.(w);
      }
      props.onResizingChange?.(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (activeResizeCleanup === cleanup) activeResizeCleanup = null;
    };
    const onUp = () => cleanup();
    activeResizeCleanup = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function commitFolders(next: BookmarkFolder[]) {
    setBookmarkFolders(next);
    saveBookmarkFolders(next);
  }

  function commitRootBookmarks(next: BookmarkFolderItem[]) {
    setRootBookmarks(next);
    saveRootBookmarks(next);
  }

  function makeBookmarkId() {
    return `bi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function createBookmarkFolder() {
    const name = folderDraft().trim();
    if (!name) return;
    commitFolders([
      ...bookmarkFolders(),
      { id: `bf_${Date.now().toString(36)}`, name, collapsed: false, items: [] },
    ]);
    setFolderDraft("");
    setAddingFolder(false);
  }

  function commitRenameBookmarkFolder(folderId: string) {
    const nextName = renameFolderDraft().trim();
    setRenamingFolderId(null);
    if (!nextName) return;
    commitFolders(
      bookmarkFolders().map((f) => (f.id === folderId ? { ...f, name: nextName } : f)),
    );
  }

  function addItemToBookmarkTarget(
    target: string | "root",
    cand: Omit<BookmarkFolderItem, "id">,
  ) {
    const newItem: BookmarkFolderItem = { ...cand, id: makeBookmarkId() };
    if (target === "root") {
      if (rootBookmarks().some((it) => bookmarkMatchesKey(it, cand))) return;
      commitRootBookmarks([...rootBookmarks(), newItem]);
      return;
    }
    commitFolders(
      bookmarkFolders().map((f) => {
        if (f.id !== target) return f;
        if (f.items.some((it) => bookmarkMatchesKey(it, cand))) return { ...f, collapsed: false };
        return { ...f, collapsed: false, items: [...f.items, newItem] };
      }),
    );
  }

  function moveBookmarkToFolder(
    sourceFolderId: string | null,
    item: BookmarkFolderItem,
    targetFolderId: string,
  ) {
    if (sourceFolderId === targetFolderId) return;
    if (sourceFolderId === null) {
      commitRootBookmarks(rootBookmarks().filter((i) => i.id !== item.id));
    }
    commitFolders(
      bookmarkFolders().map((f) => {
        if (f.id === sourceFolderId) {
          return { ...f, items: f.items.filter((i) => i.id !== item.id) };
        }
        if (f.id === targetFolderId) {
          if (f.items.some((it) => bookmarkMatchesKey(it, item))) return { ...f, collapsed: false };
          return { ...f, collapsed: false, items: [...f.items, item] };
        }
        return f;
      }),
    );
  }

  function addNodeToFolder(folderId: string, nodeId: number) {
    addItemToBookmarkTarget(folderId, { kind: "node", nodeId });
  }

  function removeBookmarkFolderItem(folderId: string, itemId: string) {
    commitFolders(
      bookmarkFolders().map((f) =>
        f.id === folderId ? { ...f, items: f.items.filter((i) => i.id !== itemId) } : f,
      ),
    );
  }

  function removeRootBookmarkItem(itemId: string) {
    commitRootBookmarks(rootBookmarks().filter((i) => i.id !== itemId));
  }

  function toggleBookmarkFolder(folderId: string) {
    commitFolders(
      bookmarkFolders().map((f) =>
        f.id === folderId ? { ...f, collapsed: !f.collapsed } : f,
      ),
    );
  }

  async function deleteBookmarkFolder(folderId: string) {
    const folder = bookmarkFolders().find((f) => f.id === folderId);
    if (!folder) return;
    if (folder.items.length > 0 && props.askConfirm) {
      const count = folder.items.length;
      const ok = await props.askConfirm({
        title: `Delete folder "${folder.name}"?`,
        message: `This bookmark folder contains ${count} ${count === 1 ? "bookmark" : "bookmarks"}. Delete the folder and all of its bookmarks?`,
        confirmLabel: "Delete folder",
        danger: true,
      });
      if (!ok) return;
    }
    commitFolders(bookmarkFolders().filter((f) => f.id !== folderId));
  }

  async function confirmDeleteSavedLayout(ws: SavedWorkspaceLayout) {
    if (props.askConfirm) {
      const ok = await props.askConfirm({
        title: `Delete saved layout "${ws.name}"?`,
        message: `Remove "${ws.name}" (${ws.tabs.length} ${ws.tabs.length === 1 ? "tab" : "tabs"}) from Saved Layouts?`,
        confirmLabel: "Delete layout",
        danger: true,
      });
      if (!ok) return;
    }
    props.onDeleteWorkspaceLayout?.(ws.id);
  }

  const rootNonSearchBookmarks = createMemo(() =>
    rootBookmarks().filter((it) => it.kind !== "search"),
  );

  // Merge Saved Searches with any legacy root search bookmarks into 1 consistent Sidebar section.
  const unifiedSavedSearches = createMemo(() => {
    const out: Array<{
      key: string;
      label: string;
      query: string;
      savedSearchId?: string;
      bookmarkId?: string;
    }> = [];
    const byQuery = new Map<string, number>();
    for (const sv of props.savedSearches ?? []) {
      const q = sv.query.trim();
      if (!q) continue;
      const low = q.toLowerCase();
      byQuery.set(low, out.length);
      out.push({ key: `sv:${sv.id}`, label: sv.label || q, query: q, savedSearchId: sv.id });
    }
    for (const bm of rootBookmarks()) {
      if (bm.kind !== "search" || !bm.query?.trim()) continue;
      const q = bm.query.trim();
      const low = q.toLowerCase();
      const existingIdx = byQuery.get(low);
      if (existingIdx !== undefined) {
        out[existingIdx] = { ...out[existingIdx], bookmarkId: bm.id };
      } else {
        byQuery.set(low, out.length);
        out.push({ key: `bm:${bm.id}`, label: bm.label || q, query: q, bookmarkId: bm.id });
      }
    }
    return out;
  });

  const currentActiveNode = createMemo(() =>
    props.currentPageId ? nodesById().get(props.currentPageId) ?? null : null,
  );
  const currentHeadings = createMemo(() => {
    if (addBookmarkTarget() === null) return [];
    const n = currentActiveNode();
    return n ? extractDocumentHeadings(n.body_md || "") : [];
  });
  const currentBlockIds = createMemo(() => {
    if (addBookmarkTarget() === null) return [];
    const body = currentActiveNode()?.body_md ?? "";
    if (!body) return [] as Array<{ id: string; snippet: string }>;
    const out: Array<{ id: string; snippet: string }> = [];
    const seen = new Set<string>();
    for (const line of body.split(/\r?\n/)) {
      const m = line.match(/\s\^([a-zA-Z0-9-]+)\s*$/);
      if (m && !seen.has(m[1])) {
        seen.add(m[1]);
        const snip = line.slice(0, m.index).trim().slice(0, 44);
        out.push({ id: m[1], snippet: snip || `^${m[1]}` });
      }
    }
    return out;
  });

  function openBookmarkItem(item: BookmarkFolderItem, targetNode: TrackrNode | undefined, e: MouseEvent) {
    if (item.kind === "search" && item.query) {
      props.onRunSavedSearch?.(item.query);
      return;
    }
    if (!targetNode) return;
    if ((item.kind === "heading" || item.kind === "block") && item.subpath && props.onOpenBookmarkTarget) {
      props.onOpenBookmarkTarget(targetNode, item.subpath, e.metaKey || e.ctrlKey);
      return;
    }
    openFromClick(targetNode, e);
  }

  function submitTypedBookmark(target: string | "root") {
    const kind = addBookmarkKind();
    const cur = currentActiveNode();
    if (kind === "node") {
      if (!cur) return;
      addItemToBookmarkTarget(target, { kind: "node", nodeId: cur.id });
    } else if (kind === "heading") {
      if (!cur) return;
      const raw = addBookmarkValue().trim() || currentHeadings()[0]?.text || "";
      if (!raw) return;
      const clean = raw.replace(/^#+/, "").trim();
      addItemToBookmarkTarget(target, {
        kind: "heading",
        nodeId: cur.id,
        subpath: `#${clean}`,
        label: addBookmarkLabel().trim() || stripInlineColorMarkup(clean),
      });
    } else if (kind === "block") {
      if (!cur) return;
      const raw = addBookmarkValue().trim().replace(/^#?\^?/, "");
      if (!raw) return;
      addItemToBookmarkTarget(target, {
        kind: "block",
        nodeId: cur.id,
        subpath: `#^${raw}`,
        label: addBookmarkLabel().trim() || `^${raw}`,
      });
    } else if (kind === "search") {
      const q = addBookmarkValue().trim();
      if (!q) return;
      addItemToBookmarkTarget(target, {
        kind: "search",
        query: q,
        label: addBookmarkLabel().trim() || q,
      });
    }
    setAddBookmarkValue("");
    setAddBookmarkLabel("");
    setAddBookmarkTarget(null);
  }
  const [sidebarDragId, setSidebarDragId] = createSignal<number | null>(null);
  const [sidebarDropTarget, setSidebarDropTarget] = createSignal<{
    id: number;
    pos: "before" | "inside" | "after";
  } | null>(null);
  let filterInputEl: HTMLInputElement | undefined;

  const filterTerm = () => treeFilter().trim().toLowerCase();

  const nodesById = createMemo(() => {
    if (props.structuralNodesById) return props.structuralNodesById;
    const m = new Map<number, TrackrNode>();
    for (const n of props.nodes) m.set(n.id, n);
    return m;
  });

  const pinnedNodes = createMemo(
    () => {
      const byId = nodesById();
      const out: TrackrNode[] = [];
      for (const id of props.pinnedIds) {
        const n = byId.get(id);
        if (n) out.push(n);
      }
      return out;
    },
    { equals: shallowArrayEqual },
  );

  const isActivePage = createKeySelector(() => props.currentPageId);
  const isRenamingId = createKeySelector(() => props.sidebarRenameId);
  const isDropTargetId = createKeySelector(() => sidebarDropTarget()?.id ?? null);

  function updateSidebarDropTarget(
    next: { id: number; pos: "before" | "inside" | "after" } | null,
  ) {
    const cur = sidebarDropTarget();
    if (cur === next) return;
    if (cur && next && cur.id === next.id && cur.pos === next.pos) return;
    setSidebarDropTarget(next);
  }

  const iconOf = (n: TrackrNode) => props.nodeIconOf(n, pageIcon(n));
  const sidebarIconOf = (n: TrackrNode) => {
    const ic = iconOf(n);
    return ic === "¶" ? "" : ic;
  };

  function openFromClick(n: TrackrNode, e: MouseEvent) {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      props.onOpenNodeNewTab(n);
    } else {
      props.onOpenNode(n);
    }
  }

  const SIDEBAR_VIRTUAL_MIN_ROWS = 80;
  const SIDEBAR_VIRTUAL_OVERSCAN = 12;

  const [sidebarScrollEl, setSidebarScrollEl] = createSignal<HTMLDivElement | null>(null);
  const [treeContainerEl, setTreeContainerEl] = createSignal<HTMLDivElement | null>(null);
  const [treeScrollTop, setTreeScrollTop] = createSignal(0);
  const [treeViewportH, setTreeViewportH] = createSignal(640);
  const [treeRowHeight, setTreeRowHeight] = createSignal(28);
  const [treeOffsetTop, setTreeOffsetTop] = createSignal(0);
  const [focusedTreeId, setFocusedTreeId] = createSignal<number | null>(null);

  const expandedIdSet = createMemo(() => {
    const exp = props.expanded;
    const set = new Set<number>();
    for (const k in exp) {
      if (exp[Number(k)]) set.add(Number(k));
    }
    return set;
  });
  const isExpandedId = createSetSelector(expandedIdSet);

  // Structural per-row metadata (depth + hasChildren) depends only on tree hierarchy,
  // never on `props.expanded`, so toggling a folder does not fan out to every visible row.
  const structuralTreeMeta = createMemo(() => {
    const meta = new Map<number, { depth: number; hasChildren: boolean }>();
    const visit = (list: TrackrNode[], depth: number) => {
      for (let i = 0; i < list.length; i++) {
        const page = list[i];
        if (meta.has(page.id)) continue;
        const kids = props.childPages(page.id);
        meta.set(page.id, { depth, hasChildren: kids.length > 0 });
        if (kids.length > 0 && depth < 32) {
          visit(kids, depth + 1);
        }
      }
    };
    visit(sortedRootPages(), 0);
    return meta;
  });

  // Flatten the visible expanded page tree once per structural/expand/sort change so each parent's
  // children are sorted once, `<For>` keys directly on stable `TrackrNode` identity (zero DOM
  // teardown of unrelated rows on folder toggle), and large trees (>80 rows) virtualize smoothly.
  const flatTreeState = createMemo<{
    pages: TrackrNode[];
    hasAnyCollapsed: boolean;
  }>(() => {
    const exp = props.expanded;
    const pages: TrackrNode[] = [];
    const seen = new Set<number>();
    let hasAnyCollapsed = false;
    const visit = (list: TrackrNode[], depth: number) => {
      for (let i = 0; i < list.length; i++) {
        const page = list[i];
        if (seen.has(page.id)) continue;
        seen.add(page.id);
        const rawKids = props.childPages(page.id);
        const hasChildren = rawKids.length > 0;
        const isExp = hasChildren && Boolean(exp[page.id]);
        if (hasChildren && !isExp) hasAnyCollapsed = true;
        pages.push(page);
        if (isExp && depth < 32) {
          visit(sortPages(rawKids), depth + 1);
        }
      }
    };
    visit(sortedRootPages(), 0);
    return { pages, hasAnyCollapsed };
  });

  const rovingTabTargetId = createMemo<number | null>(() => {
    const f = focusedTreeId();
    if (f !== null && structuralTreeMeta().has(f)) return f;
    if (props.currentPageId !== null && structuralTreeMeta().has(props.currentPageId)) {
      return props.currentPageId;
    }
    return flatTreeState().pages[0]?.id ?? null;
  });
  const isRovingTabStop = createKeySelector(rovingTabTargetId);

  createEffect(
    () => ({
      scrollEl: sidebarScrollEl(),
      treeEl: treeContainerEl(),
      enabled: flatTreeState().pages.length > SIDEBAR_VIRTUAL_MIN_ROWS,
      pinnedCount: props.pinnedIds.length,
    }),
    ({ scrollEl, treeEl, enabled }) => {
      if (!scrollEl || !enabled) return;
      let rafId = 0;
      const measureLayout = () => {
        if (scrollEl.clientHeight > 0) setTreeViewportH(scrollEl.clientHeight);
        if (treeEl) {
          setTreeOffsetTop(Math.max(0, treeEl.offsetTop - scrollEl.offsetTop));
          const firstItem = treeEl.querySelector<HTMLElement>(".tree-item");
          if (firstItem && firstItem.offsetHeight >= 20) {
            setTreeRowHeight(firstItem.offsetHeight + 1);
          }
        }
      };
      const syncScroll = () => {
        rafId = 0;
        setTreeScrollTop(scrollEl.scrollTop);
      };
      const onScroll = () => {
        if (rafId) return;
        rafId = requestAnimationFrame(syncScroll);
      };
      measureLayout();
      setTreeScrollTop(scrollEl.scrollTop);
      scrollEl.addEventListener("scroll", onScroll, { passive: true });
      let ro: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(measureLayout);
        ro.observe(scrollEl);
        if (treeEl) ro.observe(treeEl);
      }
      onCleanup(() => {
        if (rafId) cancelAnimationFrame(rafId);
        scrollEl.removeEventListener("scroll", onScroll);
        ro?.disconnect();
      });
    },
  );

  // When renaming a row in a virtualized tree, scroll it into view so the rename input mounts.
  createEffect(
    () => props.sidebarRenameId,
    (renameId) => {
      if (renameId === null) return;
      const rows = flatTreeState().pages;
      if (rows.length <= SIDEBAR_VIRTUAL_MIN_ROWS) return;
      const idx = rows.findIndex((p) => p.id === renameId);
      const scrollEl = sidebarScrollEl();
      if (idx < 0 || !scrollEl) return;
      const rowH = Math.max(20, treeRowHeight());
      const targetY = treeOffsetTop() + idx * rowH;
      if (targetY < scrollEl.scrollTop || targetY + rowH > scrollEl.scrollTop + scrollEl.clientHeight) {
        scrollEl.scrollTop = Math.max(0, targetY - scrollEl.clientHeight / 3);
        setTreeScrollTop(scrollEl.scrollTop);
      }
    },
  );

  const virtualTreeWindow = createMemo(
    () => {
      const rows = flatTreeState().pages;
      if (rows.length <= SIDEBAR_VIRTUAL_MIN_ROWS) {
        return { items: rows, topPad: 0, bottomPad: 0 };
      }
      const rowH = Math.max(20, treeRowHeight());
      const relTop = Math.max(0, treeScrollTop() - treeOffsetTop());
      const vpH = Math.max(240, treeViewportH());
      const startIdx = Math.max(0, Math.floor(relTop / rowH) - SIDEBAR_VIRTUAL_OVERSCAN);
      const endIdx = Math.min(
        rows.length,
        Math.ceil((relTop + vpH) / rowH) + SIDEBAR_VIRTUAL_OVERSCAN,
      );
      return {
        items: rows.slice(startIdx, endIdx),
        topPad: startIdx * rowH,
        bottomPad: Math.max(0, (rows.length - endIdx) * rowH),
      };
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  function renderFlatTreeRow(page: TrackrNode) {
    const meta = () => structuralTreeMeta().get(page.id);
    const depth = () => meta()?.depth ?? 0;
    const hasChildren = () => meta()?.hasChildren ?? false;
    const isExp = () => hasChildren() && isExpandedId(page.id);
    const isActive = () =>
      isActivePage(page.id) &&
      props.containerTab === "page" &&
      props.expandedBlockId === null;

    const isRenaming = () => isRenamingId(page.id);
    const dropPos = () =>
      isDropTargetId(page.id) ? (sidebarDropTarget()?.pos ?? null) : null;

    return (
      <div
        class={[
          "tree-item",
          isActive() ? "active" : "",
          dropPos() === "before" ? "tree-drop-before" : "",
          dropPos() === "inside" ? "tree-drop-inside" : "",
          dropPos() === "after" ? "tree-drop-after" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={depth() > 0 ? `padding-left: ${7 + depth() * 17}px` : undefined}
        data-sidebar-node-id={page.id}
        data-parent-id={page.parent_id ?? ""}
        data-depth={depth()}
        role="treeitem"
        aria-level={depth() + 1}
        aria-expanded={hasChildren() ? (isExp() ? "true" : "false") : undefined}
        tabindex={isRovingTabStop(page.id) ? 0 : -1}
        onFocus={() => setFocusedTreeId(page.id)}
        draggable={isRenaming() || !canEdit() ? "false" : "true"}
        title="Click to open · Double-click to rename · Drag to reorder · Right-click for options"
        onDragStart={(e) => {
          setSidebarDragId(page.id);
          e.dataTransfer?.setData("text/plain", String(page.id));
        }}
        onDragOver={(e) => {
          const nodeDrag = activeNodeDrag();
          if (nodeDrag && nodeDrag.nodeIds.length > 0 && props.onDropNodesToPage) {
            if (!nodeDrag.nodeIds.includes(page.id)) {
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
              updateSidebarDropTarget({ id: page.id, pos: "inside" });
            }
            return;
          }
          if (sidebarDragId() === null || sidebarDragId() === page.id) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const relY = (e.clientY - rect.top) / Math.max(rect.height, 1);
          const pos: "before" | "inside" | "after" =
            relY < 0.28 ? "before" : relY > 0.72 ? "after" : "inside";
          updateSidebarDropTarget({ id: page.id, pos });
        }}
        onDragLeave={(e) => {
          if (isDragLeavingElement(e) && sidebarDropTarget()?.id === page.id) {
            updateSidebarDropTarget(null);
          }
        }}
        onDrop={(e) => {
          const draggedIds = readDraggedNodeIds(e);
          if (draggedIds.length > 0 && props.onDropNodesToPage && sidebarDragId() === null) {
            e.preventDefault();
            updateSidebarDropTarget(null);
            clearNodeDrag();
            props.onDropNodesToPage(draggedIds, page);
            return;
          }
          e.preventDefault();
          const src = sidebarDragId();
          const dt = sidebarDropTarget();
          setSidebarDragId(null);
          updateSidebarDropTarget(null);
          if (src !== null && dt) {
            props.onPageDrop(src, dt.id, dt.pos);
          }
        }}
        onDragEnd={() => {
          setSidebarDragId(null);
          updateSidebarDropTarget(null);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenContextMenu(
            page,
            Math.min(e.clientX, window.innerWidth - 200),
            Math.min(e.clientY, window.innerHeight - 240),
          );
        }}
        onClick={(e) => {
          if (isRenaming()) return;
          openFromClick(page, e);
        }}
        onDblClick={(e) => {
          e.stopPropagation();
          if (canEdit()) props.onStartRename(page.id, page.title);
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            props.onOpenNodeNewTab(page);
          }
        }}
      >
        <span
          class="tree-chevron"
          onClick={(e) => {
            if (!hasChildren()) return;
            e.stopPropagation();
            props.onToggleExpanded(page.id);
          }}
        >
          <Show when={hasChildren()}>
            <IconChevron size={11} open={isExp()} />
          </Show>
        </span>
        <Show when={sidebarIconOf(page)}>
          {(ic) => (
            <span class="tree-icon">
              <span>{ic()}</span>
            </span>
          )}
        </Show>
        <Show
          when={isRenaming()}
          fallback={<span class="tree-label">{page.title}</span>}
        >
          <input
            class="tree-rename-input"
            ref={(el) => {
              queueMicrotask(() => {
                el.focus();
                el.select();
              });
            }}
            value={props.sidebarRenameDraft}
            onClick={(e) => e.stopPropagation()}
            onInput={(e) => props.onRenameDraftChange(e.currentTarget.value)}
            onBlur={(e) => {
              const next = e.currentTarget.value.trim();
              props.onCancelRename();
              if (next && next !== page.title) {
                props.onCommitRename(page, next);
              }
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                const next = e.currentTarget.value.trim();
                props.onCancelRename();
                if (next && next !== page.title) {
                  props.onCommitRename(page, next);
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                props.onCancelRename();
              }
            }}
          />
        </Show>
        <Show when={!isRenaming()}>
          <span class="tree-actions">
            <Show when={canEdit()}>
              <button
                type="button"
                class={props.isPinned(page.id) ? "tree-action pinned edit-only" : "tree-action edit-only"}
                title={props.isPinned(page.id) ? "Unpin from Favorites" : "Pin to Favorites"}
                aria-label={props.isPinned(page.id) ? `Unpin ${page.title}` : `Pin ${page.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onTogglePin(page.id, page.title);
                }}
              >
                {props.isPinned(page.id) ? "★" : "☆"}
              </button>
              <button
                type="button"
                class="tree-action edit-only"
                title="New child page"
                aria-label={`New child page under ${page.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onNewPage(page, e.shiftKey);
                }}
              >
                <IconPlus size={12} />
              </button>
            </Show>
            <button
              type="button"
              class="tree-action mobile-only-tree-menu"
              title={`Options for "${page.title}"`}
              aria-label={`Options for ${page.title}`}
              onClick={(e) => {
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                props.onOpenContextMenu(page, r.left, r.bottom + 4);
              }}
            >
              ⋯
            </button>
            <Show when={canEdit()}>
              <button
                type="button"
                class="tree-action danger-hover edit-only"
                title={`Delete "${page.title}"`}
                aria-label={`Delete ${page.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDeletePage(page);
                }}
              >
                ×
              </button>
            </Show>
          </span>
        </Show>
      </div>
    );
  }

  // Filtering shows every matching page (fuzzy ranked), collection rows included, in one list.
  const filterHits = createMemo(() => rankSidebarFilterHits(props.nodes, treeFilter(), 50));

  // If any branch in the vault is collapsed, at least one visible row in flatTreeState has
  // children and is collapsed — O(1) read from the tree memo.
  const hasCollapsedBranch = () => flatTreeState().hasAnyCollapsed;

  function renderBookmarkAdder(target: string | "root") {
    const cur = () => currentActiveNode();
    return (
      <form
        class="bookmark-add-form"
        onSubmit={(e) => {
          e.preventDefault();
          submitTypedBookmark(target);
        }}
      >
        <div class="bookmark-kind-tabs">
          <Show when={cur()}>
            <button
              type="button"
              class={addBookmarkKind() === "node" ? "bookmark-kind-pill active" : "bookmark-kind-pill"}
              onClick={() => {
                setAddBookmarkKind("node");
                setAddBookmarkValue("");
              }}
            >
              Note
            </button>
            <button
              type="button"
              class={addBookmarkKind() === "heading" ? "bookmark-kind-pill active" : "bookmark-kind-pill"}
              onClick={() => {
                setAddBookmarkKind("heading");
                setAddBookmarkValue(currentHeadings()[0]?.text ?? "");
              }}
            >
              # Heading
            </button>
            <button
              type="button"
              class={addBookmarkKind() === "block" ? "bookmark-kind-pill active" : "bookmark-kind-pill"}
              onClick={() => {
                setAddBookmarkKind("block");
                setAddBookmarkValue(currentBlockIds()[0]?.id ?? "");
              }}
            >
              ^ Block
            </button>
          </Show>
          <button
            type="button"
            class={addBookmarkKind() === "search" ? "bookmark-kind-pill active" : "bookmark-kind-pill"}
            onClick={() => {
              setAddBookmarkKind("search");
              setAddBookmarkValue("");
            }}
          >
            ⌕ Search
          </button>
        </div>

        <Show when={addBookmarkKind() === "node" && cur()}>
          <div class="bookmark-add-preview">
            {pageIcon(cur()!)} {cur()!.title}
          </div>
        </Show>

        <Show when={addBookmarkKind() === "heading"}>
          <Show
            when={currentHeadings().length > 0}
            fallback={
              <input
                type="text"
                class="input compact"
                placeholder="Heading text…"
                value={addBookmarkValue()}
                onInput={(e) => setAddBookmarkValue(e.currentTarget.value)}
              />
            }
          >
            <select
              class="input compact"
              value={addBookmarkValue()}
              onChange={(e) => setAddBookmarkValue(e.currentTarget.value)}
            >
              <For each={currentHeadings()}>
                {(h) => (
                  <option value={h.text}>
                    {"#".repeat(h.level)} {stripInlineColorMarkup(h.text)}
                  </option>
                )}
              </For>
            </select>
          </Show>
        </Show>

        <Show when={addBookmarkKind() === "block"}>
          <Show when={currentBlockIds().length > 0}>
            <select
              class="input compact"
              value={addBookmarkValue()}
              onChange={(e) => setAddBookmarkValue(e.currentTarget.value)}
            >
              <For each={currentBlockIds()}>
                {(blk) => (
                  <option value={blk.id}>
                    ^{blk.id} — {blk.snippet}
                  </option>
                )}
              </For>
            </select>
          </Show>
          <input
            type="text"
            class="input compact"
            placeholder="Block ID (e.g. abc123)…"
            value={addBookmarkValue()}
            onInput={(e) => setAddBookmarkValue(e.currentTarget.value)}
          />
        </Show>

        <Show when={addBookmarkKind() === "search"}>
          <input
            type="text"
            class="input compact"
            placeholder="Search query (e.g. task-todo: #work)…"
            value={addBookmarkValue()}
            onInput={(e) => setAddBookmarkValue(e.currentTarget.value)}
          />
        </Show>

        <div class="row" style="gap: 4px; margin-top: 2px">
          <button type="submit" class="btn compact primary" style="flex: 1">
            Add
          </button>
          <button
            type="button"
            class="btn compact"
            onClick={() => setAddBookmarkTarget(null)}
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }

  function renderTypedBookmarkRow(
    item: BookmarkFolderItem,
    sourceFolderId: string | null,
    onRemove: () => void,
  ) {
    const targetNode = () =>
      item.kind !== "search" && item.nodeId
        ? nodesById().get(item.nodeId)
        : undefined;
    const icon = () => {
      if (item.kind === "search") return "⌕";
      if (item.kind === "heading") return "#";
      if (item.kind === "block") return "^";
      return (targetNode() ? sidebarIconOf(targetNode()!) : "") || "·";
    };
    const label = () => {
      if (item.kind === "search") return item.label || item.query || "Search";
      if (item.kind === "heading") {
        return item.label || (item.subpath ?? "").replace(/^#/, "") || targetNode()?.title || "Heading";
      }
      if (item.kind === "block") {
        return item.label || (item.subpath ?? "").replace(/^#/, "") || targetNode()?.title || "Block";
      }
      return item.label || targetNode()?.title || "Page";
    };
    const subHint = () =>
      (item.kind === "heading" || item.kind === "block") && targetNode()
        ? targetNode()!.title
        : undefined;
    return (
      <Show when={item.kind === "search" || targetNode()}>
        <div
          class={
            item.kind !== "search" &&
            item.kind !== "heading" &&
            item.kind !== "block" &&
            targetNode() &&
            isActivePage(targetNode()!.id)
              ? "tree-item active"
              : "tree-item"
          }
          role="button"
          tabindex={0}
          draggable="true"
          title={
            item.kind === "search"
              ? `Run search: ${item.query}`
              : subHint()
                ? `${label()} in ${subHint()} · Drag to a bookmark folder`
                : `${label()} · Drag to a bookmark folder`
          }
          onDragStart={(e) => {
            setDragBookmark({ sourceFolderId, item });
            e.dataTransfer?.setData("text/x-trackr-bookmark", item.id);
          }}
          onDragEnd={() => {
            setDragBookmark(null);
            setDropFolderId(null);
          }}
          onClick={(e) => openBookmarkItem(item, targetNode(), e)}
        >
          <span class="tree-icon">
            <span>{icon()}</span>
          </span>
          <span class="tree-label">
            {label()}
            <Show when={subHint()}>
              {(sh) => <span class="bookmark-sub-hint"> · {sh()}</span>}
            </Show>
          </span>
          <span class="tree-actions">
            <Show when={sourceFolderId === null && bookmarkFolders().length > 0}>
              <button
                type="button"
                class="tree-action"
                title={`Move to folder "${bookmarkFolders()[0].name}"`}
                onClick={(e) => {
                  e.stopPropagation();
                  moveBookmarkToFolder(null, item, bookmarkFolders()[0].id);
                }}
              >
                ↳
              </button>
            </Show>
            <button
              type="button"
              class="tree-action"
              title="Remove bookmark"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
            >
              ×
            </button>
          </span>
        </div>
      </Show>
    );
  }

  return (
    <aside
      ref={(el) => {
        asideEl = el;
      }}
      class="sidebar"
    >
      <div class="sidebar-filter-wrap">
        <span class="sidebar-filter-icon">⌕</span>
        <input
          ref={filterInputEl}
          class="sidebar-filter-input"
          type="text"
          value={treeFilter()}
          placeholder="Filter pages…"
          aria-label="Filter sidebar pages"
          onInput={(e) => setTreeFilter(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              if (treeFilter()) setTreeFilter("");
              else filterInputEl?.blur();
            } else if (e.key === "ArrowDown") {
              const firstItem = filterInputEl?.closest(".sidebar")?.querySelector(".sidebar-scroll .tree-item");
              if (firstItem instanceof HTMLElement) {
                e.preventDefault();
                firstItem.focus();
              }
            } else if (e.key === "Enter" && filterTerm()) {
              const firstHit = filterHits()[0];
              if (firstHit) {
                e.preventDefault();
                if (e.metaKey || e.ctrlKey) props.onOpenNodeNewTab(firstHit);
                else props.onOpenNode(firstHit);
              }
            }
          }}
        />
        <Show when={treeFilter()}>
          <button
            type="button"
            class="sidebar-filter-clear"
            title="Clear filter (Esc)"
            aria-label="Clear filter"
            onClick={() => {
              setTreeFilter("");
              filterInputEl?.focus();
            }}
          >
            ×
          </button>
        </Show>
      </div>

      <div class="sidebar-scroll" ref={(el) => setSidebarScrollEl(el)}>
        {/* Bookmarks / Favorites + Bookmark Folders (Pages, Headings, Blocks) */}
        <Show when={!filterTerm() && (pinnedNodes().length > 0 || bookmarkFolders().length > 0 || rootNonSearchBookmarks().length > 0 || addingFolder() || addBookmarkTarget() !== null)}>
          <div class="sidebar-section">
            <div class="sidebar-heading sidebar-heading-row">
              <span>Bookmarks</span>
              <span class="row" style="gap: 2px">
                <button
                  type="button"
                  class="sidebar-mini-btn"
                  title="Bookmark a heading, block, or page"
                  onClick={() => {
                    if (addBookmarkTarget() === "root") {
                      setAddBookmarkTarget(null);
                    } else {
                      setAddingFolder(false);
                      setAddBookmarkKind(currentActiveNode() ? "heading" : "search");
                      setAddBookmarkTarget("root");
                      setAddBookmarkValue(currentHeadings()[0]?.text ?? "");
                    }
                  }}
                >
                  + Bookmark
                </button>
                <button
                  type="button"
                  class="sidebar-mini-btn"
                  title="New bookmark folder"
                  onClick={() => {
                    setAddBookmarkTarget(null);
                    setAddingFolder((v) => !v);
                  }}
                >
                  + Folder
                </button>
              </span>
            </div>
            <Show when={addingFolder()}>
              <form
                class="sidebar-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  createBookmarkFolder();
                }}
              >
                <input
                  type="text"
                  class="input"
                  placeholder="Folder name…"
                  value={folderDraft()}
                  onInput={(e) => setFolderDraft(e.currentTarget.value)}
                />
                <button type="submit" class="btn compact primary" disabled={!folderDraft().trim()}>
                  Add
                </button>
              </form>
            </Show>
            <Show when={addBookmarkTarget() === "root"}>
              {renderBookmarkAdder("root")}
            </Show>
            <For each={bookmarkFolders()}>
              {(folder) => {
                const isRenaming = () => renamingFolderId() === folder.id;
                const isDropOver = () => dropFolderId() === folder.id;
                return (
                <div class="bookmark-folder">
                  <div
                    class={isDropOver() ? "tree-item bookmark-folder-row tree-drop-inside" : "tree-item bookmark-folder-row"}
                    onDragOver={(e) => {
                      if (dragBookmark() || sidebarDragId() !== null) {
                        e.preventDefault();
                        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                        setDropFolderId(folder.id);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (isDragLeavingElement(e) && dropFolderId() === folder.id) {
                        setDropFolderId(null);
                      }
                    }}
                    onDrop={(e) => {
                      const bm = dragBookmark();
                      const draggedNodeId = sidebarDragId();
                      setDropFolderId(null);
                      if (bm) {
                        e.preventDefault();
                        setDragBookmark(null);
                        moveBookmarkToFolder(bm.sourceFolderId, bm.item, folder.id);
                        return;
                      }
                      if (draggedNodeId !== null) {
                        e.preventDefault();
                        setSidebarDragId(null);
                        addNodeToFolder(folder.id, draggedNodeId);
                      }
                    }}
                  >
                    <Show
                      when={!isRenaming()}
                      fallback={
                        <input
                          class="tree-rename-input"
                          ref={(el) => {
                            queueMicrotask(() => {
                              el.focus();
                              el.select();
                            });
                          }}
                          value={renameFolderDraft()}
                          onClick={(e) => e.stopPropagation()}
                          onInput={(e) => setRenameFolderDraft(e.currentTarget.value)}
                          onBlur={() => commitRenameBookmarkFolder(folder.id)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitRenameBookmarkFolder(folder.id);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setRenamingFolderId(null);
                            }
                          }}
                        />
                      }
                    >
                      <button
                        type="button"
                        class="bookmark-folder-toggle"
                        onClick={() => toggleBookmarkFolder(folder.id)}
                        onDblClick={(e) => {
                          e.stopPropagation();
                          setRenamingFolderId(folder.id);
                          setRenameFolderDraft(folder.name);
                        }}
                      >
                        <span>{folder.collapsed ? "▸" : "▾"}</span>
                        <span class="tree-label">{folder.name}</span>
                        <span class="muted" style="font-size: 10.5px">{folder.items.length}</span>
                      </button>
                      <span class="tree-actions">
                        <button
                          type="button"
                          class="tree-action"
                          title="Add page, heading, block, or search to folder"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (addBookmarkTarget() === folder.id) {
                              setAddBookmarkTarget(null);
                            } else {
                              setAddBookmarkKind(currentActiveNode() ? "node" : "search");
                              setAddBookmarkTarget(folder.id);
                              setAddBookmarkValue(currentHeadings()[0]?.text ?? "");
                            }
                          }}
                        >
                          +
                        </button>
                        <button
                          type="button"
                          class="tree-action"
                          title="Rename folder"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingFolderId(folder.id);
                            setRenameFolderDraft(folder.name);
                          }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          class="tree-action danger-hover"
                          title="Delete folder"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteBookmarkFolder(folder.id);
                          }}
                        >
                          ×
                        </button>
                      </span>
                    </Show>
                  </div>
                  <Show when={addBookmarkTarget() === folder.id}>
                    <div class="bookmark-folder-items">
                      {renderBookmarkAdder(folder.id)}
                    </div>
                  </Show>
                  <Show when={!folder.collapsed}>
                    <div class="bookmark-folder-items">
                      <For each={folder.items}>
                        {(item) =>
                          renderTypedBookmarkRow(item, folder.id, () =>
                            removeBookmarkFolderItem(folder.id, item.id),
                          )
                        }
                      </For>
                      <Show when={folder.items.length === 0 && addBookmarkTarget() !== folder.id}>
                        <div class="bookmark-folder-empty">Drag pages here or click +</div>
                      </Show>
                    </div>
                  </Show>
                </div>
                );
              }}
            </For>
            <For each={rootNonSearchBookmarks()}>
              {(item) =>
                renderTypedBookmarkRow(item, null, () => removeRootBookmarkItem(item.id))
              }
            </For>
            <For each={pinnedNodes()}>
              {(fav) => {
                const isAct = () => isActivePage(fav.id);
                return (
                  <div
                    data-sidebar-node-id={fav.id}
                    class={isAct() ? "tree-item active" : "tree-item"}
                    role="button"
                    tabindex={0}
                    draggable="true"
                    onDragStart={(e) => {
                      setSidebarDragId(fav.id);
                      e.dataTransfer?.setData("text/plain", String(fav.id));
                    }}
                    onDragEnd={() => {
                      setSidebarDragId(null);
                      setDropFolderId(null);
                    }}
                    onClick={(e) => openFromClick(fav, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(fav);
                      }
                    }}
                  >
                    <Show when={sidebarIconOf(fav)}>
                      {(ic) => (
                        <span class="tree-icon">
                          <span>{ic()}</span>
                        </span>
                      )}
                    </Show>
                    <span class="tree-label">{fav.title}</span>
                    <span class="tree-actions">
                      <Show when={bookmarkFolders().length > 0}>
                        <button
                          type="button"
                          class="tree-action"
                          title={`Add to folder "${bookmarkFolders()[0].name}"`}
                          onClick={(e) => {
                            e.stopPropagation();
                            addNodeToFolder(bookmarkFolders()[0].id, fav.id);
                          }}
                        >
                          ↳
                        </button>
                      </Show>
                      <Show when={canEdit()}>
                        <button
                          type="button"
                          class="tree-action pinned edit-only"
                          title="Unpin"
                          aria-label={`Unpin ${fav.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onTogglePin(fav.id, fav.title);
                          }}
                        >
                          ★
                        </button>
                      </Show>
                    </span>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>

        {/* Saved Layouts (tab & split layout snapshots — header always reachable even when empty) */}
        <Show when={!filterTerm() && props.onSaveWorkspaceLayout}>
          <div class="sidebar-section">
            <div class="sidebar-heading sidebar-heading-row">
              <button
                type="button"
                class="sidebar-heading-btn"
                style="padding: 0; margin: 0; flex: 1; text-align: left"
                aria-expanded={workspacesOpen() ? "true" : "false"}
                onClick={() => setWorkspacesOpen((v) => !v)}
              >
                <span>{workspacesOpen() ? "▾ Saved Layouts" : "▸ Saved Layouts"}</span>
                <Show when={(props.savedWorkspaces?.length ?? 0) > 0}>
                  <span class="muted" style="margin-left: 5px; font-size: 10.5px">
                    ({props.savedWorkspaces!.length})
                  </span>
                </Show>
              </button>
              <button
                type="button"
                class="sidebar-mini-btn"
                title="Save current tabs & split layout"
                onClick={() => {
                  setWorkspacesOpen(true);
                  setSavingWs((v) => !v);
                }}
              >
                + Save
              </button>
            </div>
            <Show when={workspacesOpen()}>
              <Show when={savingWs()}>
                <form
                  class="sidebar-inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const nm = wsDraft().trim();
                    if (!nm) return;
                    props.onSaveWorkspaceLayout?.(nm);
                    setWsDraft("");
                    setSavingWs(false);
                  }}
                >
                  <input
                    type="text"
                    class="input"
                    placeholder="Layout name…"
                    value={wsDraft()}
                    onInput={(e) => setWsDraft(e.currentTarget.value)}
                  />
                  <button type="submit" class="btn compact primary" disabled={!wsDraft().trim()}>
                    Save
                  </button>
                </form>
              </Show>
              <For each={props.savedWorkspaces ?? []}>
                {(ws) => (
                  <div
                    class="tree-item"
                    role="button"
                    tabindex={0}
                    title={`Load layout "${ws.name}" (${ws.tabs.length} ${ws.tabs.length === 1 ? "tab" : "tabs"})`}
                    onClick={() => props.onLoadWorkspaceLayout?.(ws)}
                  >
                    <span class="tree-icon">
                      <span>◫</span>
                    </span>
                    <span class="tree-label">{ws.name}</span>
                    <span class="muted" style="font-size: 10.5px">{ws.tabs.length}</span>
                    <span class="tree-actions">
                      <button
                        type="button"
                        class="tree-action danger-hover"
                        title={`Delete saved layout "${ws.name}"`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void confirmDeleteSavedLayout(ws);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  </div>
                )}
              </For>
              <Show when={(props.savedWorkspaces?.length ?? 0) === 0 && !savingWs()}>
                <div class="bookmark-folder-empty" style="display: flex; flex-direction: column; gap: 6px; align-items: flex-start">
                  <span>Save open tabs &amp; splits as reusable layouts.</span>
                  <button
                    type="button"
                    class="sidebar-mini-btn"
                    onClick={() => setSavingWs(true)}
                  >
                    + Save current layout
                  </button>
                </div>
              </Show>
            </Show>
          </div>
        </Show>

        {/* Saved Searches (unified section covering saved searches & legacy search bookmarks) */}
        <Show when={!filterTerm() && unifiedSavedSearches().length > 0}>
          <div class="sidebar-section">
            <div class="sidebar-heading">
              <span>⌕ Saved Searches</span>
            </div>
            <For each={unifiedSavedSearches()}>
              {(sv) => (
                <div
                  class="tree-item"
                  role="button"
                  tabindex={0}
                  title={`Run search: ${sv.query}`}
                  onClick={() => props.onRunSavedSearch?.(sv.query)}
                >
                  <span class="tree-icon">
                    <span>⌕</span>
                  </span>
                  <span class="tree-label">{sv.label}</span>
                  <span class="tree-actions">
                    <Show when={canEdit() || sv.bookmarkId}>
                      <button
                        type="button"
                        class="tree-action"
                        title="Remove saved search"
                        aria-label={`Remove saved search ${sv.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (sv.savedSearchId) props.onRemoveSavedSearch?.(sv.savedSearchId);
                          if (sv.bookmarkId) removeRootBookmarkItem(sv.bookmarkId);
                        }}
                      >
                        ×
                      </button>
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show
          when={filterTerm()}
          fallback={
            <div class="sidebar-section">
              <div class="sidebar-heading">
                <span>Pages</span>
                <div class="row" style="gap: 2px">
                  <Show when={props.onRevealActive && props.currentPageId}>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Reveal active page in sidebar"
                      aria-label="Reveal active page in sidebar"
                      onClick={() => props.onRevealActive?.()}
                    >
                      ◎
                    </button>
                  </Show>
                  <button
                    type="button"
                    class={sidebarSort() !== "manual" ? "icon-btn active" : "icon-btn"}
                    title={
                      sidebarSort() === "manual"
                        ? "Sort order: Manual (click for A–Z)"
                        : sidebarSort() === "az"
                          ? "Sort order: A–Z (click for Recently Updated)"
                          : "Sort order: Recently Updated (click for Manual)"
                    }
                    aria-label="Cycle sidebar sort order"
                    onClick={cycleSidebarSort}
                  >
                    {sidebarSort() === "az" ? "Az" : sidebarSort() === "recent" ? "◷" : "⇅"}
                  </button>
                  <Show when={props.onExpandAll && hasCollapsedBranch()}>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Expand all folders"
                      aria-label="Expand all folders"
                      onClick={() => props.onExpandAll?.()}
                    >
                      ⊞
                    </button>
                  </Show>
                  <Show when={props.onCollapseAll && Object.values(props.expanded).some(Boolean)}>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Collapse all folders"
                      aria-label="Collapse all folders"
                      onClick={() => props.onCollapseAll?.()}
                    >
                      ⊟
                    </button>
                  </Show>
                  <Show when={canEdit()}>
                    <button
                      type="button"
                      class="icon-btn edit-only"
                      title="New page"
                      aria-label="New page"
                      onClick={(e) => props.onNewPage(null, e.shiftKey)}
                    >
                      <IconPlus size={13} />
                    </button>
                  </Show>
                </div>
              </div>
              <Show
                when={sortedRootPages().length > 0}
                fallback={
                  <div class="muted" style="padding: 4px 8px; font-size: 12px">
                    Click <strong>+</strong> to add a page
                  </div>
                }
              >
                <div
                  class="sidebar-tree"
                  role="tree"
                  aria-label="Pages"
                  ref={(el) => setTreeContainerEl(el)}
                >
                  <Show when={virtualTreeWindow().topPad > 0}>
                    <div
                      aria-hidden="true"
                      style={`height: ${virtualTreeWindow().topPad}px; flex-shrink: 0`}
                    />
                  </Show>
                  <For each={virtualTreeWindow().items}>{(row) => renderFlatTreeRow(row)}</For>
                  <Show when={virtualTreeWindow().bottomPad > 0}>
                    <div
                      aria-hidden="true"
                      style={`height: ${virtualTreeWindow().bottomPad}px; flex-shrink: 0`}
                    />
                  </Show>
                </div>
              </Show>
            </div>
          }
        >
          <div class="sidebar-section">
            <div class="sidebar-heading">
              <span>Matching pages</span>
            </div>
            <Show
              when={filterHits().length > 0}
              fallback={
                <div class="muted" style="padding: 4px 8px; font-size: 12px">
                  No matching pages
                </div>
              }
            >
              <For each={filterHits()}>
                {(hit) => (
                  <div
                    class={isActivePage(hit.id) ? "tree-item active" : "tree-item"}
                    role="button"
                    tabindex={0}
                    data-sidebar-node-id={hit.id}
                    title={`Open "${hit.title}" · Ctrl/⌘-click for new tab`}
                    onClick={(e) => openFromClick(hit, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      props.onOpenContextMenu(
                        hit,
                        Math.min(e.clientX, window.innerWidth - 200),
                        Math.min(e.clientY, window.innerHeight - 240),
                      );
                    }}
                  >
                    <span class="tree-icon">
                      <span style="font-size: 13px; opacity: 0.78">{iconOf(hit)}</span>
                    </span>
                    <span class="tree-label">{hit.title}</span>
                    <Show when={isSidebarHidden(hit)}>
                      <span class="muted" style="font-size: 11px; margin-left: auto" title="Hidden from sidebar">
                        ◌
                      </span>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </div>

      {/* Hidden Pages & Collections Drawer (only shown when any page is hidden) */}
      <Show when={(props.hiddenPages?.length ?? 0) > 0}>
        <div class="sidebar-hidden-bar">
          <button
            type="button"
            class={hiddenOpen() ? "sidebar-trash-btn active" : "sidebar-trash-btn"}
            title={`Hidden pages & collections (still searchable in ${hotkeyHint("quickOpen")} and usable as Select sources)`}
            onClick={() => setHiddenOpen((v) => !v)}
          >
            <span>{hiddenOpen() ? "▾" : "▸"} ◌ Hidden</span>
            <span class="tool-badge">{props.hiddenPages?.length ?? 0}</span>
          </button>
          <Show when={hiddenOpen()}>
            <div class="sidebar-hidden-list">
              <For each={props.hiddenPages ?? []}>
                {(hp) => (
                  <div
                    class={isActivePage(hp.id) ? "tree-item active" : "tree-item"}
                    role="button"
                    tabindex={0}
                    data-sidebar-node-id={hp.id}
                    title={`Open "${hp.title}" · Right-click to show in sidebar`}
                    onClick={(e) => openFromClick(hp, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      props.onOpenContextMenu(
                        hp,
                        Math.min(e.clientX, window.innerWidth - 200),
                        Math.min(e.clientY, window.innerHeight - 240),
                      );
                    }}
                  >
                    <span class="tree-icon">
                      <span style="font-size: 13px; opacity: 0.68">{iconOf(hp)}</span>
                    </span>
                    <span class="tree-label" style="opacity: 0.85">{hp.title}</span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      {/* BOTTOM OF SIDEBAR: Workspace / Vault Switcher + Trash */}
      <div class="vault-footer">
        <Show when={props.vaultOpen}>
          <Loading fallback={null}>
            <VaultSwitcherPopover
              vaults={props.vaults}
              activeUrl={props.activeUrl}
              connected={props.connected}
              workspace={props.workspace}
              serverWorkspaces={props.serverWorkspaces}
              offlineCopy={props.isOfflineCopy ?? props.syncState !== null}
              onClose={props.onCloseVault}
              onConnectTo={props.onConnectTo}
              onOpenVaultSettings={props.onOpenVaultSettings}
              onAddServer={props.onAddServer}
              onRemoveServer={props.onRemoveServer}
              onOpenAccounts={props.onOpenAccounts}
              onVaultRenamed={props.onVaultRenamed}
              askConfirm={props.askConfirm}
            />
          </Loading>
        </Show>

        <div class="vault-footer-row">
          <button
            class="vault-trigger"
            title={[props.activeUrl, props.serverVersion, props.syncState?.title].filter(Boolean).join("\n")}
            onClick={() => props.onToggleVaultOpen()}
          >
            <span class={props.connected ? "status-dot online" : "status-dot"} />
            <div class="vault-info">
              <div class="vault-name-row">
                <div class="vault-name">{props.workspace?.name ?? "Disconnected"}</div>
                <Show when={!canEdit()}>
                  <span class="vault-view-only" title="Your account can read this vault but not change it">View only</span>
                </Show>
              </div>
              {/* Server · sync state */}
              <div class="vault-url">
                <span
                  class={
                    isLoopbackOrigin(serverOrigin(props.activeUrl))
                      ? "vault-server-badge local"
                      : "vault-server-badge remote"
                  }
                  title={serverOrigin(props.activeUrl)}
                >
                  {savedServerLabel(props.vaults, serverOrigin(props.activeUrl))}
                </span>
                <span class="vault-url-sep">·</span>
                <span class={`vault-sync-state tone-${props.syncState?.tone ?? (props.connected ? "quiet" : "error")}`}>
                  {props.syncState?.label ?? (props.connected ? "Saved" : "Offline")}
                </span>
              </div>
            </div>
            <span class="base-caret" aria-hidden="true">
              <IconChevronsUpDown size={13} />
            </span>
          </button>

          <button
            type="button"
            class={props.trashOpen ? "vault-footer-icon-btn active" : "vault-footer-icon-btn"}
            title={
              props.trashCount > 0
                ? `Trash (${props.trashCount}) — restore or permanently delete pages`
                : "View Trash (restore or permanently delete pages)"
            }
            aria-label={props.trashCount > 0 ? `Trash (${props.trashCount})` : "Trash"}
            onClick={() => props.onOpenTrash()}
          >
            <IconTrash size={14} />
            <Show when={props.trashCount > 0}>
              <span class="vault-footer-badge">{props.trashCount}</span>
            </Show>
          </button>
        </div>
      </div>
      <Show when={props.onResizeWidth}>
        <div
          class="sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          title="Drag to resize sidebar · Double-click to reset"
          onPointerDown={startSidebarResize}
          onDblClick={() => props.onResetWidth?.()}
        />
      </Show>
    </aside>
  );
}
