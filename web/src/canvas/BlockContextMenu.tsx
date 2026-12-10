import { For, Show } from "solid-js";
import {
  encodeFlatDcf,
  parseCollectionFields,
  parseFlatDcf,
  type ContainerBlock,
  type TrackrNode,
} from "../api";
import type { LayoutRow } from "../gridLayout";
import type { OpenDisplayMode } from "../NodePageView";
import { isCollectionPage } from "../pageView";
import { isPageTile } from "../pageTile";

export interface BlockContextMenuProps {
  block: ContainerBlock;
  left: number;
  top: number;
  blocks: ContainerBlock[];
  allBlocks: ContainerBlock[];
  isFullPageDb: boolean;
  layoutRows: LayoutRow[];
  cfgOf: (b: ContainerBlock) => Record<string, string>;
  linkedContainerForBlock: (cfg: Record<string, string>) => TrackrNode | null;
  dbBlockForContainer: (containerId: number) => ContainerBlock | null;
  findBlockCoords: (
    rows: LayoutRow[],
    blockId: number,
  ) => { rowIdx: number; colIdx: number; stackIdx: number } | null;
  onClose: () => void;
  onCommitBlock: (block: ContainerBlock) => void;
  onPromoteCollectionToModel?: (block: ContainerBlock) => void;
  onToggleCollectionPageMode: (block: ContainerBlock, toPage: boolean) => void;
  onToggleContainerInlineMode: (block: ContainerBlock, toInline: boolean) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenDocTile?: (block: ContainerBlock, inNewTab: boolean) => void;
  onOpenBlockNewTab?: (block: ContainerBlock) => void;
  onMoveBlockToSection: (block: ContainerBlock, sectionId: number | null) => void;
  onMoveVertical: (block: ContainerBlock, dir: -1 | 1) => void;
  onMoveHorizontal: (block: ContainerBlock, dir: -1 | 1) => void;
  onMakeFullWidth: (block: ContainerBlock) => void;
  onEqualizeRowColumns: (rowIdx: number) => void;
  onMoveCollectionBlock?: (block: ContainerBlock) => void;
  onMoveContainerNode?: (container: TrackrNode) => void;
  onEditBlock: (block: ContainerBlock) => void;
  onDeleteBlock: (blockId: number) => void;
}

export function BlockContextMenu(props: BlockContextMenuProps) {
  const b = () => props.allBlocks.find((x) => x.id === props.block.id) ?? props.block;
  const cfg = () => props.cfgOf(b());
  const isCol = () =>
    b().kind === "collection" || b().kind === "hoist" || b().kind === "containers";
  const isColPage = () => isCol() && cfg().display === "page";
  const isTile = () => isPageTile(b());
  const linkedCont = () => (isTile() ? props.linkedContainerForBlock(cfg()) : null);
  const isLinkedDb = () => isCollectionPage(linkedCont());
  const isLinkedDbInline = () => isLinkedDb() && cfg().inline === "true";

  const colTargetBlock = (): ContainerBlock | null => {
    if (isCol()) return b();
    if (isLinkedDb() && linkedCont()) return props.dbBlockForContainer(linkedCont()!.id);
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

  const currentItemSurface = (): "doc" | "grid" => {
    const tb = colTargetBlock();
    if (!tb) return "doc";
    const c = props.cfgOf(tb);
    if (c.item_surface === "grid" || c.item_surface === "doc") return c.item_surface;
    return c.item_kind === "container" ? "grid" : "doc";
  };

  const setCollectionItemSurface = (nextSurface: "doc" | "grid") => {
    const tb = colTargetBlock();
    if (!tb) return;
    const nextCfg = parseFlatDcf(tb.config_dcf);
    nextCfg.item_surface = nextSurface;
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
          <div class="doc-mode-pills" style="width: 100%">
            <button
              type="button"
              style="flex: 1"
              class={currentItemSurface() === "doc" ? "ghost-pill active" : "ghost-pill"}
              title="Open entries in text-first Page view by default"
              onClick={() => setCollectionItemSurface("doc")}
            >
              ¶ Page
            </button>
            <button
              type="button"
              style="flex: 1"
              class={currentItemSurface() === "grid" ? "ghost-pill active" : "ghost-pill"}
              title="Open entries in Layout view by default"
              onClick={() => setCollectionItemSurface("grid")}
            >
              ▣ Layout
            </button>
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
            props.onToggleContainerInlineMode(target, toInline);
          }}
        >
          <span>{isLinkedDbInline() ? "⊞" : "⊟"}</span>
          <span>{isLinkedDbInline() ? "Turn into full page" : "Turn into inline"}</span>
        </button>
      </Show>

      <Show when={isTile() && !isLinkedDb() && !props.isFullPageDb}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            const isInline = cfg().display === "inline";
            props.onClose();
            const nextCfg = parseFlatDcf(target.config_dcf);
            nextCfg.display = isInline ? "" : "inline";
            props.onCommitBlock({ ...target, config_dcf: encodeFlatDcf(nextCfg) });
          }}
        >
          <span>{cfg().display === "inline" ? "⊟" : "¶"}</span>
          <span>{cfg().display === "inline" ? "Show as a link" : "Show page text inline"}</span>
        </button>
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
                    props.onMoveBlockToSection(target, null);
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
                      props.onMoveBlockToSection(target, sec.id);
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
          const rows = () => props.layoutRows;
          const pos = () => props.findBlockCoords(rows(), b().id);
          const rowLen = () => (pos() ? rows()[pos()!.rowIdx].length : 1);
          const canPair = () => {
            const p = pos();
            if (!p || rowLen() > 1) return false;
            const neighborIdx = p.rowIdx > 0 ? p.rowIdx - 1 : p.rowIdx + 1;
            return Boolean(rows()[neighborIdx] && rows()[neighborIdx].length < 4);
          };
          return (
            <Show when={pos() !== null && (rows().length > 1 || rowLen() > 1)}>
              <div class="popover-divider" />
              <Show when={pos()!.rowIdx > 0}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.onMoveVertical(target, -1);
                  }}
                >
                  <span>↑</span>
                  <span>Move up</span>
                  <span class="muted" style="margin-left: auto; font-size: 11px">Alt+↑</span>
                </button>
              </Show>
              <Show when={pos()!.rowIdx < rows().length - 1}>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const target = b();
                    props.onClose();
                    props.onMoveVertical(target, 1);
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
                    props.onMoveHorizontal(target, 1);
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
                      props.onMoveHorizontal(target, -1);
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
                      props.onMoveHorizontal(target, 1);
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
                    props.onMakeFullWidth(target);
                  }}
                >
                  <span>⤢</span>
                  <span>Make full-width</span>
                </button>
                <button
                  type="button"
                  class="popover-item"
                  onClick={() => {
                    const p = pos();
                    props.onClose();
                    if (p) props.onEqualizeRowColumns(p.rowIdx);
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
          (linkedCont() !== null && props.onMoveContainerNode)
        }
      >
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const target = b();
            const cont = linkedCont();
            props.onClose();
            if (cont && props.onMoveContainerNode) {
              props.onMoveContainerNode(cont);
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
              const inner = props.dbBlockForContainer(cont.id);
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
            props.onDeleteBlock(target.id);
          }}
        >
          <span>×</span>
          <span>Remove from page</span>
        </button>
      </Show>
    </div>
  );
}
