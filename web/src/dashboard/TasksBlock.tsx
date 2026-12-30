import "../styles/05-dashboard-blocks.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { PageBlock, TrackrNode } from "../api";
import { canEdit, currentUser } from "../app/access";
import { todayIso } from "../dates";
import { IconSettings } from "../Icons";
import { toggleMarkdownTaskLine } from "../markdownHelpers";
import { pageIcon } from "../pageView";
import {
  appendMarkdownTask,
  evaluateTasksWidget,
  expandQuickAddTaskShortcuts,
  type RolledUpTask,
} from "./dashboardEngine";

export interface TasksBlockProps {
  block: PageBlock;
  cfg: Record<string, string>;
  hostNode: TrackrNode;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onUpdateBody: (node: TrackrNode, body: string) => void;
  onEditBlock: (block: PageBlock) => void;
  onOpenMenu: (block: PageBlock, el: HTMLElement) => void;
  onContextMenu: (block: PageBlock, e: MouseEvent) => void;
}

export function TasksBlock(props: TasksBlockProps) {
  const [liveFilter, setLiveFilter] = createSignal("");
  const [showCompletedOverride, setShowCompletedOverride] = createSignal<boolean | undefined>(undefined);
  const [draftTask, setDraftTask] = createSignal("");
  const [selectedTargetId, setSelectedTargetId] = createSignal<number>(0);

  const showCompleted = () => showCompletedOverride() ?? props.cfg.show_completed === "true";
  const groupBy = () => (props.cfg.group_by === "flat" ? "flat" : "page");
  const title = () => (props.cfg.title || "Tasks").trim();

  const res = createMemo(() =>
    evaluateTasksWidget(props.allNodes, props.cfg, {
      allBlocks: props.allBlocks,
      hostNodeId: props.hostNode.id,
      currentUsername: currentUser()?.username ?? "",
      extraQuery: liveFilter(),
      showCompletedOverride: showCompleted(),
    }),
  );

  // Pages the quick-add input can append `- [ ]` tasks to:
  // configured quick-add page / host page (when included in scope) first, followed by matched source pages.
  const targetOptions = createMemo(() => {
    const seen = new Map<number, TrackrNode>();
    const cfgQuickAddId = Number(props.cfg.quick_add_node_id || 0);
    if (cfgQuickAddId > 0) {
      const qa = props.allNodes.find((n) => n.id === cfgQuickAddId);
      if (qa) seen.set(qa.id, qa);
    }
    if (props.cfg.include_self === "true" || props.cfg.scope === "self") {
      if (!seen.has(props.hostNode.id)) seen.set(props.hostNode.id, props.hostNode);
    }
    for (const p of res().sourcePages) {
      if (!seen.has(p.id)) seen.set(p.id, p);
    }
    if (seen.size === 0) seen.set(props.hostNode.id, props.hostNode);
    return Array.from(seen.values());
  });

  const activeTarget = createMemo(() => {
    const opts = targetOptions();
    const picked = selectedTargetId();
    if (picked > 0) {
      const found = opts.find((n) => n.id === picked);
      if (found) return found;
    }
    return opts[0] ?? props.hostNode;
  });

  const grouped = createMemo(() => {
    const map = new Map<number, { node: TrackrNode; tasks: RolledUpTask[] }>();
    for (const t of res().tasks) {
      let grp = map.get(t.node.id);
      if (!grp) {
        grp = { node: t.node, tasks: [] };
        map.set(t.node.id, grp);
      }
      grp.tasks.push(t);
    }
    return Array.from(map.values());
  });

  const filterBadge = () => {
    const parts: string[] = [];
    const f = (props.cfg.filter_field || "").trim();
    if (f) {
      const op = (props.cfg.filter_op || "is").replace(/_/g, " ");
      const val = (props.cfg.filter_value || "").trim();
      parts.push(val ? `${f} ${op} ${val}` : `${f} ${op}`);
    }
    if (props.cfg.task_due) parts.push(`@${props.cfg.task_due.replace(/_/g, " ")}`);
    if (props.cfg.task_priority) parts.push(`!${props.cfg.task_priority.replace(/_/g, "+")}`);
    if (props.cfg.task_tag) parts.push(`#${props.cfg.task_tag.replace(/^#/, "")}`);
    return parts.join(" · ");
  };

  function toggleFilterToken(token: string) {
    const cur = liveFilter().trim();
    const parts = cur ? cur.split(/\s+/) : [];
    const low = token.toLowerCase();
    const idx = parts.findIndex((p) => p.toLowerCase() === low);
    if (idx >= 0) {
      parts.splice(idx, 1);
    } else {
      parts.push(token);
    }
    setLiveFilter(parts.join(" "));
  }

  function renderTaskMeta(task: RolledUpTask) {
    const today = todayIso();
    const dueCls = () => {
      if (!task.dueDate || task.checked) return "dash-task-due";
      if (task.dueDate < today) return "dash-task-due overdue";
      if (task.dueDate === today) return "dash-task-due today";
      return "dash-task-due";
    };
    return (
      <Show when={task.priority || task.dueDate || task.tags.length > 0}>
        <span class="dash-task-meta" onClick={(e) => e.stopPropagation()}>
          <Show when={task.priority}>
            {(p) => (
              <button
                type="button"
                class={`dash-task-prio prio-${p()}`}
                title={`Filter by !${p()}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFilterToken(`!${p()}`);
                }}
              >
                !{p() === "medium" ? "med" : p()}
              </button>
            )}
          </Show>
          <Show when={task.dueDate}>
            {(d) => (
              <button
                type="button"
                class={dueCls()}
                title={`Due ${d()} · click to filter`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFilterToken(`@${d()}`);
                }}
              >
                @{d()}
              </button>
            )}
          </Show>
          <For each={task.tags}>
            {(tg) => (
              <button
                type="button"
                class="dash-task-tag"
                title={`Filter by #${tg}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFilterToken(`#${tg}`);
                }}
              >
                #{tg}
              </button>
            )}
          </For>
        </span>
      </Show>
    );
  }

  function openTarget(node: TrackrNode, e: MouseEvent) {
    if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
      props.onOpenNodeNewTab(node);
    } else {
      props.onOpenNode(node);
    }
  }

  function submitQuickAdd(ev: SubmitEvent) {
    ev.preventDefault();
    if (!canEdit()) return;
    const text = expandQuickAddTaskShortcuts(draftTask().trim());
    if (!text) return;
    const target = activeTarget();
    const liveTarget = props.allNodes.find((n) => n.id === target.id) ?? target;
    const nextBody = appendMarkdownTask(liveTarget.body_md || "", text);
    if (nextBody !== (liveTarget.body_md || "")) {
      props.onUpdateBody(liveTarget, nextBody);
    }
    setDraftTask("");
  }

  function toggleTask(task: RolledUpTask) {
    if (!canEdit()) return;
    const liveNode = props.allNodes.find((n) => n.id === task.node.id) ?? task.node;
    const nextBody = toggleMarkdownTaskLine(liveNode.body_md || "", task.lineIdx);
    if (nextBody !== (liveNode.body_md || "")) {
      props.onUpdateBody(liveNode, nextBody);
    }
  }

  return (
    <div
      class="dash-tasks-card"
      onContextMenu={(e) => props.onContextMenu(props.block, e)}
    >
      <div class="dash-query-head">
        <div class="dash-query-head-left">
          <span class="dash-query-glyph">☑</span>
          <span class="dash-query-heading">{title()}</span>
          <span class="dash-query-badge" title={`${res().openCount} open · ${res().completedCount} done`}>
            {res().openCount}
          </span>
          <Show when={filterBadge()}>
            <span class="dash-query-chip" title="Active page filter">
              {filterBadge()}
            </span>
          </Show>
        </div>
        <div class="dash-card-actions" onPointerDown={(e) => e.stopPropagation()}>
          <input
            type="search"
            class="input dash-query-filter"
            value={liveFilter()}
            placeholder="Filter (@today !high #tag)…"
            onInput={(e) => setLiveFilter(e.currentTarget.value)}
          />
          <Show when={res().completedCount > 0 || showCompleted()}>
            <button
              type="button"
              class={showCompleted() ? "dash-tasks-toggle active" : "dash-tasks-toggle"}
              title={showCompleted() ? "Hide completed tasks" : "Show completed tasks"}
              onClick={() => setShowCompletedOverride(!showCompleted())}
            >
              ✓ {res().completedCount}
            </button>
          </Show>
          <button
            type="button"
            class="icon-btn"
            title="Configure task rollup"
            onClick={(e) => {
              e.stopPropagation();
              props.onEditBlock(props.block);
            }}
          >
            <IconSettings size={14} />
          </button>
          <button
            type="button"
            class="icon-btn block-dots-btn"
            title="Block options"
            onClick={(e) => {
              e.stopPropagation();
              props.onOpenMenu(props.block, e.currentTarget);
            }}
          >
            ⋯
          </button>
        </div>
      </div>

      <Show when={canEdit()}>
        <form
          class="dash-tasks-add"
          onSubmit={(e) => submitQuickAdd(e)}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            type="text"
            class="input dash-tasks-add-input"
            value={draftTask()}
            onInput={(e) => setDraftTask(e.currentTarget.value)}
            placeholder="Add a to-do… (@today !high #tag)"
          />
          <Show when={targetOptions().length > 1}>
            <select
              class="input dash-tasks-target"
              title="Page to append this to-do to"
              value={String(activeTarget().id)}
              onChange={(e) => setSelectedTargetId(Number(e.currentTarget.value || 0))}
            >
              <For each={targetOptions()}>
                {(n) => (
                  <option value={String(n.id)}>
                    {n.id === props.hostNode.id ? `This page (${n.title})` : n.title}
                  </option>
                )}
              </For>
            </select>
          </Show>
          <button
            type="submit"
            class="btn compact"
            disabled={!draftTask().trim()}
            title="Add to-do"
          >
            +
          </button>
        </form>
      </Show>

      <div class="dash-tasks-list">
        <Show
          when={res().tasks.length > 0}
          fallback={
            <div class="muted" style="font-size: 12px; padding: 8px 4px">
              {liveFilter().trim()
                ? "No tasks match your filter."
                : res().sourcePages.length > 0
                  ? `No open tasks across ${res().sourcePages.length} matching ${res().sourcePages.length === 1 ? "item" : "items"} — add one above or write - [ ] checkboxes inside those items.`
                  : "No open tasks in this scope yet."}
            </div>
          }
        >
          <Show
            when={groupBy() === "page"}
            fallback={
              <For each={res().tasks}>
                {(task) => (
                  <div class={task.checked ? "dash-task-row done" : "dash-task-row"}>
                    <input
                      type="checkbox"
                      class="dash-task-check"
                      checked={task.checked}
                      disabled={!canEdit()}
                      onChange={() => toggleTask(task)}
                    />
                    <button
                      type="button"
                      class="dash-task-text"
                      onClick={(e) => openTarget(task.node, e)}
                      onAuxClick={(e) => {
                        if (e.button === 1 && props.onOpenNodeNewTab) {
                          e.preventDefault();
                          props.onOpenNodeNewTab(task.node);
                        }
                      }}
                    >
                      <span>{task.displayText}</span>
                      {renderTaskMeta(task)}
                      <Show when={task.heading}>
                        <span class="dash-task-heading">§ {task.heading}</span>
                      </Show>
                    </button>
                    <button
                      type="button"
                      class="dash-task-source"
                      title={`Open ${task.node.title}`}
                      onClick={(e) => openTarget(task.node, e)}
                    >
                      {task.node.title}
                    </button>
                  </div>
                )}
              </For>
            }
          >
            <For each={grouped()}>
              {(grp) => (
                <div class="dash-tasks-group">
                  <button
                    type="button"
                    class="dash-tasks-group-head"
                    title="Open page · Ctrl/⌘-click for new tab"
                    onClick={(e) => openTarget(grp.node, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1 && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(grp.node);
                      }
                    }}
                  >
                    <span class="dash-query-ico">{pageIcon(grp.node)}</span>
                    <span class="dash-tasks-group-title">{grp.node.title || "Untitled"}</span>
                    <span class="dash-tasks-group-count">{grp.tasks.length}</span>
                  </button>
                  <div class="dash-tasks-group-items">
                    <For each={grp.tasks}>
                      {(task) => (
                        <div class={task.checked ? "dash-task-row done" : "dash-task-row"}>
                          <input
                            type="checkbox"
                            class="dash-task-check"
                            checked={task.checked}
                            disabled={!canEdit()}
                            onChange={() => toggleTask(task)}
                          />
                          <button
                            type="button"
                            class="dash-task-text"
                            onClick={(e) => openTarget(task.node, e)}
                            onAuxClick={(e) => {
                              if (e.button === 1 && props.onOpenNodeNewTab) {
                                e.preventDefault();
                                props.onOpenNodeNewTab(task.node);
                              }
                            }}
                          >
                            <span>{task.displayText}</span>
                            {renderTaskMeta(task)}
                            <Show when={task.heading}>
                              <span class="dash-task-heading">§ {task.heading}</span>
                            </Show>
                          </button>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  );
}
