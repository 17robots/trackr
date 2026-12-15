import { For, Show, type Element as SolidElement } from "solid-js";
import type { TrackrNode } from "../api";
import { stripAllEmbedMarkers } from "../docEmbeds";
import { resolveCardThumbnail } from "../pageCovers";

export interface CardsViewProps {
  visibleNodes: TrackrNode[];
  selectedIdSet?: Set<number>;
  onToggleSelect?: (id: number) => void;
  previewCols: string[];
  cardSize: "md" | "lg";
  showExcerpt: boolean;
  addLabel?: string;
  canQuickCreate: boolean;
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
}

export function CardsView(props: CardsViewProps) {
  return (
    <div class={props.cardSize === "lg" ? "cards-view large" : "cards-view"}>
      <For each={props.visibleNodes}>
        {(n) => {
          const isChecked = () => Boolean(props.selectedIdSet?.has(n.id));
          const thumb = () => resolveCardThumbnail(n);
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
              {(() => {
                if (!props.showExcerpt) return null;
                const stripped = stripAllEmbedMarkers(n.body_md);
                if (stripped.length === 0) return null;
                return (
                  <div class="base-card-excerpt">
                    {stripped.replace(/^#+\s*/gm, "").trim().slice(0, 120)}
                  </div>
                );
              })()}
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
            </div>
          );
        }}
      </For>

      <Show when={props.canQuickCreate}>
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
