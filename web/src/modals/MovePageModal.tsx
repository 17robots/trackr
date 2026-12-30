import { createMemo, createSignal, For, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { pageIcon } from "../pageView";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import type { CaptureCollectionTarget } from "../paletteHelpers";
import { backdropCloser, scrollActiveItemIntoView, useDialogA11y } from "./backdropCloser";

/* ============================================================================
 * Move a page (Mod+M / Alt+M): under another page, to top level, or into a collection
 * ============================================================================ */

type MoveTargetOption =
  | { kind: "templates"; id: string; hint: string; isCurrent: boolean }
  | { kind: "collection"; id: string; col: CaptureCollectionTarget; isCurrent: boolean }
  | { kind: "page"; id: string; page: TrackrNode | null; hint: string; isCurrent: boolean };

export function MovePageModal(props: {
  node: TrackrNode;
  /** The pages it can go under (not itself or its own child pages). */
  pages: TrackrNode[];
  collections: CaptureCollectionTarget[];
  currentCollectionBlockIds: number[];
  templatesNodeId?: number | null;
  onMoveToTemplates?: () => Promise<void>;
  onClose: () => void;
  onSelectCollection: (col: CaptureCollectionTarget) => Promise<void>;
  /** Moves it under the page, or to the top level for null. */
  onSelectPage: (page: TrackrNode | null) => Promise<void>;
}) {
  const [query, setQuery] = createSignal("");
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [busy, setBusy] = createSignal(false);
  const hoverGuard = createPointerHoverGuard();
  let dialogRef: HTMLDivElement | undefined;
  let resultsEl: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef, { onEscape: () => props.onClose() });

  const titleById = createMemo(() => new Map(props.pages.map((n) => [n.id, n.title])));

  const options = (): MoveTargetOption[] => {
    const q = query().trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const matches = (hay: string) => terms.length === 0 || terms.every((t) => hay.toLowerCase().includes(t));
    const curColSet = new Set(props.currentCollectionBlockIds);
    const out: MoveTargetOption[] = [];
    const tplFolderId = props.templatesNodeId ?? null;

    if (
      props.onMoveToTemplates &&
      props.node.id !== tplFolderId &&
      matches("templates make template reusable folder")
    ) {
      out.push({
        kind: "templates",
        id: "page:templates",
        hint: "Make this page a reusable template",
        isCurrent: curColSet.size === 0 && tplFolderId !== null && props.node.parent_id === tplFolderId,
      });
    }

    if (matches("top level root")) {
      out.push({
        kind: "page",
        id: "page:root",
        page: null,
        hint: "Top of the sidebar",
        isCurrent: curColSet.size === 0 && props.node.parent_id === null,
      });
    }
    for (const col of props.collections) {
      if (matches(`${col.title} ${col.containerTitle} ${col.models.join(" ")} collection`)) {
        out.push({
          kind: "collection",
          id: `col:${col.block.id}`,
          col,
          isCurrent: curColSet.has(col.block.id),
        });
      }
    }
    let pageCount = 0;
    for (const p of props.pages) {
      if (tplFolderId !== null && p.id === tplFolderId && props.onMoveToTemplates) continue;
      const parentTitle = p.parent_id !== null ? (titleById().get(p.parent_id) ?? "") : "";
      if (!matches(`${p.title} ${parentTitle} page`)) continue;
      out.push({
        kind: "page",
        id: `page:${p.id}`,
        page: p,
        hint: parentTitle ? `Page · in ${parentTitle}` : "Page",
        isCurrent: curColSet.size === 0 && props.node.parent_id === p.id,
      });
      if (++pageCount >= 60) break;
    }
    return out;
  };

  async function pick(opt: MoveTargetOption) {
    if (busy()) return;
    setBusy(true);
    try {
      if (opt.kind === "templates") {
        await props.onMoveToTemplates?.();
      } else if (opt.kind === "collection") {
        await props.onSelectCollection(opt.col);
      } else {
        await props.onSelectPage(opt.page);
      }
      props.onClose();
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    const list = options();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      hoverGuard.lock();
      if (list.length > 0) {
        setActiveIdx((activeIdx() + 1) % list.length);
        queueMicrotask(() => scrollActiveItemIntoView(resultsEl, ".cmd-item.active"));
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      hoverGuard.lock();
      if (list.length > 0) {
        setActiveIdx((activeIdx() - 1 + list.length) % list.length);
        queueMicrotask(() => scrollActiveItemIntoView(resultsEl, ".cmd-item.active"));
      }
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
        aria-label={`Move ${props.node.title}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div class="cmd-input-row">
          <span class="cmd-search-icon">⊞</span>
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
              hoverGuard.lock();
              setQuery(e.currentTarget.value);
              setActiveIdx(0);
            }}
            placeholder={`Move "${props.node.title}" under a page or into a collection…`}
          />
          <span class="subtle-tag" style="flex-shrink: 0">Alt+M</span>
        </div>

        <div ref={(el) => { resultsEl = el; }} class="cmd-results">
          <Show
            when={options().length > 0}
            fallback={
              <div class="muted" style="padding: 20px; text-align: center; font-size: 13px">
                No matching pages or collections.
              </div>
            }
          >
            <For each={options()}>
              {(opt, idx) => (
                <button
                  type="button"
                  class={activeIdx() === idx() ? "cmd-item active" : "cmd-item"}
                  onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveIdx(idx()))}
                  onClick={() => void pick(opt)}
                >
                  <span class="cmd-item-icon">
                    {opt.kind === "templates"
                      ? "⊞"
                      : opt.kind === "collection"
                        ? "⊞"
                        : opt.page
                          ? pageIcon(opt.page)
                          : "⌂"}
                  </span>
                  <span class="cmd-item-main">
                    <span class="cmd-item-label">
                      {opt.kind === "templates"
                        ? "Templates"
                        : opt.kind === "collection"
                          ? opt.col.title
                          : (opt.page?.title ?? "Top level")}
                    </span>
                  </span>
                  <span class="cmd-item-hint">
                    {opt.kind === "collection"
                      ? `${opt.col.containerTitle}${opt.col.models.length > 0 ? ` · ${opt.col.models[0]}` : ""}`
                      : opt.hint}
                  </span>
                  <Show when={opt.isCurrent}>
                    <span class="subtle-tag">✓ Current</span>
                  </Show>
                </button>
              )}
            </For>
          </Show>
        </div>

        <div class="cmd-footer">
          <span>↵ Move</span>
          <span>↑↓ Navigate</span>
          <span>Esc Cancel</span>
        </div>
      </div>
    </div>
  );
}
