import { createMemo, createSignal, For, Show } from "solid-js";
import {
  isTemplateNode,
  parseFlatDcf,
  type ContainerBlock,
  type TrackrNode,
  type VaultConnection,
  type Workspace,
} from "./api";
import { IconChevron, IconFile, IconFolder, IconPlus } from "./Icons";
import { VaultSwitcherPopover } from "./modals/VaultSwitcherPopover";
import { createKeySelector, shallowArrayEqual } from "./reactive";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import type { ContainerTab } from "./workspacePrefs";

export interface SidebarProps {
  nodes: TrackrNode[];
  allBlocks: ContainerBlock[];
  rootContainers: TrackrNode[];
  pinnedIds: number[];
  recentIds: number[];
  expanded: Record<number, boolean>;
  activeContainerId: number | null;
  containerTab: ContainerTab;
  expandedBlockId: number | null;
  openNodeId: number | null;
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
  childContainers: (parentId: number) => TrackrNode[];
  nodeIconOf: (node: TrackrNode, fallback: string) => string;
  isPinned: (id: number) => boolean;
  isOrphanedCollectionItem: (node: TrackrNode) => boolean;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab: (node: TrackrNode) => void;
  onOpenContainer: (container: TrackrNode) => void;
  onOpenContainerNewTab: (containerId: number) => void;
  onOpenPageDbBlock: (containerId: number, blockId: number, newTab: boolean) => void;
  onTogglePin: (id: number, title: string) => void;
  onDismissRecent: (id: number) => void;
  onToggleExpanded: (id: number) => void;
  onStartRename: (id: number, title: string) => void;
  onRenameDraftChange: (val: string) => void;
  onCancelRename: () => void;
  onCommitRename: (container: TrackrNode, nextTitle: string) => void;
  onOpenContextMenu: (container: TrackrNode, left: number, top: number) => void;
  onContainerDrop: (srcId: number, targetId: number, pos: "before" | "inside" | "after") => void;
  onDropNodesToContainer?: (nodeIds: number[], targetContainerId: number) => void;
  onDropNodesToCollectionBlock?: (nodeIds: number[], targetBlock: ContainerBlock) => void;
  onNewContainer: (parentId: number | null, parentLabel: string) => void;
  onDeleteContainer: (container: TrackrNode) => void;
  onOpenTrash: () => void;
  onToggleVaultOpen: () => void;
  onCloseVault: () => void;
  onConnectTo: (url: string, wsId?: number) => void;
  onOpenVaultSettings: () => void;
}

export function Sidebar(props: SidebarProps) {
  const [recentCollapsed, setRecentCollapsed] = createSignal(false);
  const [treeFilter, setTreeFilter] = createSignal("");
  const [sidebarDragId, setSidebarDragId] = createSignal<number | null>(null);
  const [sidebarDropTarget, setSidebarDropTarget] = createSignal<{
    id: number;
    pos: "before" | "inside" | "after";
  } | null>(null);
  const [sidebarBlockDropId, setSidebarBlockDropId] = createSignal<number | null>(null);
  let filterInputEl: HTMLInputElement | undefined;

  const filterTerm = () => treeFilter().trim().toLowerCase();

  const nodesById = createMemo(() => {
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

  const recentNodes = createMemo(
    () => {
      const byId = nodesById();
      const out: TrackrNode[] = [];
      for (const id of props.recentIds) {
        const n = byId.get(id);
        if (n && !isTemplateNode(n) && !props.isOrphanedCollectionItem(n)) {
          out.push(n);
          if (out.length >= 5) break;
        }
      }
      return out;
    },
    { equals: shallowArrayEqual },
  );

  const pageDbBlocksByContainer = createMemo(() => {
    const map = new Map<number, { block: ContainerBlock; title: string }[]>();
    for (const b of props.allBlocks) {
      if (b.kind !== "collection" && b.kind !== "hoist" && b.kind !== "containers") continue;
      const cfg = parseFlatDcf(b.config_dcf);
      if (cfg.display !== "page") continue;
      let list = map.get(b.container_id);
      if (!list) {
        list = [];
        map.set(b.container_id, list);
      }
      list.push({ block: b, title: cfg.title || "Collection" });
    }
    return map;
  });

  const pageNodesByContainer = createMemo(() => {
    const byId = nodesById();
    const map = new Map<number, TrackrNode[]>();
    const seen = new Set<string>();
    for (const b of props.allBlocks) {
      if (b.kind !== "doc" && b.kind !== "node") continue;
      const cfg = parseFlatDcf(b.config_dcf);
      if (b.kind === "doc" && cfg.display === "inline") continue;
      if (b.kind === "node" && cfg.display !== "compact" && cfg.inline !== "false") continue;
      const nid = Number(cfg.node_id || 0);
      if (nid <= 0) continue;
      const target = byId.get(nid);
      if (!target || isTemplateNode(target)) continue;
      const dedupeKey = `${b.container_id}:${nid}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      let list = map.get(b.container_id);
      if (!list) {
        list = [];
        map.set(b.container_id, list);
      }
      list.push(target);
    }
    return map;
  });

  const isActiveContainer = createKeySelector(() => props.activeContainerId);
  const isActiveOpenNode = createKeySelector(() => props.openNodeId);
  const isRenamingId = createKeySelector(() => props.sidebarRenameId);
  const isExpandedBlock = createKeySelector(() => props.expandedBlockId);

  function branchHasMatch(container: TrackrNode, q: string, seen = new Set<number>()): boolean {
    if (!q) return true;
    if (seen.has(container.id)) return false;
    seen.add(container.id);
    if (container.title.toLowerCase().includes(q)) return true;
    for (const blk of pageDbBlocksByContainer().get(container.id) ?? []) {
      if (blk.title.toLowerCase().includes(q)) return true;
    }
    for (const pn of pageNodesByContainer().get(container.id) ?? []) {
      if (pn.title.toLowerCase().includes(q)) return true;
    }
    for (const kid of props.childContainers(container.id)) {
      if (branchHasMatch(kid, q, seen)) return true;
    }
    return false;
  }

  function renderContainerBranch(container: TrackrNode, depth: number) {
    const q = filterTerm();
    const selfMatches = () => !q || container.title.toLowerCase().includes(q);
    const kids = () => {
      const all = props.childContainers(container.id);
      if (!q || selfMatches()) return all;
      return all.filter((k) => branchHasMatch(k, q));
    };
    const pageDbBlocks = () => {
      const all = pageDbBlocksByContainer().get(container.id) ?? [];
      if (!q || selfMatches()) return all;
      return all.filter((b) => b.title.toLowerCase().includes(q));
    };
    const pageNodes = () => {
      const all = pageNodesByContainer().get(container.id) ?? [];
      if (!q || selfMatches()) return all;
      return all.filter((n) => n.title.toLowerCase().includes(q));
    };
    const hasChildren = () =>
      kids().length > 0 || pageDbBlocks().length > 0 || pageNodes().length > 0;
    const isExp = () => (q ? hasChildren() : Boolean(props.expanded[container.id]));
    const isActive = () =>
      isActiveContainer(container.id) &&
      props.containerTab === "layout" &&
      props.expandedBlockId === null &&
      props.openNodeId === null;

    const isRenaming = () => isRenamingId(container.id);
    const dropPos = () =>
      sidebarDropTarget()?.id === container.id ? sidebarDropTarget()!.pos : null;

    return (
      <>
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
          data-sidebar-node-id={container.id}
          role="button"
          tabindex={0}
          draggable={isRenaming() ? "false" : "true"}
          style={{ "padding-left": `${6 + depth * 14}px` }}
          title="Click to open · Double-click to rename · Drag to reorder · Right-click for options"
          onDragStart={(e) => {
            setSidebarDragId(container.id);
            e.dataTransfer?.setData("text/plain", String(container.id));
          }}
          onDragOver={(e) => {
            const nodeDrag = activeNodeDrag();
            if (nodeDrag && nodeDrag.nodeIds.length > 0 && props.onDropNodesToContainer) {
              if (!nodeDrag.nodeIds.includes(container.id)) {
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setSidebarDropTarget({ id: container.id, pos: "inside" });
              }
              return;
            }
            if (sidebarDragId() === null || sidebarDragId() === container.id) return;
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const relY = (e.clientY - rect.top) / Math.max(rect.height, 1);
            const pos: "before" | "inside" | "after" =
              relY < 0.28 ? "before" : relY > 0.72 ? "after" : "inside";
            setSidebarDropTarget({ id: container.id, pos });
          }}
          onDragLeave={() => {
            if (sidebarDropTarget()?.id === container.id) setSidebarDropTarget(null);
          }}
          onDrop={(e) => {
            const draggedIds = readDraggedNodeIds(e);
            if (draggedIds.length > 0 && props.onDropNodesToContainer && sidebarDragId() === null) {
              e.preventDefault();
              setSidebarDropTarget(null);
              clearNodeDrag();
              props.onDropNodesToContainer(draggedIds, container.id);
              return;
            }
            e.preventDefault();
            const src = sidebarDragId();
            const dt = sidebarDropTarget();
            setSidebarDragId(null);
            setSidebarDropTarget(null);
            if (src !== null && dt) {
              props.onContainerDrop(src, dt.id, dt.pos);
            }
          }}
          onDragEnd={() => {
            setSidebarDragId(null);
            setSidebarDropTarget(null);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            props.onOpenContextMenu(
              container,
              Math.min(e.clientX, window.innerWidth - 200),
              Math.min(e.clientY, window.innerHeight - 240),
            );
          }}
          onClick={(e) => {
            if (isRenaming()) return;
            if (e.metaKey || e.ctrlKey) {
              e.preventDefault();
              props.onOpenContainerNewTab(container.id);
            } else {
              props.onOpenContainer(container);
            }
          }}
          onDblClick={(e) => {
            e.stopPropagation();
            props.onStartRename(container.id, container.title);
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              props.onOpenContainerNewTab(container.id);
            }
          }}
        >
          <span
            class="tree-chevron"
            onClick={(e) => {
              if (!hasChildren()) return;
              e.stopPropagation();
              props.onToggleExpanded(container.id);
            }}
          >
            <Show when={hasChildren()} fallback={<span style="opacity: 0.25">·</span>}>
              <IconChevron size={12} open={isExp()} />
            </Show>
          </span>
          <span class="tree-icon">
            <Show
              when={props.nodeIconOf(container, "")}
              fallback={
                container.view_mode === "database" ? (
                  <span style="font-size: 13px; opacity: 0.78">⊞</span>
                ) : (
                  <IconFolder size={13} />
                )
              }
            >
              {(ic) => <span>{ic()}</span>}
            </Show>
          </span>
          <Show
            when={isRenaming()}
            fallback={<span class="tree-label">{container.title}</span>}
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
                if (next && next !== container.title) {
                  props.onCommitRename(container, next);
                }
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  const next = e.currentTarget.value.trim();
                  props.onCancelRename();
                  if (next && next !== container.title) {
                    props.onCommitRename(container, next);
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
              <span
                class={props.isPinned(container.id) ? "tree-action pinned" : "tree-action"}
                title={props.isPinned(container.id) ? "Unpin from Favorites" : "Pin to Favorites"}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onTogglePin(container.id, container.title);
                }}
              >
                {props.isPinned(container.id) ? "★" : "☆"}
              </span>
              <span
                class="tree-action"
                title="Add container"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onNewContainer(container.id, container.title);
                }}
              >
                <IconPlus size={12} />
              </span>
              <span
                class="tree-action danger-hover"
                title={`Delete "${container.title}"`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDeleteContainer(container);
                }}
              >
                ×
              </span>
            </span>
          </Show>
        </div>
        <Show when={isExp()}>
          <div class="tree-children">
            <For each={kids()}>{(kid) => renderContainerBranch(kid, depth + 1)}</For>
            <For each={pageDbBlocks()}>
              {(entry) => {
                const dbBlk = entry.block;
                const isBlkActive = () =>
                  isActiveContainer(container.id) &&
                  props.containerTab === "layout" &&
                  isExpandedBlock(dbBlk.id) &&
                  props.openNodeId === null;
                return (
                  <button
                    class={[
                      "tree-item",
                      isBlkActive() ? "active" : "",
                      sidebarBlockDropId() === dbBlk.id ? "drop-inside" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{ "padding-left": `${6 + (depth + 1) * 14}px` }}
                    title="Click to open collection · Ctrl/⌘-click for new tab · Drop items here to move"
                    onDragOver={(e) => {
                      const nd = activeNodeDrag();
                      if (
                        !nd ||
                        nd.nodeIds.length === 0 ||
                        nd.sourceBlockId === dbBlk.id ||
                        !props.onDropNodesToCollectionBlock
                      ) {
                        return;
                      }
                      e.preventDefault();
                      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                      setSidebarBlockDropId(dbBlk.id);
                    }}
                    onDragLeave={() => {
                      if (sidebarBlockDropId() === dbBlk.id) setSidebarBlockDropId(null);
                    }}
                    onDrop={(e) => {
                      const ids = readDraggedNodeIds(e);
                      if (ids.length > 0 && props.onDropNodesToCollectionBlock) {
                        e.preventDefault();
                        setSidebarBlockDropId(null);
                        clearNodeDrag();
                        props.onDropNodesToCollectionBlock(ids, dbBlk);
                      }
                    }}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey) {
                        e.preventDefault();
                        props.onOpenPageDbBlock(container.id, dbBlk.id, true);
                      } else {
                        props.onOpenPageDbBlock(container.id, dbBlk.id, false);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenPageDbBlock(container.id, dbBlk.id, true);
                      }
                    }}
                  >
                    <span class="tree-chevron">
                      <span style="opacity: 0.25">·</span>
                    </span>
                    <span class="tree-icon">
                      <span style="font-size: 13px; opacity: 0.78">⊞</span>
                    </span>
                    <span class="tree-label">{entry.title}</span>
                  </button>
                );
              }}
            </For>
            <For each={pageNodes()}>
              {(pNode) => {
                const isNodeActive = () => isActiveOpenNode(pNode.id);
                const fallbackIc = () =>
                  pNode.props?.source_format === "obsidian_canvas" ||
                  pNode.props?.page_view === "canvas"
                    ? "❖"
                    : pNode.kind === "doc"
                      ? "¶"
                      : "◇";
                return (
                  <button
                    class={isNodeActive() ? "tree-item active" : "tree-item"}
                    style={{ "padding-left": `${6 + (depth + 1) * 14}px` }}
                    title={`Open "${pNode.title}" · Ctrl/⌘-click for new tab`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(pNode);
                      } else {
                        props.onOpenNode(pNode);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(pNode);
                      }
                    }}
                  >
                    <span class="tree-chevron">
                      <span style="opacity: 0.25">·</span>
                    </span>
                    <span class="tree-icon">
                      <span style="font-size: 13px; opacity: 0.78">
                        {props.nodeIconOf(pNode, fallbackIc())}
                      </span>
                    </span>
                    <span class="tree-label">{pNode.title}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>
      </>
    );
  }

  const filteredRootContainers = createMemo(() => {
    const q = filterTerm();
    if (!q) return props.rootContainers;
    return props.rootContainers.filter((c) => branchHasMatch(c, q));
  });

  const flatFilterHits = createMemo(() => {
    const q = filterTerm();
    if (!q) return [];
    return props.nodes
      .filter(
        (n) =>
          n.kind !== "container" &&
          !isTemplateNode(n) &&
          !n.props?._trashed &&
          n.title.toLowerCase().includes(q),
      )
      .slice(0, 14);
  });

  return (
    <aside class="sidebar">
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
            } else if (e.key === "Enter" && filterTerm()) {
              const firstHit = flatFilterHits()[0] ?? filteredRootContainers()[0];
              if (firstHit) {
                e.preventDefault();
                props.onOpenNode(firstHit);
              }
            }
          }}
        />
        <Show when={treeFilter()}>
          <button
            type="button"
            class="sidebar-filter-clear"
            title="Clear filter (Esc)"
            onClick={() => {
              setTreeFilter("");
              filterInputEl?.focus();
            }}
          >
            ×
          </button>
        </Show>
      </div>

      <div class="sidebar-scroll">
        {/* Favorites / Pinned */}
        <Show when={!filterTerm() && pinnedNodes().length > 0}>
          <div class="sidebar-section">
            <div class="sidebar-heading">
              <span>★ Favorites</span>
            </div>
            <For each={pinnedNodes()}>
              {(fav) => {
                const isAct = () =>
                  fav.kind === "container"
                    ? isActiveContainer(fav.id) && props.openNodeId === null
                    : isActiveOpenNode(fav.id);
                return (
                  <div
                    data-sidebar-node-id={fav.id}
                    class={isAct() ? "tree-item active" : "tree-item"}
                    role="button"
                    tabindex={0}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(fav);
                      } else {
                        props.onOpenNode(fav);
                      }
                    }}
                  >
                    <span class="tree-icon">
                      <Show
                        when={props.nodeIconOf(fav, "")}
                        fallback={
                          fav.kind === "container" ? (
                            <IconFolder size={13} />
                          ) : (
                            <IconFile size={13} />
                          )
                        }
                      >
                        {(ic) => <span>{ic()}</span>}
                      </Show>
                    </span>
                    <span class="tree-label">{fav.title}</span>
                    <span class="tree-actions">
                      <span
                        class="tree-action pinned"
                        title="Unpin"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onTogglePin(fav.id, fav.title);
                        }}
                      >
                        ★
                      </span>
                    </span>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>

        {/* Recent */}
        <Show when={!filterTerm() && recentNodes().length > 0}>
          <div class="sidebar-section">
            <button
              type="button"
              class="sidebar-heading sidebar-heading-btn"
              onClick={() => setRecentCollapsed(!recentCollapsed())}
            >
              <span>{recentCollapsed() ? "▸ Recent" : "▾ Recent"}</span>
            </button>
            <Show when={!recentCollapsed()}>
              <For each={recentNodes()}>
                {(rec) => (
                  <div
                    class="tree-item"
                    role="button"
                    tabindex={0}
                    data-sidebar-node-id={rec.id}
                    draggable={rec.kind !== "container" ? "true" : "false"}
                    onDragStart={(e) => {
                      if (rec.kind !== "container") {
                        setSidebarDragId(rec.id);
                        e.dataTransfer?.setData("text/plain", String(rec.id));
                      }
                    }}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(rec);
                      } else {
                        props.onOpenNode(rec);
                      }
                    }}
                  >
                    <span class="tree-icon">
                      <Show
                        when={props.nodeIconOf(rec, "")}
                        fallback={
                          rec.kind === "container" ? (
                            <IconFolder size={13} />
                          ) : (
                            <IconFile size={13} />
                          )
                        }
                      >
                        {(ic) => <span>{ic()}</span>}
                      </Show>
                    </span>
                    <span class="tree-label">{rec.title}</span>
                    <span class="tree-actions">
                      <span
                        class={props.isPinned(rec.id) ? "tree-action pinned" : "tree-action"}
                        title={props.isPinned(rec.id) ? "Unpin" : "Pin to Favorites"}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onTogglePin(rec.id, rec.title);
                        }}
                      >
                        {props.isPinned(rec.id) ? "★" : "☆"}
                      </span>
                      <span
                        class="tree-action"
                        title="Dismiss from Recent (Del moves item to Trash)"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onDismissRecent(rec.id);
                        }}
                      >
                        ×
                      </span>
                    </span>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </Show>

        <div class="sidebar-section">
          <div class="sidebar-heading">
            <span>{filterTerm() ? "Matching Hubs" : "Pages & Hubs"}</span>
            <div class="row" style="gap: 2px">
              <button
                class="icon-btn"
                title="New Layout Hub (C)"
                onClick={() => props.onNewContainer(null, props.workspace?.name ?? "Workspace")}
              >
                <IconPlus size={13} />
              </button>
            </div>
          </div>
          <Show
            when={filteredRootContainers().length > 0}
            fallback={
              <div class="muted" style="padding: 4px 8px; font-size: 12px">
                {filterTerm() ? "No matching hubs" : <>Click <strong>+</strong> to add a hub</>}
              </div>
            }
          >
            <For each={filteredRootContainers()}>{(c) => renderContainerBranch(c, 0)}</For>
          </Show>
        </div>

        <Show when={filterTerm() && flatFilterHits().length > 0}>
          <div class="sidebar-section">
            <div class="sidebar-heading">
              <span>Matching Pages</span>
            </div>
            <For each={flatFilterHits()}>
              {(hit) => (
                <button
                  type="button"
                  class={isActiveOpenNode(hit.id) ? "tree-item active" : "tree-item"}
                  title={`Open "${hit.title}" · Ctrl/⌘-click for new tab`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(hit);
                    } else {
                      props.onOpenNode(hit);
                    }
                  }}
                >
                  <span class="tree-icon">
                    <span style="font-size: 13px; opacity: 0.78">
                      {props.nodeIconOf(hit, hit.kind === "doc" ? "¶" : "◇")}
                    </span>
                  </span>
                  <span class="tree-label">{hit.title}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>

      {/* Trash Trigger */}
      <div class="sidebar-trash-bar">
        <button
          type="button"
          class={props.trashOpen ? "sidebar-trash-btn active" : "sidebar-trash-btn"}
          title="View Trash (restore or permanently delete items)"
          onClick={() => props.onOpenTrash()}
        >
          <span>⊘ Trash</span>
          <Show when={props.trashCount > 0}>
            <span class="tool-badge">{props.trashCount}</span>
          </Show>
        </button>
      </div>

      {/* BOTTOM OF SIDEBAR: Workspace / Vault Switcher */}
      <div class="vault-footer">
        <Show when={props.vaultOpen}>
          <VaultSwitcherPopover
            vaults={props.vaults}
            activeUrl={props.activeUrl}
            connected={props.connected}
            workspace={props.workspace}
            serverWorkspaces={props.serverWorkspaces}
            onClose={props.onCloseVault}
            onConnectTo={props.onConnectTo}
            onOpenVaultSettings={props.onOpenVaultSettings}
          />
        </Show>

        <button class="vault-trigger" onClick={() => props.onToggleVaultOpen()}>
          <span class={props.connected ? "status-dot online" : "status-dot"} />
          <div class="vault-info">
            <div class="vault-name">{props.workspace?.name ?? "Disconnected"}</div>
            <div class="vault-url">
              {props.activeUrl.replace(/^https?:\/\//, "")}
              {props.serverVersion ? ` · ${props.serverVersion}` : ""}
            </div>
          </div>
          <span class="muted">⇅</span>
        </button>
      </div>
    </aside>
  );
}
