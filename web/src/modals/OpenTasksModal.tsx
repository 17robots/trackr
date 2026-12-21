import { createMemo, createSignal, For, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { canEdit } from "../app/access";
import { toggleMarkdownTaskLine } from "../markdownHelpers";
import { pageIcon } from "../pageView";
import { extractVaultOpenTasks, type VaultOpenTask } from "../vaultGraph";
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

  useDialogA11y(() => dialogRef, { initialFocus: () => inputEl });

  const allTasks = createMemo(() => extractVaultOpenTasks(props.nodes));

  const filteredTasks = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return allTasks();
    const terms = q.split(/\s+/).filter(Boolean);
    return allTasks().filter((t) => {
      const hay = `${t.text} ${t.node.title} ${t.heading ?? ""}`.toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  });

  const grouped = createMemo(() => {
    const map = new Map<number, { node: TrackrNode; tasks: VaultOpenTask[] }>();
    for (const t of filteredTasks()) {
      let group = map.get(t.node.id);
      if (!group) {
        group = { node: t.node, tasks: [] };
        map.set(t.node.id, group);
      }
      group.tasks.push(t);
    }
    return Array.from(map.values());
  });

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
                {filteredTasks().length}
                {query().trim() ? ` / ${allTasks().length}` : ""}
              </span>
            </h3>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              Unchecked Markdown checkboxes across your vault. Check off directly or click to jump.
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
            placeholder="Filter tasks by text, page, or heading…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />

          <div class="open-tasks-list">
            <Show
              when={grouped().length > 0}
              fallback={
                <div class="muted" style="padding: 20px 8px; text-align: center; font-size: 13px">
                  {allTasks().length === 0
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
                        {(task) => (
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
                              <span>{task.text}</span>
                              <Show when={task.heading}>
                                <span class="open-task-heading">#{task.heading}</span>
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
          </div>
        </div>
      </div>
    </div>
  );
}
