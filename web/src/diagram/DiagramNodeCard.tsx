// One diagram node: a group frame, a Markdown text card, a linked note card or
// a web link card, with its connection ports and resize handles. Cards draw
// their Markdown read-only, with wikilinks that open pages.

import { createMemo, createSignal, For, Show } from "solid-js";
import { isInternalPropKey, type TrackrNode } from "../api";
import {
  canvasFileDisplayTitle,
  cardsInsideGroup,
  extractMarkdownSubpath,
  extractSemanticCardSummary,
  isCanvasImagePath,
  resolveCanvasColor,
  type CanvasNode,
  type CanvasSide,
} from "../canvasDiagram";
import { tokenizeInline, type InlineToken } from "../markdownHelpers";
import { safeUrl } from "../urlSafety";
import type { DiagramPointerHandlers } from "./diagramInput";
import type { DiagramState, ResizeHandle } from "./diagramState";
import { IconCheckSquare, IconSquare } from "../Icons";

function InlineTokensView(props: {
  text: string;
  titleSet: Set<string>;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
}) {
  const tokens = createMemo(() => tokenizeInline(props.text));
  const renderTok = (t: InlineToken) => {
    switch (t.kind) {
      case "text":
        return <>{t.text}</>;
      case "comment":
        return null;
      case "bolditalic":
        return (
          <strong>
            <em>
              <InlineTokensView
                text={t.text}
                titleSet={props.titleSet}
                onOpenWikilink={props.onOpenWikilink}
              />
            </em>
          </strong>
        );
      case "bold":
        return (
          <strong>
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </strong>
        );
      case "italic":
        return (
          <em>
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </em>
        );
      case "strike":
        return (
          <del class="cd-md-strike">
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </del>
        );
      case "highlight":
        return (
          <mark class="cd-md-mark">
            <InlineTokensView
              text={t.text}
              titleSet={props.titleSet}
              onOpenWikilink={props.onOpenWikilink}
            />
          </mark>
        );
      case "code":
        return <code class="cd-md-code">{t.text}</code>;
      case "wikilink":
      case "transclusion": {
        const label = t.kind === "transclusion" ? t.alias : t.label;
        const resolved = props.titleSet.has(t.target.toLowerCase());
        return (
          <button
            type="button"
            class={resolved ? "cd-wikilink" : "cd-wikilink unresolved"}
            title={
              resolved
                ? `Open "${t.target}" (⌘-click for new tab)`
                : `Create & open "${t.target}" (⌘-click for new tab)`
            }
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              props.onOpenWikilink(t.target, e.metaKey || e.ctrlKey);
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.stopPropagation();
                e.preventDefault();
                props.onOpenWikilink(t.target, true);
              }
            }}
          >
            {label}
          </button>
        );
      }
      case "link": {
        const href = safeUrl(t.href, false);
        if (!href) return <span class="cd-ext-link-unsafe">{t.label}</span>;
        return (
          <a
            class="cd-ext-link"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {t.label}
          </a>
        );
      }
      case "autolink": {
        const href = safeUrl(t.href, false);
        if (!href) return <span class="cd-ext-link-unsafe">{t.href}</span>;
        return (
          <a
            class="cd-ext-link"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {t.href}
          </a>
        );
      }
      case "tag":
        return <span class="cd-md-tag">#{t.tag}</span>;
      case "math":
        return <code class="cd-md-code">{t.expr}</code>;
      default:
        return null;
    }
  };

  return <For each={tokens()}>{(t) => renderTok(t)}</For>;
}

function CardMarkdownBody(props: {
  text: string;
  titleSet: Set<string>;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
  onToggleTaskLine?: (lineIndex: number) => void;
}) {
  const lines = createMemo(() => (props.text || "").split(/\r?\n/));

  return (
    <div class="cd-card-md">
      <For each={lines()}>
        {(line, lineIdx) => {
          const trimmed = line.trim();
          if (!trimmed) return <div class="cd-md-spacer" />;
          const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
          if (hMatch) {
            const level = hMatch[1].length;
            return (
              <div class={`cd-md-h cd-md-h${level}`}>
                <InlineTokensView
                  text={hMatch[2]}
                  titleSet={props.titleSet}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </div>
            );
          }
          const taskMatch = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
          if (taskMatch) {
            const done = taskMatch[1].toLowerCase() === "x";
            return (
              <div class={done ? "cd-md-li done" : "cd-md-li"}>
                <button
                  type="button"
                  class={props.onToggleTaskLine ? "cd-md-check interactive" : "cd-md-check"}
                  title={props.onToggleTaskLine ? (done ? "Mark incomplete" : "Mark complete") : undefined}
                  onPointerDown={(e) => {
                    if (props.onToggleTaskLine) e.stopPropagation();
                  }}
                  onClick={(e) => {
                    if (!props.onToggleTaskLine) return;
                    e.stopPropagation();
                    e.preventDefault();
                    props.onToggleTaskLine(lineIdx());
                  }}
                >
                  {done ? <IconCheckSquare size={13} /> : <IconSquare size={13} />}
                </button>
                <span>
                  <InlineTokensView
                    text={taskMatch[2]}
                    titleSet={props.titleSet}
                    onOpenWikilink={props.onOpenWikilink}
                  />
                </span>
              </div>
            );
          }
          const bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
          if (bulletMatch) {
            return (
              <div class="cd-md-li">
                <span class="cd-md-bullet">•</span>
                <span>
                  <InlineTokensView
                    text={bulletMatch[1]}
                    titleSet={props.titleSet}
                    onOpenWikilink={props.onOpenWikilink}
                  />
                </span>
              </div>
            );
          }
          const quoteMatch = line.match(/^>\s?(.*)$/);
          if (quoteMatch) {
            return (
              <div class="cd-md-quote">
                <InlineTokensView
                  text={quoteMatch[1]}
                  titleSet={props.titleSet}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </div>
            );
          }
          return (
            <div class="cd-md-p">
              <InlineTokensView
                text={line}
                titleSet={props.titleSet}
                onOpenWikilink={props.onOpenWikilink}
              />
            </div>
          );
        }}
      </For>
    </div>
  );
}

export interface DiagramNodeCardProps {
  node: CanvasNode;
  state: DiagramState;
  pointer: DiagramPointerHandlers;
  blobBaseUrl?: string;
  onToggleGroupCollapse?: (groupId: string) => void;
  onToggleTaskLine?: (nodeId: string, lineIndex: number) => void;
  onSaveLinkedNodeBody?: (node: TrackrNode, nextBody: string) => void;
  onOpenNode?: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenInDrawer?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
}

function linkHostLabel(rawUrl?: string): string {
  const clean = (rawUrl ?? "").trim();
  if (!clean) return "Link";
  try {
    const u = new URL(clean);
    return u.hostname.replace(/^www\./i, "") || clean;
  } catch {
    return clean;
  }
}

function resolveCanvasImageSrc(filePath: string, blobBaseUrl?: string): string | null {
  const clean = (filePath || "").trim();
  if (!clean) return null;
  if (/^https?:\/\//i.test(clean) || /^data:image\//i.test(clean) || clean.startsWith("/")) {
    return clean;
  }
  if (blobBaseUrl) {
    const base = blobBaseUrl.replace(/\/+$/, "");
    return `${base}/${clean.replace(/^\/+/, "")}`;
  }
  return clean;
}

export function DiagramNodeCard(props: DiagramNodeCardProps) {
  const s = props.state;
  const node = props.node;
  const isSelected = () => s.selectedNodeIds().has(node.id);
  const isEditing = () => s.editingNodeId() === node.id;
  const isConnectHover = () => s.connectDrag()?.hoverNodeId === node.id;
  const isLabel = () => node.type === "text" && node.cardStyle === "label";
  const isSemantic = () => s.semanticZoom() && !isEditing() && !(node.type === "file" && isCanvasImagePath(node.file ?? ""));
  const isFocusConnected = () => Boolean(!isSelected() && s.connectedFocus()?.nodes.has(node.id));
  const dragOffset = () => s.dragPreview()?.offsets.get(node.id) ?? null;
  const resizeBox = () => {
    const rp = s.resizePreview();
    return rp && rp.nodeId === node.id ? rp : null;
  };
  const col = () => resolveCanvasColor(node.color);
  const linkedFileNode = createMemo(() => {
    if (node.type !== "file" || !node.file) return null;
    const name = canvasFileDisplayTitle(node.file).toLowerCase();
    return s.titleMap().get(name) ?? null;
  });
  const linkedMetaPills = createMemo(() => {
    const ln = linkedFileNode();
    if (!ln) return [];
    const out: Array<{ key: string; val: string }> = [];
    for (const [k, v] of Object.entries(ln.props ?? {})) {
      if (isInternalPropKey(k) || v === null || v === undefined || v === "") continue;
      out.push({ key: k, val: String(v).slice(0, 24) });
      if (out.length >= 3) break;
    }
    return out;
  });
  const groupCardCount = createMemo(() =>
    node.type === "group" ? cardsInsideGroup(node, s.doc().nodes).length : 0,
  );
  const [editingLinkedBody, setEditingLinkedBody] = createSignal(false);
  const [linkedBodyDraft, setLinkedBodyDraft] = createSignal("");
  const [wikiSuggest, setWikiSuggest] = createSignal<{ start: number; end: number; query: string; idx: number } | null>(null);
  let textareaRef: HTMLTextAreaElement | undefined;
  const stopEditing = () => {
    setWikiSuggest(null);
    s.setEditingNodeId(null);
  };

  const wikiCandidates = createMemo(() => {
    const st = wikiSuggest();
    if (!st) return [];
    const q = st.query.toLowerCase();
    return s
      .allNodes()
      .filter((n) => n.id !== s.currentNodeId() && (!q || n.title.toLowerCase().includes(q)))
      .slice(0, 6);
  });

  const handleCardWikilinkClick = (targetTitle: string, inNewTab?: boolean) => {
    if (!inNewTab && props.onOpenInDrawer) {
      const resolved = s.titleMap().get(targetTitle.trim().toLowerCase());
      if (resolved) {
        props.onOpenInDrawer(resolved);
        return;
      }
    }
    props.onOpenWikilink(targetTitle, inNewTab);
  };

  function updateWikiSuggestFromCaret(el: HTMLTextAreaElement) {
    const pos = el.selectionStart ?? 0;
    const before = el.value.slice(0, pos);
    const openIdx = before.lastIndexOf("[[");
    if (openIdx < 0) {
      setWikiSuggest(null);
      return;
    }
    const afterOpen = before.slice(openIdx + 2);
    if (afterOpen.includes("]]") || afterOpen.includes("\n")) {
      setWikiSuggest(null);
      return;
    }
    setWikiSuggest({ start: openIdx, end: pos, query: afterOpen, idx: 0 });
  }

  function insertWikiCandidate(title: string) {
    const st = wikiSuggest();
    if (!st || !textareaRef) return;
    const val = textareaRef.value;
    const next = `${val.slice(0, st.start)}[[${title}]]${val.slice(st.end)}`;
    s.patchNodeLive(node.id, { text: next });
    setWikiSuggest(null);
    const caret = st.start + title.length + 4;
    queueMicrotask(() => {
      if (textareaRef) {
        textareaRef.focus();
        textareaRef.setSelectionRange(caret, caret);
      }
    });
  }

  const semanticSummary = createMemo(() =>
    extractSemanticCardSummary(node, linkedFileNode()?.title),
  );

  return (
    <div
      class={[
        "cd-node",
        `cd-node-${node.type}`,
        isLabel() ? "cd-node-label" : "",
        isSemantic() ? "cd-node-semantic" : "",
        isFocusConnected() ? "cd-focus-connected" : "",
        isSelected() ? "selected" : "",
        isEditing() ? "editing" : "",
        isConnectHover() ? "connect-hover" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        left: `${resizeBox()?.x ?? node.x}px`,
        top: `${resizeBox()?.y ?? node.y}px`,
        width: `${resizeBox()?.width ?? node.width}px`,
        height: `${resizeBox()?.height ?? node.height}px`,
        transform: dragOffset()
          ? `translate3d(${dragOffset()!.dx}px, ${dragOffset()!.dy}px, 0)`
          : undefined,
        ...(col()
          ? {
              "--cd-card-bg":
                node.type === "group" && node.fillStyle === "outline"
                  ? "transparent"
                  : col()!.bg,
              "--cd-card-border": col()!.border,
              "--cd-card-accent": col()!.stroke,
            }
          : node.type === "group" && node.fillStyle === "outline"
            ? { background: "transparent" }
            : {}),
        ...(node.type === "group" && node.fillStyle === "solid"
          ? { background: "var(--surface-2, var(--bg-soft))" }
          : {}),
      }}
      onPointerDown={(e) => props.pointer.handleNodePointerDown(node, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        s.focusViewport();
        if (!s.selectedNodeIds().has(node.id)) {
          s.setSelectedNodeIds(new Set([node.id]));
          s.setSelectedEdgeId(null);
        }
        const w = s.screenToWorld(e.clientX, e.clientY);
        s.setContextMenu({
          clientX: e.clientX,
          clientY: e.clientY,
          worldX: w.x,
          worldY: w.y,
          target: { kind: "node", nodeId: node.id },
        });
      }}
      onDblClick={(e) => {
        e.stopPropagation();
        if (node.type === "file" && node.file) {
          if (isCanvasImagePath(node.file)) return;
          const target = linkedFileNode();
          if (target && !e.metaKey && !e.ctrlKey && props.onOpenInDrawer) {
            props.onOpenInDrawer(target);
          } else {
            props.onOpenWikilink(canvasFileDisplayTitle(node.file), e.metaKey || e.ctrlKey);
          }
        } else if (!s.isReadOnly()) {
          s.setEditingNodeId(node.id);
        }
      }}
    >
      {/* GROUP NODE */}
      <Show when={node.type === "group"}>
        <div
          class="cd-group-label"
          style={{ display: "flex", "align-items": "center", gap: "6px" }}
          onDblClick={(e) => {
            e.stopPropagation();
            s.setEditingNodeId(node.id);
          }}
        >
          <Show when={props.onToggleGroupCollapse}>
            <button
              type="button"
              class="cd-file-open-btn"
              style={{ padding: "0 4px", "font-size": "11px" }}
              title={node.collapsed ? "Expand group" : "Collapse group"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleGroupCollapse?.(node.id);
              }}
            >
              {node.collapsed ? "▸" : "▾"}
            </button>
          </Show>
          <Show
            when={isEditing()}
            fallback={<span>{node.label || "Group"}</span>}
          >
            <input
              class="cd-group-label-input"
              value={node.label ?? ""}
              ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
              onPointerDown={(e) => e.stopPropagation()}
              onInput={(e) => s.patchNodeLive(node.id, { label: e.currentTarget.value })}
              onBlur={stopEditing}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") {
                  e.preventDefault();
                  stopEditing();
                }
              }}
            />
          </Show>
          <Show when={groupCardCount() > 0}>
            <span
              class="muted"
              style={{
                "font-size": "10.5px",
                "font-weight": 500,
                padding: "1px 6px",
                "border-radius": "999px",
                border: "1px solid var(--border)",
                background: "var(--bg)",
              }}
            >
              {groupCardCount()} {groupCardCount() === 1 ? "card" : "cards"}
            </span>
          </Show>
        </div>
      </Show>

      {/* TEXT CARD */}
      <Show when={node.type === "text"}>
        <div class="cd-card-inner">
          <Show
            when={isEditing()}
            fallback={
              <Show
                when={!isSemantic()}
                fallback={
                  <div class="cd-semantic-body">
                    <div class={semanticSummary().struck ? "cd-semantic-title struck" : "cd-semantic-title"}>
                      {semanticSummary().title}
                    </div>
                    <Show when={semanticSummary().subtitle}>
                      <div class="cd-semantic-sub">{semanticSummary().subtitle}</div>
                    </Show>
                  </div>
                }
              >
                <Show
                  when={(node.text ?? "").trim().length > 0}
                  fallback={
                    <span class="cd-card-placeholder">
                      {isLabel() ? "Floating label…" : "Double-click to write…"}
                    </span>
                  }
                >
                  <CardMarkdownBody
                    text={node.text ?? ""}
                    titleSet={s.titleSet()}
                    onOpenWikilink={handleCardWikilinkClick}
                    onToggleTaskLine={
                      !s.isReadOnly() && props.onToggleTaskLine
                        ? (idx) => props.onToggleTaskLine!(node.id, idx)
                        : undefined
                    }
                  />
                </Show>
              </Show>
            }
          >
            <textarea
              class={isLabel() ? "cd-card-textarea cd-label-textarea" : "cd-card-textarea"}
              value={node.text ?? ""}
              placeholder={isLabel() ? "Section title or annotation…" : "Write markdown or [[wikilinks]]…"}
              ref={(el) => {
                textareaRef = el;
                queueMicrotask(() => { el.focus(); });
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onInput={(e) => {
                s.patchNodeLive(node.id, { text: e.currentTarget.value });
                updateWikiSuggestFromCaret(e.currentTarget);
              }}
              onBlur={() => {
                // Allow click on autocomplete suggestion before closing
                window.setTimeout(() => {
                  if (document.activeElement !== textareaRef) stopEditing();
                }, 110);
              }}
              onKeyDown={(e) => {
                const cands = wikiCandidates();
                const st = wikiSuggest();
                if (st && cands.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setWikiSuggest({ ...st, idx: (st.idx + 1) % cands.length });
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setWikiSuggest({ ...st, idx: (st.idx - 1 + cands.length) % cands.length });
                    return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    insertWikiCandidate(cands[st.idx % cands.length].title);
                    return;
                  }
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  stopEditing();
                  s.focusViewport();
                }
              }}
            />
            <Show when={wikiSuggest() && wikiCandidates().length > 0}>
              <div class="cd-wiki-suggest" onPointerDown={(e) => e.preventDefault()}>
                <For each={wikiCandidates()}>
                  {(cand, idx) => (
                    <button
                      type="button"
                      class={
                        (wikiSuggest()?.idx ?? 0) % wikiCandidates().length === idx()
                          ? "cd-wiki-suggest-item active"
                          : "cd-wiki-suggest-item"
                      }
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        insertWikiCandidate(cand.title);
                      }}
                    >
                      <span class="cd-file-icon">{String(cand.props?.icon ?? "¶")}</span>
                      <span>{cand.title}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </Show>

      {/* FILE / IMAGE / LINKED NOTE CARD */}
      <Show when={node.type === "file"}>
        <Show
          when={isCanvasImagePath(node.file ?? "")}
          fallback={
            <div class="cd-file-card">
              <div class="cd-file-card-head">
                <span class="cd-file-icon">
                  {String(linkedFileNode()?.props?.icon ?? "¶")}
                </span>
                <span class="cd-file-title">
                  {canvasFileDisplayTitle(node.file ?? "")}
                </span>
                <Show when={node.subpath}>
                  <span class="cd-file-subpath" title={`Section ${node.subpath}`}>
                    {node.subpath}
                  </span>
                </Show>
                <Show when={!s.isReadOnly() && linkedFileNode() && props.onSaveLinkedNodeBody}>
                  <button
                    type="button"
                    class="cd-file-open-btn"
                    title={editingLinkedBody() ? "Save & finish editing" : "Quick-edit note right on canvas"}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const ln = linkedFileNode();
                      if (!ln) return;
                      if (editingLinkedBody()) {
                        props.onSaveLinkedNodeBody?.(ln, linkedBodyDraft());
                        setEditingLinkedBody(false);
                      } else {
                        setLinkedBodyDraft(ln.body_md ?? "");
                        setEditingLinkedBody(true);
                      }
                    }}
                  >
                    {editingLinkedBody() ? "✓" : "✎"}
                  </button>
                </Show>
                <button
                  type="button"
                  class="cd-file-open-btn"
                  title="Open note (⌘-click for new tab)"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const target = linkedFileNode();
                    if (target && props.onOpenNode) {
                      props.onOpenNode(target, e.metaKey || e.ctrlKey);
                    } else {
                      props.onOpenWikilink(
                        canvasFileDisplayTitle(node.file ?? ""),
                        e.metaKey || e.ctrlKey,
                      );
                    }
                  }}
                >
                  ↗
                </button>
              </div>
              <Show when={linkedMetaPills().length > 0 && !editingLinkedBody()}>
                <div style={{ display: "flex", "flex-wrap": "wrap", gap: "4px", padding: "4px 10px 0" }}>
                  <For each={linkedMetaPills()}>
                    {(m) => (
                      <span
                        style={{
                          "font-size": "10px",
                          padding: "1px 6px",
                          "border-radius": "999px",
                          border: "1px solid var(--border)",
                          background: "var(--surface-2, var(--bg-soft))",
                          color: "var(--text-muted)",
                        }}
                      >
                        {m.key}: {m.val}
                      </span>
                    )}
                  </For>
                </div>
              </Show>
              <div class="cd-file-card-body">
                <Show
                  when={!editingLinkedBody()}
                  fallback={
                    <textarea
                      class="cd-card-textarea"
                      value={linkedBodyDraft()}
                      ref={(el) => queueMicrotask(() => el.focus())}
                      onPointerDown={(e) => e.stopPropagation()}
                      onInput={(e) => setLinkedBodyDraft(e.currentTarget.value)}
                      onBlur={() => {
                        const ln = linkedFileNode();
                        if (ln && linkedBodyDraft() !== (ln.body_md ?? "")) {
                          props.onSaveLinkedNodeBody?.(ln, linkedBodyDraft());
                        }
                        setEditingLinkedBody(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setEditingLinkedBody(false);
                        }
                      }}
                    />
                  }
                >
                  <Show
                    when={!isSemantic()}
                    fallback={
                      <div class="cd-semantic-body">
                        <div class="cd-semantic-title">{semanticSummary().title}</div>
                        <Show when={semanticSummary().subtitle}>
                          <div class="cd-semantic-sub">{semanticSummary().subtitle}</div>
                        </Show>
                      </div>
                    }
                  >
                    <Show
                      when={linkedFileNode()?.body_md?.trim()}
                      fallback={
                        <span class="cd-card-placeholder">
                          {linkedFileNode() ? "Empty note" : "Click ↗ to create this note"}
                        </span>
                      }
                    >
                      <CardMarkdownBody
                        text={extractMarkdownSubpath(linkedFileNode()?.body_md ?? "", node.subpath)}
                        titleSet={s.titleSet()}
                        onOpenWikilink={handleCardWikilinkClick}
                      />
                    </Show>
                  </Show>
                </Show>
              </div>
            </div>
          }
        >
          <div class="cd-image-card">
            <img
              class="cd-image-card-img"
              src={resolveCanvasImageSrc(node.file ?? "", props.blobBaseUrl) ?? ""}
              alt={canvasFileDisplayTitle(node.file ?? "")}
              draggable={false}
            />
            <div class="cd-image-card-caption">{canvasFileDisplayTitle(node.file ?? "")}</div>
          </div>
        </Show>
      </Show>

      {/* LINK CARD */}
      <Show when={node.type === "link"}>
        <div class="cd-link-card">
          <div class="cd-file-card-head">
            <span class="cd-file-icon">↗</span>
            <span class="cd-file-title">{linkHostLabel(node.url)}</span>
          </div>
          <Show
            when={isEditing()}
            fallback={
              <Show
                when={safeUrl(node.url ?? "", false)}
                fallback={<span class="cd-ext-link-unsafe">{node.url || "Link"}</span>}
              >
                {(href) => (
                  <a
                    class="cd-ext-link"
                    href={href()}
                    target="_blank"
                    rel="noopener noreferrer"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {node.url}
                  </a>
                )}
              </Show>
            }
          >
            <input
              class="cd-link-input"
              value={node.url ?? ""}
              ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
              onPointerDown={(e) => e.stopPropagation()}
              onInput={(e) => s.patchNodeLive(node.id, { url: e.currentTarget.value })}
              onBlur={stopEditing}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") {
                  e.preventDefault();
                  stopEditing();
                }
              }}
            />
          </Show>
        </div>
      </Show>

      {/* 4 Connection Port Handles (top, right, bottom, left) */}
      <Show when={!isEditing() && !s.isReadOnly()}>
        <For each={["top", "right", "bottom", "left"] as CanvasSide[]}>
          {(side) => (
            <button
              type="button"
              class={
                isConnectHover() && s.connectDrag()?.hoverSide === side
                  ? `cd-port cd-port-${side} hot`
                  : `cd-port cd-port-${side}`
              }
              title="Drag to connect"
              onPointerDown={(e) => props.pointer.handleConnectPointerDown(node, side, e)}
            />
          )}
        </For>
      </Show>

      {/* Resize Handles when selected */}
      <Show when={isSelected() && !isEditing() && !s.isReadOnly()}>
        <For each={["nw", "n", "ne", "e", "se", "s", "sw", "w"] as ResizeHandle[]}>
          {(dir) => (
            <div
              class={`cd-resize cd-resize-${dir}`}
              onPointerDown={(e) => props.pointer.handleResizePointerDown(node, dir, e)}
            />
          )}
        </For>
      </Show>
    </div>
  );
}
