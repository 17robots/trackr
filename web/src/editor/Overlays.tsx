import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import type { EditorView } from "@codemirror/view";
import { getNodeTitleMap, isInternalPropKey, type TrackrNode } from "../api";
import { parseWikilinkRef } from "../markdownHelpers";
import { safeMediaUrl } from "../urlSafety";
import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { toggleLinePrefix, toggleWrapSelection, wrapAsLink } from "./commands";
import { IconPaperclip, IconSquare } from "../Icons";

const WIKILINK_SELECTOR = ".cm-md-wikilink, .md-wikilink, .backlink-chip[data-target]";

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
  onExtract?: () => void;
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
          <Show when={props.onExtract}>
            <span class="sel-bar-sep" />
            <button
              type="button"
              class="sel-bar-btn"
              title="Extract selection to new page"
              onClick={() => props.onExtract?.()}
            >
              ⧉
            </button>
          </Show>
        </div>
      )}
    </Show>
  );
}

function indentSelectedLines(view: EditorView, outdent: boolean) {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from).number;
  const endLine = view.state.doc.lineAt(Math.max(from, to > from ? to - 1 : to)).number;
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let n = startLine; n <= endLine; n++) {
    const line = view.state.doc.line(n);
    if (!outdent) {
      changes.push({ from: line.from, to: line.from, insert: "  " });
    } else {
      const remove = line.text.startsWith("  ") ? 2 : line.text.startsWith("\t") || line.text.startsWith(" ") ? 1 : 0;
      if (remove > 0) changes.push({ from: line.from, to: line.from + remove, insert: "" });
    }
  }
  if (changes.length > 0) view.dispatch({ changes });
}

function cycleHeadingLine(view: EditorView) {
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.head);
  const m = line.text.match(/^(#{1,3})\s+/);
  if (!m) {
    const insert = "# ";
    view.dispatch({
      changes: { from: line.from, to: line.from, insert },
      selection:
        sel.empty && sel.head === line.from
          ? { anchor: line.from + insert.length }
          : undefined,
    });
  } else if (m[1].length < 3) {
    const insert = `${m[1]}# `;
    view.dispatch({
      changes: { from: line.from, to: line.from + m[0].length, insert },
      selection:
        sel.empty && sel.head <= line.from + m[0].length
          ? { anchor: line.from + insert.length }
          : undefined,
    });
  } else {
    view.dispatch({
      changes: { from: line.from, to: line.from + m[0].length, insert: "" },
    });
  }
}

function moveSelectedLines(view: EditorView, dir: -1 | 1) {
  const sel = view.state.selection.main;
  const first = view.state.doc.lineAt(sel.from);
  const last = view.state.doc.lineAt(Math.max(sel.from, sel.to > sel.from ? sel.to - 1 : sel.to));
  if (dir === -1) {
    if (first.number <= 1) return;
    const prev = view.state.doc.line(first.number - 1);
    const blockText = view.state.doc.sliceString(first.from, last.to);
    const replacement = `${blockText}\n${prev.text}`;
    const shift = -(prev.length + 1);
    view.dispatch({
      changes: { from: prev.from, to: last.to, insert: replacement },
      selection: { anchor: Math.max(0, sel.anchor + shift), head: Math.max(0, sel.head + shift) },
      scrollIntoView: true,
    });
  } else {
    if (last.number >= view.state.doc.lines) return;
    const next = view.state.doc.line(last.number + 1);
    const blockText = view.state.doc.sliceString(first.from, last.to);
    const replacement = `${next.text}\n${blockText}`;
    const shift = next.length + 1;
    view.dispatch({
      changes: { from: first.from, to: next.to, insert: replacement },
      selection: { anchor: sel.anchor + shift, head: sel.head + shift },
      scrollIntoView: true,
    });
  }
}

export function TouchFormatToolbar(props: {
  visible: boolean;
  onAttach?: () => void;
  run: (command: (view: EditorView) => void) => void;
}) {
  createEffect(
    () => props.visible,
    (vis) => {
      document.documentElement.classList.toggle("mobile-toolbar-open", vis);
    },
  );
  onCleanup(() => {
    document.documentElement.classList.remove("mobile-toolbar-open");
  });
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
            class="touch-fmt-btn touch-fmt-insert"
            aria-label="Quick insert"
            title="Insert block, page, table, callout…"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() =>
              props.run((view) => {
                const pos = view.state.selection.main.head;
                const line = view.state.doc.lineAt(pos);
                const before = line.text.slice(0, pos - line.from);
                const needsSpace = before.length > 0 && !/\s$/.test(before);
                const insert = needsSpace ? " /" : "/";
                view.dispatch({
                  changes: { from: pos, to: pos, insert },
                  selection: { anchor: pos + insert.length },
                });
                if (!view.hasFocus) {
                  try {
                    view.contentDOM.focus({ preventScroll: true });
                  } catch {
                    view.focus();
                  }
                }
              })
            }
          >
            +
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
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Indent"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => indentSelectedLines(view, false))}
          >
            ⇥
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Outdent"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => indentSelectedLines(view, true))}
          >
            ⇤
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Checklist"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleLinePrefix(view, "- [ ] "))}
          >
            <IconSquare size={14} />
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
            aria-label="Numbered list"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleLinePrefix(view, "1. "))}
          >
            1.
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Heading"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => cycleHeadingLine(view))}
          >
            H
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
                if (!view.hasFocus) {
                  try {
                    view.contentDOM.focus({ preventScroll: true });
                  } catch {
                    view.focus();
                  }
                }
              })
            }
          >
            [[
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Move line up"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => moveSelectedLines(view, -1))}
          >
            ↑
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Move line down"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => moveSelectedLines(view, 1))}
          >
            ↓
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
            aria-label="Quote"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleLinePrefix(view, "> "))}
          >
            ❝
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Inline code"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() => props.run((view) => toggleWrapSelection(view, "`"))}
          >
            {"</>"}
          </button>
          <button
            type="button"
            class="touch-fmt-btn"
            aria-label="Divider"
            onPointerDown={prevent}
            onMouseDown={prevent}
            onClick={() =>
              props.run((view) => {
                const line = view.state.doc.lineAt(view.state.selection.main.head);
                const ins = line.text.trim().length > 0 ? "\n\n---\n\n" : "---\n";
                view.dispatch({
                  changes: { from: line.to, to: line.to, insert: ins },
                  selection: { anchor: line.to + ins.length },
                  scrollIntoView: true,
                });
              })
            }
          >
            —
          </button>
          <Show when={props.onAttach}>
            <button
              type="button"
              class="touch-fmt-btn"
              aria-label="Attach photo or file"
              onPointerDown={prevent}
              onMouseDown={prevent}
              onClick={() => props.onAttach?.()}
            >
              <IconPaperclip size={14} />
            </button>
          </Show>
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
      {(lb) => {
        const safeSrc = () => safeMediaUrl(lb().src, "image");
        return (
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
                <Show when={safeSrc()}>
                  {(href) => (
                    <a
                      class="ghost-btn small"
                      href={href()}
                      target="_blank"
                      rel="noreferrer"
                    >
                      ↗ Open
                    </a>
                  )}
                </Show>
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
              <Show when={safeSrc()} fallback={<span>Blocked unsafe image URL</span>}>
                {(src) => <img src={src()} alt={lb().alt || "Image"} />}
              </Show>
            </div>
          </div>
        </div>
        );
      }}
    </Show>
  );
}
