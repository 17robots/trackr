import "./styles/04-hover-preview.css";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { isInternalPropKey, type TrackrNode } from "./api";
import { isNodeBodyOmitted, resolveNodeBody } from "./app/nodeBodyStore";
import {
  sliceBlocksFromHeading,
  stripEmbedMarkersForPreview,
  type PreviewMarkdownBlock,
} from "./hoverPreviewLogic";
import { parseMarkdownBlocks, stripInlineColorMarkup, tokenizeInline } from "./markdownHelpers";
import { resolveExternalEmbed } from "./mediaEmbeds";
import { pageIcon } from "./pageView";
import { safeMediaUrl } from "./urlSafety";

export interface NodePreviewPaneProps {
  node: TrackrNode | null;
  allNodes: TrackrNode[];
  heading?: string | null;
  onHydrateNode?: (nodeId: number) => void;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenNodeInSplit?: (node: TrackrNode) => void;
}

export function NodePreviewPane(props: NodePreviewPaneProps) {
  const [showLoadingHint, setShowLoadingHint] = createSignal(false);
  createEffect(
    () => (props.node && isNodeBodyOmitted(props.node) ? props.node.id : null),
    (id) => {
      setShowLoadingHint(false);
      if (id === null) return;
      props.onHydrateNode?.(id);
      const t = window.setTimeout(() => setShowLoadingHint(true), 90);
      return () => window.clearTimeout(t);
    },
  );

  const byId = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of props.allNodes) m.set(n.id, n);
    return m;
  });

  const parentTrail = createMemo(() => {
    const n = props.node;
    if (!n || n.parent_id == null) return "";
    const map = byId();
    const parts: string[] = [];
    let cur = map.get(n.parent_id);
    const seen = new Set<number>([n.id]);
    while (cur && !seen.has(cur.id) && parts.length < 3) {
      seen.add(cur.id);
      parts.unshift(cur.title || "Untitled");
      cur = cur.parent_id != null ? map.get(cur.parent_id) : undefined;
    }
    return parts.join(" › ");
  });

  const visibleProps = createMemo(() => {
    const n = props.node;
    if (!n) return [] as Array<[string, string]>;
    const out: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(n.props)) {
      if (isInternalPropKey(k)) continue;
      if (v === null || v === undefined) continue;
      const s = typeof v === "boolean" ? (v ? "Yes" : "No") : String(v).trim();
      if (!s) continue;
      out.push([k, s.length > 42 ? `${s.slice(0, 39)}…` : s]);
      if (out.length >= 6) break;
    }
    return out;
  });

  const blocks = createMemo(() => {
    const n = props.node;
    if (!n || isNodeBodyOmitted(n)) return [] as PreviewMarkdownBlock[];
    const parsed = parseMarkdownBlocks(stripEmbedMarkersForPreview(resolveNodeBody(n)));
    return sliceBlocksFromHeading(parsed, props.heading ?? null);
  });

  const childPages = createMemo(() => {
    const n = props.node;
    if (!n || isNodeBodyOmitted(n) || blocks().length > 0) return { items: [] as TrackrNode[], total: 0 };
    const all = props.allNodes.filter((c) => c.parent_id === n.id);
    return { items: all.slice(0, 8), total: all.length };
  });

  return (
    <Show
      when={props.node}
      fallback={
        <div class="node-preview-pane is-empty">
          <div class="muted" style="font-size: 12px">Select a page to preview</div>
        </div>
      }
    >
      {(n) => (
        <div class="node-preview-pane">
          <div class="node-preview-head">
            <div class="node-preview-title-col">
              <div class="node-preview-title-row">
                <span class="node-preview-icon">{pageIcon(n())}</span>
                <span class="node-preview-title">{n().title || "Untitled"}</span>
              </div>
              <Show when={parentTrail() || props.heading}>
                <div class="node-preview-sub">
                  <Show when={parentTrail()}>
                    <span>{parentTrail()}</span>
                  </Show>
                  <Show when={parentTrail() && props.heading}>
                    <span> · </span>
                  </Show>
                  <Show when={props.heading}>
                    <span class="wikilink-hover-anchor">#{props.heading}</span>
                  </Show>
                </div>
              </Show>
            </div>
            <div class="node-preview-actions">
              <Show when={props.onOpenNodeInSplit}>
                <button
                  type="button"
                  class="wikilink-hover-act"
                  title="Open in split view (Shift+Enter)"
                  onClick={() => props.onOpenNodeInSplit?.(n())}
                >
                  ◫
                </button>
              </Show>
              <Show when={props.onOpenNodeNewTab}>
                <button
                  type="button"
                  class="wikilink-hover-act"
                  title="Open in new tab (Ctrl/⌘+Enter)"
                  onClick={() => props.onOpenNodeNewTab?.(n())}
                >
                  ↗
                </button>
              </Show>
            </div>
          </div>

          <Show when={visibleProps().length > 0}>
            <div class="wikilink-hover-props node-preview-props">
              <For each={visibleProps()}>
                {([k, v]) => (
                  <span class="wikilink-hover-prop">
                    <span class="muted">{k}:</span> {v}
                  </span>
                )}
              </For>
            </div>
          </Show>

          <div class="node-preview-body">
            <Show
              when={!isNodeBodyOmitted(n())}
              fallback={
                <Show when={showLoadingHint()}>
                  <div class="muted wikilink-hover-loading">Loading preview…</div>
                </Show>
              }
            >
              <Show
                when={blocks().length > 0}
                fallback={
                  <Show
                    when={childPages().total > 0}
                    fallback={<div class="muted" style="font-size: 12px">Empty page</div>}
                  >
                    <div class="wikilink-hover-children">
                      <div class="wikilink-hover-children-head">
                        {childPages().total} {childPages().total === 1 ? "subpage" : "subpages"}
                      </div>
                      <For each={childPages().items}>
                        {(child) => (
                          <button
                            type="button"
                            class="wikilink-hover-child-row"
                            onClick={() => props.onOpenNode?.(child)}
                          >
                            <span>{pageIcon(child)}</span>
                            <span class="wikilink-hover-child-title">{child.title || "Untitled"}</span>
                          </button>
                        )}
                      </For>
                      <Show when={childPages().total > childPages().items.length}>
                        <div class="muted" style="font-size: 11px; padding: 2px 4px">
                          +{childPages().total - childPages().items.length} more
                        </div>
                      </Show>
                    </div>
                  </Show>
                }
              >
                <For each={blocks()}>
                  {(blk) => {
                    if (blk.kind === "heading") {
                      return <div class={`wikilink-hover-h h${Math.min(3, blk.level)}`}>{stripInlineColorMarkup(blk.text)}</div>;
                    }
                    if (blk.kind === "hr") return <hr class="wikilink-hover-hr" />;
                    if (blk.kind === "code") return <pre class="wikilink-hover-code">{blk.code.slice(0, 260)}</pre>;
                    if (blk.kind === "toggle") {
                      return <div class="wikilink-hover-quote"><strong>▸ {stripInlineColorMarkup(blk.summary)}</strong></div>;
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
                      return <blockquote class="wikilink-hover-quote">{stripInlineColorMarkup(blk.text)}</blockquote>;
                    }
                    if (blk.kind === "task" || blk.kind === "bullet" || blk.kind === "ordered") {
                      const isDone = blk.kind === "task" && blk.checked;
                      return (
                        <div class={isDone ? "wikilink-hover-li is-done" : "wikilink-hover-li"}>
                          <span class="wikilink-hover-check">
                            {blk.kind === "task" ? (blk.checked ? "☑" : "☐") : blk.kind === "ordered" ? `${blk.num}.` : "•"}
                          </span>{" "}
                          <span>{stripInlineColorMarkup(blk.text)}</span>
                        </div>
                      );
                    }
                    if (blk.kind === "para") {
                      return (
                        <p class="wikilink-hover-p">
                          <For each={tokenizeInline(blk.text)}>
                            {(tok) =>
                              tok.kind === "wikilink" ? (
                                <span class="md-wikilink">{tok.label}</span>
                              ) : tok.kind === "bold" ? (
                                <strong>{tok.text}</strong>
                              ) : tok.kind === "italic" ? (
                                <em>{tok.text}</em>
                              ) : tok.kind === "code" ? (
                                <code class="md-code">{tok.text}</code>
                              ) : tok.kind === "image" ? (
                                (() => {
                                  const ext = resolveExternalEmbed(tok.src, tok.alt);
                                  if (ext) {
                                    return (
                                      <span class="wikilink-hover-embed-pill">
                                        {ext.kind === "iframe" ? "▶" : "🔖"} {ext.providerLabel}
                                      </span>
                                    );
                                  }
                                  const src = safeMediaUrl(tok.src);
                                  return src ? (
                                    <img class="wikilink-hover-img" src={src} alt={tok.alt || ""} loading="lazy" decoding="async" />
                                  ) : null;
                                })()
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
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}
