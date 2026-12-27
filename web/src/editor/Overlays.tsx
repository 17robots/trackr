import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import type { EditorView } from "@codemirror/view";
import { getNodeTitleMap, isInternalPropKey, type TrackrNode } from "../api";
import {
  NOTION_COLOR_NAMES,
  parseMarkdownBlocks,
  parseWikilinkRef,
  stripInlineColorMarkup,
  tokenizeInline,
  type NotionColorName,
} from "../markdownHelpers";
import { safeMediaUrl } from "../urlSafety";
import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import {
  applyInlineColor,
  toggleLinePrefix,
  toggleWrapSelection,
  turnLineRangeInto,
  wrapAsLink,
  type BlockTurnTarget,
} from "./commands";
import { IconChevronDown, IconPaperclip, IconSquare } from "../Icons";

const TURN_INTO_OPTIONS: ReadonlyArray<{ id: BlockTurnTarget; label: string; icon: string }> = [
  { id: "text", label: "Text", icon: "T" },
  { id: "h1", label: "Heading 1", icon: "H1" },
  { id: "h2", label: "Heading 2", icon: "H2" },
  { id: "h3", label: "Heading 3", icon: "H3" },
  { id: "todo", label: "To-do list", icon: "☑" },
  { id: "bullet", label: "Bulleted list", icon: "•" },
  { id: "numbered", label: "Numbered list", icon: "1." },
  { id: "toggle", label: "Toggle", icon: "▸" },
  { id: "quote", label: "Quote", icon: "❝" },
  { id: "callout", label: "Callout", icon: "◈" },
  { id: "code", label: "Code block", icon: "</>" },
];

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
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
}) {
  const [pinned, setPinned] = createSignal(false);

  return (
    <Show when={props.hover.hoverCard()}>
      {(hc) => {
        const targetNode = () => hc().node;
        const visibleProps = () =>
          Object.entries(targetNode().props)
            .filter(([k, v]) => !isInternalPropKey(k) && String(v).trim() !== "")
            .slice(0, 6);
        const blocks = createMemo(() =>
          parseMarkdownBlocks(targetNode().body_md || "").slice(0, 18),
        );
        const cardPos = () => {
          const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
          const vh = typeof window !== "undefined" ? window.innerHeight : 800;
          const left = Math.max(12, Math.min(hc().left, vw - 404));
          const top = Math.max(12, Math.min(hc().top, vh - 340));
          return { left, top };
        };
        return (
          <div
            class={pinned() ? "wikilink-hover-card rich pinned" : "wikilink-hover-card rich"}
            style={{
              position: "fixed",
              left: `${cardPos().left}px`,
              top: `${cardPos().top}px`,
              "z-index": "98",
            }}
            onMouseEnter={() => props.hover.cancelHide()}
            onMouseLeave={() => {
              if (!pinned()) props.hover.setHoverCard(null);
            }}
          >
            <div class="wikilink-hover-head">
              <button
                type="button"
                class="wikilink-hover-title-btn"
                title="Open page"
                onClick={() => {
                  const n = targetNode();
                  setPinned(false);
                  props.hover.setHoverCard(null);
                  props.onOpenNode?.(n);
                }}
              >
                <span class="wikilink-hover-title">{targetNode().title}</span>
              </button>
              <div class="wikilink-hover-head-actions">
                <span class="pill">{targetNode().models[0] ?? targetNode().kind}</span>
                <Show when={props.onOpenNodeNewTab}>
                  <button
                    type="button"
                    class="wikilink-hover-act"
                    title="Open in new tab"
                    onClick={(e) => {
                      e.stopPropagation();
                      const n = targetNode();
                      setPinned(false);
                      props.hover.setHoverCard(null);
                      props.onOpenNodeNewTab?.(n);
                    }}
                  >
                    ↗
                  </button>
                </Show>
                <button
                  type="button"
                  class={pinned() ? "wikilink-hover-act active" : "wikilink-hover-act"}
                  title={pinned() ? "Unpin preview" : "Pin preview open"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPinned((p) => !p);
                  }}
                >
                  📌
                </button>
                <Show when={pinned()}>
                  <button
                    type="button"
                    class="wikilink-hover-act"
                    title="Close preview"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPinned(false);
                      props.hover.setHoverCard(null);
                    }}
                  >
                    ×
                  </button>
                </Show>
              </div>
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
            <div class="wikilink-hover-body">
              <Show
                when={blocks().length > 0}
                fallback={<div class="muted" style="font-size: 12px">Empty page</div>}
              >
                <For each={blocks()}>
                  {(blk) => {
                    if (blk.kind === "heading") {
                      const cls = `wikilink-hover-h h${Math.min(3, blk.level)}`;
                      return <div class={cls}>{stripInlineColorMarkup(blk.text)}</div>;
                    }
                    if (blk.kind === "hr") return <hr class="wikilink-hover-hr" />;
                    if (blk.kind === "code") {
                      return <pre class="wikilink-hover-code">{blk.code.slice(0, 240)}</pre>;
                    }
                    if (blk.kind === "task" || blk.kind === "bullet" || blk.kind === "ordered") {
                      const isDone = blk.kind === "task" && blk.checked;
                      return (
                        <div class={isDone ? "wikilink-hover-li is-done" : "wikilink-hover-li"}>
                          <span class="wikilink-hover-check">
                            {blk.kind === "task" ? (blk.checked ? "☑" : "☐") : blk.kind === "ordered" ? `${blk.num}.` : "•"}
                          </span>{" "}
                          <For each={tokenizeInline(blk.text)}>
                            {(tok) =>
                              tok.kind === "wikilink" ? (
                                <button
                                  type="button"
                                  class="md-wikilink"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPinned(false);
                                    props.hover.setHoverCard(null);
                                    props.onOpenWikilink?.(tok.target, e.ctrlKey || e.metaKey);
                                  }}
                                >
                                  {tok.label}
                                </button>
                              ) : tok.kind === "bold" ? (
                                <strong>{tok.text}</strong>
                              ) : tok.kind === "italic" ? (
                                <em>{tok.text}</em>
                              ) : tok.kind === "code" ? (
                                <code class="md-code">{tok.text}</code>
                              ) : tok.kind === "color" ? (
                                <span class={`md-color-${tok.color}`}>{tok.text}</span>
                              ) : tok.kind === "bg" ? (
                                <mark class={`md-bg-${tok.color}`}>{tok.text}</mark>
                              ) : tok.kind === "comment" ? null : (
                                <span>{"text" in tok ? tok.text : "label" in tok ? tok.label : ""}</span>
                              )
                            }
                          </For>
                        </div>
                      );
                    }
                    if (blk.kind === "callout") {
                      return (
                        <div class={`wikilink-hover-callout tone-${blk.tone}`}>
                          <strong>{blk.title}</strong>
                          <Show when={blk.lines.length > 0}>
                            <div>{stripInlineColorMarkup(blk.lines.slice(0, 3).join(" "))}</div>
                          </Show>
                        </div>
                      );
                    }
                    if (blk.kind === "quote") {
                      return (
                        <blockquote class="wikilink-hover-quote">
                          {stripInlineColorMarkup(blk.text)}
                        </blockquote>
                      );
                    }
                    if (blk.kind === "para") {
                      return (
                        <p class="wikilink-hover-p">
                          <For each={tokenizeInline(blk.text)}>
                            {(tok) =>
                              tok.kind === "wikilink" ? (
                                <button
                                  type="button"
                                  class="md-wikilink"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPinned(false);
                                    props.hover.setHoverCard(null);
                                    props.onOpenWikilink?.(tok.target, e.ctrlKey || e.metaKey);
                                  }}
                                >
                                  {tok.label}
                                </button>
                              ) : tok.kind === "bold" ? (
                                <strong>{tok.text}</strong>
                              ) : tok.kind === "italic" ? (
                                <em>{tok.text}</em>
                              ) : tok.kind === "code" ? (
                                <code class="md-code">{tok.text}</code>
                              ) : tok.kind === "color" ? (
                                <span class={`md-color-${tok.color}`}>{tok.text}</span>
                              ) : tok.kind === "bg" ? (
                                <mark class={`md-bg-${tok.color}`}>{tok.text}</mark>
                              ) : tok.kind === "comment" ? null : (
                                <span>{"text" in tok ? tok.text : "label" in tok ? tok.label : ""}</span>
                              )
                            }
                          </For>
                        </p>
                      );
                    }
                    return null;
                  }}
                </For>
              </Show>
            </div>
          </div>
        );
      }}
    </Show>
  );
}

/** Floating formatting toolbar shown above a non-empty selection (Notion + Obsidian hybrid). */
export function SelectionToolbar(props: {
  bar: { left: number; top: number } | null;
  run: (command: (view: EditorView) => boolean) => void;
  onExtract?: () => void;
  onAddInlineComment?: (commentText: string) => void;
}) {
  const [subMenu, setSubMenu] = createSignal<"none" | "turn" | "color" | "comment">("none");
  const [commentDraft, setCommentDraft] = createSignal("");
  const [barWidth, setBarWidth] = createSignal(280);
  let barEl: HTMLDivElement | undefined;

  createEffect(
    () => props.bar,
    (bar) => {
      if (!bar) {
        setSubMenu("none");
        setCommentDraft("");
      } else {
        queueMicrotask(() => {
          if (barEl && barEl.offsetWidth > 0) setBarWidth(barEl.offsetWidth);
        });
      }
    },
  );

  function submitInlineComment(e?: Event) {
    e?.preventDefault();
    const txt = commentDraft().trim();
    if (!txt || !props.onAddInlineComment) return;
    props.onAddInlineComment(txt);
    setCommentDraft("");
    setSubMenu("none");
  }

  return (
    <Show when={props.bar}>
      {(bar) => {
        const leftPx = () => {
          const w = barWidth();
          const raw = Math.round(bar().left - w / 2);
          return typeof window !== "undefined"
            ? Math.max(8, Math.min(raw, window.innerWidth - w - 8))
            : raw;
        };
        return (
        <div
          class="editor-selection-bar-wrap"
          style={{
            position: "fixed",
            left: `${leftPx()}px`,
            top: `${Math.round(bar().top)}px`,
            "z-index": "96",
          }}
        >
          <div
            ref={(el) => {
              barEl = el;
              if (el.offsetWidth > 0) setBarWidth(el.offsetWidth);
            }}
            class="editor-selection-bar"
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              class={subMenu() === "turn" ? "sel-bar-btn sel-bar-pill active" : "sel-bar-btn sel-bar-pill"}
              title="Turn block into…"
              onClick={() => setSubMenu((m) => (m === "turn" ? "none" : "turn"))}
            >
              Turn into <IconChevronDown size={10} />
            </button>
            <span class="sel-bar-sep" />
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
            <button
              type="button"
              class={subMenu() === "color" ? "sel-bar-btn sel-bar-pill active" : "sel-bar-btn sel-bar-pill"}
              title="Text & background color"
              onClick={() => setSubMenu((m) => (m === "color" ? "none" : "color"))}
            >
              A <IconChevronDown size={10} />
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
            <Show when={props.onAddInlineComment}>
              <button
                type="button"
                class={subMenu() === "comment" ? "sel-bar-btn sel-bar-pill active" : "sel-bar-btn sel-bar-pill"}
                title="Add inline comment on selection"
                onClick={() => setSubMenu((m) => (m === "comment" ? "none" : "comment"))}
              >
                💬 Comment
              </button>
            </Show>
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

          <Show when={subMenu() === "turn"}>
            <div class="sel-sub-popover" onMouseDown={(e) => e.preventDefault()}>
              <div class="sel-sub-title">Turn into</div>
              <div class="sel-turn-grid">
                <For each={TURN_INTO_OPTIONS}>
                  {(opt) => (
                    <button
                      type="button"
                      class="sel-turn-item"
                      onClick={() => {
                        props.run((view) => {
                          const sel = view.state.selection.main;
                          const s = view.state.doc.lineAt(sel.from).number - 1;
                          const endPos =
                            sel.to > sel.from && view.state.doc.lineAt(sel.to).from === sel.to
                              ? sel.to - 1
                              : sel.to;
                          const e = view.state.doc.lineAt(endPos).number - 1;
                          return turnLineRangeInto(view, s, e, opt.id);
                        });
                        setSubMenu("none");
                      }}
                    >
                      <span class="sel-turn-ico">{opt.icon}</span>
                      <span>{opt.label}</span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={subMenu() === "color"}>
            <div class="sel-sub-popover sel-color-popover" onMouseDown={(e) => e.preventDefault()}>
              <div class="sel-sub-title">Text color</div>
              <div class="sel-color-row">
                <button
                  type="button"
                  class="sel-color-swatch is-default"
                  title="Default text color"
                  onClick={() => {
                    props.run((view) => applyInlineColor(view, "c", "default"));
                    setSubMenu("none");
                  }}
                >
                  A
                </button>
                <For each={NOTION_COLOR_NAMES}>
                  {(col) => (
                    <button
                      type="button"
                      class={`sel-color-swatch md-color-${col}`}
                      title={`Text: ${col}`}
                      onClick={() => {
                        props.run((view) => applyInlineColor(view, "c", col));
                        setSubMenu("none");
                      }}
                    >
                      A
                    </button>
                  )}
                </For>
              </div>
              <div class="sel-sub-title" style="margin-top: 8px">Background highlight</div>
              <div class="sel-color-row">
                <button
                  type="button"
                  class="sel-color-swatch is-default"
                  title="Default background"
                  onClick={() => {
                    props.run((view) => applyInlineColor(view, "bg", "default"));
                    setSubMenu("none");
                  }}
                >
                  ∅
                </button>
                <For each={NOTION_COLOR_NAMES}>
                  {(col) => (
                    <button
                      type="button"
                      class={`sel-color-swatch md-bg-${col}`}
                      title={`Highlight: ${col}`}
                      onClick={() => {
                        props.run((view) => applyInlineColor(view, "bg", col));
                        setSubMenu("none");
                      }}
                    >
                      A
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={subMenu() === "comment"}>
            <form
              class="sel-sub-popover sel-comment-popover"
              onSubmit={(e) => submitInlineComment(e)}
            >
              <input
                type="text"
                class="input sel-comment-input"
                placeholder="Write a comment on this selection…"
                value={commentDraft()}
                onInput={(e) => setCommentDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setSubMenu("none");
                  }
                }}
                ref={(el) => queueMicrotask(() => el.focus())}
              />
              <button
                type="submit"
                class="btn compact primary"
                disabled={!commentDraft().trim()}
              >
                Post
              </button>
            </form>
          </Show>
        </div>
        );
      }}
    </Show>
  );
}

/** Notion-style Block Action Menu opened by clicking the prose gutter `⋮⋮` handle. */
export function ProseBlockMenu(props: {
  menu: { left: number; top: number; startLine: number; endLine: number } | null;
  onClose: () => void;
  onTurnInto: (target: BlockTurnTarget) => void;
  onApplyColor: (kind: "c" | "bg", color: NotionColorName | "default") => void;
  onDuplicate: () => void;
  onCopyBlockLink: () => void;
  onExtract?: () => void;
  onDelete: () => void;
}) {
  const [section, setSection] = createSignal<"main" | "turn" | "color">("main");

  createEffect(
    () => props.menu,
    (menu) => {
      if (!menu) {
        setSection("main");
        return;
      }
      const onDown = (e: MouseEvent) => {
        const t = e.target as HTMLElement | null;
        if (!t?.closest(".prose-block-menu")) props.onClose();
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") props.onClose();
      };
      window.addEventListener("mousedown", onDown, true);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("mousedown", onDown, true);
        window.removeEventListener("keydown", onKey, true);
      };
    },
  );

  return (
    <Show when={props.menu}>
      {(m) => {
        const pos = () => {
          const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
          const vh = typeof window !== "undefined" ? window.innerHeight : 800;
          return {
            left: Math.max(8, Math.min(m().left, vw - 248)),
            top: Math.max(8, Math.min(m().top, vh - 330)),
          };
        };
        return (
          <Portal>
            <div
              class="prose-block-menu"
              style={{
                position: "fixed",
                left: `${pos().left}px`,
                top: `${pos().top}px`,
                "z-index": "120",
              }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <Show when={section() === "main"}>
                <button
                  type="button"
                  class="prose-block-menu-item"
                  onClick={() => setSection("turn")}
                >
                  <span class="prose-block-menu-ico">⇄</span>
                  <span>Turn into</span>
                  <span class="prose-block-menu-chevron">›</span>
                </button>
                <button
                  type="button"
                  class="prose-block-menu-item"
                  onClick={() => setSection("color")}
                >
                  <span class="prose-block-menu-ico">A</span>
                  <span>Color</span>
                  <span class="prose-block-menu-chevron">›</span>
                </button>
                <div class="prose-block-menu-sep" />
                <button
                  type="button"
                  class="prose-block-menu-item"
                  onClick={() => {
                    props.onDuplicate();
                    props.onClose();
                  }}
                >
                  <span class="prose-block-menu-ico">⧉</span>
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  class="prose-block-menu-item"
                  onClick={() => {
                    props.onCopyBlockLink();
                    props.onClose();
                  }}
                >
                  <span class="prose-block-menu-ico">#</span>
                  <span>Copy link to block</span>
                </button>
                <Show when={props.onExtract}>
                  <button
                    type="button"
                    class="prose-block-menu-item"
                    onClick={() => {
                      props.onExtract?.();
                      props.onClose();
                    }}
                  >
                    <span class="prose-block-menu-ico">↗</span>
                    <span>Turn into page</span>
                  </button>
                </Show>
                <div class="prose-block-menu-sep" />
                <button
                  type="button"
                  class="prose-block-menu-item danger"
                  onClick={() => {
                    props.onDelete();
                    props.onClose();
                  }}
                >
                  <span class="prose-block-menu-ico">×</span>
                  <span>Delete</span>
                </button>
              </Show>

              <Show when={section() === "turn"}>
                <button
                  type="button"
                  class="prose-block-menu-back"
                  onClick={() => setSection("main")}
                >
                  ‹ Turn into
                </button>
                <For each={TURN_INTO_OPTIONS}>
                  {(opt) => (
                    <button
                      type="button"
                      class="prose-block-menu-item"
                      onClick={() => {
                        props.onTurnInto(opt.id);
                        props.onClose();
                      }}
                    >
                      <span class="prose-block-menu-ico">{opt.icon}</span>
                      <span>{opt.label}</span>
                    </button>
                  )}
                </For>
              </Show>

              <Show when={section() === "color"}>
                <button
                  type="button"
                  class="prose-block-menu-back"
                  onClick={() => setSection("main")}
                >
                  ‹ Color
                </button>
                <div class="prose-block-color-body">
                  <div class="sel-sub-title">Text</div>
                  <div class="sel-color-row">
                    <button
                      type="button"
                      class="sel-color-swatch is-default"
                      title="Default text"
                      onClick={() => {
                        props.onApplyColor("c", "default");
                        props.onClose();
                      }}
                    >
                      A
                    </button>
                    <For each={NOTION_COLOR_NAMES}>
                      {(col) => (
                        <button
                          type="button"
                          class={`sel-color-swatch md-color-${col}`}
                          title={col}
                          onClick={() => {
                            props.onApplyColor("c", col);
                            props.onClose();
                          }}
                        >
                          A
                        </button>
                      )}
                    </For>
                  </div>
                  <div class="sel-sub-title" style="margin-top: 8px">Highlight</div>
                  <div class="sel-color-row">
                    <button
                      type="button"
                      class="sel-color-swatch is-default"
                      title="Default background"
                      onClick={() => {
                        props.onApplyColor("bg", "default");
                        props.onClose();
                      }}
                    >
                      ∅
                    </button>
                    <For each={NOTION_COLOR_NAMES}>
                      {(col) => (
                        <button
                          type="button"
                          class={`sel-color-swatch md-bg-${col}`}
                          title={col}
                          onClick={() => {
                            props.onApplyColor("bg", col);
                            props.onClose();
                          }}
                        >
                          A
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Portal>
        );
      }}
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
                {(src) => <img src={src()} alt={lb().alt || "Image"} decoding="async" />}
              </Show>
            </div>
          </div>
        </div>
        );
      }}
    </Show>
  );
}
