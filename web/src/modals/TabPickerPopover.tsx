import { createSignal, For, Show } from "solid-js";
import { createPointerHoverGuard } from "../pointerHoverGuard";

export interface TabPickerCandidate {
  key: string;
  icon: string;
  label: string;
  meta: string;
}

export interface TabPickerPopoverProps<T extends TabPickerCandidate> {
  mode: "new-tab" | "split";
  getCandidates: (query: string) => T[];
  onSelect: (candidate: T, shiftKey: boolean) => void;
  onSelectSplit?: (candidate: T) => void;
  onClose: () => void;
}

export function TabPickerPopover<T extends TabPickerCandidate>(props: TabPickerPopoverProps<T>) {
  const [query, setQuery] = createSignal("");
  const [activeIdx, setActiveIdx] = createSignal(0);
  const hoverGuard = createPointerHoverGuard();

  const candidates = () => props.getCandidates(query());
  const safeIdx = () => {
    const len = candidates().length;
    if (len === 0) return 0;
    return Math.max(0, Math.min(activeIdx(), len - 1));
  };

  const popoverClass = () =>
    props.mode === "split"
      ? "base-popover split-picker-popover"
      : "base-popover new-tab-popover";

  const scrollActive = () => {
    queueMicrotask(() => {
      const sel =
        props.mode === "split"
          ? ".split-picker-popover .popover-item.active"
          : ".new-tab-popover .popover-item.active";
      const active = document.querySelector(sel);
      if (active instanceof HTMLElement) {
        active.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    });
  };

  return (
    <div
      class={popoverClass()}
      style={
        props.mode === "split"
          ? "left: 0; top: calc(100% + 4px); min-width: 290px"
          : "right: 0; top: calc(100% + 4px); min-width: 290px"
      }
    >
      <div class="popover-label">
        {props.mode === "split" ? "Open in Split Pane" : "Open in New Tab"}
      </div>
      <input
        class="input compact"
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
        onKeyDown={(e) => {
          const cands = candidates();
          if (e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            hoverGuard.lock();
            if (cands.length > 0) {
              setActiveIdx((safeIdx() + 1) % cands.length);
              scrollActive();
            }
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            hoverGuard.lock();
            if (cands.length > 0) {
              setActiveIdx((safeIdx() - 1 + cands.length) % cands.length);
              scrollActive();
            }
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            const chosen = cands[safeIdx()] ?? cands[0];
            if (chosen) {
              if (e.shiftKey && props.onSelectSplit) props.onSelectSplit(chosen);
              else props.onSelect(chosen, e.shiftKey);
            }
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            props.onClose();
          }
        }}
        placeholder={
          props.mode === "split"
            ? "Switch tab, page or collection..."
            : "Filter pages & collections..."
        }
      />
      <div class="popover-list" style="margin-top: 6px; max-height: 280px">
        <Show
          when={candidates().length > 0}
          fallback={
            <div class="muted" style="padding: 8px">
              {props.mode === "split"
                ? "No matching items."
                : "No matching pages or collections."}
            </div>
          }
        >
          <For each={candidates()}>
            {(cand, idx) => (
              <Show
                when={props.mode === "new-tab" && props.onSelectSplit}
                fallback={
                  <button
                    type="button"
                    class={safeIdx() === idx() ? "popover-item active" : "popover-item"}
                    onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveIdx(idx()))}
                    onClick={(e) => props.onSelect(cand, e.shiftKey)}
                  >
                    <span class="base-view-icon">{cand.icon}</span>
                    <span class="popover-item-label">{cand.label}</span>
                    <span class="popover-item-meta">{cand.meta}</span>
                  </button>
                }
              >
                <div
                  class={
                    safeIdx() === idx()
                      ? "popover-item active new-tab-row"
                      : "popover-item new-tab-row"
                  }
                  onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveIdx(idx()))}
                  onClick={(e) => {
                    if (e.shiftKey) props.onSelectSplit?.(cand);
                    else props.onSelect(cand, false);
                  }}
                >
                  <span class="base-view-icon">{cand.icon}</span>
                  <span class="popover-item-label">{cand.label}</span>
                  <span class="popover-item-meta">{cand.meta}</span>
                  <button
                    type="button"
                    class="new-tab-split-btn"
                    title="Open in Split View (⇧↵)"
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onSelectSplit?.(cand);
                    }}
                  >
                    ◫
                  </button>
                </div>
              </Show>
            )}
          </For>
        </Show>
      </div>
      <div class="popover-footer-hint">
        <span>↑↓ navigate</span>
        <span>{props.mode === "split" ? "↵ load in split" : "↵ new tab"}</span>
        <span>{props.mode === "split" ? "Esc close" : "⇧↵ split"}</span>
      </div>
    </div>
  );
}
