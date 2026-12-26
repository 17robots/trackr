import { For, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import {
  encodeFlatDcf,
  parseCollectionFields,
  parseFlatDcf,
  type PageBlock,
  type TrackrNode,
} from "../api";
import type { OpenDisplayMode } from "../NodePageView";
import { collectionRowView, isCollectionPage, PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "../pageView";
import { isPageTile, pageTileDisplay, pageTileTargetId, withTileDisplay, type TileDisplaySetting } from "../pageTile";
import type { BlockArrangement } from "./blockSurface";

export interface BlockContextMenuProps {
  block: PageBlock;
  left: number;
  top: number;
  blocks: PageBlock[];
  allBlocks: PageBlock[];
  isFullPageDb: boolean;
  arrangement: BlockArrangement;
  cfgOf: (b: PageBlock) => Record<string, string>;
  linkedPageForBlock: (cfg: Record<string, string>) => TrackrNode | null;
  collectionBlockForPage: (containerId: number) => PageBlock | null;
  onClose: () => void;
  onCommitBlock: (block: PageBlock) => void;
  onPromoteCollectionToModel?: (block: PageBlock) => void;
  /** Turns a collection block into its own collection page (core promote). */
  onPromoteCollectionBlock?: (block: PageBlock) => void;
  /** Turns a full-page collection back into an inline database inside its parent page. */
  onTurnIntoInlineDatabase?: (block: PageBlock) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenDocTile?: (block: PageBlock, inNewTab: boolean) => void;
  onOpenBlockNewTab?: (block: PageBlock) => void;
  onMoveCollectionBlock?: (block: PageBlock) => void;
  onMovePageNode?: (container: TrackrNode) => void;
  onEditBlock: (block: PageBlock) => void;
}

export function BlockContextMenu(props: BlockContextMenuProps) {
  const b = () => props.allBlocks.find((x) => x.id === props.block.id) ?? props.block;
  const cfg = () => props.cfgOf(b());
  const isCol = () => b().kind === "collection";
  const isTile = () => isPageTile(b());
  const linkedCont = () => (isTile() ? props.linkedPageForBlock(cfg()) : null);
  const isLinkedDb = () => isCollectionPage(linkedCont());
  // A tile of a collection page shown as a card shows the page's table.
  const isLinkedDbInline = () => isLinkedDb() && pageTileDisplay(cfg()) !== "link";
  const setTileDisplay = (display: TileDisplaySetting) => {
    const target = b();
    props.onClose();
    props.onCommitBlock({ ...target, config_dcf: encodeFlatDcf(withTileDisplay(target, display)) });
  };

  const currentCollectionPage = () =>
    isCol() && props.isFullPageDb
      ? props.linkedPageForBlock({ node_id: String(b().container_id) })
      : null;
  const fullPageDbParent = () => {
    const pid = currentCollectionPage()?.parent_id;
    return pid ? props.linkedPageForBlock({ node_id: String(pid) }) : null;
  };
  const fullPageDbParentTile = () => {
    if (!isCol() || !props.isFullPageDb) return null;
    const cid = b().container_id;
    const pid = currentCollectionPage()?.parent_id;
    return (
      props.allBlocks.find(
        (x) =>
          isPageTile(x) &&
          pageTileTargetId(props.cfgOf(x)) === cid &&
          (pid == null || x.container_id === pid),
      ) ?? null
    );
  };
  const canTurnIntoInlineDb = () =>
    isCol() &&
    props.isFullPageDb &&
    Boolean(
      props.onTurnIntoInlineDatabase ||
        fullPageDbParentTile() ||
        (fullPageDbParent() && props.onMoveCollectionBlock),
    );

  const colTargetBlock = (): PageBlock | null => {
    if (isCol()) return b();
    if (isLinkedDb() && linkedCont()) return props.collectionBlockForPage(linkedCont()!.id);
    return null;
  };

  const currentOpenIn = (): OpenDisplayMode => {
    const tb = colTargetBlock();
    if (!tb) return "center";
    const m = props.cfgOf(tb).open_in;
    return m === "side" || m === "full" ? m : "center";
  };

  const setCollectionOpenIn = (nextMode: OpenDisplayMode) => {
    const tb = colTargetBlock();
    if (!tb) return;
    const nextCfg = parseFlatDcf(tb.config_dcf);
    nextCfg.open_in = nextMode;
    props.onCommitBlock({ ...tb, config_dcf: encodeFlatDcf(nextCfg) });
  };

  const currentItemWidth = (): "standard" | "full" => {
    const tb = colTargetBlock();
    if (!tb) return "standard";
    return props.cfgOf(tb).item_width === "full" ? "full" : "standard";
  };

  const setCollectionItemWidth = (nextWidth: "standard" | "full") => {
    const tb = colTargetBlock();
    if (!tb) return;
    const nextCfg = parseFlatDcf(tb.config_dcf);
    nextCfg.item_width = nextWidth === "full" ? "full" : "standard";
    props.onCommitBlock({ ...tb, config_dcf: encodeFlatDcf(nextCfg) });
  };

  const currentRowView = (): PageView => {
    const tb = colTargetBlock();
    return (tb && collectionRowView(props.cfgOf(tb))) || "text";
  };

  const setCollectionRowView = (view: PageView) => {
    const tb = colTargetBlock();
    if (!tb) return;
    const nextCfg = parseFlatDcf(tb.config_dcf);
    nextCfg.item_surface = view;
    props.onCommitBlock({ ...tb, config_dcf: encodeFlatDcf(nextCfg) });
  };

  return (
    <Portal>
      <div
        class="mobile-sheet-backdrop"
        aria-hidden="true"
        onClick={(e) => {
          e.stopPropagation();
          props.onClose();
        }}
        onPointerDown={(e) => e.stopPropagation()}
      />
      <div
        class="base-popover block-context-menu"
        style={{
          position: "fixed",
          left: `${props.left}px`,
          top: `${props.top}px`,
          "min-width": "238px",
          "max-height": `${Math.max(160, window.innerHeight - props.top - 12)}px`,
          "overflow-y": "auto",
          "z-index": "120",
        }}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
      <Show when={colTargetBlock() !== null}>
        <div class="block-menu-open-in">
          <div class="popover-label" style="padding: 0 2px">
            Open entries in
          </div>
          <div class="doc-mode-pills" style="width: 100%">
            <button
              type="button"
              style="flex: 1"
              class={currentOpenIn() === "center" ? "ghost-pill active" : "ghost-pill"}
              title="Trello-style centered card modal"
              onClick={() => setCollectionOpenIn("center")}
            >
              ◫ Card
            </button>
            <button
              type="button"
              style="flex: 1"
              class={currentOpenIn() === "side" ? "ghost-pill active" : "ghost-pill"}
              title="Notion-style right side drawer"
              onClick={() => setCollectionOpenIn("side")}
            >
              ◧ Side
            </button>
            <button
              type="button"
              style="flex: 1"
              class={currentOpenIn() === "full" ? "ghost-pill active" : "ghost-pill"}
              title="Full Obsidian-style document page"
              onClick={() => setCollectionOpenIn("full")}
            >
              ⤢ Full
            </button>
          </div>
          <div class="popover-label" style="padding: 6px 2px 0">
            Page width
          </div>
          <div class="doc-mode-pills" style="width: 100%">
            <button
              type="button"
              style="flex: 1"
              class={currentItemWidth() === "standard" ? "ghost-pill active" : "ghost-pill"}
              title="Standard centered width for all pages & cards in this collection"
              onClick={() => setCollectionItemWidth("standard")}
            >
              Standard
            </button>
            <button
              type="button"
              style="flex: 1"
              class={currentItemWidth() === "full" ? "ghost-pill active" : "ghost-pill"}
              title="Full width for all pages & cards in this collection"
              onClick={() => setCollectionItemWidth("full")}
            >
              Full
            </button>
          </div>
          <div class="popover-label" style="padding: 6px 2px 0">
            Default view
          </div>
          <div class="doc-mode-pills" style="width: 100%; flex-wrap: wrap">
            <For each={PAGE_VIEWS}>
              {(view) => (
                <button
                  type="button"
                  style="flex: 1 1 45%"
                  class={currentRowView() === view ? "ghost-pill active" : "ghost-pill"}
                  title={`Open entries in the ${VIEW_NAMES[view]} view by default`}
                  onClick={() => setCollectionRowView(view)}
                >
                  {viewIcon(view)} {VIEW_NAMES[view]}
                </button>
              )}
            </For>
          </div>
        </div>
        <div class="popover-divider" />
      </Show>

      <Show when={(isCol() || isLinkedDbInline()) && !props.isFullPageDb}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            const nextCfg = parseFlatDcf(target.config_dcf);
            nextCfg.collapsed = nextCfg.collapsed === "true" ? "false" : "true";
            props.onClose();
            props.onCommitBlock({ ...target, config_dcf: encodeFlatDcf(nextCfg) });
          }}
        >
          <span>{cfg().collapsed === "true" ? "▾" : "▸"}</span>
          <span>{cfg().collapsed === "true" ? "Expand table" : "Collapse table"}</span>
        </button>
      </Show>

      <Show
        when={
          isCol() &&
          !cfg().model &&
          parseCollectionFields(cfg()).length > 0 &&
          props.onPromoteCollectionToModel
        }
      >
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            props.onClose();
            props.onPromoteCollectionToModel?.(target);
          }}
        >
          <span>❖</span>
          <span>Promote to shared model</span>
        </button>
      </Show>

      <Show when={isCol() && !props.isFullPageDb && props.onPromoteCollectionBlock}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            props.onClose();
            props.onPromoteCollectionBlock?.(target);
          }}
        >
          <span>⊞</span>
          <span>Turn into full page</span>
        </button>
      </Show>

      <Show when={canTurnIntoInlineDb()}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            const tile = fullPageDbParentTile();
            const parent = fullPageDbParent();
            props.onClose();
            if (props.onTurnIntoInlineDatabase) {
              props.onTurnIntoInlineDatabase(target);
              return;
            }
            if (tile) {
              const nextCfg = withTileDisplay(tile, "card");
              const srcCfg = cfg();
              if (!nextCfg.views_json && srcCfg.views_json) {
                nextCfg.views_json = srcCfg.views_json;
                if (srcCfg.active_view) nextCfg.active_view = srcCfg.active_view;
                if (srcCfg.view) nextCfg.view = srcCfg.view;
              }
              props.onCommitBlock({ ...tile, config_dcf: encodeFlatDcf(nextCfg) });
              return;
            }
            if (parent && props.onMoveCollectionBlock) {
              props.onMoveCollectionBlock(target);
            }
          }}
        >
          <span>⊟</span>
          <span>Turn into inline database</span>
        </button>
      </Show>

      <Show when={isLinkedDb()}>
        <button
          type="button"
          class="popover-item"
          onClick={() => setTileDisplay(isLinkedDbInline() ? "" : "card")}
        >
          <span>{isLinkedDbInline() ? "⊟" : "⊞"}</span>
          <span>{isLinkedDbInline() ? "Show as a link" : "Show its table here"}</span>
        </button>
      </Show>

      <Show when={isTile() && !isLinkedDb() && !props.isFullPageDb}>
        {(() => {
          const shown = () => pageTileDisplay(cfg());
          const setDisplay = setTileDisplay;
          return (
            <>
              <button
                type="button"
                class="popover-item"
                onClick={() => setDisplay(shown() === "link" ? "card" : "")}
              >
                <span>{shown() === "link" ? "¶" : "⊟"}</span>
                <span>{shown() === "link" ? "Show page text inline" : "Show as a link"}</span>
              </button>
              <Show when={shown() !== "link"}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => setDisplay(shown() === "seamless" ? "card" : "seamless")}
                >
                  <span>{shown() === "seamless" ? "⊞" : "¶"}</span>
                  <span>{shown() === "seamless" ? "Show in a card" : "Blend into the text"}</span>
                </button>
              </Show>
              <Show when={props.arrangement.mergeTile && linkedCont()}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    const page = linkedCont();
                    props.onClose();
                    if (page) props.arrangement.mergeTile?.(target, page);
                  }}
                >
                  <span>↙</span>
                  <span>Merge text into this page</span>
                </button>
              </Show>
            </>
          );
        })()}
      </Show>

      <Show when={(isCol() && !props.isFullPageDb) || isTile()}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            props.onClose();
            if (isPageTile(target) && props.onOpenDocTile) {
              props.onOpenDocTile(target, true);
            } else if (linkedCont()) {
              props.onOpenNodeNewTab?.(linkedCont()!);
            } else {
              props.onOpenBlockNewTab?.(target);
            }
          }}
        >
          <span>↗</span>
          <span>Open in new tab</span>
        </button>
      </Show>

      <Show when={!props.isFullPageDb}>
        {(() => {
          const pos = () => props.arrangement.place(b().id);
          const rowLen = () => pos()?.colCount ?? 1;
          const canPair = () => {
            const p = pos();
            return Boolean(p && rowLen() <= 1 && p.neighborCols !== null && p.neighborCols < 4);
          };
          return (
            <Show when={pos() !== null && (pos()!.canMoveUp || pos()!.canMoveDown || canPair() || rowLen() > 1 || props.arrangement.addText)}>
              <div class="popover-divider" />
              <Show when={props.arrangement.addText}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.addText?.(target);
                  }}
                >
                  <span>¶</span>
                  <span>Add text beside</span>
                </button>
              </Show>
              <Show when={props.arrangement.addTextBelow}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.addTextBelow?.(target);
                  }}
                >
                  <span>⬓</span>
                  <span>Add text below</span>
                </button>
              </Show>
              <Show when={pos()!.canMoveUp}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.moveVertical(target, -1);
                  }}
                >
                  <span>↑</span>
                  <span>Move up</span>
                  <span class="muted" style="margin-left: auto; font-size: 11px">Alt+↑</span>
                </button>
              </Show>
              <Show when={pos()!.canMoveDown}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.moveVertical(target, 1);
                  }}
                >
                  <span>↓</span>
                  <span>Move down</span>
                  <span class="muted" style="margin-left: auto; font-size: 11px">Alt+↓</span>
                </button>
              </Show>
              <Show when={canPair()}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.moveHorizontal(target, 1);
                  }}
                >
                  <span>◫</span>
                  <span>Pair side-by-side</span>
                  <span class="muted" style="margin-left: auto; font-size: 11px">Alt+→</span>
                </button>
              </Show>
              <Show when={rowLen() > 1}>
                <Show when={pos()!.colIdx > 0}>
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => {
                      const target = b();
                      props.onClose();
                      props.arrangement.moveHorizontal(target, -1);
                    }}
                  >
                    <span>←</span>
                    <span>Move column left</span>
                    <span class="muted" style="margin-left: auto; font-size: 11px">Alt+←</span>
                  </button>
                </Show>
                <Show when={pos()!.colIdx < rowLen() - 1}>
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => {
                      const target = b();
                      props.onClose();
                      props.arrangement.moveHorizontal(target, 1);
                    }}
                  >
                    <span>→</span>
                    <span>Move column right</span>
                    <span class="muted" style="margin-left: auto; font-size: 11px">Alt+→</span>
                  </button>
                </Show>
                <Show when={props.arrangement.setColumnWidth}>
                  <div class="block-menu-open-in" style="padding-top: 4px">
                    <div class="popover-label" style="padding: 0 2px">
                      Column width
                    </div>
                    <div class="doc-mode-pills" style="width: 100%">
                      <button
                        type="button"
                        style="flex: 1"
                        class="ghost-pill"
                        title="Narrow column (1/3 width)"
                        onClick={() => {
                          const target = b();
                          props.onClose();
                          props.arrangement.setColumnWidth?.(target, 4);
                        }}
                      >
                        1/3
                      </button>
                      <button
                        type="button"
                        style="flex: 1"
                        class="ghost-pill"
                        title="Half column (50/50 split)"
                        onClick={() => {
                          const target = b();
                          props.onClose();
                          props.arrangement.setColumnWidth?.(target, 6);
                        }}
                      >
                        1/2
                      </button>
                      <button
                        type="button"
                        style="flex: 1"
                        class="ghost-pill"
                        title="Wide column (2/3 width)"
                        onClick={() => {
                          const target = b();
                          props.onClose();
                          props.arrangement.setColumnWidth?.(target, 8);
                        }}
                      >
                        2/3
                      </button>
                      <button
                        type="button"
                        style="flex: 1"
                        class="ghost-pill"
                        title="Equalize all columns in this row"
                        onClick={() => {
                          const target = b();
                          props.onClose();
                          props.arrangement.equalizeRow(target);
                        }}
                      >
                        Equal
                      </button>
                    </div>
                  </div>
                </Show>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.makeFullWidth(target);
                  }}
                >
                  <span>⤢</span>
                  <span>Make full-width</span>
                </button>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.equalizeRow(target);
                  }}
                >
                  <span>⊞</span>
                  <span>Equalize column widths</span>
                </button>
              </Show>
            </Show>
          );
        })()}
      </Show>

      <Show
        when={
          (isCol() && props.onMoveCollectionBlock && !props.isFullPageDb) ||
          (linkedCont() !== null && props.onMovePageNode)
        }
      >
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            const cont = linkedCont();
            props.onClose();
            if (cont && props.onMovePageNode) {
              props.onMovePageNode(cont);
            } else if (isCol() && props.onMoveCollectionBlock) {
              props.onMoveCollectionBlock(target);
            }
          }}
        >
          <span>⇄</span>
          <span>Move to another parent…</span>
        </button>
      </Show>

      <button
        type="button"
        class="popover-item"
        onClick={() => {
          const target = b();
          const cont = linkedCont();
          props.onClose();
          if (isLinkedDbInline() && cont) {
            const inner = props.collectionBlockForPage(cont.id);
            props.onEditBlock(inner ?? target);
          } else {
            props.onEditBlock(target);
          }
        }}
      >
        <span>≡</span>
        <span>Settings</span>
      </button>

      <Show when={!props.isFullPageDb}>
        <div class="popover-divider" />
        <button
          type="button"
          class="popover-item danger-text"
          onClick={() => {
            const target = b();
            props.onClose();
            props.arrangement.remove(target.id);
          }}
        >
          <span>×</span>
          <span>Remove from page</span>
          <span class="muted" style="margin-left: auto; font-size: 11px">Del</span>
        </button>
      </Show>
      </div>
    </Portal>
  );
}
