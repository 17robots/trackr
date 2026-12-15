import { onSettled } from "solid-js";
import { isTypingTarget } from "../shortcuts";

/**
 * Shared edge-handoff helper for specialized collection views: clears any view
 * cursor/state via `onBeforeLeave`, blurs focus cleanly, and hands control to
 * the surrounding page/block (`onExitUp` / `onExitDown`).
 */
export function leaveCollectionEdge(
  dir: 1 | -1,
  onExitUp?: () => void,
  onExitDown?: () => void,
  onBeforeLeave?: () => void,
): boolean {
  const exit = dir > 0 ? onExitDown : onExitUp;
  if (!exit) return false;
  onBeforeLeave?.();
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  exit();
  return true;
}

/**
 * Shared keyboard + `trackr:collection-focus-item` listener registration for
 * specialized collection views (works identically for full-page AND inline
 * embedded collections, guarding against typing inputs and open overlays).
 */
export function useCollectionViewBindings(opts: {
  getRoot: () => HTMLElement | undefined;
  isKeyboardActive: () => boolean;
  onKeyDown: (e: KeyboardEvent) => void;
  onFocusItem?: (nodeId: number) => void;
  allowModifiers?: boolean;
  onCleanup?: () => void;
}) {
  onSettled(() => {
    const wrap = opts.getRoot()?.closest(".base-wrap");
    const onFocusItem = (ev: Event) => {
      const nodeId = (ev as CustomEvent<{ nodeId?: number }>).detail?.nodeId;
      if (typeof nodeId === "number") opts.onFocusItem?.(nodeId);
    };
    const onKey = (e: KeyboardEvent) => {
      const activeInWrap = Boolean(wrap?.contains(document.activeElement));
      if (!opts.isKeyboardActive() && !activeInWrap) return;
      if (isTypingTarget(e.target)) return;
      if (!opts.allowModifiers && (e.metaKey || e.ctrlKey || e.altKey)) return;
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      opts.onKeyDown(e);
    };
    window.addEventListener("keydown", onKey);
    if (opts.onFocusItem) {
      wrap?.addEventListener("trackr:collection-focus-item", onFocusItem);
    }
    return () => {
      opts.onCleanup?.();
      window.removeEventListener("keydown", onKey);
      if (opts.onFocusItem) {
        wrap?.removeEventListener("trackr:collection-focus-item", onFocusItem);
      }
    };
  });
}
