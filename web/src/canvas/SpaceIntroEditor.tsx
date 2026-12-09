import { Loading, Show } from "solid-js";
import type { TrackrNode } from "../api";
import type { ObsidianMode } from "../ObsidianEditor";
import { ObsidianEditor } from "./lazyObsidianEditor";

export interface SpaceIntroEditorProps {
  container: TrackrNode;
  /** Show the editor; otherwise show the "+ Add page text" button. */
  open: boolean;
  value: string;
  mode: ObsidianMode;
  vimMode?: boolean;
  allNodes: TrackrNode[];
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onAddText: () => void;
  /** Leave the editor upward; omit when nothing is above, so the editor keeps focus. */
  onExitUp?: () => void;
  /** Leave the editor downward; omit when nothing is below, so the editor keeps focus. */
  onExitDown?: () => void;
  onModeChange: (mode: ObsidianMode) => void;
  /** Focus left the editor: close it if empty, otherwise drop the draft. */
  onLeave: () => void;
  onChange: (next: string) => void;
  onSave: (next: string) => void;
}

// The optional inline Markdown text on a container's Layout canvas (Shift+T).
// Extracted from GridCanvas, which rendered it in both the layout and the
// full-page database views.
export function SpaceIntroEditor(props: SpaceIntroEditorProps) {
  let wrapEl: HTMLDivElement | undefined;
  return (
    <Show
      when={props.open}
      fallback={
        <div class="space-intro-trigger-row">
          <button
            type="button"
            class="space-intro-add-btn"
            title="Add Markdown notes directly on this page (Shift+T)"
            onClick={() => props.onAddText()}
          >
            + Add page text
          </button>
        </div>
      }
    >
      <div
        class="space-intro-wrap"
        ref={(el) => {
          wrapEl = el;
        }}
        onFocusOut={(e) => {
          const wrap = wrapEl;
          if (!wrap) return;
          const nextFocused = e.relatedTarget;
          if (nextFocused instanceof Node && wrap.contains(nextFocused)) return;
          queueMicrotask(() => {
            if (!wrap.contains(document.activeElement)) {
              props.onLeave();
            }
          });
        }}
      >
        <Loading fallback={<div class="muted" style="font-size:12px;padding:4px 0">Loading editor...</div>}>
          <ObsidianEditor
            value={props.value}
            mode={props.mode}
            compact={true}
            vimMode={props.vimMode}
            allNodes={props.allNodes}
            currentNode={props.container}
            onOpenWikilink={props.onOpenWikilink}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onExitUp={props.onExitUp}
            onExitDown={props.onExitDown}
            onModeChange={props.onModeChange}
            onBlur={() => {
              queueMicrotask(() => {
                if (!wrapEl?.contains(document.activeElement)) {
                  props.onLeave();
                }
              });
            }}
            onChange={(next) => props.onChange(next)}
            onSave={(next) => props.onSave(next)}
            placeholder="Write notes, overview, or [[wikilinks]] directly on this page…"
          />
        </Loading>
      </div>
    </Show>
  );
}
