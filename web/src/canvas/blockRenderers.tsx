import { createMemo, createSignal, For, lazy, Loading, Show, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import {
  computeBacklinks,
  encodeFlatDcf,
  isInternalPropKey,
  parseFlatDcf,
  type ContainerBlock,
  type TrackrNode,
} from "../api";
import { isCanvasPageNode } from "../canvasDiagram";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "../dragTransfer";
import type { ObsidianMode } from "../ObsidianEditor";
import type { BlockArrangement, BlockSurfaceProps } from "./blockSurface";
import type { CollectionBlockActions } from "./collectionBlocks";
import { ObsidianEditor } from "./lazyObsidianEditor";
import { isCollectionPage, pageIcon } from "../pageView";
import { isPageTile, pageTileDisplay, pageTileTargetId, withTileDisplay, type TileDisplaySetting } from "../pageTile";
import { reportIdOfButton } from "../reports";
import { WikilinkText } from "../WikilinkText";

const CanvasDiagramView = lazy(() => import("../CanvasDiagramView"), {
  export: "CanvasDiagramView",
});

// The one renderer for every block kind, in the rows of a text page and on a
// collection page: section, columns, button, collection and page tile, and the
// expanded single-block view, with the per-block drafts and editor modes they
// keep.
export function createBlockRenderers(deps: BlockRendererDeps) {
  const {
    props,
    blocksByIdMap,
    nodesByIdMap,
    resolvedCollectionNodesMap,
    cfgOf,
    blocksInSection,
    isBlockFocused,
    setFocusedBlockId,
    expandedBlock,
    openBlockMenuFromButton,
    openBlockMenuFromContext,
    renderCollectionBase,
    collections,
    arrangement,
    draggingBlockId,
    clearDragState,
    renderGutterGrip,
  } = deps;
  const { linkedPageForBlock, collectionBlockForPage, toggleCollectionPageMode } = collections;

  // Per-block independent doc draft & editor mode maps
  const [docDrafts, setDocDrafts] = createSignal<Record<number, string>>({});
  const [docModes, setDocModes] = createSignal<Record<number, ObsidianMode>>({});
  // Section drop target, unsaved section titles, and the button that just ran
  const [sectionDropId, setSectionDropId] = createSignal<number | null>(null);
  const [sectionTitleDrafts, setSectionTitleDrafts] = createSignal<Record<number, string>>({});
  const [btnFlashId, setBtnFlashId] = createSignal<number | null>(null);

  function docTextForBlock(b: ContainerBlock, cfg: Record<string, string>): string {
    const draft = docDrafts()[b.id];
    if (draft !== undefined) return draft;
    const nodeId = pageTileTargetId(cfg);
    if (nodeId > 0) {
      const target = nodesByIdMap().get(nodeId);
      if (target) return target.body_md;
    }
    return cfg.body ?? "";
  }

  function docModeForBlock(b: ContainerBlock): ObsidianMode {
    return docModes()[b.id] ?? "live";
  }

  function renderDocModeToggle(b: ContainerBlock, mode: ObsidianMode) {
    return (
      <div class="doc-mode-pills">
        <button
          type="button"
          class={mode === "live" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes((prev) => ({ ...prev, [b.id]: "live" }))}
          title="Obsidian Live Preview"
        >
          Live
        </button>
        <button
          type="button"
          class={mode === "source" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes((prev) => ({ ...prev, [b.id]: "source" }))}
          title="Raw Markdown source"
        >
          Source
        </button>
        <button
          type="button"
          class={mode === "preview" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes((prev) => ({ ...prev, [b.id]: "preview" }))}
          title="Reading view (⌘E)"
        >
          Read
        </button>
      </div>
    );
  }

  function renderBlockInner(blockId: number, initialBlock: ContainerBlock): JSX.Element {
    const live = () => blocksByIdMap().get(blockId) ?? initialBlock;
    const cfg = () => cfgOf(live());

    if (initialBlock.kind === "section") return renderSectionBlock(blockId, initialBlock, live, cfg);
    if (initialBlock.kind === "button") return renderButtonBlock(blockId, live, cfg);
    if (initialBlock.kind === "columns") return renderColumnsBlock(live, cfg);
    if (
      initialBlock.kind === "collection" ||
      initialBlock.kind === "hoist" ||
      initialBlock.kind === "containers"
    ) {
      return renderCollectionBlock(blockId, initialBlock, live, cfg);
    }
    return renderPageTile(blockId, initialBlock, live, cfg);
  }

  function renderSectionBlock(
    blockId: number,
    initialBlock: ContainerBlock,
    live: () => ContainerBlock,
    cfg: () => Record<string, string>,
  ) {
    const isCollapsed = () => cfg().collapsed === "true";
    const children = () => blocksInSection(blockId);
    const childIds = createMemo(() => children().map((c) => c.id));
    const secTitle = () =>
      sectionTitleDrafts()[blockId] !== undefined
        ? sectionTitleDrafts()[blockId]
        : cfg().title || "Section";

    function toggleSectionCollapsed() {
      const cur = live();
      const nextCfg = parseFlatDcf(cur.config_dcf);
      nextCfg.collapsed = isCollapsed() ? "false" : "true";
      props.onCommitBlock({ ...cur, config_dcf: encodeFlatDcf(nextCfg) });
    }

    // Notes written under the section's title.
    const notes = () => cfg().body || "";
    const [notesDraft, setNotesDraft] = createSignal<string | null>(null);
    function commitNotes() {
      const next = notesDraft();
      setNotesDraft(null);
      if (next === null || next === notes()) return;
      const cur = live();
      const nextCfg = parseFlatDcf(cur.config_dcf);
      nextCfg.body = next;
      props.onCommitBlock({ ...cur, config_dcf: encodeFlatDcf(nextCfg) });
    }

    function commitSectionTitle(nextRaw: string) {
      const cur = live();
      const clean = nextRaw.trim() || "Section";
      const copy = { ...sectionTitleDrafts() };
      delete copy[blockId];
      setSectionTitleDrafts(copy);
      if (clean !== (cfg().title || "Section")) {
        const nextCfg = parseFlatDcf(cur.config_dcf);
        nextCfg.title = clean;
        props.onCommitBlock({ ...cur, config_dcf: encodeFlatDcf(nextCfg) });
      }
    }

    return (
      <section
        class={[
          "canvas-section-card",
          isCollapsed() ? "collapsed" : "",
          sectionDropId() === blockId ? "section-drop-target" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
        onDragOver={(e) => {
          const nd = activeNodeDrag();
          if (nd && nd.nodeIds.length > 0 && props.onDropNodesOnPage) {
            e.preventDefault();
            e.stopPropagation();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
            setSectionDropId(blockId);
            return;
          }
          const src = draggingBlockId();
          if (src === null || src === blockId) return;
          const srcBlk = props.blocks.find((x) => x.id === src);
          if (!srcBlk || srcBlk.kind === "section") return;
          e.preventDefault();
          e.stopPropagation();
          setSectionDropId(blockId);
        }}
        onDragLeave={() => {
          if (sectionDropId() === blockId) setSectionDropId(null);
        }}
        onDrop={(e) => {
          const draggedIds = readDraggedNodeIds(e);
          if (
            draggedIds.length > 0 &&
            draggingBlockId() === null &&
            props.onDropNodesOnPage
          ) {
            e.preventDefault();
            e.stopPropagation();
            setSectionDropId(null);
            clearNodeDrag();
            props.onDropNodesOnPage(draggedIds, props.page.id, { sectionId: blockId });
            if (isCollapsed()) toggleSectionCollapsed();
            return;
          }
          const src = draggingBlockId();
          if (src === null || src === blockId) return;
          const srcBlk = props.blocks.find((x) => x.id === src);
          if (!srcBlk || srcBlk.kind === "section") return;
          e.preventDefault();
          e.stopPropagation();
          clearDragState();
          setSectionDropId(null);
          arrangement.moveToSection(srcBlk, blockId);
          if (isCollapsed()) toggleSectionCollapsed();
        }}
      >
        <div class="canvas-section-head">
          <button
            type="button"
            class="section-toggle-btn"
            title={isCollapsed() ? "Expand section" : "Collapse section"}
            onClick={toggleSectionCollapsed}
          >
            {isCollapsed() ? "▸" : "▾"}
          </button>
          <input
            class="section-title-input"
            value={secTitle()}
            placeholder="Section title..."
            onInput={(e) =>
              setSectionTitleDrafts((prev) => ({ ...prev, [blockId]: e.currentTarget.value }))
            }
            onBlur={(e) => commitSectionTitle(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                const copy = { ...sectionTitleDrafts() };
                delete copy[blockId];
                setSectionTitleDrafts(copy);
                e.currentTarget.blur();
              }
            }}
          />
          <Show when={isCollapsed() && children().length > 0}>
            <span class="section-count-pill">{children().length}</span>
          </Show>
          <div class="section-head-actions" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              class={notesDraft() !== null ? "icon-btn active" : "icon-btn"}
              title={notesDraft() !== null ? "Done editing notes" : "Edit section notes"}
              onClick={() => {
                if (notesDraft() !== null) {
                  commitNotes();
                  return;
                }
                if (isCollapsed()) toggleSectionCollapsed();
                setNotesDraft(notes());
              }}
            >
              ✎
            </button>
            <button
              type="button"
              class="icon-btn block-dots-btn"
              title="Section options"
              onClick={(e) => openBlockMenuFromButton(live(), e)}
            >
              ⋯
            </button>
            <button
              type="button"
              class="icon-btn danger-hover"
              title="Remove section (keeps its blocks on the page)"
              onClick={() => arrangement.remove(blockId)}
            >
              ×
            </button>
          </div>
        </div>

        <Show when={!isCollapsed()}>
          <div class="canvas-section-body">
            <Show
              when={notesDraft() !== null}
              fallback={
                <Show when={notes().trim()}>
                  <div class="doc-embedded-node-md" onDblClick={() => setNotesDraft(notes())}>
                    <For each={notes().split(/\r?\n/)}>
                      {(line) => (
                        <div class="doc-embedded-md-line">
                          <WikilinkText text={line} allNodes={props.allNodes} onOpenWikilink={props.onOpenWikilink} />
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              }
            >
              <textarea
                class="doc-embedded-node-editor"
                value={notesDraft() ?? ""}
                rows={Math.max(3, Math.min(18, (notesDraft() ?? "").split("\n").length + 1))}
                ref={(el) => queueMicrotask(() => el.focus())}
                onInput={(e) => setNotesDraft(e.currentTarget.value)}
                onBlur={commitNotes}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    commitNotes();
                  }
                }}
              />
            </Show>
            <Show
              when={childIds().length > 0}
              fallback={
                <div class="section-empty-hint">
                  Drag blocks here or move via ⋯
                </div>
              }
            >
              <div class="canvas-section-items">
                <For each={childIds()}>
                  {(childId) => {
                    const initialChild = blocksByIdMap().get(childId);
                    return (
                      <Show when={initialChild}>
                        <div
                          data-block-id={childId}
                          class={
                            isBlockFocused(childId) && props.paneActive !== false
                              ? "canvas-section-child kbd-focused"
                              : "canvas-section-child"
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            setFocusedBlockId(childId);
                          }}
                        >
                          {renderGutterGrip(childId)}
                          {renderBlockInner(childId, initialChild!)}
                        </div>
                      </Show>
                    );
                  }}
                </For>
              </div>
            </Show>

            <Show when={props.onQuickInsertBlock}>
              <div class="section-quick-add">
                <button
                  type="button"
                  class="ghost-pill"
                  onClick={() => props.onQuickInsertBlock?.("tasks", blockId)}
                >
                  + Collection
                </button>
                <button
                  type="button"
                  class="ghost-pill"
                  onClick={() => props.onQuickInsertBlock?.("notes", blockId)}
                >
                  + Note
                </button>
                <button
                  type="button"
                  class="ghost-pill"
                  onClick={() => props.onQuickInsertBlock?.("button_new", blockId)}
                >
                  + Button
                </button>
              </div>
            </Show>
          </div>
        </Show>
      </section>
    );
  }

  function renderButtonBlock(blockId: number, live: () => ContainerBlock, cfg: () => Record<string, string>) {
    const action = () => cfg().action || "create";
    const glyph = () => {
      if (action() === "automation") return "▷";
      if (reportIdOfButton(cfg()) > 0) return "↓";
      if (action() === "daily") return "◷";
      if (action() === "open") return "↗";
      return "";
    };
    const flashed = () => btnFlashId() === blockId;

    return (
      <div class="notion-btn-row" onContextMenu={(e) => openBlockMenuFromContext(live(), e)}>
        <button
          type="button"
          class={flashed() ? "notion-inline-btn flashed" : "notion-inline-btn"}
          onClick={() => {
            setBtnFlashId(blockId);
            setTimeout(() => {
              if (btnFlashId() === blockId) setBtnFlashId(null);
            }, 850);
            props.onRunButtonBlock(live());
          }}
        >
          <Show when={flashed()}>
            <span>✓</span>
          </Show>
          <Show when={!flashed() && glyph() && !(cfg().label || "").includes(glyph())}>
            <span>{glyph()}</span>
          </Show>
          <span>{cfg().label || "+ Action"}</span>
        </button>
        <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            class="icon-btn block-dots-btn"
            title="Options"
            onClick={(e) => openBlockMenuFromButton(live(), e)}
          >
            ⋯
          </button>
        </div>
      </div>
    );
  }

  // Text columns kept in one block (cols_json): a title and notes each.
  function renderColumnsBlock(live: () => ContainerBlock, cfg: () => Record<string, string>) {
    const cols = createMemo((): { title: string; body: string }[] => {
      try {
        const arr = JSON.parse(cfg().cols_json || "[]");
        if (Array.isArray(arr) && arr.length > 0) {
          return arr.map((c: Record<string, unknown>, idx: number) => ({
            title: typeof c?.title === "string" ? c.title : `Column ${idx + 1}`,
            body: typeof c?.body === "string" ? c.body : "",
          }));
        }
      } catch {
        // Unreadable columns start over as two empty ones.
      }
      return [
        { title: "Column 1", body: "" },
        { title: "Column 2", body: "" },
      ];
    });
    const [editingIdx, setEditingIdx] = createSignal<number | null>(null);
    const [bodyDraft, setBodyDraft] = createSignal("");
    function saveCols(next: { title: string; body: string }[]) {
      const cur = live();
      const nextCfg = parseFlatDcf(cur.config_dcf);
      nextCfg.cols_json = JSON.stringify(next);
      props.onCommitBlock({ ...cur, config_dcf: encodeFlatDcf(nextCfg) });
    }
    function commitBody(idx: number) {
      if (editingIdx() !== idx) return;
      setEditingIdx(null);
      saveCols(cols().map((c, i) => (i === idx ? { ...c, body: bodyDraft() } : c)));
    }
    return (
      <div class="doc-embedded-columns-card" onContextMenu={(e) => openBlockMenuFromContext(live(), e)}>
        <div class="doc-embedded-columns-bar">
          <span class="muted" style="font-size: 11px">
            ◫ {cols().length} columns
          </span>
          <div class="row" style="gap: 4px">
            <Show when={cols().length < 4}>
              <button
                type="button"
                class="ghost-tool"
                title="Add column"
                onClick={() => saveCols([...cols(), { title: `Column ${cols().length + 1}`, body: "" }])}
              >
                + Col
              </button>
            </Show>
            <Show when={cols().length > 2}>
              <button
                type="button"
                class="ghost-tool"
                title="Remove last column"
                onClick={() => saveCols(cols().slice(0, -1))}
              >
                − Col
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn block-dots-btn"
              title="Options"
              onClick={(e) => openBlockMenuFromButton(live(), e)}
            >
              ⋯
            </button>
          </div>
        </div>
        <div
          class="doc-embedded-columns-grid"
          style={{ "grid-template-columns": `repeat(${cols().length}, minmax(0, 1fr))` }}
        >
          <For each={cols()}>
            {(col, idx) => (
              <div class="doc-embedded-col-pane">
                <input
                  class="doc-embedded-col-title"
                  value={col.title}
                  onBlur={(e) => {
                    const clean = e.currentTarget.value.trim() || `Column ${idx() + 1}`;
                    if (clean !== col.title) saveCols(cols().map((c, i) => (i === idx() ? { ...c, title: clean } : c)));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
                <Show
                  when={editingIdx() === idx()}
                  fallback={
                    <div
                      class="doc-embedded-node-md"
                      style="min-height: 44px; cursor: text"
                      onClick={() => {
                        setBodyDraft(col.body);
                        setEditingIdx(idx());
                      }}
                    >
                      <Show when={col.body.trim()} fallback={<span class="muted" style="font-size: 12px">Click to write…</span>}>
                        <For each={col.body.split(/\r?\n/)}>
                          {(line) => (
                            <div class="doc-embedded-md-line">
                              <WikilinkText text={line} allNodes={props.allNodes} onOpenWikilink={props.onOpenWikilink} />
                            </div>
                          )}
                        </For>
                      </Show>
                    </div>
                  }
                >
                  <textarea
                    class="doc-embedded-node-editor"
                    value={bodyDraft()}
                    rows={Math.max(4, bodyDraft().split("\n").length + 1)}
                    ref={(el) => queueMicrotask(() => el.focus())}
                    onInput={(e) => setBodyDraft(e.currentTarget.value)}
                    onBlur={() => commitBody(idx())}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        commitBody(idx());
                      }
                    }}
                  />
                </Show>
              </div>
            )}
          </For>
        </div>
      </div>
    );
  }

  function renderCollectionBlock(
    blockId: number,
    initialBlock: ContainerBlock,
    live: () => ContainerBlock,
    cfg: () => Record<string, string>,
  ) {
    const isPageMode = () => cfg().display === "page";
    return (
      <Show
        when={!isPageMode()}
        fallback={
          <div
            class="notion-page-row"
            onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
          >
            <button
              type="button"
              class="notion-page-link"
              onClick={(e) => {
                if ((e.metaKey || e.ctrlKey) && props.onOpenBlockNewTab) {
                  e.preventDefault();
                  props.onOpenBlockNewTab(live());
                } else {
                  props.onExpandBlock(blockId);
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1 && props.onOpenBlockNewTab) {
                  e.preventDefault();
                  props.onOpenBlockNewTab(live());
                }
              }}
            >
              <span class="notion-page-icon">⊞</span>
              <span class="notion-page-title">{cfg().title || "Database"}</span>
              {(() => {
                const cnt = () => (resolvedCollectionNodesMap().get(blockId) ?? []).length;
                return (
                  <Show when={cnt() > 0}>
                    <span class="notion-page-meta">
                      {cnt()} {cnt() === 1 ? "item" : "items"}
                    </span>
                  </Show>
                );
              })()}
            </button>
            <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                class="icon-btn block-dots-btn"
                title="Options (Turn into inline, open in new tab, settings, delete)"
                onClick={(e) => openBlockMenuFromButton(live(), e)}
              >
                ⋯
              </button>
            </div>
          </div>
        }
      >
        <section
          class="notion-db-block"
          onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
        >
          {renderCollectionBase(initialBlock, false)}
        </section>
      </Show>
    );
  }

  // One tile for every page a page shows. A collection page set inline shows its
  // collection; a tile set to show its page inline shows the page's text in an
  // editor (or a diagram page's diagram), in a card or blended into the text;
  // otherwise it is a link row.
  function renderPageTile(
    blockId: number,
    initialBlock: ContainerBlock,
    live: () => ContainerBlock,
    cfg: () => Record<string, string>,
  ) {
    const target = () => linkedPageForBlock(cfg());
    const linkedDbBlockId = createMemo(() => {
      const t = target();
      if (!t || !isCollectionPage(t) || cfg().inline !== "true") return null;
      return collectionBlockForPage(t.id)?.id ?? null;
    });
    const isDiagram = () => isCanvasPageNode(target());
    const display = () => pageTileDisplay(cfg());
    const docText = () => docTextForBlock(live(), cfg());
    const wordCount = () => {
      if (isDiagram()) return 0;
      const trimmed = docText().trim();
      return trimmed ? trimmed.split(/\s+/).length : 0;
    };
    const childCount = () => {
      const t = target();
      return t ? props.allNodes.filter((n) => n.parent_id === t.id).length : 0;
    };
    const icon = () => (isDiagram() ? "❖" : pageIcon(target()));
    const title = () => target()?.title || cfg().title || "Page";
    // A few of the page's properties, shown above its text.
    const propChips = createMemo(() => {
      const t = target();
      if (!t) return [];
      const out: [string, string][] = [];
      for (const [k, v] of Object.entries(t.props)) {
        if (isInternalPropKey(k) || v === null || v === undefined || v === "") continue;
        out.push([k, String(v)]);
        if (out.length >= 6) break;
      }
      return out;
    });
    const openTile = (inNewTab: boolean) => {
      if (props.onOpenDocTile) {
        props.onOpenDocTile(live(), inNewTab);
        return;
      }
      const t = target();
      if (t && inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(t);
      else if (t) props.onOpenNode(t);
      else props.onExpandBlock(blockId);
    };
    const setDisplay = (next: TileDisplaySetting) =>
      props.onCommitBlock({ ...live(), config_dcf: encodeFlatDcf(withTileDisplay(live(), next)) });
    const dotsButton = () => (
      <button
        type="button"
        class="icon-btn block-dots-btn"
        title="Options"
        onClick={(e) => openBlockMenuFromButton(live(), e)}
      >
        ⋯
      </button>
    );
    const titleLink = () => (
      <button
        type="button"
        class="notion-page-link"
        onClick={(e) => {
          const inNewTab = e.metaKey || e.ctrlKey;
          if (inNewTab) e.preventDefault();
          openTile(inNewTab);
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            openTile(true);
          }
        }}
      >
        <span class="notion-page-icon">{icon()}</span>
        <span class="notion-page-title">{title()}</span>
        <Show
          when={childCount() > 0}
          fallback={
            <Show when={wordCount() > 0} fallback={<Show when={isDiagram()}><span class="notion-page-meta">diagram</span></Show>}>
              <span class="notion-page-meta">
                {wordCount()} {wordCount() === 1 ? "word" : "words"}
              </span>
            </Show>
          }
        >
          <span class="notion-page-meta">
            {childCount()} {childCount() === 1 ? "page" : "pages"}
          </span>
        </Show>
      </button>
    );

    const linkRow = () => (
      <div class="notion-page-row page-tile" onContextMenu={(e) => openBlockMenuFromContext(live(), e)}>
        {titleLink()}
        <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
          {dotsButton()}
        </div>
      </div>
    );

    const inlinePage = () => (
      <div
        class={display() === "seamless" ? "notion-inline-doc-card page-tile is-seamless" : "notion-inline-doc-card page-tile"}
        onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
      >
        <div class="notion-inline-doc-head">
          {titleLink()}
          <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" class="ghost-tool" title="Show as a link row" onClick={() => setDisplay("")}>
              ⊟ As link
            </button>
            <button type="button" class="ghost-tool" title="Open full page" onClick={() => openTile(false)}>
              ⤢
            </button>
            {dotsButton()}
          </div>
        </div>
        <Show when={propChips().length > 0}>
          <div class="doc-embedded-node-props">
            <For each={propChips()}>
              {([k, v]) => (
                <span class="doc-embedded-prop-chip">
                  <span class="doc-embedded-prop-key">{k}</span>
                  <span class="doc-embedded-prop-val">
                    <WikilinkText text={v} allNodes={props.allNodes} onOpenWikilink={props.onOpenWikilink} />
                  </span>
                </span>
              )}
            </For>
          </div>
        </Show>
        <div class="notion-inline-doc-body">
          <Show
            when={isDiagram() && target()}
            fallback={
              <Loading fallback={<div class="muted" style="padding: 8px 0">Loading note…</div>}>
                <ObsidianEditor
                  value={docText()}
                  mode={docModes()[blockId] ?? "live"}
                  compact={true}
                  vimMode={props.vimMode}
                  allNodes={props.allNodes}
                  currentNode={target() ?? undefined}
                  onOpenWikilink={props.onOpenWikilink}
                  onOpenNode={props.onOpenNode}
                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                  onModeChange={(m) => setDocModes((prev) => ({ ...prev, [blockId]: m }))}
                  onChange={(next) => setDocDrafts((prev) => ({ ...prev, [blockId]: next }))}
                  onSave={(next) => {
                    props.onSaveDocBlock(live(), next);
                    const copy = { ...docDrafts() };
                    delete copy[blockId];
                    setDocDrafts(copy);
                  }}
                />
              </Loading>
            }
          >
            {(page) => (
              <div class="doc-embedded-diagram-wrap">
                <Loading fallback={<div class="muted" style="padding: 16px">Loading diagram…</div>}>
                  <CanvasDiagramView
                    nodeId={page().id}
                    title={page().title}
                    bodyMd={page().body_md}
                    allNodes={props.allNodes}
                    onSaveBody={(next) => props.onUpdateBody(page(), next)}
                    onOpenNode={(n, inNewTab) => {
                      if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(n);
                      else props.onOpenNode(n);
                    }}
                    onOpenWikilink={props.onOpenWikilink}
                  />
                </Loading>
              </div>
            )}
          </Show>
        </div>
      </div>
    );

    return (
      <Show
        when={linkedDbBlockId()}
        fallback={<Show when={display() !== "link" && target()} fallback={linkRow()}>{inlinePage()}</Show>}
      >
        {(dbId) => {
          const initDb = props.allBlocks.find((x) => x.id === dbId());
          return (
            <Show when={initDb}>
              <section class="notion-db-block" onContextMenu={(e) => openBlockMenuFromContext(live(), e)}>
                {renderCollectionBase(initDb!, false, initialBlock)}
              </section>
            </Show>
          );
        }}
      </Show>
    );
  }

  function renderExpandedBlock(expId: Accessor<number>) {
    const initialExp = blocksByIdMap().get(expId()) ?? expandedBlock()!;
    const blk = () => blocksByIdMap().get(expId()) ?? initialExp;
    const cfg = () => cfgOf(blk());
    const isDoc = () => isPageTile(blk());
    const docText = () => docTextForBlock(blk(), cfg());
    const docMode = () => docModeForBlock(blk());

    const closeExpanded = () => {
      if (isDoc()) {
        const draft = docDrafts()[blk().id];
        if (draft !== undefined) {
          props.onSaveDocBlock(blk(), draft);
          const copy = { ...docDrafts() };
          delete copy[blk().id];
          setDocDrafts(copy);
        }
      }
      props.onExpandBlock(null);
    };

    const docNode = () => {
      const id = pageTileTargetId(cfg());
      return id > 0 ? (nodesByIdMap().get(id) ?? null) : null;
    };
    const docBacklinks = () => {
      const dn = docNode();
      return dn ? computeBacklinks(dn, props.allNodes, props.formsByModel) : [];
    };

    return (
      <div class="expanded-block">
        <div class="expanded-header">
          <div class="row" style="gap: 10px">
            <button type="button" class="ghost-tool" onClick={closeExpanded}>
              ← Back to {props.page.title}
            </button>
            <strong style="font-size: 14px">
              {cfg().title || cfg().label || blk().kind}
            </strong>
            <span class="subtle-tag">{blk().kind}</span>
          </div>
          <div class="row" style="gap: 8px">
            <Show when={isDoc()}>{renderDocModeToggle(blk(), docMode())}</Show>
            <Show
              when={
                !isDoc() &&
                (blk().kind === "collection" ||
                  blk().kind === "hoist" ||
                  blk().kind === "containers") &&
                cfg().display === "page"
              }
            >
              <button
                type="button"
                class="ghost-tool"
                onClick={() => {
                  toggleCollectionPageMode(blk(), false);
                  props.onExpandBlock(null);
                }}
              >
                ⊟ Turn into inline
              </button>
            </Show>
            <Show
              when={
                !isDoc() &&
                (blk().kind === "collection" ||
                  blk().kind === "hoist" ||
                  blk().kind === "containers") &&
                props.onMoveCollectionBlock
              }
            >
              <button
                type="button"
                class="ghost-tool"
                title="Move collection to another page or document"
                onClick={() => props.onMoveCollectionBlock?.(blk())}
              >
                ⇄ Move
              </button>
            </Show>
            <button
              type="button"
              class="ghost-tool"
              onClick={() => props.onEditBlock(blk())}
            >
              ≡ Settings
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Exit full view (Esc)"
              onClick={closeExpanded}
            >
              ↙
            </button>
          </div>
        </div>

        <div class={isDoc() ? "expanded-body" : "expanded-body flush"}>
          <Show when={isDoc()} fallback={renderCollectionBase(initialExp, true)}>
            <Loading fallback={<div class="muted" style="padding: 16px">Loading editor...</div>}>
              <ObsidianEditor
                value={docText()}
                mode={docMode()}
                expanded={true}
                vimMode={props.vimMode}
                allNodes={props.allNodes}
                backlinks={docBacklinks()}
                pageTemplates={props.pageTemplates}
                blobBaseUrl={props.blobBaseUrl}
                onUploadFile={
                  props.onUploadFile
                    ? (file) => props.onUploadFile!(file, docNode()?.id ?? props.page.id)
                    : undefined
                }
                onOpenWikilink={props.onOpenWikilink}
                onOpenNode={props.onOpenNode}
                onOpenNodeNewTab={props.onOpenNodeNewTab}
                onModeChange={(m) => setDocModes((prev) => ({ ...prev, [blk().id]: m }))}
                onChange={(next) => setDocDrafts((prev) => ({ ...prev, [blk().id]: next }))}
                onSave={(next) => {
                  props.onSaveDocBlock(blk(), next);
                  const copy = { ...docDrafts() };
                  delete copy[blk().id];
                  setDocDrafts(copy);
                }}
              />
            </Loading>
          </Show>
        </div>
      </div>
    );
  }

  return { renderBlockInner, renderExpandedBlock };
}

interface BlockRendererDeps {
  props: BlockSurfaceProps;
  blocksByIdMap: Accessor<Map<number, ContainerBlock>>;
  nodesByIdMap: Accessor<Map<number, TrackrNode>>;
  resolvedCollectionNodesMap: Accessor<Map<number, TrackrNode[]>>;
  cfgOf: (b: ContainerBlock) => Record<string, string>;
  blocksInSection: (sectionId: number) => ContainerBlock[];
  isBlockFocused: (id: number) => boolean;
  setFocusedBlockId: (id: number | null) => void;
  expandedBlock: Accessor<ContainerBlock | null>;
  openBlockMenuFromButton: (block: ContainerBlock, ev: MouseEvent) => void;
  openBlockMenuFromContext: (block: ContainerBlock, ev: MouseEvent) => void;
  renderCollectionBase: (
    initialBlock: ContainerBlock,
    expanded: boolean,
    hostBlock?: ContainerBlock,
  ) => JSX.Element;
  collections: CollectionBlockActions;
  arrangement: BlockArrangement;
  draggingBlockId: Accessor<number | null>;
  clearDragState: () => void;
  renderGutterGrip: (blockId: number) => JSX.Element;
}
