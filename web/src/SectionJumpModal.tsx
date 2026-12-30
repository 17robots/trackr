import "./styles/07-modals.css";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { backdropCloser, useDialogA11y } from "./modals/backdropCloser";
import { createPointerHoverGuard } from "./pointerHoverGuard";
import type { PageSectionItem } from "./pageOutlineParser";

export interface SectionJumpModalProps {
  sections: PageSectionItem[];
  onJump: (item: PageSectionItem) => void;
  onClose: () => void;
}

export function SectionJumpModal(props: SectionJumpModalProps) {
  const [query, setQuery] = createSignal("");
  const [activeIdx, setActiveIdx] = createSignal(0);
  let dialogRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;
  const hoverGuard = createPointerHoverGuard();

  useDialogA11y(() => dialogRef, {
    initialFocus: () => inputRef,
    restoreFocus: false,
  });

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return props.sections;
    const terms = q.split(/\s+/).filter(Boolean);
    return props.sections.filter((item) => {
      const hay = `${item.label} ${item.kind}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  });

  createEffect(
    () => filtered().length,
    (len) => {
      if (activeIdx() >= len) setActiveIdx(Math.max(0, len - 1));
    },
  );

  function choose(item: PageSectionItem | undefined) {
    if (!item) return;
    props.onClose();
    props.onJump(item);
  }

  return (
    <div class="modal-backdrop cmd-backdrop" {...backdropCloser(() => props.onClose())}>
      <div
        ref={dialogRef}
        class="cmd-palette"
        style="max-width: 520px"
        role="dialog"
        aria-modal="true"
        aria-label="Jump to section"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          const list = filtered();
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            props.onClose();
            return;
          }
          if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
            e.preventDefault();
            hoverGuard.lock();
            if (list.length > 0) setActiveIdx((activeIdx() + 1) % list.length);
            return;
          }
          if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
            e.preventDefault();
            hoverGuard.lock();
            if (list.length > 0) setActiveIdx((activeIdx() - 1 + list.length) % list.length);
            return;
          }
          if (!query().trim() && !e.ctrlKey && !e.metaKey && !e.altKey && e.key >= "1" && e.key <= "9") {
            const idx = Number(e.key) - 1;
            if (idx < list.length) {
              e.preventDefault();
              choose(list[idx]);
              return;
            }
          }
          if (e.key === "Enter") {
            e.preventDefault();
            choose(list[activeIdx()] ?? list[0]);
          }
        }}
      >
        <div class="cmd-input-row">
          <span class="cmd-search-icon">≡</span>
          <input
            ref={inputRef}
            class="cmd-input"
            autofocus
            value={query()}
            onInput={(e) => {
              hoverGuard.lock();
              setQuery(e.currentTarget.value);
              setActiveIdx(0);
            }}
            placeholder="Jump to heading or section on this page… (1–9 quick jump)"
          />
        </div>
        <div class="cmd-results" style="max-height: 360px">
          <Show
            when={filtered().length > 0}
            fallback={
              <div class="muted" style="padding: 20px; text-align: center; font-size: 13px">
                No matching headings or embedded sections on this page.
              </div>
            }
          >
            <For each={filtered()}>
              {(item, idx) => (
                <div
                  class={activeIdx() === idx() ? "cmd-item active" : "cmd-item"}
                  role="option"
                  aria-selected={activeIdx() === idx() ? "true" : "false"}
                  onMouseMove={(e) =>
                    hoverGuard.onMove(e, () => {
                      if (activeIdx() !== idx()) setActiveIdx(idx());
                    })
                  }
                  onClick={() => choose(item)}
                >
                  <span class="cmd-item-icon">
                    {item.kind === "block" ? item.icon : `H${item.level}`}
                  </span>
                  <span class="cmd-item-main">
                    <span
                      class="cmd-item-label"
                      style={
                        item.kind === "heading"
                          ? { "padding-left": `${Math.max(0, item.level - 1) * 10}px` }
                          : undefined
                      }
                    >
                      {item.label}
                    </span>
                  </span>
                  <span class="cmd-item-meta">
                    <span class="cmd-item-hint">
                      {item.kind === "block" ? "Section" : "Heading"}
                    </span>
                    <Show when={!query().trim() && idx() < 9}>
                      <kbd class="kbd">{idx() + 1}</kbd>
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </Show>
        </div>
        <div class="cmd-footer">
          <span>↵ Jump</span>
          <span>1–9 Instant jump</span>
          <span>↑↓ Navigate</span>
          <span class="cmd-footer-right">⌘⇧O · gs</span>
        </div>
      </div>
    </div>
  );
}
