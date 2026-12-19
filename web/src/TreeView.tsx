import "./styles/03-collections-views.css";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { type PropValue, type TrackrNode } from "./api";
import { VIRTUAL_TABLE_MIN_ROWS, virtualSliceWindow } from "./collection/collectionHelpers";
import { createElementScrollWindow } from "./collection/tableVirtualization";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { buildTreeHierarchy } from "./collectionViewsEngine";
import { createKeySelector, shallowArrayEqual } from "./reactive";

export interface TreeViewProps {
  nodes: TrackrNode[];
  visibleCols: string[];
  parentField: string;
  keyboardActive?: boolean;
  resetTick?: number;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onMoveNode?: (node: TrackrNode, targetPageId: number) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  onAddNew?: (initialProps?: Record<string, PropValue>) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
}

export function TreeView(props: TreeViewProps) {
  const [collapsedIds, setCollapsedIds] = createSignal<Set<number>>(new Set());
  const [focusedId, setFocusedId] = createSignal<number | null>(null);
  const [dragNodeId, setDragNodeId] = createSignal<number | null>(null);
  const [dragOverId, setDragOverId] = createSignal<number | null>(null);
  const isRowFocused = createKeySelector(focusedId);
  const isRowDragOver = createKeySelector(dragOverId);
  let rootRef: HTMLDivElement | undefined;

  const rows = createMemo(() =>
    buildTreeHierarchy(props.nodes, props.parentField, collapsedIds()),
  );
  const rowsById = createMemo(() => {
    const m = new Map<number, ReturnType<typeof rows>[number]>();
    for (const r of rows()) m.set(r.node.id, r);
    return m;
  });
  const rowIds = createMemo(() => rows().map((r) => r.node.id), { equals: shallowArrayEqual });

  const treeScroll = createElementScrollWindow({
    enabled: () => rowIds().length >= VIRTUAL_TABLE_MIN_ROWS,
    headerOffset: (el) => {
      const thead = (el as HTMLTableElement).tHead;
      return thead ? thead.getBoundingClientRect().height : 36;
    },
  });

  const virtualTreeWindow = createMemo(
    () => {
      const ids = rowIds();
      if (ids.length < VIRTUAL_TABLE_MIN_ROWS) {
        return { items: ids, topPad: 0, bottomPad: 0 };
      }
      const fid = focusedId();
      const focusIdx = fid !== null ? ids.indexOf(fid) : -1;
      return virtualSliceWindow(
        ids,
        treeScroll.viewportHeight(),
        treeScroll.scrollTop(),
        focusIdx,
        VIRTUAL_TABLE_MIN_ROWS,
        38,
      );
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  function toggleCollapse(id: number) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function expandAll() {
    setCollapsedIds(new Set<number>());
  }

  function collapseAll() {
    const all = buildTreeHierarchy(props.nodes, props.parentField, new Set());
    setCollapsedIds(new Set(all.filter((r) => r.hasChildren).map((r) => r.node.id)));
  }

  const canReparent = () =>
    Boolean(props.parentField ? props.onQuickPropChange : props.onMoveNode);

  function reparent(childId: number, newParent: TrackrNode) {
    if (childId === newParent.id) return;
    const child = props.nodes.find((n) => n.id === childId);
    if (!child) return;
    if (props.parentField && props.onQuickPropChange) {
      props.onQuickPropChange(child, props.parentField, String(newParent.id));
    } else if (!props.parentField && props.onMoveNode) {
      props.onMoveNode(child, newParent.id);
    }
    setCollapsedIds((prev) => {
      if (!prev.has(newParent.id)) return prev;
      const next = new Set(prev);
      next.delete(newParent.id);
      return next;
    });
  }

  function focusRow(id: number) {
    setFocusedId(id);
    queueMicrotask(() => {
      rootRef
        ?.querySelector(`.tree-row[data-item-id="${id}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setFocusedId(null));
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedId(null);
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onFocusItem: (nodeId) => focusRow(nodeId),
    onKeyDown: (e) => {
      const list = rows();
      const low = e.key.toLowerCase();
      if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) {
          leaveCollection(1);
          return;
        }
        const idx = list.findIndex((r) => r.node.id === focusedId());
        if (idx < 0) focusRow(list[0].node.id);
        else if (idx >= list.length - 1) leaveCollection(1);
        else focusRow(list[idx + 1].node.id);
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (list.length === 0) {
          leaveCollection(-1);
          return;
        }
        const idx = list.findIndex((r) => r.node.id === focusedId());
        if (idx < 0) {
          if (!leaveCollection(-1)) focusRow(list[list.length - 1].node.id);
        } else if (idx === 0) {
          leaveCollection(-1);
        } else {
          focusRow(list[idx - 1].node.id);
        }
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        const cur = list.find((r) => r.node.id === focusedId());
        if (!cur) {
          if (list.length > 0) focusRow(list[0].node.id);
          return;
        }
        if (cur.hasChildren && !collapsedIds().has(cur.node.id)) {
          toggleCollapse(cur.node.id);
        } else if (cur.parentId !== null) {
          focusRow(cur.parentId);
        }
      } else if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        const curIdx = list.findIndex((r) => r.node.id === focusedId());
        if (curIdx < 0) {
          if (list.length > 0) focusRow(list[0].node.id);
          return;
        }
        const cur = list[curIdx];
        if (cur.hasChildren && collapsedIds().has(cur.node.id)) {
          toggleCollapse(cur.node.id);
        } else if (cur.hasChildren && list[curIdx + 1]) {
          focusRow(list[curIdx + 1].node.id);
        }
      } else if (e.key === "Enter") {
        const cur = list.find((r) => r.node.id === focusedId());
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur.node);
        }
      } else if (e.key === "Delete" && props.onDeleteNode) {
        const cur = list.find((r) => r.node.id === focusedId());
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onDeleteNode(cur.node);
        }
      }
    },
  });

  const shownCols = () => props.visibleCols.filter((c) => c !== props.parentField).slice(0, 4);

  return (
    <div ref={rootRef} class="tree-view">
      <div class="tree-bar">
        <span class="muted" style="font-size: 11.5px">
          Nest by: <strong>{props.parentField || "Parent page"}</strong>
        </span>
        <div class="row" style="gap: 4px">
          <button type="button" class="ghost-tool" onClick={expandAll}>
            Expand all
          </button>
          <button type="button" class="ghost-tool" onClick={collapseAll}>
            Collapse all
          </button>
        </div>
      </div>

      <Show
        when={rows().length > 0}
        fallback={<div class="base-empty">No pages in this tree yet.</div>}
      >
        <div class="tree-table-wrap">
          <table class="base-table tree-table" ref={(el) => treeScroll.setEl(el)}>
            <thead>
              <tr>
                <th>Name</th>
                <For each={shownCols()}>{(col) => <th>{col}</th>}</For>
                <Show when={props.onAddNew && props.parentField}>
                  <th style="width: 34px" />
                </Show>
              </tr>
            </thead>
            <tbody>
              <Show when={virtualTreeWindow().topPad > 0}>
                <tr aria-hidden="true">
                  <td
                    colspan={1 + shownCols().length + (props.onAddNew && props.parentField ? 1 : 0)}
                    style={`height: ${virtualTreeWindow().topPad}px; padding: 0; border: none`}
                  />
                </tr>
              </Show>
              <For each={virtualTreeWindow().items}>
                {(id) => {
                  const row = () => rowsById().get(id);
                  const isCollapsed = () => collapsedIds().has(id);
                  return (
                    <Show when={row()}>
                      {(r) => (
                        <tr
                          data-item-id={id}
                          class={`tree-row${isRowFocused(id) ? " row-focused" : ""}${isRowDragOver(id) ? " drag-over" : ""}`}
                          draggable={canReparent() ? "true" : "false"}
                          onClick={() => setFocusedId(id)}
                          onDragStart={(e) => {
                            setDragNodeId(id);
                            e.dataTransfer?.setData("text/plain", String(id));
                          }}
                          onDragEnd={() => {
                            setDragNodeId(null);
                            setDragOverId(null);
                          }}
                          onDragOver={(e) => {
                            if (!canReparent() || dragNodeId() === id) return;
                            e.preventDefault();
                            if (dragOverId() !== id) setDragOverId(id);
                          }}
                          onDragLeave={(e) => {
                            if (e.currentTarget === e.target) setDragOverId(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const cid = dragNodeId();
                            setDragNodeId(null);
                            setDragOverId(null);
                            if (cid) reparent(cid, r().node);
                          }}
                        >
                          <td class="tree-name-cell">
                            <div
                              class="tree-name-inner"
                              style={{ "padding-left": `${r().depth * 20}px` }}
                            >
                              <Show when={r().depth > 0}>
                                <span class="tree-guide-rail" aria-hidden="true" />
                              </Show>
                              <Show
                                when={r().hasChildren}
                                fallback={<span class="tree-leaf-dot" aria-hidden="true">·</span>}
                              >
                                <button
                                  type="button"
                                  class="tree-caret-btn"
                                  aria-label={isCollapsed() ? "Expand" : "Collapse"}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleCollapse(id);
                                  }}
                                >
                                  {isCollapsed() ? "▸" : "▾"}
                                </button>
                              </Show>
                              <button
                                type="button"
                                class="tree-title-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  props.onOpenNode(r().node);
                                }}
                              >
                                {r().node.title || "Untitled"}
                              </button>
                              <Show when={r().hasChildren}>
                                <span class="tree-child-count">{r().childCount}</span>
                              </Show>
                            </div>
                          </td>
                          <For each={shownCols()}>
                            {(col) => (
                              <td class="tree-prop-cell">
                                {props.renderPropCell
                                  ? props.renderPropCell(r().node, col)
                                  : props.renderPropBadge?.(r().node, col)}
                              </td>
                            )}
                          </For>
                          <Show when={props.onAddNew && props.parentField}>
                            <td class="tree-act-cell">
                              <button
                                type="button"
                                class="ghost-tool"
                                title={`Add child under "${r().node.title}"`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  props.onAddNew?.({ [props.parentField]: String(id) });
                                }}
                              >
                                +
                              </button>
                            </td>
                          </Show>
                        </tr>
                      )}
                    </Show>
                  );
                }}
              </For>
              <Show when={virtualTreeWindow().bottomPad > 0}>
                <tr aria-hidden="true">
                  <td
                    colspan={1 + shownCols().length + (props.onAddNew && props.parentField ? 1 : 0)}
                    style={`height: ${virtualTreeWindow().bottomPad}px; padding: 0; border: none`}
                  />
                </tr>
              </Show>
            </tbody>
          </table>
        </div>
      </Show>
    </div>
  );
}
