import { createEffect, createMemo, For, Show, type Element as SolidElement } from "solid-js";
import type { TrackrNode } from "../api";
import type { Automation } from "../automations/model";
import { stripAllEmbedMarkers } from "../docEmbeds";
import { resolveCardThumbnail } from "../pageCovers";
import { shallowArrayEqual } from "../reactive";
import { VIRTUAL_TABLE_MIN_ROWS, virtualSliceWindow } from "./collectionHelpers";
import { createElementScrollWindow } from "./tableVirtualization";
import { rowActionNeedsIcon } from "./rowActions";
import { IconPlay } from "../Icons";

export interface CardsViewProps {
  visibleNodes: TrackrNode[];
  selectedIdSet?: Set<number>;
  onToggleSelect?: (id: number) => void;
  previewCols: string[];
  blobBaseUrl?: string;
  cardSize: "md" | "lg";
  showExcerpt: boolean;
  addLabel?: string;
  canQuickCreate: boolean;
  quickAddOpen?: boolean;
  quickAddText: string;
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
      const minCardW = props.cardSize === "lg" ? 290 : 220;
      const cols = Math.max(1, Math.floor((cardsScroll.containerWidth() + 12) / (minCardW + 12)));
      const rowH = props.cardSize === "lg" ? 240 : 185;
      return virtualSliceWindow(
        nodes,
        cardsScroll.viewportHeight(),
        cardsScroll.scrollTop(),
        -1,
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

  createEffect(
    () =>
      props.showExcerpt
        ? virtualCardsWindow()
            .items.filter((n) => n.body_omitted)
            .map((n) => n.id)
        : [],
    (ids) => {
      if (!props.onHydrateNode || ids.length === 0) return;
      for (const id of ids) props.onHydrateNode(id);
    },
  );

  return (
    <div
      class={props.cardSize === "lg" ? "cards-view large" : "cards-view"}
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
          const isChecked = () => Boolean(props.selectedIdSet?.has(n.id));
          const thumb = createMemo(() => resolveCardThumbnail(n, props.blobBaseUrl));
          const rowActions = createMemo(() =>
            props.onRunRowAction ? (props.rowActionsForNode?.(n) ?? []) : [],
          );
          const excerpt = createMemo(() => {
            if (!props.showExcerpt || n.body_omitted) return "";
            const stripped = stripAllEmbedMarkers(n.body_md);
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
                        class="base-card-cover-img"
                        src={(cov() as { kind: "image"; url: string }).url}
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
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => props.onToggleSelect?.(n.id)}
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
