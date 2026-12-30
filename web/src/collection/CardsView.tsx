import { createEffect, createMemo, createUniqueId, For, onCleanup, Show, type Element as SolidElement } from "solid-js";
import type { TrackrNode } from "../api";
import { clearPinnedViewBodyIds, setPinnedViewBodyIds } from "../app/workspaceData";
import { isNodeBodyOmitted, resolveNodeBody } from "../app/nodeBodyStore";
import type { Automation } from "../automations/model";
import { stripAllEmbedMarkers } from "../docEmbeds";
import {
  extractFirstBodyImage,
  resolveCardThumbnail,
  resolveCoverValue,
  type ResolvedCover,
} from "../pageCovers";
import { createSetSelector, shallowArrayEqual } from "../reactive";
import {
  VIRTUAL_TABLE_MIN_ROWS,
  virtualSliceWindow,
  type CardPreviewSource,
  type ExtendedCardSize,
} from "./collectionHelpers";
import { createElementScrollWindow } from "./tableVirtualization";
import { rowActionNeedsIcon } from "./rowActions";
import { IconPlay } from "../Icons";

export interface CardsViewProps {
  visibleNodes: TrackrNode[];
  selectedIdSet?: Set<number>;
  onToggleSelect?: (id: number, shiftKey?: boolean) => void;
  previewCols: string[];
  hasFilters?: boolean;
  onClearFilters?: () => void;
  blobBaseUrl?: string;
  cardSize: ExtendedCardSize;
  previewSource?: CardPreviewSource;
  imageField?: string;
  fitImage?: boolean;
  showExcerpt: boolean;
  addLabel?: string;
  canQuickCreate: boolean;
  quickAddOpen?: boolean;
  onOpenQuickAdd?: () => void;
  quickAddText: string;
  focusedNodeId?: number | null;
  isRowFocused: (id: number) => boolean;
  isCellFocused: (key: string) => boolean;
  onSetQuickAddInputRef: (el: HTMLInputElement) => void;
  onQuickAddTextChange: (val: string) => void;
  onSubmitQuickAdd: (e: SubmitEvent) => void;
  onQuickAddKeyDown: (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => void;
  onFocusRow: (id: number) => void;
  onFocusCell: (id: number, colIdx: number) => void;
  onOpenNodeWithEvent: (node: TrackrNode, e: MouseEvent) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenRowContextMenu: (node: TrackrNode, e: MouseEvent) => void;
  onStartItemDrag?: (node: TrackrNode, e: DragEvent) => void;
  onEndItemDrag?: () => void;
  renderEditableTitle: (node: TrackrNode) => SolidElement;
  renderEditablePropChip: (node: TrackrNode, col: string, showLabel: boolean) => SolidElement;
  highlightClassFor?: (id: number) => string;
  rowActionsForNode?: (node: TrackrNode) => Automation[];
  onRunRowAction?: (automation: Automation, node: TrackrNode) => void;
  onHydrateNode?: (nodeId: number) => void;
}

export function CardsView(props: CardsViewProps) {
  const cardsScroll = createElementScrollWindow({
    enabled: () => props.visibleNodes.length >= VIRTUAL_TABLE_MIN_ROWS,
  });

  const virtualCardsWindow = createMemo(
    () => {
      const nodes = props.visibleNodes;
      if (nodes.length < VIRTUAL_TABLE_MIN_ROWS) {
        return { items: nodes, topPad: 0, bottomPad: 0 };
      }
      const minCardW = props.cardSize === "lg" ? 290 : props.cardSize === "sm" ? 168 : 220;
      const cols = Math.max(1, Math.floor((cardsScroll.containerWidth() + 12) / (minCardW + 12)));
      const rowH = props.cardSize === "lg" ? 240 : props.cardSize === "sm" ? 150 : 185;
      const fid = props.focusedNodeId;
      const focusIdx =
        fid !== undefined
          ? fid !== null
            ? nodes.findIndex((n) => n.id === fid)
            : -1
          : nodes.findIndex((n) => props.isRowFocused(n.id));
      return virtualSliceWindow(
        nodes,
        cardsScroll.viewportHeight(),
        cardsScroll.scrollTop(),
        focusIdx,
        VIRTUAL_TABLE_MIN_ROWS,
        rowH,
        cols,
      );
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  const previewSource = (): CardPreviewSource => props.previewSource ?? "cover";

  function resolvePreviewForCard(n: TrackrNode): ResolvedCover | null {
    const src = previewSource();
    if (src === "none") return null;
    if (src === "body") {
      const bodyImg = extractFirstBodyImage(n.body_md, props.blobBaseUrl);
      return bodyImg ? { kind: "image", url: bodyImg, raw: bodyImg } : null;
    }
    if (src === "image_prop") {
      const field = (props.imageField || "").trim();
      if (field) {
        return resolveCoverValue(n.props[field], props.blobBaseUrl);
      }
      for (const [k, v] of Object.entries(n.props)) {
        if (k === "cover" || k.startsWith("_")) continue;
        const resolved = resolveCoverValue(v, props.blobBaseUrl);
        if (resolved) return resolved;
      }
      return null;
    }
    return resolveCardThumbnail(n, props.blobBaseUrl);
  }

  function coverPosStyleFor(n: TrackrNode): string | undefined {
    const raw = n.props._cover_pos;
    if (raw === undefined || raw === null || raw === "") return undefined;
    const num = Number(raw);
    if (Number.isFinite(num)) return `50% ${Math.max(0, Math.min(100, num))}%`;
    return undefined;
  }

  // Hydrate body_omitted cards in the virtualized window (bounded & pinned against LRU eviction)
  // when excerpts are enabled OR when card covers may come from body images.
  const CARDS_HYDRATE_MAX = 60;
  const pinScope = `cards:${createUniqueId()}`;
  onCleanup(() => clearPinnedViewBodyIds(pinScope));
  createEffect(
    () => {
      const src = previewSource();
      const needsBody = props.showExcerpt || src === "body" || src === "cover";
      if (!needsBody) return { pinnedIds: [] as number[], fetchIds: [] as number[] };
      const items = virtualCardsWindow().items;
      const limit = Math.min(items.length, CARDS_HYDRATE_MAX);
      const pinnedIds: number[] = [];
      const fetchIds: number[] = [];
      for (let i = 0; i < limit; i++) {
        const n = items[i];
        if (props.showExcerpt || src === "body" || !resolveCoverValue(n.props.cover, props.blobBaseUrl)) {
          pinnedIds.push(n.id);
          if (isNodeBodyOmitted(n)) fetchIds.push(n.id);
        }
      }
      return { pinnedIds, fetchIds };
    },
    ({ pinnedIds, fetchIds }) => {
      setPinnedViewBodyIds(pinScope, pinnedIds);
      if (!props.onHydrateNode || fetchIds.length === 0) return;
      for (const id of fetchIds) props.onHydrateNode(id);
    },
  );

  const EMPTY_SELECTED_IDS: ReadonlySet<number> = new Set();
  const isRowSelected = createSetSelector(() => props.selectedIdSet ?? EMPTY_SELECTED_IDS);

  return (
    <div
      class={
        props.cardSize === "lg"
          ? "cards-view large"
          : props.cardSize === "sm"
            ? "cards-view small"
            : "cards-view"
      }
      ref={(el) => cardsScroll.setEl(el)}
    >
      <Show when={virtualCardsWindow().topPad > 0}>
        <div
          aria-hidden="true"
          style={`grid-column: 1 / -1; height: ${virtualCardsWindow().topPad}px`}
        />
      </Show>
      <For each={virtualCardsWindow().items}>
        {(n) => {
          const isChecked = () => isRowSelected(n.id);
          const thumb = createMemo(() => resolvePreviewForCard(n));
          const coverPos = () => coverPosStyleFor(n);
          const rowActions = createMemo(() =>
            props.onRunRowAction ? (props.rowActionsForNode?.(n) ?? []) : [],
          );
          const excerpt = createMemo(() => {
            if (!props.showExcerpt || isNodeBodyOmitted(n)) return "";
            const stripped = stripAllEmbedMarkers(resolveNodeBody(n));
            return stripped ? stripped.replace(/^#+\s*/gm, "").trim().slice(0, 120) : "";
          });
          return (
            <div
              data-item-id={n.id}
              draggable="true"
              class={[
                "base-card",
                thumb() ? "has-cover" : "",
                isChecked() ? "row-selected" : "",
                props.isRowFocused(n.id) ? "row-focused" : "",
                props.highlightClassFor?.(n.id) ?? "",
              ]
                .filter(Boolean)
                .join(" ")}
              onDragStart={(e) => {
                const t = e.target instanceof HTMLElement ? e.target : null;
                if (t && (t.isContentEditable || t.closest("input, textarea, select"))) {
                  e.preventDefault();
                  return;
                }
                props.onStartItemDrag?.(n, e);
              }}
              onDragEnd={() => props.onEndItemDrag?.()}
              onClick={(e) => {
                props.onFocusRow(n.id);
                props.onOpenNodeWithEvent(n, e);
              }}
              onAuxClick={(e) => {
                if (e.button === 1 && props.onOpenNodeNewTab) {
                  e.preventDefault();
                  props.onOpenNodeNewTab(n);
                }
              }}
              onContextMenu={(e) => props.onOpenRowContextMenu(n, e)}
            >
              <Show when={thumb()}>
                {(cov) => (
                  <div
                    class="base-card-cover"
                    style={cov().kind === "gradient" ? { background: (cov() as { kind: "gradient"; css: string }).css } : undefined}
                  >
                    <Show when={cov().kind === "image"}>
                      <img
                        class={
                          props.fitImage
                            ? "base-card-cover-img fit-contain"
                            : "base-card-cover-img"
                        }
                        src={(cov() as { kind: "image"; url: string }).url}
                        style={coverPos() ? { "object-position": coverPos() } : undefined}
                        alt=""
                        loading="lazy"
                        decoding="async"
                      />
                    </Show>
                  </div>
                )}
              </Show>
              <div class="base-card-head">
                <div
                  data-col-idx={0}
                  class={
                    props.isCellFocused(`${n.id}:0`)
                      ? "base-card-title cell-focused"
                      : "base-card-title"
                  }
                >
                  {props.renderEditableTitle(n)}
                </div>
                <Show when={props.onToggleSelect}>
                  <input
                    type="checkbox"
                    class={isChecked() ? "row-check-box visible" : "row-check-box"}
                    checked={isChecked()}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      props.onToggleSelect?.(n.id, e.shiftKey);
                    }}
                    onChange={() => {}}
                  />
                </Show>
              </div>
              <Show when={excerpt()}>
                {(text) => <div class="base-card-excerpt">{text()}</div>}
              </Show>
              <Show when={props.previewCols.length > 0}>
                <div class="card-props-wrap">
                  <For each={props.previewCols}>
                    {(col, idx) => (
                      <span
                        data-col-idx={idx() + 1}
                        class={
                          props.isCellFocused(`${n.id}:${idx() + 1}`)
                            ? "list-chip-slot cell-focused"
                            : "list-chip-slot"
                        }
                        onClick={() => props.onFocusCell(n.id, idx() + 1)}
                      >
                        {props.renderEditablePropChip(n, col, true)}
                      </span>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={rowActions().length > 0}>
                <div class="row-actions-strip card-row-actions" onClick={(e) => e.stopPropagation()}>
                  <For each={rowActions()}>
                    {(a) => (
                      <button
                        type="button"
                        class="row-action-btn"
                        title={a.description || `Run “${a.name}” on ${n.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onRunRowAction?.(a, n);
                        }}
                      >
                        <Show when={rowActionNeedsIcon(a.name)}>
                          <span class="row-action-glyph"><IconPlay size={10} /></span>
                        </Show>
                        <span>{a.name}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
      <Show when={virtualCardsWindow().bottomPad > 0}>
        <div
          aria-hidden="true"
          style={`grid-column: 1 / -1; height: ${virtualCardsWindow().bottomPad}px`}
        />
      </Show>

      <Show when={props.visibleNodes.length === 0 && props.hasFilters}>
        <div class="base-empty" style="grid-column: 1 / -1">
          No pages match this view's search or filters.
          <Show when={props.onClearFilters}>
            <div style="margin-top: 8px">
              <button
                type="button"
                class="btn compact"
                onClick={() => props.onClearFilters?.()}
              >
                Clear filters
              </button>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={props.canQuickCreate && !props.quickAddOpen && props.onOpenQuickAdd}>
        <button
          type="button"
          class="base-card cards-new-trigger"
          onClick={() => props.onOpenQuickAdd?.()}
        >
          <span>+ New {props.addLabel || "page"}</span>
        </button>
      </Show>

      <Show when={props.canQuickCreate && props.quickAddOpen}>
        <form class="base-card quick-add-card" onSubmit={(e) => props.onSubmitQuickAdd(e)}>
          <span class="muted" style="font-size: 13px">
            + New {props.addLabel || "Page"}
          </span>
          <input
            ref={(el) => props.onSetQuickAddInputRef(el)}
            class="input compact"
            value={props.quickAddText}
            onInput={(e) => props.onQuickAddTextChange(e.currentTarget.value)}
            onKeyDown={(e) => props.onQuickAddKeyDown(e)}
            placeholder="Type title & Enter (Esc to exit)..."
          />
        </form>
      </Show>
    </div>
  );
}
