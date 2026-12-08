import { Show } from "solid-js";
import type { TrackrNode } from "../api";

export interface SpaceContextMenuProps {
  container: TrackrNode;
  left: number;
  top: number;
  pinned: boolean;
  onOpenNewTab: (container: TrackrNode) => void;
  onOpenSplitView: (container: TrackrNode) => void;
  onTogglePin: (container: TrackrNode) => void;
  onRename: (container: TrackrNode) => void;
  onNewChildContainer: (container: TrackrNode) => void;
  onMove?: (container: TrackrNode) => void;
  onOpenSettings: (container: TrackrNode) => void;
  onDelete: (container: TrackrNode) => void;
}

export function SpaceContextMenu(props: SpaceContextMenuProps) {
  return (
    <div
      class="base-popover space-context-menu"
      style={{
        position: "fixed",
        left: `${props.left}px`,
        top: `${props.top}px`,
        "min-width": "185px",
        "z-index": "95",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        class="popover-item"
        onClick={() => props.onOpenNewTab(props.container)}
      >
        <span>↗</span>
        <span>Open in new tab</span>
      </button>
      <button
        type="button"
        class="popover-item"
        onClick={() => props.onOpenSplitView(props.container)}
      >
        <span>◫</span>
        <span>Open in split view</span>
      </button>
      <button
        type="button"
        class="popover-item"
        onClick={() => props.onTogglePin(props.container)}
      >
        <span>{props.pinned ? "★" : "☆"}</span>
        <span>{props.pinned ? "Unpin from Favorites" : "Pin to Favorites"}</span>
      </button>
      <button
        type="button"
        class="popover-item"
        onClick={() => props.onRename(props.container)}
      >
        <span>✎</span>
        <span>Rename</span>
      </button>
      <button
        type="button"
        class="popover-item"
        onClick={() => props.onNewChildContainer(props.container)}
      >
        <span>+</span>
        <span>New container</span>
      </button>
      <Show when={props.onMove}>
        <button
          type="button"
          class="popover-item"
          onClick={() => props.onMove?.(props.container)}
        >
          <span>⇄</span>
          <span>Move to…</span>
        </button>
      </Show>
      <button
        type="button"
        class="popover-item"
        onClick={() => props.onOpenSettings(props.container)}
      >
        <span>≡</span>
        <span>Container settings</span>
      </button>
      <div class="popover-divider" />
      <button
        type="button"
        class="popover-item danger-text"
        onClick={() => props.onDelete(props.container)}
      >
        <span>×</span>
        <span>Delete container</span>
      </button>
    </div>
  );
}
