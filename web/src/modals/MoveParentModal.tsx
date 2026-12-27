import { createMemo, createSignal, For, Show } from "solid-js";
import { isTemplateNode, isTrashedNode, type TrackrNode } from "../api";
import { pageIcon, pageViewOf, VIEW_LABELS } from "../pageView";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import { backdropCloser, useDialogA11y } from "./backdropCloser";

interface MoveParentOption {
  id: string;
  targetParentId: number;
  title: string;
  subtitle: string;
  icon: string;
  kindLabel: string;
  isCurrent: boolean;
}

export interface MoveParentModalProps {
  subjectTitle: string;
  subtitle?: string;
  currentParentId: number | null;
  /** Pages it can't move to (e.g. the rows the collection owns). */
  excludedIds: Set<number>;
  allNodes: TrackrNode[];
  onClose: () => void;
  onSelectParent: (targetParentId: number) => Promise<void>;
}

function buildBreadcrumb(node: TrackrNode, byId: Map<number, TrackrNode>): string {
  const parts: string[] = [];
  const seen = new Set<number>([node.id]);
  let pid = node.parent_id;
  while (pid !== null && !seen.has(pid)) {
    seen.add(pid);
    const parent = byId.get(pid);
    if (!parent) break;
    parts.unshift(parent.title);
    pid = parent.parent_id;
  }
  return parts.join(" / ");
}

export function MoveParentModal(props: MoveParentModalProps) {
  const [query, setQuery] = createSignal("");
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [busy, setBusy] = createSignal(false);
  const hoverGuard = createPointerHoverGuard();
  let dialogRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;
  useDialogA11y(() => dialogRef, { initialFocus: () => inputRef });

  const nodesById = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of props.allNodes) m.set(n.id, n);
    return m;
  });

  // Every page can host a collection.
  const allOptions = createMemo<MoveParentOption[]>(() => {
    const byId = nodesById();
    return props.allNodes
      .filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !props.excludedIds.has(n.id))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }))
      .map((n) => ({
        id: `node:${n.id}`,
        targetParentId: n.id,
        title: n.title,
        subtitle: buildBreadcrumb(n, byId) || "Top level",
        icon: pageIcon(n),
        kindLabel: VIEW_LABELS[pageViewOf(n)],
        isCurrent: props.currentParentId === n.id,
      }));
  });

  const filteredOptions = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return allOptions();
    const terms = q.split(/\s+/).filter(Boolean);
    return allOptions().filter((opt) => {
      const hay = `${opt.title} ${opt.subtitle} ${opt.kindLabel}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  });

  async function pick(opt: MoveParentOption) {
    if (busy()) return;
    if (opt.isCurrent) {
      props.onClose();
      return;
    }
    setBusy(true);
    try {
      await props.onSelectParent(opt.targetParentId);
      props.onClose();
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    const list = filteredOptions();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      hoverGuard.lock();
      if (list.length > 0) setActiveIdx((activeIdx() + 1) % list.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      hoverGuard.lock();
      if (list.length > 0) setActiveIdx((activeIdx() - 1 + list.length) % list.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const target = list[activeIdx()] ?? list[0];
      if (target) void pick(target);
    }
  }

  return (
    <div class="modal-backdrop cmd-backdrop" {...backdropCloser(props.onClose)}>
      <div
        ref={dialogRef}
        class="cmd-palette cmd-minimal"
        role="dialog"
        aria-modal="true"
        aria-label={`Move ${props.subjectTitle}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div class="cmd-input-row">
          <span class="cmd-search-icon">↗</span>
          <input
            class="cmd-input"
            ref={(el) => {
              inputRef = el;
              queueMicrotask(() => {
                el.focus();
                requestAnimationFrame(() => el.focus());
              });
            }}
            autofocus
            value={query()}
            onInput={(e) => {
              hoverGuard.lock();
              setQuery(e.currentTarget.value);
              setActiveIdx(0);
            }}
            placeholder={`Move "${props.subjectTitle}" to another page…`}
          />
          <span class="subtle-tag" style="flex-shrink: 0">
            Move collection
          </span>
        </div>

        <Show when={props.subtitle}>
          <div
            class="muted"
            style="padding: 6px 14px; font-size: 12px; border-bottom: 1px solid var(--border)"
          >
            {props.subtitle}
          </div>
        </Show>

        <div class="cmd-results">
          <Show
            when={filteredOptions().length > 0}
            fallback={
              <div class="muted" style="padding: 20px; text-align: center; font-size: 13px">
                No matching destinations.
              </div>
            }
          >
            <For each={filteredOptions().slice(0, 60)}>
              {(opt, idx) => (
                <button
                  type="button"
                  class={activeIdx() === idx() ? "cmd-item active" : "cmd-item"}
                  disabled={busy()}
                  onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveIdx(idx()))}
                  onClick={() => void pick(opt)}
                >
                  <span class="cmd-item-icon">{opt.icon}</span>
                  <span class="cmd-item-main">
                    <span class="cmd-item-title">{opt.title}</span>
                    <span class="cmd-item-sub">{opt.subtitle}</span>
                  </span>
                  <span class="subtle-tag">
                    {opt.isCurrent ? "Current" : opt.kindLabel}
                  </span>
                </button>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
