import { createEffect, createSignal, onCleanup } from "solid-js";

/**
 * Keeps a right-aligned toolbar popover inside the visible pane bounds so it
 * never clips behind the left sidebar or overflows past the right viewport edge.
 */
export function usePopoverAlign(
  fallbackWidth = 280,
  deps?: () => unknown,
): {
  ref: (el: HTMLDivElement) => void;
  alignStyle: () => string;
} {
  const [el, setEl] = createSignal<HTMLDivElement | undefined>(undefined);
  const [alignStyle, setAlignStyle] = createSignal("right: 0");

  createEffect(
    () => [el(), deps?.()] as const,
    ([node]) => {
      if (!node) return;
      const update = () => {
        if (!node.isConnected) return;
        const anchorRect = node.parentElement?.getBoundingClientRect();
        if (!anchorRect) return;
        const popW = node.offsetWidth || fallbackWidth;
        const container = node.closest(".split-pane-body, .canvas-primary-pane, .canvas, .workspace-stage, main");
        const sidebar = document.querySelector(".sidebar");
        const sidebarRight = sidebar ? sidebar.getBoundingClientRect().right : 0;
        const boundsLeft = Math.max(
          container ? container.getBoundingClientRect().left : 0,
          sidebarRight,
        );
        const boundsRight = container ? container.getBoundingClientRect().right : window.innerWidth;
        const minLeft = Math.max(12, boundsLeft + 12);
        const maxRight = Math.min(window.innerWidth - 12, boundsRight - 12);
        if (anchorRect.right - popW < minLeft) {
          const overflowRight = anchorRect.left + popW - maxRight;
          const offset = overflowRight > 0 ? -Math.min(overflowRight, Math.max(0, anchorRect.left - minLeft)) : 0;
          setAlignStyle(`left: ${Math.round(offset)}px; right: auto`);
        } else {
          setAlignStyle("right: 0; left: auto");
        }
      };
      update();
      const raf = requestAnimationFrame(update);
      onCleanup(() => cancelAnimationFrame(raf));
    },
  );

  return { ref: setEl, alignStyle };
}
