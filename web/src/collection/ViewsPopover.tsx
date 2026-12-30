import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import type { BaseViewStyle, SavedBaseView } from "../api";
import { descriptionForViewType, makeViewId, VIEW_TYPES } from "../collectionEngine";
import { buildPresetPatch, recommendViewsForCollection, VIEW_PRESETS, type RecommendedView } from "./viewPresets";
import { IconGripVertical, ViewTypeIcon } from "../Icons";
import { createPointerHoverGuard } from "../pointerHoverGuard";

export interface ViewsPopoverProps {
  /** Open straight on the New View form (Alt+V). */
  startCreating?: boolean;
  viewsList: SavedBaseView[];
  activeView: SavedBaseView;
  allColumns: string[];
  numericColumns: string[];
  fieldTypes?: Readonly<Record<string, string>>;
  defaultBoardGroupKey: string;
  defaultDateField: string;
  defaultEndDateField: string;
  defaultChartGroupBy: string;
  onChangeViews: (views: SavedBaseView[], activeId: string) => void;
  onMoveViewOrder: (id: string, dir: -1 | 1) => void;
  /** Open the dedicated "Customize view" inspector drawer for the chosen view. */
  onCustomizeView: (view: SavedBaseView) => void;
  onClose: () => void;
}

export const CORE_VIEW_TYPE_IDS: readonly BaseViewStyle[] = [
  "table",
  "board",
  "list",
  "cards",
  "calendar",
];

const CORE_VIEW_TYPE_SET = new Set<BaseViewStyle>(CORE_VIEW_TYPE_IDS);
export const CORE_VIEW_TYPES = VIEW_TYPES.filter((vt) => CORE_VIEW_TYPE_SET.has(vt.type));
export const MORE_VIEW_TYPES = VIEW_TYPES.filter((vt) => !CORE_VIEW_TYPE_SET.has(vt.type));

export function ViewsPopover(props: ViewsPopoverProps) {
  const [creatingView, setCreatingView] = createSignal(props.startCreating ?? false);
  const [newViewName, setNewViewName] = createSignal("");
  const [newViewType, setNewViewType] = createSignal<BaseViewStyle>("table");
  const [newViewPatch, setNewViewPatch] = createSignal<Partial<SavedBaseView>>({});
  const [activePresetId, setActivePresetId] = createSignal<string | null>(null);
  const [moreViewsOpen, setMoreViewsOpen] = createSignal(false);
  const [presetsOpen, setPresetsOpen] = createSignal(false);
  const [highlightedIdx, setHighlightedIdx] = createSignal(
    Math.max(0, props.viewsList.findIndex((v) => v.id === props.activeView.id)),
  );
  const hoverGuard = createPointerHoverGuard();
  const [dragViewId, setDragViewId] = createSignal<string | null>(null);
  const [dragOver, setDragOver] = createSignal<{ id: string; pos: "before" | "after" } | null>(null);

  function reorderViewDrag(fromId: string, toId: string, pos: "before" | "after") {
    if (fromId === toId) return;
    const list = [...props.viewsList];
    const fromIdx = list.findIndex((v) => v.id === fromId);
    if (fromIdx < 0) return;
    const [moved] = list.splice(fromIdx, 1);
    const toIdx = list.findIndex((v) => v.id === toId);
    if (toIdx < 0) return;
    list.splice(pos === "after" ? toIdx + 1 : toIdx, 0, moved);
    props.onChangeViews(list, props.activeView.id);
  }

  const viewTypeLabel = (t: BaseViewStyle) => VIEW_TYPES.find((vt) => vt.type === t)?.label ?? t;
  const recommendedViews = () =>
    recommendViewsForCollection({
      allColumns: props.allColumns,
      numericColumns: props.numericColumns,
      existingViewTypes: props.viewsList.map((v) => v.type),
      fieldTypes: props.fieldTypes,
    });

  function applyRecommended(rec: RecommendedView) {
    setActivePresetId(rec.id);
    setNewViewType(rec.type);
    if (!CORE_VIEW_TYPE_SET.has(rec.type)) setMoreViewsOpen(true);
    setNewViewName(rec.name);
    setNewViewPatch(rec.patch);
  }

  function applyPreset(presetId: string) {
    const built = buildPresetPatch(presetId, {
      allColumns: props.allColumns,
      numericColumns: props.numericColumns,
      defaultBoardGroupKey: props.defaultBoardGroupKey,
      defaultDateField: props.defaultDateField,
      defaultEndDateField: props.defaultEndDateField,
    });
    if (!built) return;
    setActivePresetId(presetId);
    setNewViewType(built.type);
    if (!CORE_VIEW_TYPE_SET.has(built.type)) setMoreViewsOpen(true);
    if (!newViewName().trim() || VIEW_PRESETS.some((p) => p.label === newViewName().trim())) {
      setNewViewName(built.name);
    }
    setNewViewPatch(built.patch);
  }

  createEffect(
    () => Boolean(props.startCreating),
    (wantCreate, prev) => {
      if (prev === undefined) return;
      setCreatingView(wantCreate);
    },
  );

  // Keyboard navigation inside the Views switcher dropdown
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      const inField = Boolean(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT"));
      if (e.key === "Escape") {
        if (creatingView() && !props.startCreating) {
          e.preventDefault();
          e.stopPropagation();
          setCreatingView(false);
          return;
        }
        return;
      }
      if (
        e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        (e.code === "KeyV" || e.key.toLowerCase() === "v")
      ) {
        if (!inField && !creatingView()) {
          e.preventDefault();
          e.stopPropagation();
          setCreatingView(true);
        }
        return;
      }
      const isComma = !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && (e.key === "," || e.code === "Comma");
      const isAltShiftV =
        e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && (e.code === "KeyV" || e.key.toLowerCase() === "v");
      if (!inField && (isComma || isAltShiftV)) {
        e.preventDefault();
        e.stopPropagation();
        props.onCustomizeView(props.activeView);
        return;
      }
      if (creatingView() || inField) return;
      if (!e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
        return;
      }
      const list = props.viewsList;
      if (list.length === 0) return;
      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        const picked = list[highlightedIdx()];
        if (picked && list.length > 1) {
          e.preventDefault();
          e.stopPropagation();
          const dir: -1 | 1 = e.key === "ArrowUp" ? -1 : 1;
          const nextIdx = Math.max(0, Math.min(list.length - 1, highlightedIdx() + dir));
          props.onMoveViewOrder(picked.id, dir);
          setHighlightedIdx(nextIdx);
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        hoverGuard.lock();
        setHighlightedIdx((i) => (i + 1) % list.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        hoverGuard.lock();
        setHighlightedIdx((i) => (i - 1 + list.length) % list.length);
      } else if (e.key === "Enter") {
        const picked = list[highlightedIdx()];
        if (picked) {
          e.preventDefault();
          e.stopPropagation();
          props.onChangeViews(list, picked.id);
          props.onClose();
        }
      } else if (e.key === "ArrowRight") {
        const picked = list[highlightedIdx()];
        if (picked) {
          e.preventDefault();
          e.stopPropagation();
          props.onCustomizeView(picked);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  function createView(ev: SubmitEvent) {
    ev.preventDefault();
    const type = newViewType();
    const fallbackName = viewTypeLabel(type);
    const name = newViewName().trim() || fallbackName;
    const patch: Partial<SavedBaseView> = { ...newViewPatch() };
    if (type === "chart") {
      if (!patch.chartGroupBy && props.defaultChartGroupBy) {
        patch.chartGroupBy = props.defaultChartGroupBy;
      }
      if ((patch.chartMetric ?? "count") !== "count" && !patch.chartValueField) {
        patch.chartValueField = props.numericColumns[0] || props.allColumns[0] || "";
      }
    }
    const created: SavedBaseView = {
      ...patch,
      id: makeViewId(),
      name,
      type,
      filters: [],
      sortField: "title",
      sortDir: "asc",
    };
    props.onChangeViews([...props.viewsList, created], created.id);
    setNewViewName("");
    setNewViewType("table");
    setNewViewPatch({});
    setActivePresetId(null);
    setPresetsOpen(false);
    setCreatingView(false);
    props.onClose();
  }

  return (
    <div class={creatingView() ? "base-popover views-popover is-panel" : "base-popover views-popover"} style="left: 0">
      {/* LIST MODE: lean view switcher (switch, drag-reorder, jump to Customize drawer, or add view) */}
      <Show when={!creatingView()}>
        <div class="popover-list vs-view-list">
          <For each={props.viewsList}>
            {(v, idx) => {
              const isCur = () => v.id === props.activeView.id;
              const isHi = () => idx() === highlightedIdx();
              const isDragging = () => dragViewId() === v.id;
              const dropPos = () => (dragOver()?.id === v.id ? dragOver()!.pos : undefined);
              return (
                <div
                  class={[
                    "popover-view-row",
                    isCur() ? "active" : "",
                    isHi() ? "kbd-highlighted" : "",
                    isDragging() ? "is-dragging" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-drop={dropPos()}
                  draggable={props.viewsList.length > 1 ? "true" : "false"}
                  onMouseMove={(e) => hoverGuard.onMove(e, () => setHighlightedIdx(idx()))}
                  onDragStart={(e) => {
                    if (props.viewsList.length <= 1) return;
                    setDragViewId(v.id);
                    e.dataTransfer?.setData("text/plain", v.id);
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    const from = dragViewId();
                    if (!from || from === v.id) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos = e.clientY - rect.top > rect.height / 2 ? "after" : "before";
                    setDragOver({ id: v.id, pos });
                  }}
                  onDragLeave={() => {
                    if (dragOver()?.id === v.id) setDragOver(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragViewId();
                    const target = dragOver();
                    if (from && target && target.id === v.id) {
                      reorderViewDrag(from, v.id, target.pos);
                    }
                    setDragViewId(null);
                    setDragOver(null);
                  }}
                  onDragEnd={() => {
                    setDragViewId(null);
                    setDragOver(null);
                  }}
                >
                  <Show when={props.viewsList.length > 1}>
                    <span class="vs-view-grip" aria-hidden="true" title="Drag to reorder">
                      <IconGripVertical size={11} />
                    </span>
                  </Show>
                  <button
                    type="button"
                    class="popover-view-select view-row-main"
                    onClick={() => {
                      props.onChangeViews(props.viewsList, v.id);
                      props.onClose();
                    }}
                  >
                    <span class="base-view-icon">
                      <ViewTypeIcon type={v.type} size={14} />
                    </span>
                    <span class="popover-item-label">{v.name}</span>
                    <Show when={isCur()}>
                      <span class="popover-check">✓</span>
                    </Show>
                  </button>
                  <button
                    type="button"
                    class="vs-configure-btn"
                    title={`Customize "${v.name}" view`}
                    aria-label={`Customize "${v.name}" view`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onCustomizeView(v);
                    }}
                  >
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                      <path d="M4.5 2.5 8 6 4.5 9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </button>
                </div>
              );
            }}
          </For>
        </div>

        <div class="popover-sep" />
        <button
          type="button"
          class="vs-add-view-row add-view-btn"
          onClick={() => setCreatingView(true)}
        >
          <span class="vs-add-view-plus">+</span>
          <span>Add view</span>
          <span class="muted desktop-only-hint" style="margin-left: auto; font-size: 11px">Alt+V</span>
        </button>
      </Show>

      {/* ADD VIEW PANEL: top daily Core views first + collapsible More views */}
      <Show when={creatingView()}>
        <form class="popover-subform vs-panel" onSubmit={createView}>
          <div class="vs-head">
            <button
              type="button"
              class="vs-back-btn"
              onClick={() => setCreatingView(false)}
            >
              ← Views
            </button>
            <span class="muted" style="font-size: 11px">↑↓ type · ↵ add</span>
          </div>
          <input
            class="input vs-input"
            ref={(el) => queueMicrotask(() => el.focus())}
            value={newViewName()}
            onInput={(e) => setNewViewName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                e.stopPropagation();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setNewViewType((cur) => {
                  const idx = VIEW_TYPES.findIndex((vt) => vt.type === cur);
                  const nextType = VIEW_TYPES[(idx + step + VIEW_TYPES.length) % VIEW_TYPES.length].type;
                  if (!CORE_VIEW_TYPE_SET.has(nextType)) setMoreViewsOpen(true);
                  return nextType;
                });
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setCreatingView(false);
                props.onClose();
              }
            }}
            placeholder="View name (e.g. Board, Calendar…)"
          />
          <div class="vs-view-tier">
            <span class="vs-presets-label">Core views</span>
            <div class="layout-pills vs-layout-grid">
              <For each={CORE_VIEW_TYPES}>
                {(vt) => (
                  <button
                    type="button"
                    class={newViewType() === vt.type ? "layout-pill active" : "layout-pill"}
                    title={vt.description}
                    onClick={() => {
                      setNewViewType(vt.type);
                      setActivePresetId(null);
                      setNewViewPatch({});
                    }}
                  >
                    <span class="layout-pill-ico"><ViewTypeIcon type={vt.type} size={13} /></span>
                    <span>{vt.label}</span>
                  </button>
                )}
              </For>
            </div>
            <button
              type="button"
              class="vs-more-views-toggle"
              aria-expanded={moreViewsOpen() ? "true" : "false"}
              onClick={() => setMoreViewsOpen(!moreViewsOpen())}
            >
              <span>More views ({MORE_VIEW_TYPES.length})</span>
              <span class="vs-caret">{moreViewsOpen() ? "▾" : "▸"}</span>
            </button>
            <Show when={moreViewsOpen()}>
              <div class="layout-pills vs-layout-grid">
                <For each={MORE_VIEW_TYPES}>
                  {(vt) => (
                    <button
                      type="button"
                      class={newViewType() === vt.type ? "layout-pill active" : "layout-pill"}
                      title={vt.description}
                      onClick={() => {
                        setNewViewType(vt.type);
                        setActivePresetId(null);
                        setNewViewPatch({});
                      }}
                    >
                      <span class="layout-pill-ico"><ViewTypeIcon type={vt.type} size={13} /></span>
                      <span>{vt.label}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <div class="vs-layout-desc">
            <strong>{viewTypeLabel(newViewType())}:</strong> {descriptionForViewType(newViewType())}
          </div>
          <Show when={recommendedViews().length > 0 || VIEW_PRESETS.length > 0}>
            <div class="vs-new-opts">
              <button
                type="button"
                class="vs-hl-toggle"
                aria-expanded={presetsOpen() ? "true" : "false"}
                onClick={() => setPresetsOpen(!presetsOpen())}
              >
                <span>Starter presets</span>
                <span class="vs-caret">{presetsOpen() ? "▾" : "▸"}</span>
              </button>
              <Show when={presetsOpen()}>
                <Show when={recommendedViews().length > 0}>
                  <div class="vs-rec-strip" style="margin-top: 4px">
                    <span class="vs-presets-label">Suggested for your columns</span>
                    <div class="vs-rec-list">
                      <For each={recommendedViews()}>
                        {(rec) => (
                          <button
                            type="button"
                            class={activePresetId() === rec.id ? "vs-rec-card active" : "vs-rec-card"}
                            onClick={() => applyRecommended(rec)}
                          >
                            <span class="vs-rec-ico">{rec.icon}</span>
                            <span class="vs-rec-body">
                              <strong>{rec.name}</strong>
                              <span>{rec.reason}</span>
                            </span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
                <div class="vs-presets-strip" style="margin-top: 4px">
                  <div class="vs-presets-row">
                    <For each={VIEW_PRESETS}>
                      {(p) => (
                        <button
                          type="button"
                          class={activePresetId() === p.id ? "vs-preset-chip active" : "vs-preset-chip"}
                          title={p.description}
                          onClick={() => applyPreset(p.id)}
                        >
                          <span>{p.icon}</span>
                          <span>{p.label}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
          <div class="vs-footer">
            <span />
            <div class="row" style="gap: 4px">
              <button
                type="button"
                class="vs-ghost-sm"
                onClick={() => setCreatingView(false)}
              >
                Cancel
              </button>
              <button type="submit" class="btn primary compact" style="padding: 3px 10px; font-size: 12px">
                Add view
              </button>
            </div>
          </div>
        </form>
      </Show>
    </div>
  );
}
