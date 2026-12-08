import { createMemo, createSignal, For, Loading, Show, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import { computeBacklinks, encodeFlatDcf, parseFlatDcf, type ContainerBlock, type TrackrNode } from "../api";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "../dragTransfer";
import type { GridCanvasProps } from "../GridCanvas";
import type { ObsidianMode } from "../ObsidianEditor";
import type { CollectionBlockActions } from "./collectionBlocks";
import { ObsidianEditor } from "./lazyObsidianEditor";

// Per-kind rendering of Layout canvas blocks (section, button, container,
// collection, doc) and the expanded single-block view, with the per-block doc
// drafts, editor modes and section title drafts they keep. Extracted from
// GridCanvas.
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
    moveBlockToSection,
    draggingBlockId,
    clearDragState,
    renderGutterGrip,
  } = deps;
  const { linkedContainerForBlock, dbBlockForContainer, toggleCollectionPageMode } = collections;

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
    const nodeId = Number(cfg.node_id || 0);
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
          onClick={() => setDocModes({ ...docModes(), [b.id]: "live" })}
          title="Obsidian Live Preview"
        >
          Live
        </button>
        <button
          type="button"
          class={mode === "source" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes({ ...docModes(), [b.id]: "source" })}
          title="Raw Markdown source"
        >
          Source
        </button>
        <button
          type="button"
          class={mode === "preview" ? "ghost-pill active" : "ghost-pill"}
          onClick={() => setDocModes({ ...docModes(), [b.id]: "preview" })}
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
    if (initialBlock.kind === "button") return renderButtonBlock(blockId, initialBlock, live, cfg);
    if (initialBlock.kind === "container") {
      return renderContainerBlock(blockId, initialBlock, live, cfg);
    }
    if (
      initialBlock.kind === "collection" ||
      initialBlock.kind === "hoist" ||
      initialBlock.kind === "containers"
    ) {
      return renderCollectionBlock(blockId, initialBlock, live, cfg);
    }
    return renderDocBlock(blockId, initialBlock, live, cfg);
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
          if (nd && nd.nodeIds.length > 0 && props.onDropNodesToContainer) {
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
            props.onDropNodesToContainer
          ) {
            e.preventDefault();
            e.stopPropagation();
            setSectionDropId(null);
            clearNodeDrag();
            props.onDropNodesToContainer(draggedIds, props.container.id, { sectionId: blockId });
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
          moveBlockToSection(srcBlk, blockId);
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
              setSectionTitleDrafts({ ...sectionTitleDrafts(), [blockId]: e.currentTarget.value })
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
              class="icon-btn block-dots-btn"
              title="Section options"
              onClick={(e) => openBlockMenuFromButton(live(), e)}
            >
              ⋯
            </button>
            <button
              type="button"
              class="icon-btn danger-hover"
              title="Remove section (keeps nested items on container)"
              onClick={() => props.onDeleteBlock(blockId)}
            >
              ×
            </button>
          </div>
        </div>

        <Show when={!isCollapsed()}>
          <div class="canvas-section-body">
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

  function renderButtonBlock(
    blockId: number,
    initialBlock: ContainerBlock,
    live: () => ContainerBlock,
    cfg: () => Record<string, string>,
  ) {
    const action = () => cfg().action || "create";
    const isAuto = () => action() === "automation" && Number(cfg().automation_id || 0) > 0;
    const isOutput = () => action() === "output" && Number(cfg().output_id || 0) > 0;
    const isDaily = () => action() === "daily";
    const isInteg = () => action() === "integration" && Number(cfg().integration_id || 0) > 0;
    const isOpen = () => action() === "open" && Number(cfg().target_node_id || 0) > 0;
    const flashed = () => btnFlashId() === blockId;

    return (
      <div
        class="notion-btn-row"
        onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
      >
        <button
          type="button"
          class={flashed() ? "notion-inline-btn flashed" : "notion-inline-btn"}
          onClick={() => {
            setBtnFlashId(blockId);
            setTimeout(() => {
              if (btnFlashId() === blockId) setBtnFlashId(null);
            }, 850);
            if (isAuto()) {
              props.onRunAutomation(Number(cfg().automation_id));
              return;
            }
            if (isOutput()) {
              props.onRunOutputById?.(Number(cfg().output_id));
              return;
            }
            if (isDaily()) {
              props.onOpenDailyNote?.();
              return;
            }
            if (isInteg()) {
              props.onSyncIntegrationById?.(Number(cfg().integration_id));
              return;
            }
            if (isOpen()) {
              const target = props.allNodes.find(
                (n) => n.id === Number(cfg().target_node_id),
              );
              if (target) props.onOpenNode(target);
              return;
            }
            props.onCreateChild({
              kind: (cfg().kind as "container" | "doc" | "item") || "item",
              model: cfg().model || undefined,
            });
          }}
        >
          <Show when={flashed()}>
            <span>✓</span>
          </Show>
          <Show when={!flashed() && isAuto() && !(cfg().label || "").includes("▷")}>
            <span>▷</span>
          </Show>
          <Show when={!flashed() && isOutput() && !(cfg().label || "").includes("↓")}>
            <span>↓</span>
          </Show>
          <Show when={!flashed() && isDaily() && !(cfg().label || "").includes("◷")}>
            <span>◷</span>
          </Show>
          <Show when={!flashed() && isInteg() && !(cfg().label || "").includes("↻")}>
            <span>↻</span>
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

  function renderContainerBlock(
    blockId: number,
    initialBlock: ContainerBlock,
    live: () => ContainerBlock,
    cfg: () => Record<string, string>,
  ) {
    const target = () => linkedContainerForBlock(cfg());
    const isDb = () => target()?.view_mode === "database";
    const linkedDbBlockId = createMemo(() => {
      if (!isDb() || cfg().inline !== "true") return null;
      const t = target();
      if (!t) return null;
      return dbBlockForContainer(t.id)?.id ?? null;
    });

    return (
      <Show
        when={!linkedDbBlockId()}
        fallback={
          <Show when={linkedDbBlockId()}>
            {(dbId) => {
              const initDb = props.allBlocks.find((x) => x.id === dbId());
              return (
                <Show when={initDb}>
                  <section
                    class="notion-db-block"
                    onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
                  >
                    {renderCollectionBase(initDb!, false, initialBlock)}
                  </section>
                </Show>
              );
            }}
          </Show>
        }
      >
        {(() => {
          const childCount = () => {
            const t = target();
            return t ? props.allNodes.filter((n) => n.parent_id === t.id).length : 0;
          };
          const iconStr = () => {
            const raw = target()?.props?.icon;
            if (typeof raw === "string" && raw.trim()) return raw.trim();
            return isDb() ? "⊞" : "▣";
          };
          return (
            <div
              class="notion-page-row"
              onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
            >
              <button
                type="button"
                class="notion-page-link"
                onClick={(e) => {
                  const t = target();
                  if (!t) return;
                  if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                    e.preventDefault();
                    props.onOpenNodeNewTab(t);
                  } else {
                    props.onOpenNode(t);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1 && props.onOpenNodeNewTab) {
                    const t = target();
                    if (t) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(t);
                    }
                  }
                }}
              >
                <span class="notion-page-icon">{iconStr()}</span>
                <span class="notion-page-title">
                  {target()?.title || cfg().title || "Container"}
                </span>
                <Show when={childCount() > 0}>
                  <span class="notion-page-meta">
                    {childCount()} {childCount() === 1 ? "item" : "items"}
                  </span>
                </Show>
              </button>
              <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  class="icon-btn block-dots-btn"
                  title={isDb() ? "Options (Turn into inline, open in new tab, delete)" : "Options"}
                  onClick={(e) => openBlockMenuFromButton(live(), e)}
                >
                  ⋯
                </button>
              </div>
            </div>
          );
        })()}
      </Show>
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

  function renderDocBlock(
    blockId: number,
    _initialBlock: ContainerBlock,
    live: () => ContainerBlock,
    cfg: () => Record<string, string>,
  ) {
    // Document block — clean frameless Notion page link row
    const docText = () => docTextForBlock(live(), cfg());
    const wordCount = () => {
      const trimmed = docText().trim();
      return trimmed ? trimmed.split(/\s+/).length : 0;
    };
    const docNode = () => {
      const nid = Number(cfg().node_id || 0);
      return nid > 0 ? (props.allNodes.find((n) => n.id === nid) ?? null) : null;
    };
    const docIcon = () => {
      const raw = docNode()?.props?.icon;
      if (typeof raw === "string" && raw.trim()) return raw.trim();
      return docNode()?.props?.source_format === "obsidian_canvas" ||
        docNode()?.props?.page_view === "canvas"
        ? "❖"
        : docNode()?.kind === "item"
          ? "◇"
          : "¶";
    };
    const isDocInline = () => cfg().display === "inline";

    return (
      <Show
        when={!isDocInline()}
        fallback={
          <div
            class="notion-inline-doc-card"
            onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
          >
            <div class="notion-inline-doc-head">
              <button
                type="button"
                class="notion-page-link"
                onClick={(e) => {
                  const inNewTab = e.metaKey || e.ctrlKey;
                  if (props.onOpenDocTile) {
                    if (inNewTab) e.preventDefault();
                    props.onOpenDocTile(live(), inNewTab);
                  } else {
                    props.onExpandBlock(blockId);
                  }
                }}
              >
                <span class="notion-page-icon doc">{docIcon()}</span>
                <span class="notion-page-title">{docNode()?.title || cfg().title || "Notes"}</span>
              </button>
              <div class="notion-row-actions" onPointerDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  class="ghost-tool"
                  title="Turn into separate clickable page link"
                  onClick={() => {
                    const nextCfg = parseFlatDcf(live().config_dcf);
                    nextCfg.display = "";
                    props.onCommitBlock({ ...live(), config_dcf: encodeFlatDcf(nextCfg) });
                  }}
                >
                  ⊟ As page
                </button>
                <button
                  type="button"
                  class="ghost-tool"
                  title="Open full page"
                  onClick={() => {
                    if (props.onOpenDocTile) props.onOpenDocTile(live(), false);
                    else props.onExpandBlock(blockId);
                  }}
                >
                  ⤢
                </button>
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
            <div class="notion-inline-doc-body">
              <Loading fallback={<div class="muted" style="padding: 8px 0">Loading note…</div>}>
                <ObsidianEditor
                  value={docText()}
                  mode={docModes()[blockId] ?? "live"}
                  compact={true}
                  vimMode={props.vimMode}
                  allNodes={props.allNodes}
                  currentNode={docNode() ?? undefined}
                  onOpenWikilink={props.onOpenWikilink}
                  onOpenNode={props.onOpenNode}
                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                  onModeChange={(m) => setDocModes({ ...docModes(), [blockId]: m })}
                  onChange={(next) => setDocDrafts({ ...docDrafts(), [blockId]: next })}
                  onSave={(next) => {
                    props.onSaveDocBlock(live(), next);
                    const copy = { ...docDrafts() };
                    delete copy[blockId];
                    setDocDrafts(copy);
                  }}
                />
              </Loading>
            </div>
          </div>
        }
      >
      <div
        class="notion-page-row"
        onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
      >
        <button
          type="button"
          class="notion-page-link"
          onClick={(e) => {
            const inNewTab = e.metaKey || e.ctrlKey;
            if (props.onOpenDocTile) {
              if (inNewTab) e.preventDefault();
              props.onOpenDocTile(live(), inNewTab);
            } else if (inNewTab && props.onOpenBlockNewTab) {
              e.preventDefault();
              props.onOpenBlockNewTab(live());
            } else {
              props.onExpandBlock(blockId);
            }
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              if (props.onOpenDocTile) props.onOpenDocTile(live(), true);
              else props.onOpenBlockNewTab?.(live());
            }
          }}
        >
          <span class="notion-page-icon doc">{docIcon()}</span>
          <span class="notion-page-title">{docNode()?.title || cfg().title || "Notes"}</span>
          <Show when={wordCount() > 0}>
            <span class="notion-page-meta">
              {wordCount()} {wordCount() === 1 ? "word" : "words"}
            </span>
          </Show>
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
      </Show>
    );
  }

  function renderExpandedBlock(expId: Accessor<number>) {
    const initialExp = blocksByIdMap().get(expId()) ?? expandedBlock()!;
    const blk = () => blocksByIdMap().get(expId()) ?? initialExp;
    const cfg = () => cfgOf(blk());
    const isDoc = () => blk().kind === "doc";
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
      const id = Number(cfg().node_id || 0);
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
              ← Back to {props.container.title}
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
                title="Move collection to another container or document"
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
                    ? (file) => props.onUploadFile!(file, docNode()?.id ?? props.container.id)
                    : undefined
                }
                onOpenWikilink={props.onOpenWikilink}
                onOpenNode={props.onOpenNode}
                onOpenNodeNewTab={props.onOpenNodeNewTab}
                onModeChange={(m) => setDocModes({ ...docModes(), [blk().id]: m })}
                onChange={(next) => setDocDrafts({ ...docDrafts(), [blk().id]: next })}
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
  props: GridCanvasProps;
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
  moveBlockToSection: (b: ContainerBlock, sectionId: number | null) => void;
  draggingBlockId: Accessor<number | null>;
  clearDragState: () => void;
  renderGutterGrip: (blockId: number) => JSX.Element;
}
