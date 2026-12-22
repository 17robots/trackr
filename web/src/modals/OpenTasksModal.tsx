import { createMemo, createSignal, For, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { canEdit } from "../app/access";
import { todayIso } from "../dates";
import { evaluateTasksWidget, type RolledUpTask } from "../dashboard/dashboardEngine";
import { toggleMarkdownTaskLine } from "../markdownHelpers";
import { pageIcon } from "../pageView";
import { backdropCloser, useDialogA11y } from "./backdropCloser";

export interface OpenTasksModalProps {
  nodes: TrackrNode[];
  onClose: () => void;
  onOpenNode: (node: TrackrNode, heading?: string) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onToggleTask?: (node: TrackrNode, nextBody: string) => void;
}

export function OpenTasksModal(props: OpenTasksModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  let inputEl: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal("");
  const [dueFilter, setDueFilter] = createSignal<"" | "today_or_overdue" | "this_week">("");
  const [prioFilter, setPrioFilter] = createSignal<"" | "high_plus">("");
  const [sortMode, setSortMode] = createSignal<"" | "due_asc" | "priority_desc">("");

  useDialogA11y(() => dialogRef, { initialFocus: () => inputEl });

  const unfilteredRes = createMemo(() =>
    evaluateTasksWidget(props.nodes, { scope: "global", show_completed: "false" }),
  );

  const filteredRes = createMemo(() =>
    evaluateTasksWidget(
      props.nodes,
      {
        scope: "global",
        show_completed: "false",
        task_due: dueFilter(),
        task_priority: prioFilter(),
        task_sort: sortMode(),
      },
      { extraQuery: query() },
    ),
  );

  const grouped = createMemo(() => {
    const map = new Map<number, { node: TrackrNode; tasks: RolledUpTask[] }>();
    for (const t of filteredRes().tasks) {
      let group = map.get(t.node.id);
      if (!group) {
        group = { node: t.node, tasks: [] };
        map.set(t.node.id, group);
      }
      group.tasks.push(t);
    }
    return Array.from(map.values());
  });

  function toggleQueryToken(token: string) {
    const cur = query().trim();
    const parts = cur ? cur.split(/\s+/) : [];
    const low = token.toLowerCase();
    const idx = parts.findIndex((p) => p.toLowerCase() === low);
    if (idx >= 0) parts.splice(idx, 1);
    else parts.push(token);
    setQuery(parts.join(" "));
  }

  const today = () => todayIso();
  const backdrop = backdropCloser(props.onClose);

  return (
    <div
      class="modal-backdrop"
      onPointerDown={backdrop.onPointerDown}
      onClick={backdrop.onClick}
    >
      <div
        ref={(el) => {
          dialogRef = el;
        }}
        class="modal open-tasks-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Open Tasks Across Vault"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      >
        <div class="modal-head">
          <div>
            <h3 style="margin: 0">
              Open Tasks
              <span class="muted" style="font-size: 13px; font-weight: 500; margin-left: 8px">
                {filteredRes().openCount}
                {query().trim() || dueFilter() || prioFilter() ? ` / ${unfilteredRes().openCount}` : ""}
              </span>
            </h3>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              Unchecked Markdown checkboxes across your vault. Supports <code>@YYYY-MM-DD</code>, <code>!high</code>, and <code>#tag</code>.
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div class="modal-body" style="display: flex; flex-direction: column; gap: 10px">
          <input
            ref={(el) => {
              inputEl = el;
            }}
            type="text"
            class="input"
            placeholder="Filter tasks… (@today @overdue !high #tag keywords)"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />

          <div class="row" style="gap: 6px; flex-wrap: wrap; align-items: center; justify-content: space-between">
            <div class="row" style="gap: 4px; flex-wrap: wrap">
              <button
                type="button"
                class={dueFilter() === "today_or_overdue" ? "ghost-pill active" : "ghost-pill"}
                onClick={() =>
                  setDueFilter(dueFilter() === "today_or_overdue" ? "" : "today_or_overdue")
                }
              >
                @today / overdue
              </button>
              <button
                type="button"
                class={dueFilter() === "this_week" ? "ghost-pill active" : "ghost-pill"}
                onClick={() => setDueFilter(dueFilter() === "this_week" ? "" : "this_week")}
              >
                @this week
              </button>
              <button
                type="button"
                class={prioFilter() === "high_plus" ? "ghost-pill active" : "ghost-pill"}
                onClick={() => setPrioFilter(prioFilter() === "high_plus" ? "" : "high_plus")}
              >
                !high+
              </button>
            </div>
            <select
              class="input compact"
              style="width: auto; min-width: 128px"
              aria-label="Sort tasks"
              value={sortMode()}
              onChange={(e) =>
                setSortMode(e.currentTarget.value as "" | "due_asc" | "priority_desc")
              }
            >
              <option value="">Sort: Page order</option>
              <option value="due_asc">Sort: Soonest due</option>
              <option value="priority_desc">Sort: Highest priority</option>
            </select>
          </div>

          <div class="open-tasks-list">
            <Show
              when={grouped().length > 0}
              fallback={
                <div class="muted" style="padding: 20px 8px; text-align: center; font-size: 13px">
                  {unfilteredRes().openCount === 0
                    ? "All caught up — no open tasks found in the vault."
                    : "No tasks match your filter."}
                </div>
              }
            >
              <For each={grouped()}>
                {(grp) => (
                  <div class="open-tasks-group">
                    <button
                      type="button"
                      class="open-tasks-page-head"
                      title="Open page · Ctrl/⌘-click for new tab"
                      onClick={(e) => {
                        if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                          props.onOpenNodeNewTab(grp.node);
                        } else {
                          props.onOpenNode(grp.node);
                        }
                        props.onClose();
                      }}
                    >
                      <span class="base-view-icon">{pageIcon(grp.node)}</span>
                      <span class="open-tasks-page-title">{grp.node.title || "Untitled"}</span>
                      <span class="muted" style="font-size: 11px">
                        {grp.tasks.length}
                      </span>
                    </button>
                    <div class="open-tasks-items">
                      <For each={grp.tasks}>
                        {(task) => {
                          const dueCls = () => {
                            if (!task.dueDate) return "dash-task-due";
                            if (task.dueDate < today()) return "dash-task-due overdue";
                            if (task.dueDate === today()) return "dash-task-due today";
                            return "dash-task-due";
                          };
                          return (
                            <div class="open-task-row">
                              <input
                                type="checkbox"
                                class="open-task-check"
                                disabled={!canEdit() || !props.onToggleTask}
                                title="Mark task complete"
                                onChange={() => {
                                  const next = toggleMarkdownTaskLine(task.node.body_md, task.lineIdx);
                                  if (next !== task.node.body_md) {
                                    props.onToggleTask?.(task.node, next);
                                  }
                                }}
                              />
                              <button
                                type="button"
                                class="open-task-text"
                                onClick={(e) => {
                                  if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                                    props.onOpenNodeNewTab(task.node);
                                  } else {
                                    props.onOpenNode(task.node, task.heading ?? undefined);
                                  }
                                  props.onClose();
                                }}
                              >
                                <span>{task.displayText}</span>
                                <Show when={task.priority || task.dueDate || task.tags.length > 0}>
                                  <span class="dash-task-meta" onClick={(e) => e.stopPropagation()}>
                                    <Show when={task.priority}>
                                      {(p) => (
                                        <button
                                          type="button"
                                          class={`dash-task-prio prio-${p()}`}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleQueryToken(`!${p()}`);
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
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleQueryToken(`@${d()}`);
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
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleQueryToken(`#${tg}`);
                                          }}
                                        >
                                          #{tg}
                                        </button>
                                      )}
                                    </For>
                                  </span>
                                </Show>
                                <Show when={task.heading}>
                                  <span class="open-task-heading">§ {task.heading}</span>
                                </Show>
                              </button>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>
      </div>
    </div>
  );
}
