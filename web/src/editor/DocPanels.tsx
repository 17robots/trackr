import { createMemo, createSignal, For, Show } from "solid-js";
import type { BacklinkEntry, TrackrNode } from "../api";
import type { extractDocumentHeadings } from "../markdownHelpers";
import {
  computeMarkdownStats,
  extractOutgoingLinks,
  findUnlinkedMentions,
  linkUnlinkedMentionInBody,
} from "../vaultGraph";

/** Collapsible table of contents; shown when the document has 2+ headings. */
export function DocOutline(props: {
  compact?: boolean;
  headings: ReturnType<typeof extractDocumentHeadings>;
  onJump: (text: string, lineIdx: number) => void;
}) {
  const [outlineOpen, setOutlineOpen] = createSignal(false);
  return (
    <Show when={!props.compact && props.headings.length >= 2}>
      <div class="md-outline-bar">
        <button
          type="button"
          class={outlineOpen() ? "md-outline-toggle active" : "md-outline-toggle"}
          onClick={() => setOutlineOpen(!outlineOpen())}
        >
          <span>{outlineOpen() ? "▾" : "▸"}</span>
          <span>Outline</span>
          <span class="muted">({props.headings.length})</span>
        </button>
        <Show when={outlineOpen()}>
          <div class="md-outline-list">
            <For each={props.headings}>
              {(h) => (
                <button
                  type="button"
                  class={`md-outline-item md-outline-h${h.level}`}
                  onClick={() => props.onJump(h.text, h.lineIdx)}
                >
                  {h.text}
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Backlinks footer, shown in expanded docs when other pages link here. */
export function BacklinksPanel(props: {
  expanded?: boolean;
  backlinks?: BacklinkEntry[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
}) {
  const [backlinksOpen, setBacklinksOpen] = createSignal(true);
  return (
    <Show when={props.expanded && (props.backlinks?.length ?? 0) > 0}>
      <div class="backlinks-panel">
        <button
          type="button"
          class="backlinks-toggle"
          onClick={() => setBacklinksOpen(!backlinksOpen())}
        >
          <span>{backlinksOpen() ? "▾" : "▸"}</span>
          <span>Backlinks ({props.backlinks!.length})</span>
        </button>
        <Show when={backlinksOpen()}>
          <div class="backlinks-list">
            <For each={props.backlinks!}>
              {(bl) => (
                <button
                  type="button"
                  class="backlink-chip"
                  data-target={bl.node.title}
                  title="Click to open · Ctrl/⌘-click for new tab"
                  onClick={(e) => {
                    if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(bl.node);
                    } else {
                      props.onOpenNode?.(bl.node);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(bl.node);
                    }
                  }}
                >
                  <span class="base-view-icon">{bl.via === "relation" ? "⇄" : "↵"}</span>
                  <span>{bl.node.title}</span>
                  <span class="muted" style="font-size: 11px">
                    {bl.detail}
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Unlinked mentions footer; the search only runs while it is open. */
export function UnlinkedMentionsPanel(props: {
  expanded?: boolean;
  currentNode?: TrackrNode;
  allNodes?: TrackrNode[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onLinkUnlinkedMention?: (sourceNode: TrackrNode, nextBody: string) => void;
}) {
  const [unlinkedOpen, setUnlinkedOpen] = createSignal(false);
  const unlinkedMentions = createMemo(() => {
    if (!unlinkedOpen() || !props.expanded || !props.currentNode || !props.allNodes) return [];
    return findUnlinkedMentions(props.currentNode, props.allNodes, 20);
  });
  return (
    <Show
      when={
        props.expanded &&
        Boolean(props.currentNode && props.currentNode.title.trim().length >= 3) &&
        (props.allNodes?.length ?? 0) > 1
      }
    >
      <div class="backlinks-panel unlinked-panel">
        <div class="row" style="align-items: center; justify-content: space-between; gap: 8px">
          <button
            type="button"
            class="backlinks-toggle"
            onClick={() => setUnlinkedOpen(!unlinkedOpen())}
          >
            <span>{unlinkedOpen() ? "▾" : "▸"}</span>
            <span>
              Unlinked Mentions{unlinkedOpen() ? ` (${unlinkedMentions().length})` : ""}
            </span>
          </button>
          <Show
            when={
              unlinkedOpen() &&
              unlinkedMentions().length > 1 &&
              props.onLinkUnlinkedMention &&
              props.currentNode
            }
          >
            <button
              type="button"
              class="ghost-pill"
              title={`Link all ${unlinkedMentions().length} mentions to [[${props.currentNode!.title}]]`}
              onClick={() => {
                const targetTitle = props.currentNode!.title;
                const bySource = new Map<number, { node: TrackrNode; body: string }>();
                for (const um of unlinkedMentions()) {
                  const prev = bySource.get(um.node.id) ?? { node: um.node, body: um.node.body_md };
                  const nextBody = linkUnlinkedMentionInBody(prev.body, um, targetTitle);
                  bySource.set(um.node.id, { node: um.node, body: nextBody });
                }
                for (const entry of bySource.values()) {
                  if (entry.body !== entry.node.body_md) {
                    props.onLinkUnlinkedMention!(entry.node, entry.body);
                  }
                }
              }}
            >
              Link all ({unlinkedMentions().length})
            </button>
          </Show>
        </div>
        <Show when={unlinkedOpen()}>
          <Show
            when={unlinkedMentions().length > 0}
            fallback={
              <div class="muted" style="font-size: 12px; padding: 6px 2px">
                No unlinked mentions found.
              </div>
            }
          >
          <div class="unlinked-list">
            <For each={unlinkedMentions()}>
              {(um) => (
                <div class="unlinked-row">
                  <div class="unlinked-row-main">
                    <button
                      type="button"
                      class="unlinked-title-btn"
                      onClick={(e) => {
                        if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                          props.onOpenNodeNewTab(um.node);
                        } else {
                          props.onOpenNode?.(um.node);
                        }
                      }}
                    >
                      {um.node.title}
                    </button>
                    <span class="unlinked-snippet">{um.snippet}</span>
                  </div>
                  <Show when={props.onLinkUnlinkedMention && props.currentNode}>
                    <button
                      type="button"
                      class="ghost-tool"
                      title={`Wrap "${um.matchText}" in [[${props.currentNode!.title}]]`}
                      onClick={() => {
                        const nextBody = linkUnlinkedMentionInBody(
                          um.node.body_md,
                          um,
                          props.currentNode!.title,
                        );
                        if (nextBody !== um.node.body_md) {
                          props.onLinkUnlinkedMention!(um.node, nextBody);
                        }
                      }}
                    >
                      Link
                    </button>
                  </Show>
                </div>
              )}
            </For>
          </div>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

/** Outgoing links footer: resolved vault links & unresolved phantom [[targets]]. */
export function OutgoingLinksPanel(props: {
  expanded?: boolean;
  currentNode?: TrackrNode;
  allNodes?: TrackrNode[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string, newTab?: boolean) => void;
}) {
  const [open, setOpen] = createSignal(false);
  const outgoing = createMemo(() => {
    if (!props.expanded || !props.currentNode || !props.allNodes) {
      return { resolved: [], unresolved: [] };
    }
    return extractOutgoingLinks(props.currentNode, props.allNodes);
  });
  const totalCount = () => outgoing().resolved.length + outgoing().unresolved.length;

  return (
    <Show when={props.expanded && totalCount() > 0}>
      <div class="backlinks-panel outgoing-panel">
        <button
          type="button"
          class="backlinks-toggle"
          onClick={() => setOpen(!open())}
        >
          <span>{open() ? "▾" : "▸"}</span>
          <span>Outgoing Links ({totalCount()})</span>
          <Show when={outgoing().unresolved.length > 0}>
            <span class="muted" style="text-transform: none; letter-spacing: 0">
              · {outgoing().unresolved.length} unresolved
            </span>
          </Show>
        </button>
        <Show when={open()}>
          <div class="backlinks-list">
            <For each={outgoing().resolved}>
              {(item) => (
                <button
                  type="button"
                  class="backlink-chip"
                  data-target={item.node.title}
                  title="Click to open · Ctrl/⌘-click for new tab"
                  onClick={(e) => {
                    if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(item.node);
                    } else {
                      props.onOpenNode?.(item.node);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(item.node);
                    }
                  }}
                >
                  <span class="base-view-icon">↗</span>
                  <span>{item.node.title}</span>
                </button>
              )}
            </For>
            <For each={outgoing().unresolved}>
              {(target) => (
                <button
                  type="button"
                  class="backlink-chip backlink-chip-unresolved"
                  title={`Create & open "${target}"`}
                  onClick={(e) => {
                    props.onOpenWikilink?.(target, e.ctrlKey || e.metaKey);
                  }}
                >
                  <span class="base-view-icon">+</span>
                  <span>{target}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Quiet word, character, and reading-time readout at the bottom of expanded text notes. */
export function DocStatsBar(props: {
  visible?: boolean;
  text: string;
  selectionText?: string;
}) {
  const stats = createMemo(() => (props.visible ? computeMarkdownStats(props.text) : { words: 0, chars: 0, readingMinutes: 0 }));
  const selStats = createMemo(() => {
    if (!props.visible || !props.selectionText) return null;
    const s = computeMarkdownStats(props.selectionText);
    return s.words > 0 || s.chars > 0 ? s : null;
  });

  return (
    <Show when={props.visible && (stats().words > 0 || stats().chars > 0)}>
      <div class="doc-stats-bar" aria-label="Document statistics">
        <Show
          when={selStats()}
          fallback={
            <>
              <span>
                {stats().words.toLocaleString()} {stats().words === 1 ? "word" : "words"}
              </span>
              <span class="doc-stats-sep">·</span>
              <span>
                {stats().chars.toLocaleString()} {stats().chars === 1 ? "char" : "chars"}
              </span>
              <Show when={stats().readingMinutes > 0}>
                <span class="doc-stats-sep">·</span>
                <span>{stats().readingMinutes} min read</span>
              </Show>
            </>
          }
        >
          {(sel) => (
            <>
              <span>
                {sel().words.toLocaleString()} / {stats().words.toLocaleString()} words selected
              </span>
              <span class="doc-stats-sep">·</span>
              <span>{sel().chars.toLocaleString()} chars</span>
            </>
          )}
        </Show>
      </div>
    </Show>
  );
}
