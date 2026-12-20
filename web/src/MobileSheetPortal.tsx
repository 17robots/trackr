import { createSignal, onSettled, Show } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import { isNarrowViewport } from "./app/mobile";

const NARROW_MEDIA_QUERY = "(max-width: 780px)";

/**
 * On narrow mobile viewports (<= 780px), portals floating menus/pickers onto document.body
 * with a dimmed tap-to-close backdrop layered above modals/peeks so iOS Safari's touch-scroll
 * containers (.node-page-scroll, .base-header-right, .peek-panel) can never trap or clip them.
 * Reacts live to viewport resizes / orientation changes.
 */
export function MobileSheetPortal(props: { onClose: () => void; children: JSX.Element }) {
  const [narrow, setNarrow] = createSignal(isNarrowViewport());

  onSettled(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(NARROW_MEDIA_QUERY);
    setNarrow(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setNarrow(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  });

  return (
    <Show when={narrow()} fallback={props.children}>
      <Portal>
        <div class="collection-toolbar-portal" onPointerDown={(e) => e.stopPropagation()}>
          <div
            class="mobile-sheet-backdrop"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              props.onClose();
            }}
          />
          {props.children}
        </div>
      </Portal>
    </Show>
  );
}
