import { createMemo, createSignal, For, Show } from "solid-js";
import { isTemplateNode, isTrashedNode, type TrackrNode } from "../api";
import { isCollectionPage } from "../pageView";

interface MoveParentOption {
  id: string;
  targetParentId: number | null;
  title: string;
  subtitle: string;
  icon: string;
  kindLabel: string;
  isCurrent: boolean;
}

export interface MoveParentModalProps {
  subjectTitle: string;
  subjectKind: "container" | "collection";
  subtitle?: string;
  currentParentId: number | null;
  /** Nodes to exclude (e.g. self + descendants, or items owned by the collection being moved). */
  excludedIds: Set<number>;
  /** Whether "Top-level (Workspace root)" is a valid target (true for containers/full-page DBs). */
  allowRoot: boolean;
  /** Whether non-container documents/items are valid parent hosts (true for collection blocks). */
  allowDocs: boolean;
  allNodes: TrackrNode[];
  onClose: () => void;
  onSelectParent: (targetParentId: number | null) => Promise<void>;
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

  const nodesById = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of props.allNodes) m.set(n.id, n);
    return m;
  });

  const allOptions = createMemo<MoveParentOption[]>(() => {
    const byId = nodesById();
    const out: MoveParentOption[] = [];

    if (props.allowRoot) {
      out.push({
        id: "root",
        targetParentId: null,
        title: "Top-level (Workspace root)",
        subtitle: "Move out of nested container to the top of the sidebar",
        icon: "⌂",
        kindLabel: "Root",
        isCurrent: props.currentParentId === null,
      });
    }

    const eligibleContainers = props.allNodes
      .filter(
        (n) =>
          n.kind === "container" &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          !props.excludedIds.has(n.id),
      )
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));

    for (const c of eligibleContainers) {
      const iconProp = typeof c.props.icon === "string" && c.props.icon.trim() ? c.props.icon.trim() : "";
      const crumb = buildBreadcrumb(c, byId);
      out.push({
        id: `node:${c.id}`,
        targetParentId: c.id,
        title: c.title,
        subtitle: crumb || "Workspace root",
        icon: iconProp || (isCollectionPage(c) ? "⊞" : "▣"),
        kindLabel: isCollectionPage(c) ? "Collection" : "Container",
        isCurrent: props.currentParentId === c.id,
      });
    }

    if (props.allowDocs) {
      const eligibleDocs = props.allNodes
        .filter(
          (n) =>
            n.kind !== "container" &&
            !isTrashedNode(n) &&
            !isTemplateNode(n) &&
            !props.excludedIds.has(n.id),
        )
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));

      for (const d of eligibleDocs) {
        const iconProp = typeof d.props.icon === "string" && d.props.icon.trim() ? d.props.icon.trim() : "";
        const crumb = buildBreadcrumb(d, byId);
        out.push({
          id: `node:${d.id}`,
          targetParentId: d.id,
          title: d.title,
          subtitle: crumb || "Document",
          icon: iconProp || "¶",
          kindLabel: "Page",
          isCurrent: props.currentParentId === d.id,
        });
      }
    }

    return out;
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
      if (list.length > 0) setActiveIdx((activeIdx() + 1) % list.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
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
    <div class="modal-backdrop cmd-backdrop" onClick={props.onClose}>
      <div
        class="cmd-palette cmd-minimal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div class="cmd-input-row">
          <span class="cmd-search-icon">↗</span>
          <input
            class="cmd-input"
            ref={(el) => {
              queueMicrotask(() => {
                el.focus();
                requestAnimationFrame(() => el.focus());
              });
            }}
            autofocus
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActiveIdx(0);
            }}
            placeholder={`Move "${props.subjectTitle}" to another parent…`}
          />
          <span class="subtle-tag" style="flex-shrink: 0">
            {props.subjectKind === "container" ? "Reparent" : "Move collection"}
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
                  onMouseEnter={() => setActiveIdx(idx())}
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
