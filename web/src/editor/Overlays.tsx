import { createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import type { EditorView } from "@codemirror/view";
import { getNodeTitleMap, isInternalPropKey, type TrackrNode } from "../api";
import { parseWikilinkRef } from "../markdownHelpers";
import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { toggleLinePrefix, toggleWrapSelection, wrapAsLink } from "./commands";

const WIKILINK_SELECTOR = ".cm-md-wikilink, .md-wikilink";

/** Wikilink hover card state: hovering a link for 220ms shows its page. */
export function createWikilinkHover(props: { readonly allNodes?: TrackrNode[] }) {
  const [hoverCard, setHoverCard] = createSignal<{
    node: TrackrNode;
    left: number;
    top: number;
  } | null>(null);
  let hoverShowTimer: number | undefined;
  let hoverHideTimer: number | undefined;

  function clearHoverTimers() {
    if (hoverShowTimer !== undefined) {
      window.clearTimeout(hoverShowTimer);
      hoverShowTimer = undefined;
    }
    if (hoverHideTimer !== undefined) {
      window.clearTimeout(hoverHideTimer);
      hoverHideTimer = undefined;
    }
  }

  function handleWrapMouseOver(e: MouseEvent) {
    const el = (e.target as HTMLElement | null)?.closest?.(WIKILINK_SELECTOR) as HTMLElement | null;
    if (!el || !props.allNodes) return;
    // Every wikilink renderer stores the raw target ("Page", "Page#Heading") in
    // data-target; the visible text may be an alias.
    const rawTarget = parseWikilinkRef(el.dataset.target ?? "").page.toLowerCase();
    if (!rawTarget) return;
    const found = getNodeTitleMap(props.allNodes).get(rawTarget);
    if (!found) return;
    clearHoverTimers();
    const rect = el.getBoundingClientRect();
    hoverShowTimer = window.setTimeout(() => {
      setHoverCard({
        node: found,
        left: Math.min(Math.max(12, rect.left), window.innerWidth - 320),
        top: Math.min(rect.bottom + 8, window.innerHeight - 210),
      });
    }, 220);
  }

  function handleWrapMouseOut(e: MouseEvent) {
    const el = (e.target as HTMLElement | null)?.closest?.(WIKILINK_SELECTOR);
    if (!el) return;
    if (hoverShowTimer !== undefined) {
      window.clearTimeout(hoverShowTimer);
      hoverShowTimer = undefined;
    }
    hoverHideTimer = window.setTimeout(() => {
      setHoverCard(null);
    }, 180);
  }

  onCleanup(clearHoverTimers);

  function cancelHide() {
    if (hoverHideTimer !== undefined) {
      window.clearTimeout(hoverHideTimer);
      hoverHideTimer = undefined;
    }
  }

  return { hoverCard, setHoverCard, handleWrapMouseOver, handleWrapMouseOut, cancelHide };
}

export type WikilinkHover = ReturnType<typeof createWikilinkHover>;

export function WikilinkHoverCard(props: {
  hover: WikilinkHover;
  onOpenNode?: (node: TrackrNode) => void;
}) {
  return (
    <Show when={props.hover.hoverCard()}>
      {(hc) => {
        const targetNode = () => hc().node;
        const visibleProps = () =>
          Object.entries(targetNode().props)
            .filter(([k, v]) => !isInternalPropKey(k) && String(v).trim() !== "")
            .slice(0, 4);
        const excerpt = () =>
          targetNode()
            .body_md.replace(/^#+\s*/gm, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 200);
        return (
          <div
            class="wikilink-hover-card"
            style={{
              position: "fixed",
              left: `${hc().left}px`,
              top: `${hc().top}px`,
              "z-index": "98",
            }}
            onMouseEnter={() => props.hover.cancelHide()}
            onMouseLeave={() => props.hover.setHoverCard(null)}
            onClick={() => {
              const n = targetNode();
              props.hover.setHoverCard(null);
              props.onOpenNode?.(n);
            }}
          >
            <div class="wikilink-hover-head">
              <span class="wikilink-hover-title">{targetNode().title}</span>
              <span class="pill">{targetNode().models[0] ?? targetNode().kind}</span>
            </div>
            <Show when={visibleProps().length > 0}>
              <div class="wikilink-hover-props">
                <For each={visibleProps()}>
                  {([k, v]) => (
                    <span class="wikilink-hover-prop">
                      <span class="muted">{k}:</span> {String(v)}
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <Show when={excerpt()}>
              <div class="wikilink-hover-excerpt">{excerpt()}</div>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}

/** Floating formatting toolbar shown above a non-empty selection. */
export function SelectionToolbar(props: {
  bar: { left: number; top: number } | null;
  run: (command: (view: EditorView) => boolean) => void;
}) {
  return (
    <Show when={props.bar}>
      {(bar) => (
        <div
          class="editor-selection-bar"
          style={{
            position: "fixed",
            left: `${bar().left}px`,
            top: `${bar().top}px`,
            "z-index": "96",
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            class="sel-bar-btn"
            title="Bold (⌘B)"
            onClick={() => props.run((view) => toggleWrapSelection(view, "**"))}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            class="sel-bar-btn"
            title="Italic (⌘I)"
            onClick={() => props.run((view) => toggleWrapSelection(view, "*"))}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            class="sel-bar-btn"
            title="Strikethrough (⌘⇧X)"
            onClick={() => props.run((view) => toggleWrapSelection(view, "~~"))}
          >
            <span style="text-decoration: line-through">S</span>
          </button>
          <button
            type="button"
            class="sel-bar-btn"
            title="Inline code (⌘`)"
            onClick={() => props.run((view) => toggleWrapSelection(view, "`"))}
          >
            {"</>"}
          </button>
          <button
            type="button"
            class="sel-bar-btn"
            title="Highlight (⌘⇧H)"
            onClick={() => props.run((view) => toggleWrapSelection(view, "=="))}
          >
            ≡
          </button>
          <span class="sel-bar-sep" />
          <button
            type="button"
            class="sel-bar-btn"
            title="Heading 1"
            onClick={() => props.run((view) => toggleLinePrefix(view, "# "))}
          >
            H1
          </button>
          <button
            type="button"
            class="sel-bar-btn"
            title="Heading 2"
            onClick={() => props.run((view) => toggleLinePrefix(view, "## "))}
          >
            H2
          </button>
          <button
            type="button"
            class="sel-bar-btn"
            title="Quote"
            onClick={() => props.run((view) => toggleLinePrefix(view, "> "))}
          >
            ❝
          </button>
          <span class="sel-bar-sep" />
          <button
            type="button"
            class="sel-bar-btn"
            title="Link (⌘K)"
            onClick={() => props.run((view) => wrapAsLink(view))}
          >
            ↗
          </button>
        </div>
      )}
    </Show>
  );
}

export function TouchFormatToolbar(props: {
  visible: boolean;
  run: (command: (view: EditorView) => void) => void;
}) {
  const prevent = (e: PointerEvent | MouseEvent) => {
    e.preventDefault();
  };
  return (
    <Show when={props.visible}>
      <Portal>
      <div class="touch-format-toolbar" role="toolbar" aria-label="Formatting toolbar">
        <div class="touch-format-scroll">
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Heading"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleLinePrefix(view, "## "))}
          >
            H
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Checklist"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleLinePrefix(view, "- [ ] "))}
          >
            ☐
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Bullet list"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleLinePrefix(view, "- "))}
          >
            •
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Bold"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleWrapSelection(view, "**"))}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Italic"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleWrapSelection(view, "*"))}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Insert wikilink"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() =>
              props.run((view) => {
                const pos = view.state.selection.main.head;
                view.dispatch({
                  changes: { from: pos, to: pos, insert: "[[" },
                  selection: { anchor: pos + 2 },
                });
                view.focus();
              })
            }
          >
            [[
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Indent"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() =>
              props.run((view) => {
                const line = view.state.doc.lineAt(view.state.selection.main.head);
                view.dispatch({ changes: { from: line.from, to: line.from, insert: "  " } });
              })
            }
          >
            ⇥
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Outdent"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() =>
              props.run((view) => {
                const line = view.state.doc.lineAt(view.state.selection.main.head);
                const remove = line.text.startsWith("  ") ? 2 : line.text.startsWith("\t") || line.text.startsWith(" ") ? 1 : 0;
                if (remove > 0) view.dispatch({ changes: { from: line.from, to: line.from + remove, insert: "" } });
              })
            }
          >
            ⇤
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Undo"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => cmUndo(view))}
          >
            ↶
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Redo"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => cmRedo(view))}
          >
            ↷
          </button>
        </div>
        <button
          type="button"
          class="touch-fmt-btn touch-fmt-done"
          aria-label="Done editing"
          onPointerDown={prevent}
          onMouseDown={prevent}
          onClick={() => props.run((view) => view.contentDOM.blur())}
        >
          ✓
        </button>
      </div>
      </Portal>
    </Show>
  );
}

export function ImageLightbox(props: {
  lightbox: { src: string; alt: string } | null;
  onClose: () => void;
}) {
  return (
    <Show when={props.lightbox}>
      {(lb) => (
        <div
          class="image-lightbox-backdrop"
          tabindex={-1}
          onClick={() => props.onClose()}
          onKeyDown={(e) => {
            if (e.key === "Escape") props.onClose();
          }}
        >
          <div class="image-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div class="image-lightbox-head">
              <span class="image-lightbox-title">{lb().alt || "Image preview"}</span>
              <div class="row-actions" style="gap: 8px">
                <a
                  class="ghost-btn small"
                  href={lb().src}
                  target="_blank"
                  rel="noreferrer"
                >
                  ↗ Open
                </a>
                <button
                  type="button"
                  class="ghost-btn small"
                  onClick={() => props.onClose()}
                  aria-label="Close image preview"
                >
                  ×
                </button>
              </div>
            </div>
            <div class="image-lightbox-body">
              <img src={lb().src} alt={lb().alt || "Image"} />
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}
