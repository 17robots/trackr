import { Show } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import { canEdit } from "../app/access";
import type { TrackrNode } from "../api";
import { IconPencil } from "../Icons";

export interface PageContextMenuProps {
  page: TrackrNode;
  left: number;
  top: number;
  pinned: boolean;
  hidden?: boolean;
  onOpenNewTab: (page: TrackrNode) => void;
  onOpenSplitView: (page: TrackrNode) => void;
  onTogglePin: (page: TrackrNode) => void;
  onToggleHidden?: (page: TrackrNode) => void;
  onNewChildPage: (page: TrackrNode) => void;
  onRename: (page: TrackrNode) => void;
  onOpenSettings: (page: TrackrNode) => void;
  onMove: (page: TrackrNode) => void;
  onDelete: (page: TrackrNode) => void;
  onClose?: () => void;
}

/** The right-click menu of a page in the sidebar; every page has the same one. */
export function PageContextMenu(props: PageContextMenuProps) {
  const item = (cls: string, icon: JSX.Element, label: string, run: (p: TrackrNode) => void) => (
    <button type="button" class={`popover-item ${cls}`} onClick={() => run(props.page)}>
      <span>{icon}</span>
      <span>{label}</span>
    </button>
  );
  return (
    <Portal>
      <div
        class="mobile-sheet-backdrop"
        aria-hidden="true"
        onClick={(e) => {
          e.stopPropagation();
          props.onClose?.();
        }}
      />
      <div
        class="base-popover page-context-menu"
        style={{
          position: "fixed",
          left: `${props.left}px`,
          top: `${props.top}px`,
          "min-width": "185px",
          "z-index": "120",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {item("page-ctx-new-tab", "↗", "Open in new tab", props.onOpenNewTab)}
        {item("page-ctx-split", "◫", "Open in split view", props.onOpenSplitView)}
        <Show when={canEdit()}>
          {item("page-ctx-pin", props.pinned ? "★" : "☆", props.pinned ? "Unpin from Favorites" : "Pin to Favorites", props.onTogglePin)}
          <Show when={props.onToggleHidden}>
            {item(
              "page-ctx-hide",
              props.hidden ? "◉" : "◌",
              props.hidden ? "Show in sidebar" : "Hide from sidebar",
              (p) => props.onToggleHidden?.(p),
            )}
          </Show>
          <div class="popover-divider" />
          {item("page-ctx-new-child", "+", "New child page", props.onNewChildPage)}
          {item("page-ctx-rename", <IconPencil size={13} />, "Rename", props.onRename)}
          {item("page-ctx-settings", "≡", "Settings", props.onOpenSettings)}
          {item("page-ctx-move", "⇄", "Move…", props.onMove)}
          <div class="popover-divider" />
          {item("page-ctx-delete danger-text", "×", "Delete…", props.onDelete)}
        </Show>
      </div>
    </Portal>
  );
}
