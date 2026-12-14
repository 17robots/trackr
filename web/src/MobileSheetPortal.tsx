import { Portal, type JSX } from "@solidjs/web";
import { isNarrowViewport } from "./app/mobile";

/**
 * On narrow mobile viewports (<= 780px), portals floating menus/pickers onto document.body
 * with a dimmed tap-to-close backdrop at z-index 125/130 so iOS Safari's touch-scroll
 * containers (.node-page-scroll, .base-header-right, .peek-panel) can never trap or clip them.
 * On desktop, renders children in-place with zero DOM changes.
 */
export function MobileSheetPortal(props: { onClose: () => void; children: JSX.Element }) {
  if (isNarrowViewport()) {
    return (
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
    );
  }
  return <>{props.children}</>;
}
