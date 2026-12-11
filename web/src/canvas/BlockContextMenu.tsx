import { For, Show } from "solid-js";
import {
  encodeFlatDcf,
  parseCollectionFields,
  parseFlatDcf,
  type PageBlock,
  type TrackrNode,
} from "../api";
import type { OpenDisplayMode } from "../NodePageView";
import { collectionRowView, isCollectionPage, PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "../pageView";
import { isPageTile, pageTileDisplay, withTileDisplay, type TileDisplaySetting } from "../pageTile";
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
  onToggleCollectionPageMode: (block: PageBlock, toPage: boolean) => void;
  onTogglePageInlineMode: (block: PageBlock, toInline: boolean) => void;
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
  const isCol = () =>
    b().kind === "collection" || b().kind === "hoist";
  const isColPage = () => isCol() && cfg().display === "page";
  const isTile = () => isPageTile(b());
  const linkedCont = () => (isTile() ? props.linkedPageForBlock(cfg()) : null);
  const isLinkedDb = () => isCollectionPage(linkedCont());
  const isLinkedDbInline = () => isLinkedDb() && cfg().inline === "true";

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
    <div
      class="base-popover block-context-menu"
      style={{
        position: "fixed",
        left: `${props.left}px`,
        top: `${props.top}px`,
        "min-width": "238px",
        "z-index": "95",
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

      <Show when={isCol() && !props.isFullPageDb}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            const toPage = !isColPage();
            props.onClose();
            props.onToggleCollectionPageMode(target, toPage);
          }}
        >
          <span>{isColPage() ? "⊟" : "⊞"}</span>
          <span>{isColPage() ? "Turn into inline" : "Turn into full page"}</span>
        </button>
      </Show>

      <Show when={isLinkedDb()}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            const toInline = !isLinkedDbInline();
            props.onClose();
            props.onTogglePageInlineMode(target, toInline);
          }}
        >
          <span>{isLinkedDbInline() ? "⊞" : "⊟"}</span>
          <span>{isLinkedDbInline() ? "Turn into full page" : "Turn into inline"}</span>
        </button>
      </Show>

      <Show when={isTile() && !isLinkedDb() && !props.isFullPageDb}>
        {(() => {
          const shown = () => pageTileDisplay(cfg());
          const setDisplay = (display: TileDisplaySetting) => {
            const target = b();
            props.onClose();
            props.onCommitBlock({ ...target, config_dcf: encodeFlatDcf(withTileDisplay(target, display)) });
          };
          return (
            <>
              <button
                type="button"
                class="popover-item"
                onClick={() => setDisplay(shown() === "link" ? "inline" : "")}
              >
                <span>{shown() === "link" ? "¶" : "⊟"}</span>
                <span>{shown() === "link" ? "Show page text inline" : "Show as a link"}</span>
              </button>
              <Show when={shown() !== "link"}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => setDisplay(shown() === "seamless" ? "inline" : "seamless")}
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

      <Show when={b().kind !== "section" && !props.isFullPageDb}>
        {(() => {
          const curSecId = () => Number(cfg().section_id || 0);
          const availSections = () =>
            props.blocks.filter((s) => s.kind === "section" && s.id !== curSecId());
          return (
            <>
              <Show when={curSecId() > 0}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.arrangement.moveToSection(target, null);
                  }}
                >
                  <span>↑</span>
                  <span>Move out of section</span>
                  <span class="muted" style="margin-left: auto; font-size: 11px">Alt+←</span>
                </button>
              </Show>
              <For each={availSections()}>
                {(sec) => (
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => {
                      const target = b();
                      props.onClose();
                      props.arrangement.moveToSection(target, sec.id);
                    }}
                  >
                    <span>▾</span>
                    <span>Move to: {props.cfgOf(sec).title || "Section"}</span>
                  </button>
                )}
              </For>
            </>
          );
        })()}
      </Show>

      <Show when={!props.isFullPageDb && !cfg().section_id}>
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

      <Show when={b().kind !== "section"}>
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
      </Show>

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
  );
}
