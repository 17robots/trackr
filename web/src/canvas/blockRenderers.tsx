import { createMemo, createSignal, For, lazy, Loading, Show, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import {
  computeBacklinks,
  encodeFlatDcf,
  isInternalPropKey,
  parseFlatDcf,
  type PageBlock,
  type TrackrNode,
} from "../api";
import { isCanvasPageNode } from "../canvasDiagram";
import { getNodeTreeIndex } from "../formulas";
import type { ObsidianMode } from "../ObsidianEditor";
import type { BlockSurfaceProps } from "./blockSurface";
import type { CollectionBlockActions } from "./collectionBlocks";
import { ObsidianEditor } from "./lazyObsidianEditor";
import { isCollectionPage, pageIcon } from "../pageView";
import { isPageTile, pageTileDisplay, pageTileTargetId, withTileDisplay, type TileDisplaySetting } from "../pageTile";
import { reportIdOfButton } from "../reports";
import { WikilinkText } from "../WikilinkText";

const CanvasDiagramView = lazy(() => import("../CanvasDiagramView"), {
  export: "CanvasDiagramView",
});
const MetricBlock = lazy(() => import("../dashboard/MetricBlock"), {
  export: "MetricBlock",
});
const QueryBlock = lazy(() => import("../dashboard/QueryBlock"), {
  export: "QueryBlock",
});
const TasksBlock = lazy(() => import("../dashboard/TasksBlock"), {
  export: "TasksBlock",
});
const FormBlock = lazy(() => import("../dashboard/FormBlock"), {
  export: "FormBlock",
});

// The one renderer for every block kind, in the rows of a text page and on a
// collection page: button, collection and page tile, and the
// expanded single-block view, with the per-block drafts and editor modes they
// keep.
export function createBlockRenderers(deps: BlockRendererDeps) {
  const {
    props,
    blocksByIdMap,
    nodesByIdMap,
    cfgOf,
    expandedBlock,
    openBlockMenuFromButton,
    openBlockMenuFromContext,
    renderCollectionBase,
    collections,
  } = deps;
  const { linkedPageForBlock, collectionBlockForPage } = collections;

  // Per-block independent doc draft & editor mode maps
  const [docDrafts, setDocDrafts] = createSignal<Record<number, string>>({});
  const [docModes, setDocModes] = createSignal<Record<number, ObsidianMode>>({});
  // The button that just ran
  const [btnFlashId, setBtnFlashId] = createSignal<number | null>(null);

  function docTextForBlock(b: PageBlock, cfg: Record<string, string>): string {
    const draft = docDrafts()[b.id];
    if (draft !== undefined) return draft;
    const nodeId = pageTileTargetId(cfg);
    if (nodeId > 0) {
      const target = nodesByIdMap().get(nodeId);
      if (target) return target.body_md;
    }
    return "";
  }

  /** The page a tile's editor types in, for its undo steps once the editor is gone. */
  function tileUndoTarget(b: PageBlock) {
    const nodeId = pageTileTargetId(cfgOf(b));
    if (nodeId <= 0) return undefined;
    const title = nodesByIdMap().get(nodeId)?.title ?? "Page";
    return { pageId: nodeId, label: `Edit "${title}"`, bodyFor: (doc: string) => doc };
  }

  function docModeForBlock(b: PageBlock): ObsidianMode {
    return docModes()[b.id] ?? "live";
  }

  function renderDocModeToggle(b: PageBlock, mode: ObsidianMode) {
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

  function renderBlockInner(blockId: number, initialBlock: PageBlock): JSX.Element {
    const live = () => blocksByIdMap().get(blockId) ?? initialBlock;
    const cfg = () => cfgOf(live());

    if (initialBlock.kind === "button") return renderButtonBlock(blockId, live, cfg);
    if (initialBlock.kind === "metric") {
      return (
        <Loading fallback={<div class="dash-kpi-card muted">Loading KPI…</div>}>
          <MetricBlock
            block={live()}
            cfg={cfg()}
            allNodes={props.allNodes}
            allBlocks={props.allBlocks}
            hostNodeId={props.page.id}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onEditBlock={props.onEditBlock}
            onOpenMenu={(blk, el) => openBlockMenuFromButton(blk, { currentTarget: el, stopPropagation() {} } as unknown as MouseEvent & { currentTarget: HTMLElement })}
            onContextMenu={openBlockMenuFromContext}
          />
        </Loading>
      );
    }
    if (initialBlock.kind === "query") {
      return (
        <Loading fallback={<div class="dash-query-card muted">Loading search…</div>}>
          <QueryBlock
            block={live()}
            cfg={cfg()}
            allNodes={props.allNodes}
            allBlocks={props.allBlocks}
            hostNodeId={props.page.id}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onEditBlock={props.onEditBlock}
            onOpenMenu={(blk, el) => openBlockMenuFromButton(blk, { currentTarget: el, stopPropagation() {} } as unknown as MouseEvent & { currentTarget: HTMLElement })}
            onContextMenu={openBlockMenuFromContext}
          />
        </Loading>
      );
    }
    if (initialBlock.kind === "tasks") {
      return (
        <Loading fallback={<div class="dash-tasks-card muted">Loading tasks…</div>}>
          <TasksBlock
            block={live()}
            cfg={cfg()}
            hostNode={props.page}
            allNodes={props.allNodes}
            allBlocks={props.allBlocks}
            onOpenNode={props.onOpenNode}
            onOpenNodeNewTab={props.onOpenNodeNewTab}
            onUpdateBody={(target, body) => props.onUpdateBody(target, body)}
            onEditBlock={props.onEditBlock}
            onOpenMenu={(blk, el) => openBlockMenuFromButton(blk, { currentTarget: el, stopPropagation() {} } as unknown as MouseEvent & { currentTarget: HTMLElement })}
            onContextMenu={openBlockMenuFromContext}
          />
        </Loading>
      );
    }
    if (initialBlock.kind === "form") {
      return (
        <Loading fallback={<div class="dash-form-card muted">Loading form…</div>}>
          <FormBlock
            block={live()}
            cfg={cfg()}
            hostNode={props.page}
            allBlocks={props.allBlocks}
            formsByModel={props.formsByModel}
            automations={props.automations}
            onQuickCreate={props.onQuickCreate}
            onRunAutomationWithInputs={props.onRunAutomationWithInputs}
            onEditBlock={props.onEditBlock}
            onOpenMenu={(blk, el) => openBlockMenuFromButton(blk, { currentTarget: el, stopPropagation() {} } as unknown as MouseEvent & { currentTarget: HTMLElement })}
            onContextMenu={openBlockMenuFromContext}
          />
        </Loading>
      );
    }
    if (initialBlock.kind === "collection") {
      return renderCollectionBlock(blockId, initialBlock, live, cfg);
    }
    return renderPageTile(blockId, initialBlock, live, cfg);
  }

  function renderButtonBlock(blockId: number, live: () => PageBlock, cfg: () => Record<string, string>) {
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

  function renderCollectionBlock(
    blockId: number,
    initialBlock: PageBlock,
    live: () => PageBlock,
    cfg: () => Record<string, string>,
  ) {
    return (
      <section
        class="notion-db-block"
        onContextMenu={(e) => openBlockMenuFromContext(live(), e)}
      >
        {renderCollectionBase(initialBlock, false)}
      </section>
    );
  }

  // One tile for every page a page shows (its one key `display`). A collection
  // page shown as a card shows its table; any other page shown as a card or
  // blended in shows its text in an editor (or a diagram page's diagram);
  // otherwise it is a link row.
  function renderPageTile(
    blockId: number,
    initialBlock: PageBlock,
    live: () => PageBlock,
    cfg: () => Record<string, string>,
  ) {
    const target = () => linkedPageForBlock(cfg());
    const linkedDbBlockId = createMemo(() => {
      const t = target();
      if (!t || !isCollectionPage(t) || pageTileDisplay(cfg()) === "link") return null;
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
      return t ? (getNodeTreeIndex(props.allNodes).byParent.get(t.id)?.length ?? 0) : 0;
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
        data-preview-node-id={target()?.id}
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
                  undoTarget={tileUndoTarget(live())}
                  onOpenWikilink={props.onOpenWikilink}
                  onOpenNode={props.onOpenNode}
                  onOpenNodeNewTab={props.onOpenNodeNewTab}
                  onModeChange={(m) => setDocModes((prev) => ({ ...prev, [blockId]: m }))}
                  onChange={(next) => setDocDrafts((prev) => ({ ...prev, [blockId]: next }))}
                  onSave={(next) => {
                    props.onSaveDocBlock(live(), next);
                    setDocDrafts((prev) => {
                      const copy = { ...prev };
                      delete copy[blockId];
                      return copy;
                    });
                  }}
                />
              </Loading>
            }
          >
            {(page) => {
              let wrapEl: HTMLDivElement | undefined;
              const savedHeight = () => {
                const n = Number(cfg().height);
                return Number.isFinite(n) && n >= 260 && n <= 920 ? Math.round(n) : undefined;
              };
              const startResize = (e: PointerEvent) => {
                if (!wrapEl) return;
                e.preventDefault();
                e.stopPropagation();
                const startY = e.clientY;
                const startH = wrapEl.getBoundingClientRect().height;
                let lastH = startH;
                const onMove = (ev: PointerEvent) => {
                  if (!wrapEl) return;
                  const nextH = Math.max(260, Math.min(920, Math.round(startH + (ev.clientY - startY))));
                  lastH = nextH;
                  wrapEl.style.height = `${nextH}px`;
                };
                const onUp = () => {
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  if (Math.round(lastH) !== Math.round(startH)) {
                    const fresh = live();
                    const nextCfg = parseFlatDcf(fresh.config_dcf);
                    nextCfg.height = String(Math.round(lastH));
                    props.onCommitBlock({ ...fresh, config_dcf: encodeFlatDcf(nextCfg) });
                  }
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
              };
              return (
                <div
                  ref={wrapEl}
                  class="doc-embedded-diagram-wrap"
                  style={savedHeight() ? { height: `${savedHeight()}px` } : undefined}
                >
                  <Loading fallback={<div class="muted" style="padding: 16px">Loading diagram…</div>}>
                    <CanvasDiagramView
                      nodeId={page().id}
                      title={page().title}
                      bodyMd={page().body_md}
                      allNodes={props.allNodes}
                      inline={true}
                      onSaveBody={(next) => props.onUpdateBody(page(), next, "typed")}
                      onSaveLinkedNodeBody={(n, next) => props.onUpdateBody(n, next, "typed")}
                      onOpenNode={(n, inNewTab) => {
                        if (inNewTab && props.onOpenNodeNewTab) props.onOpenNodeNewTab(n);
                        else props.onOpenNode(n);
                      }}
                      onOpenWikilink={props.onOpenWikilink}
                      onHydrateNode={props.onHydrateNode}
                    />
                  </Loading>
                  <div
                    class="doc-embedded-diagram-resizer"
                    title="Drag to resize inline canvas height"
                    onPointerDown={startResize}
                  />
                </div>
              );
            }}
          </Show>
        </div>
      </div>
    );

    return (
      <Show
        when={linkedDbBlockId()}
        keyed
        fallback={<Show when={display() !== "link" && target()} fallback={linkRow()}>{inlinePage()}</Show>}
      >
        {(dbId) => {
          const initDb = props.allBlocks.find((x) => x.id === dbId);
          return (
            <Show when={initDb}>
              <section class="notion-db-block" onContextMenu={(e) => openBlockMenuFromContext(live(), e)}>
                {renderCollectionBase(initDb!, false, live())}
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
          const id = blk().id;
          props.onSaveDocBlock(blk(), draft);
          setDocDrafts((prev) => {
            const copy = { ...prev };
            delete copy[id];
            return copy;
          });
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
                blk().kind === "collection" &&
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
                undoTarget={tileUndoTarget(blk())}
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
                  const id = blk().id;
                  props.onSaveDocBlock(blk(), next);
                  setDocDrafts((prev) => {
                    const copy = { ...prev };
                    delete copy[id];
                    return copy;
                  });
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
  blocksByIdMap: Accessor<Map<number, PageBlock>>;
  nodesByIdMap: Accessor<Map<number, TrackrNode>>;
  cfgOf: (b: PageBlock) => Record<string, string>;
  expandedBlock: Accessor<PageBlock | null>;
  openBlockMenuFromButton: (block: PageBlock, ev: MouseEvent) => void;
  openBlockMenuFromContext: (block: PageBlock, ev: MouseEvent) => void;
  renderCollectionBase: (
    initialBlock: PageBlock,
    expanded: boolean,
    hostBlock?: PageBlock,
  ) => JSX.Element;
  collections: CollectionBlockActions;
}
