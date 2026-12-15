import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { type PropValue, type TrackrNode } from "./api";
import { buildTreeHierarchy } from "./collectionViewsEngine";
import { isTypingTarget } from "./shortcuts";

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
  let rootRef: HTMLDivElement | undefined;

  const rows = createMemo(() =>
    buildTreeHierarchy(props.nodes, props.parentField, collapsedIds()),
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
    const exit = dir > 0 ? props.onExitDown : props.onExitUp;
    if (!exit) return false;
    setFocusedId(null);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    exit();
    return true;
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedId(null);
    },
  );

  onSettled(() => {
    const wrap = rootRef?.closest(".base-wrap");
    const onFocusItem = (ev: Event) => {
      const nodeId = (ev as CustomEvent<{ nodeId?: number }>).detail?.nodeId;
      if (typeof nodeId === "number") focusRow(nodeId);
    };
    const onKey = (e: KeyboardEvent) => {
      const activeInWrap = Boolean(wrap?.contains(document.activeElement));
      if (!props.keyboardActive && !activeInWrap) return;
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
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
        if (idx <= 0) leaveCollection(-1);
        else focusRow(list[idx - 1].node.id);
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        const cur = list.find((r) => r.node.id === focusedId());
        if (!cur) return;
        if (cur.hasChildren && !collapsedIds().has(cur.node.id)) {
          toggleCollapse(cur.node.id);
        } else if (cur.parentId !== null) {
          focusRow(cur.parentId);
        }
      } else if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        const curIdx = list.findIndex((r) => r.node.id === focusedId());
        if (curIdx < 0) return;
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
    };
    window.addEventListener("keydown", onKey);
    wrap?.addEventListener("trackr:collection-focus-item", onFocusItem);
    return () => {
      window.removeEventListener("keydown", onKey);
      wrap?.removeEventListener("trackr:collection-focus-item", onFocusItem);
    };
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
          <table class="base-table tree-table">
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
              <For each={rows()}>
                {(row) => {
                  const isFoc = () => focusedId() === row.node.id;
                  const isCollapsed = () => collapsedIds().has(row.node.id);
                  const isOver = () => dragOverId() === row.node.id;
                  return (
                    <tr
                      data-item-id={row.node.id}
                      class={`tree-row${isFoc() ? " row-focused" : ""}${isOver() ? " drag-over" : ""}`}
                      draggable={canReparent() ? "true" : "false"}
                      onClick={() => setFocusedId(row.node.id)}
                      onDragStart={(e) => {
                        setDragNodeId(row.node.id);
                        e.dataTransfer?.setData("text/plain", String(row.node.id));
                      }}
                      onDragEnd={() => {
                        setDragNodeId(null);
                        setDragOverId(null);
                      }}
                      onDragOver={(e) => {
                        if (!canReparent() || dragNodeId() === row.node.id) return;
                        e.preventDefault();
                        if (dragOverId() !== row.node.id) setDragOverId(row.node.id);
                      }}
                      onDragLeave={(e) => {
                        if (e.currentTarget === e.target) setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const cid = dragNodeId();
                        setDragNodeId(null);
                        setDragOverId(null);
                        if (cid) reparent(cid, row.node);
                      }}
                    >
                      <td class="tree-name-cell">
                        <div
                          class="tree-name-inner"
                          style={{ "padding-left": `${row.depth * 20}px` }}
                        >
                          <Show when={row.depth > 0}>
                            <span class="tree-guide-rail" aria-hidden="true" />
                          </Show>
                          <Show
                            when={row.hasChildren}
                            fallback={<span class="tree-leaf-dot" aria-hidden="true">·</span>}
                          >
                            <button
                              type="button"
                              class="tree-caret-btn"
                              aria-label={isCollapsed() ? "Expand" : "Collapse"}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCollapse(row.node.id);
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
                              props.onOpenNode(row.node);
                            }}
                          >
                            {row.node.title || "Untitled"}
                          </button>
                          <Show when={row.hasChildren}>
                            <span class="tree-child-count">{row.childCount}</span>
                          </Show>
                        </div>
                      </td>
                      <For each={shownCols()}>
                        {(col) => (
                          <td class="tree-prop-cell">
                            {props.renderPropCell
                              ? props.renderPropCell(row.node, col)
                              : props.renderPropBadge?.(row.node, col)}
                          </td>
                        )}
                      </For>
                      <Show when={props.onAddNew && props.parentField}>
                        <td class="tree-act-cell">
                          <button
                            type="button"
                            class="ghost-tool"
                            title={`Add child under "${row.node.title}"`}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onAddNew?.({ [props.parentField]: String(row.node.id) });
                            }}
                          >
                            +
                          </button>
                        </td>
                      </Show>
                    </tr>
                  );
                }}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </div>
  );
}
