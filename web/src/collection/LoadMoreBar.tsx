import { Show } from "solid-js";
import type { CollectionCtx } from "./context";

// Show more / Show all / Show less, for views with a page limit.
export function LoadMoreBar(p: { ctx: CollectionCtx }) {
  const {
    props,
    refs,
    extraShown,
    setExtraShown,
    setFocusedNodeId,
    visibleNodes,
    activePageLimit,
    supportsPageLimit,
    displayedNodes,
    remainingCount,
    navRows,
    expandMoreAndFocusNext,
    refocusCollection,
    focusItemId,
  } = p.ctx;

  return (
    <Show
      when={
        supportsPageLimit() &&
        (remainingCount() > 0 ||
          (activePageLimit() > 0 &&
            extraShown() > 0 &&
            visibleNodes().length > activePageLimit()))
      }
    >
      <div
        ref={(el) => {
          refs.loadMoreBar = el;
        }}
        class="base-load-more-bar"
        onKeyDown={(e) => {
          const low = e.key.toLowerCase();
          const btns = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
          );
          const idx = btns.indexOf(document.activeElement as HTMLButtonElement);
          if (e.key === "ArrowRight" || low === "l") {
            e.preventDefault();
            e.stopPropagation();
            btns[(idx + 1) % btns.length]?.focus({ preventScroll: true });
            return;
          }
          if (e.key === "ArrowLeft" || low === "h") {
            e.preventDefault();
            e.stopPropagation();
            btns[(idx - 1 + btns.length) % btns.length]?.focus({ preventScroll: true });
            return;
          }
          if (e.key === "ArrowUp" || low === "k") {
            e.preventDefault();
            e.stopPropagation();
            refs.root?.focus({ preventScroll: true });
            const rows = navRows();
            const last = rows[rows.length - 1];
            if (last) focusItemId(last.id, 0);
            else refocusCollection();
            return;
          }
          if (e.key === "ArrowDown" || low === "j") {
            e.preventDefault();
            e.stopPropagation();
            if (props.onExitDown) {
              setFocusedNodeId(null);
              (document.activeElement as HTMLElement | null)?.blur();
              props.onExitDown();
            }
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (refs.root?.closest(".cm-embed-slot")) {
              refs.root.dispatchEvent(
                new CustomEvent("trackr:collection-exit-escape", { bubbles: true }),
              );
            } else {
              refocusCollection();
            }
          }
        }}
      >
        <Show when={remainingCount() > 0}>
          <button
            type="button"
            class="ghost-tool"
            title={`Show more items (${props.pageKeys ? "m on a row" : "m"})`}
            onClick={() => expandMoreAndFocusNext(false)}
          >
            Show {Math.min(remainingCount(), Math.max(activePageLimit(), 10))} more
          </button>
          <button
            type="button"
            class="popover-ghost"
            title="Show all items (Shift+M)"
            onClick={() => expandMoreAndFocusNext(true)}
          >
            Show all ({visibleNodes().length})
          </button>
        </Show>
        <Show when={extraShown() > 0 && visibleNodes().length > activePageLimit()}>
          <button
            type="button"
            class="popover-ghost"
            title="Collapse back to view limit (Shift+M)"
            onClick={() => {
              setExtraShown(0);
              queueMicrotask(() => {
                const rows = navRows();
                const last = rows[rows.length - 1];
                if (last) focusItemId(last.id, 0);
              });
            }}
          >
            Show less ({activePageLimit()})
          </button>
        </Show>
        <span class="muted" style="font-size: 11.5px; margin-left: auto">
          Showing {displayedNodes().length} of {visibleNodes().length}
        </span>
      </div>
    </Show>
  );
}
