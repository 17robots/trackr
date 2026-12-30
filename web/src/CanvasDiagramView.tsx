import "./styles/06-canvas.css";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import { isInternalPropKey, type AiCompleteInput, type AiResponse, type Attachment, type TrackrNode } from "./api";
import { isNodeBodyOmitted, resolveNodeBody } from "./app/nodeBodyStore";
import { getAiBridge } from "./aiBridge";
import { canvasFileDisplayTitle, cardsInsideGroup, computeCanvasBounds, isCanvasImagePath } from "./canvasDiagram";
import {
  DiagramContextMenu,
  DiagramControls,
  DiagramDock,
  DiagramMinimap,
  DiagramSearchBar,
  DiagramSelectionBar,
} from "./diagram/DiagramChrome";
import { DiagramEdgeLabels, DiagramEdgesSvg } from "./diagram/DiagramEdges";
import { DiagramNodeCard } from "./diagram/DiagramNodeCard";
import { createDiagramActions } from "./diagram/diagramActions";
import { createDiagramKeyHandler, createDiagramPointerHandlers } from "./diagram/diagramInput";
import { createDiagramState, GRID_STEP, isTextInput } from "./diagram/diagramState";

export interface CanvasDiagramViewProps {
  nodeId: number;
  title: string;
  bodyMd: string;
  allNodes: TrackrNode[];
  readOnly?: boolean;
  blobBaseUrl?: string;
  onUploadFile?: (file: File) => Promise<Attachment | null>;
  onCreateVaultPage?: (title: string, bodyMd: string) => Promise<TrackrNode | null>;
  onAiComplete?: (input: AiCompleteInput) => Promise<AiResponse | null>;
  onToast?: (msg: string) => void;
  /** Compact scroll-safe embedded mode inside a normal Markdown page. */
  inline?: boolean;
  onSaveBody: (nextBodyMd: string, targetNodeId: number) => void;
  /** The page's whole text holding this diagram's JSON (default: the JSON is the text). */
  bodyFor?: (json: string, targetNodeId?: number) => string;
  /** Escape with nothing selected: the page takes the keys back. */
  onExit?: () => void;
  onOpenNode?: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onSaveLinkedNodeBody?: (node: TrackrNode, nextBody: string) => void;
  onHydrateNode?: (nodeId: number) => Promise<TrackrNode | null> | void;
}

export function CanvasDiagramView(props: CanvasDiagramViewProps) {
  const state = createDiagramState({
    nodeId: () => props.nodeId,
    bodyMd: () => props.bodyMd,
    allNodes: () => props.allNodes,
    onSaveBody: (next, targetNodeId) => props.onSaveBody(next, targetNodeId),
    title: () => props.title,
    bodyFor: (json, targetNodeId) => (props.bodyFor ? props.bodyFor(json, targetNodeId) : json),
    readOnly: () => Boolean(props.readOnly),
    inline: () => Boolean(props.inline),
  });
  const actions = createDiagramActions(state);
  const pointer = createDiagramPointerHandlers(state, actions);
  const handleKeyDown = createDiagramKeyHandler(state, actions, () => ({
    onExit: props.onExit,
    onOpenWikilink: props.onOpenWikilink,
    onBeforeCloseDrawer: flushDrawerSave,
  }));
  const { doc, tx, ty, zoom, spaceDown, setSpaceDown, marquee } = state;

  // Sync when switching canvas pages or receiving external updates
  createEffect(
    () => [props.nodeId, props.bodyMd] as const,
    ([nid, raw]) => state.syncFromProps(nid, raw),
  );

  onSettled(() => {
    requestAnimationFrame(() => state.zoomToFit());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTextInput(e.target)) {
        setSpaceDown(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  onCleanup(() => {
    state.flushSaveNow();
  });

  const gridSizePx = () => Math.max(8, GRID_STEP * zoom());
  const hiddenByCollapsedGroup = createMemo(() => {
    const hidden = new Set<string>();
    const all = doc().nodes;
    for (const n of all) {
      if (n.type === "group" && n.collapsed) {
        for (const cid of cardsInsideGroup(n, all)) hidden.add(cid);
      }
    }
    return hidden;
  });
  const visibleOrderedNodes = createMemo(() => {
    const hidden = hiddenByCollapsedGroup();
    if (hidden.size === 0) return state.orderedNodes();
    return state.orderedNodes().filter((n) => !hidden.has(n.id));
  });

  const [drawerDraft, setDrawerDraft] = createSignal<string | null>(null);
  createEffect(
    () => {
      const dn = state.drawerNode();
      return dn ? ([dn.id, isNodeBodyOmitted(dn), resolveNodeBody(dn)] as const) : null;
    },
    (info) => {
      if (!info) {
        setDrawerDraft(null);
        return;
      }
      const [id, omitted, bodyMd] = info;
      if (omitted) {
        setDrawerDraft(null);
        void props.onHydrateNode?.(id);
        return;
      }
      setDrawerDraft(bodyMd ?? "");
    },
  );

  const drawerProps = createMemo(() => {
    const dn = state.drawerNode();
    if (!dn) return [];
    const out: Array<{ key: string; val: string }> = [];
    for (const [k, v] of Object.entries(dn.props ?? {})) {
      if (isInternalPropKey(k) || v === null || v === undefined || v === "") continue;
      out.push({ key: k, val: String(v).slice(0, 36) });
      if (out.length >= 6) break;
    }
    return out;
  });

  function flushDrawerSave() {
    const dn = state.drawerNode();
    const draft = drawerDraft();
    if (
      dn &&
      !isNodeBodyOmitted(dn) &&
      draft !== null &&
      draft !== resolveNodeBody(dn) &&
      props.onSaveLinkedNodeBody
    ) {
      props.onSaveLinkedNodeBody(dn, draft);
    }
  }

  function closeNoteDrawer() {
    flushDrawerSave();
    state.setDrawerNodeId(null);
    state.focusViewport();
  }

  async function handleSynthesizeSelection() {
    const completeFn = props.onAiComplete ?? getAiBridge()?.complete;
    if (!completeFn || !props.onCreateVaultPage || state.aiBusy()) return;
    const sel = state.selectedNodeIds();
    const picked = doc().nodes.filter((n) => sel.has(n.id) && n.type !== "group");
    if (picked.length === 0) return;
    const hydratedBodies = new Map<number, string>();
    if (props.onHydrateNode) {
      const toHydrate: TrackrNode[] = [];
      for (const n of picked) {
        if (n.type === "file" && n.file && !isCanvasImagePath(n.file)) {
          const t = canvasFileDisplayTitle(n.file);
          const vn = state.titleMap().get(t.toLowerCase());
          if (vn && isNodeBodyOmitted(vn)) toHydrate.push(vn);
        }
      }
      if (toHydrate.length > 0) {
        const results = await Promise.all(
          toHydrate.map((vn) => Promise.resolve(props.onHydrateNode!(vn.id))),
        );
        for (const full of results) {
          if (full && typeof full.body_md === "string") {
            hydratedBodies.set(full.id, full.body_md);
          }
        }
      }
    }
    const snippets: string[] = [];
    for (const n of picked) {
      if (n.type === "text" && n.text?.trim()) {
        snippets.push(`- Card:\n${n.text.trim()}`);
      } else if (n.type === "file" && n.file && !isCanvasImagePath(n.file)) {
        const t = canvasFileDisplayTitle(n.file);
        const vn = state.titleMap().get(t.toLowerCase());
        const body = vn ? (hydratedBodies.get(vn.id) ?? vn.body_md ?? "") : "";
        snippets.push(`- Page [[${t}]]:\n${body.slice(0, 800)}`);
      } else if (n.type === "link" && n.url) {
        snippets.push(`- Link: ${n.url}`);
      }
    }
    if (snippets.length === 0) {
      props.onToast?.("Select cards with text or notes to synthesize");
      return;
    }
    state.setAiBusy(true);
    try {
      const res = await completeFn({
        prompt: `Synthesize these spatial canvas cards from "${props.title}" into a concise, well-structured Markdown brief with a short title on line 1 (prefixed with # ), key takeaways, and open questions:\n\n${snippets.join("\n\n")}`,
        system: "You are a concise knowledge-base synthesizer. Output clean Markdown only.",
      });
      const text = res?.text?.trim();
      if (!text) {
        props.onToast?.("No AI provider responded — configure an AI provider in Settings → Integrations");
        return;
      }
      const lines = text.split(/\r?\n/);
      const firstIdx = lines.findIndex((l) => l.trim().length > 0);
      const rawTitle = firstIdx >= 0 ? lines[firstIdx].replace(/^#+\s*/, "").trim().slice(0, 72) : "";
      const pageTitle = rawTitle || `${props.title} Brief`;
      const bodyMd = firstIdx >= 0 ? lines.slice(firstIdx + 1).join("\n").trim() : text;
      const created = await props.onCreateVaultPage(pageTitle, bodyMd || text);
      if (!created) return;
      const bounds = computeCanvasBounds(picked);
      const dropX = bounds ? bounds.maxX + 200 : undefined;
      const dropY = bounds ? bounds.cy : undefined;
      actions.addFileCard(created, dropX, dropY);
      state.setDrawerNodeId(created.id);
      props.onToast?.(`Synthesized "${created.title}"`);
    } catch (err) {
      props.onToast?.(err instanceof Error ? err.message : "AI synthesis failed");
    } finally {
      state.setAiBusy(false);
    }
  }

  function handleDrop(e: DragEvent) {
    if (state.isReadOnly()) return;
    const dt = e.dataTransfer;
    if (!dt) return;
    const w = state.screenToWorld(e.clientX, e.clientY);

    // 1. Image file drop
    const files = dt.files;
    if (files && files.length > 0 && props.onUploadFile) {
      const imgFile = Array.from(files).find((f) => f.type.startsWith("image/"));
      if (imgFile) {
        e.preventDefault();
        e.stopPropagation();
        void props.onUploadFile(imgFile).then((att) => {
          if (!att) return;
          const path = att.url || att.filename;
          if (path) actions.addImageCard(path, w.x, w.y);
        });
        return;
      }
    }

    // 2. Database/Collection multi-row drop (application/x-trackr-nodes)
    const nodesJson = dt.getData("application/x-trackr-nodes");
    if (nodesJson) {
      try {
        const ids = JSON.parse(nodesJson) as unknown;
        if (Array.isArray(ids) && ids.length > 0) {
          const idSet = new Set(ids.map((v) => Number(v)).filter((n) => Number.isFinite(n)));
          const matched = props.allNodes.filter((n) => idSet.has(n.id) && n.id !== props.nodeId);
          if (matched.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            actions.addMultipleFileCards(matched, w.x, w.y);
            props.onToast?.(`Added ${matched.length} ${matched.length === 1 ? "page" : "pages"} to canvas`);
            return;
          }
        }
      } catch {
        // Ignore malformed payload
      }
    }

    // 3. Single Sidebar / Calendar page drop (text/plain numeric node ID)
    const plain = (dt.getData("text/plain") || "").trim();
    if (/^\d+$/.test(plain)) {
      const id = Number(plain);
      const target = props.allNodes.find((n) => n.id === id && n.id !== props.nodeId);
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        actions.addFileCard(target, w.x, w.y);
        return;
      }
    }

    // 4. Browser URL drop
    const uri = (dt.getData("text/uri-list") || "").split(/\r?\n/).find((l) => l && !l.startsWith("#"))?.trim() || "";
    const urlCandidate = /^https?:\/\/\S+$/i.test(uri) ? uri : /^https?:\/\/\S+$/i.test(plain) ? plain : "";
    if (urlCandidate) {
      e.preventDefault();
      e.stopPropagation();
      actions.addLinkCard(urlCandidate, w.x, w.y);
    }
  }

  return (
    <div
      ref={state.attachViewport}
      class={[
        "cd-viewport",
        spaceDown() ? "panning" : "",
        props.inline ? "cd-viewport-inline" : "",
        state.semanticZoom() ? "cd-semantic-active" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      tabindex={0}
      style={{
        "background-size": `${gridSizePx()}px ${gridSizePx()}px`,
        "background-position": `${tx()}px ${ty()}px`,
      }}
      onWheel={pointer.handleViewportWheel}
      onPointerDown={pointer.handleViewportPointerDown}
      onMouseLeave={() => {
        if (props.inline) state.setInlineInteractive(false);
      }}
      onContextMenu={pointer.handleViewportContextMenu}
      onDragOver={(e) => {
        if (!state.isReadOnly()) e.preventDefault();
      }}
      onDrop={handleDrop}
      onTouchStart={pointer.handleViewportTouchStart}
      onTouchMove={pointer.handleViewportTouchMove}
      onTouchEnd={pointer.handleViewportTouchEnd}
      onTouchCancel={pointer.handleViewportTouchEnd}
      onDblClick={pointer.handleViewportDblClick}
      onKeyDown={handleKeyDown}
    >
      {/* Transformed Infinite World */}
      <div
        class="cd-world"
        style={{
          transform:
            zoom() === 1
              ? `translate(${Math.round(tx())}px, ${Math.round(ty())}px)`
              : `translate(${tx()}px, ${ty()}px) scale(${zoom()})`,
        }}
      >
        <DiagramEdgesSvg state={state} />

        {/* Edge Labels (HTML pills positioned at Bezier midpoints) */}
        <DiagramEdgeLabels state={state} actions={actions} />

        {/* Canvas Nodes (Groups first, then Cards; hides cards inside collapsed groups) */}
        <For each={visibleOrderedNodes()}>
          {(node) => (
            <DiagramNodeCard
              node={node}
              state={state}
              pointer={pointer}
              blobBaseUrl={props.blobBaseUrl}
              onToggleGroupCollapse={actions.toggleGroupCollapsed}
              onToggleTaskLine={actions.toggleTaskInCard}
              onSaveLinkedNodeBody={props.onSaveLinkedNodeBody}
              onOpenNode={props.onOpenNode}
              onOpenInDrawer={(target) => {
                flushDrawerSave();
                state.setDrawerNodeId(target.id);
              }}
              onOpenWikilink={props.onOpenWikilink}
            />
          )}
        </For>

        {/* Shift+Drag Marquee Box */}
        <Show when={marquee()}>
          {(m) => (
            <div
              class="cd-marquee"
              style={{
                left: `${Math.min(m().startX, m().curX)}px`,
                top: `${Math.min(m().startY, m().curY)}px`,
                width: `${Math.abs(m().curX - m().startX)}px`,
                height: `${Math.abs(m().curY - m().startY)}px`,
              }}
            />
          )}
        </Show>
      </div>

      {/* Floating Selection Context Toolbar (Screen Space) */}
      <DiagramSelectionBar
        state={state}
        actions={actions}
        onCreateVaultPage={props.onCreateVaultPage}
        onSynthesizeSelection={
          (props.onAiComplete || getAiBridge()?.complete) && props.onCreateVaultPage
            ? () => void handleSynthesizeSelection()
            : undefined
        }
        onToast={props.onToast}
      />

      {/* In-Canvas Search Bar (⌘F) */}
      <DiagramSearchBar state={state} />

      {/* Interactive Corner Minimap (hidden in compact inline mode) */}
      <Show when={!props.inline}>
        <DiagramMinimap state={state} />
      </Show>

      {/* Right-Click Context Menu */}
      <DiagramContextMenu
        state={state}
        actions={actions}
        onCreateVaultPage={props.onCreateVaultPage}
        onToast={props.onToast}
      />

      <DiagramDock
        state={state}
        actions={actions}
        onUploadFile={props.onUploadFile}
      />

      <DiagramControls state={state} actions={actions} title={props.title} />

      {/* Heptabase-style Slide-Over Linked Note Drawer */}
      <Show when={state.drawerNode()}>
        {(dn) => (
          <aside
            class="cd-note-drawer"
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                closeNoteDrawer();
                return;
              }
              e.stopPropagation();
            }}
          >
            <div class="cd-note-drawer-head">
              <span class="cd-file-icon">{String(dn().props?.icon ?? "¶")}</span>
              <span class="cd-note-drawer-title">{dn().title}</span>
              <button
                type="button"
                class="cd-ctrl-btn"
                title="Pull linked notes onto canvas"
                onClick={() => {
                  const matchingCard = doc().nodes.find(
                    (n) => n.type === "file" && n.file && canvasFileDisplayTitle(n.file).toLowerCase() === dn().title.toLowerCase(),
                  );
                  if (matchingCard) {
                    const added = actions.pullLinkedNotes(new Set([matchingCard.id]));
                    props.onToast?.(
                      added > 0 ? `Pulled ${added} linked ${added === 1 ? "note" : "notes"}` : "No new linked notes found",
                    );
                  } else {
                    actions.addFileCard(dn());
                    props.onToast?.(`Added "${dn().title}" to canvas`);
                  }
                }}
              >
                ✦
              </button>
              <Show when={props.onOpenNode}>
                <button
                  type="button"
                  class="cd-ctrl-btn"
                  title="Open full page (⌘-click for new tab)"
                  onClick={(e) => {
                    flushDrawerSave();
                    props.onOpenNode?.(dn(), e.metaKey || e.ctrlKey);
                  }}
                >
                  ↗
                </button>
              </Show>
              <button
                type="button"
                class="cd-ctrl-btn"
                title="Close drawer (Esc)"
                onClick={closeNoteDrawer}
              >
                ×
              </button>
            </div>
            <Show when={drawerProps().length > 0}>
              <div class="cd-note-drawer-props">
                <For each={drawerProps()}>
                  {(p) => (
                    <span class="cd-note-drawer-prop">
                      <span class="muted">{p.key}:</span> {p.val}
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <div class="cd-note-drawer-body">
              <textarea
                class="cd-note-drawer-editor"
                readonly={state.isReadOnly() || !props.onSaveLinkedNodeBody || isNodeBodyOmitted(dn())}
                value={isNodeBodyOmitted(dn()) ? "" : (drawerDraft() ?? "")}
                placeholder={isNodeBodyOmitted(dn()) ? "Loading note…" : "Write Markdown notes…"}
                onInput={(e) => {
                  if (isNodeBodyOmitted(dn())) return;
                  setDrawerDraft(e.currentTarget.value);
                }}
                onBlur={flushDrawerSave}
              />
            </div>
          </aside>
        )}
      </Show>

      {/* Scroll-safe hint for inline canvases */}
      <Show when={props.inline && !state.inlineInteractive()}>
        <div class="cd-inline-scroll-hint">Click to pan/edit · ⌘+Scroll to zoom</div>
      </Show>

      {/* Semantic Zoom subtle indicator */}
      <Show when={state.semanticZoom() && doc().nodes.length > 0}>
        <div class="cd-semantic-badge">Semantic Zoom · {Math.round(zoom() * 100)}%</div>
      </Show>

      {/* Read-Only Badge when Canvas is Locked */}
      <Show when={state.isReadOnly()}>
        <div class="cd-locked-badge">🔒 Read-only</div>
      </Show>

      {/* Empty Canvas Subtle Hint */}
      <Show when={doc().nodes.length === 0}>
        <div class="cd-empty-hint">
          Double-click anywhere to add a card · Right-click for menu · Drag from card handles to connect · ⌘+Scroll to zoom
        </div>
      </Show>
    </div>
  );
}
