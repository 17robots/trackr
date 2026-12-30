import "../styles/05-dashboard-blocks.css";
import "../styles/07-modals-lazy.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { canEdit } from "../app/access";
import { shiftIsoDay, todayIso } from "../dates";
import {
  parseTaskInlineMeta,
  type RolledUpTask,
  type TaskPriority,
} from "../dashboard/dashboardEngine";
import { toggleMarkdownTaskLine } from "../markdownHelpers";
import { pageIcon } from "../pageView";
import { extractVaultOpenTasks, type VaultOpenTask } from "../vaultGraph";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { IconX } from "../Icons";

const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const rolledUpTaskCache = new WeakMap<VaultOpenTask, RolledUpTask>();

function toRolledUpTask(raw: VaultOpenTask): RolledUpTask {
  let cached = rolledUpTaskCache.get(raw);
  if (cached) return cached;
  const meta = parseTaskInlineMeta(raw.text);
  cached = {
    node: raw.node,
    lineIdx: raw.lineIdx,
    text: raw.text,
    displayText: meta.displayText,
    checked: false,
    heading: raw.heading,
    dueDate: meta.dueDate,
    priority: meta.priority,
    tags: meta.tags,
  };
  rolledUpTaskCache.set(raw, cached);
  return cached;
}

function normalizePriorityFilterToken(raw: string): TaskPriority | null {
  const low = raw.trim().toLowerCase();
  if (low === "urgent" || low === "p1" || low === "1" || low === "critical") return "urgent";
  if (low === "high" || low === "p2" || low === "2") return "high";
  if (low === "medium" || low === "med" || low === "p3" || low === "3") return "medium";
  if (low === "low" || low === "p4" || low === "4") return "low";
  return null;
}

function matchesTaskDue(dueDate: string | null, filter: string, todayStr: string, weekEndStr: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f || f === "all") return true;
  if (f === "has_due") return dueDate !== null;
  if (f === "no_due") return dueDate === null;
  if (!dueDate) return false;
  if (f === "today") return dueDate === todayStr;
  if (f === "overdue") return dueDate < todayStr;
  if (f === "today_or_overdue" || f === "due") return dueDate <= todayStr;
  if (f === "this_week" || f === "week") return dueDate >= todayStr && dueDate <= weekEndStr;
  if (ISO_DATE_RE.test(f)) return dueDate === f;
  return true;
}

function matchesTaskPriority(priority: TaskPriority | null, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f || f === "all") return true;
  if (f === "high_plus" || f === "high+") return priority === "urgent" || priority === "high";
  const norm = normalizePriorityFilterToken(f);
  if (!norm) return true;
  return priority === norm;
}

function matchesTaskQueryTerm(
  t: RolledUpTask,
  term: string,
  todayStr: string,
  weekEndStr: string,
): boolean {
  if (term.startsWith("#") && term.length > 1) {
    const wantTag = term.slice(1);
    if (t.tags.some((tg) => tg === wantTag || tg.startsWith(`${wantTag}/`))) return true;
    return `${t.text} ${t.heading ?? ""}`.toLowerCase().includes(term);
  }
  if (term.startsWith("!") && term.length > 1) {
    const rawP = term.slice(1);
    if (rawP === "high+" || rawP === "high_plus" || normalizePriorityFilterToken(rawP)) {
      return matchesTaskPriority(t.priority, rawP);
    }
  }
  if (term.startsWith("@") && term.length > 1) {
    const rawD = term.slice(1);
    if (
      rawD === "today" ||
      rawD === "overdue" ||
      rawD === "due" ||
      rawD === "week" ||
      rawD === "this_week" ||
      rawD === "has_due" ||
      rawD === "no_due" ||
      ISO_DATE_RE.test(rawD)
    ) {
      return matchesTaskDue(t.dueDate, rawD, todayStr, weekEndStr);
    }
  }
  return `${t.text} ${t.node.title} ${t.heading ?? ""}`.toLowerCase().includes(term);
}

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

  // Reuse cached vault open-task extraction so typing/filtering never re-parses Markdown across the vault.
  const allOpenTasks = createMemo((): RolledUpTask[] =>
    extractVaultOpenTasks(props.nodes).map(toRolledUpTask),
  );

  const unfilteredRes = createMemo(() => ({ openCount: allOpenTasks().length }));

  const filteredRes = createMemo(() => {
    const base = allOpenTasks();
    const due = dueFilter();
    const prio = prioFilter();
    const sort = sortMode();
    const q = query().trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];

    const todayStr = todayIso();
    const weekEndStr = shiftIsoDay(todayStr, 7).iso;

    const tasks =
      !due && !prio && terms.length === 0
        ? sort ? base.slice() : base
        : base.filter((t) => {
            if (due && !matchesTaskDue(t.dueDate, due, todayStr, weekEndStr)) return false;
            if (prio && !matchesTaskPriority(t.priority, prio)) return false;
            if (
              terms.length > 0 &&
              !terms.every((term) => matchesTaskQueryTerm(t, term, todayStr, weekEndStr))
            ) {
              return false;
            }
            return true;
          });

    if (sort === "due_asc") {
      tasks.sort((a, b) => {
        if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate !== b.dueDate) return a.dueDate ? -1 : 1;
        const pa = a.priority ? PRIORITY_RANK[a.priority] : 0;
        const pb = b.priority ? PRIORITY_RANK[b.priority] : 0;
        return pb - pa;
      });
    } else if (sort === "priority_desc") {
      tasks.sort((a, b) => {
        const pa = a.priority ? PRIORITY_RANK[a.priority] : 0;
        const pb = b.priority ? PRIORITY_RANK[b.priority] : 0;
        if (pa !== pb) return pb - pa;
        if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate !== b.dueDate) return a.dueDate ? -1 : 1;
        return 0;
      });
    }

    return { tasks, openCount: tasks.length };
  });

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
          <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close"><IconX size={14} /></button>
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
