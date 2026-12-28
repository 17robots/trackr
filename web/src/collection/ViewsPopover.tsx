import { createEffect, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { CollectionExportFormat } from "../exporting";
import type { BaseFilterOp, BaseViewStyle, ChartMetric, SavedBaseView, ViewHighlightRule } from "../api";
import { CHART_KINDS, descriptionForViewType, makeViewId, VIEW_TYPES } from "../collectionEngine";
import { HIGHLIGHT_COLORS, HIGHLIGHT_OPS, highlightOpNeedsValue } from "./highlightRules";
import { buildPresetPatch, recommendViewsForCollection, VIEW_PRESETS, type RecommendedView } from "./viewPresets";
import { IconChevronsUpDown, IconGripVertical, ViewTypeIcon } from "../Icons";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import type {
  CardPreviewSource,
  ExtendedCardSize,
  ExtendedSavedBaseView,
  ExtendedTimelineZoom,
} from "./collectionHelpers";

export interface ViewsPopoverProps {
  /** Open straight on the New View form (Alt+V). */
  startCreating?: boolean;
  /** Open straight on the active view's Edit/Settings panel (⚙ toolbar chip). */
  startEditingActive?: boolean;
  viewsList: SavedBaseView[];
  activeView: SavedBaseView;
  allColumns: string[];
  numericColumns: string[];
  fieldTypes?: Readonly<Record<string, string>>;
  defaultBoardGroupKey: string;
  defaultDateField: string;
  defaultEndDateField: string;
  defaultChartGroupBy: string;
  canImport: boolean;
  onChangeViews: (views: SavedBaseView[], activeId: string) => void;
  onPatchViewById: (id: string, patch: Partial<SavedBaseView>) => void;
  onMoveViewOrder: (id: string, dir: -1 | 1) => void;
  onEditingChange?: (editing: boolean) => void;
  onClose: () => void;
  onExport: (format: CollectionExportFormat) => void;
  onImportCsv: () => void;
  onImportMarkdown: () => void;
}

function SettingRow(p: { label: string; children: JSX.Element; stacked?: boolean }) {
  return (
    <div class={p.stacked ? "vs-row stacked" : "vs-row"}>
      <span class="vs-label">{p.label}</span>
      <div class="vs-control">{p.children}</div>
    </div>
  );
}

function SettingToggle(p: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label class="vs-row vs-toggle-row">
      <span class="vs-label">{p.label}</span>
      <span class={p.checked ? "vs-switch on" : "vs-switch"}>
        <input
          type="checkbox"
          checked={p.checked}
          onChange={(e) => p.onChange(e.currentTarget.checked)}
        />
        <span class="vs-switch-thumb" />
      </span>
    </label>
  );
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
  const cloneView = (v: SavedBaseView): SavedBaseView => ({
    ...v,
    filters: v.filters.map((f) => ({ ...f })),
    sorts: v.sorts ? v.sorts.map((s) => ({ ...s })) : undefined,
    hiddenCols: v.hiddenCols ? [...v.hiddenCols] : undefined,
    highlightRules: v.highlightRules ? v.highlightRules.map((r) => ({ ...r })) : undefined,
  });
  const initialEdit = props.startEditingActive ? cloneView(props.activeView) : null;
  const [creatingView, setCreatingView] = createSignal(props.startCreating ?? false);
  const [newViewName, setNewViewName] = createSignal("");
  const [newViewType, setNewViewType] = createSignal<BaseViewStyle>("table");
  const [newViewPatch, setNewViewPatch] = createSignal<Partial<SavedBaseView>>({});
  const [activePresetId, setActivePresetId] = createSignal<string | null>(null);
  const [newOptsOpen, setNewOptsOpen] = createSignal(false);
  const [moreViewsOpen, setMoreViewsOpen] = createSignal(false);
  const [editMoreViewsOpen, setEditMoreViewsOpen] = createSignal(
    initialEdit ? !CORE_VIEW_TYPE_SET.has(initialEdit.type) : false,
  );
  const [editingViewId, setEditingViewId] = createSignal<string | null>(initialEdit?.id ?? null);
  const [editDraft, setEditDraft] = createSignal<SavedBaseView | null>(initialEdit);
  const [renameDraft, setRenameDraft] = createSignal(initialEdit?.name ?? "");
  const [layoutPickerOpen, setLayoutPickerOpen] = createSignal(false);
  const [highlightsOpen, setHighlightsOpen] = createSignal((initialEdit?.highlightRules?.length ?? 0) > 0);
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

  const editedView = () => editDraft();
  const nonPageCols = () => props.allColumns.filter((c) => c !== "page");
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

  function beginEditView(v: SavedBaseView) {
    // Switch to the view being configured so live edits are immediately visible behind the popover.
    if (v.id !== props.activeView.id) {
      props.onChangeViews(props.viewsList, v.id);
    }
    setCreatingView(false);
    setEditingViewId(v.id);
    const snap = cloneView(v);
    setEditDraft(snap);
    setRenameDraft(v.name);
    setLayoutPickerOpen(false);
    setEditMoreViewsOpen(!CORE_VIEW_TYPE_SET.has(v.type));
    setHighlightsOpen((v.highlightRules?.length ?? 0) > 0);
    props.onEditingChange?.(false);
  }

  function backToViewsList() {
    setEditingViewId(null);
    setEditDraft(null);
    setLayoutPickerOpen(false);
    props.onEditingChange?.(false);
  }

  // Sync mode if the user triggers Configure (, / Alt+Shift+V) or New View while the popover is open.
  createEffect(
    () => [Boolean(props.startEditingActive), Boolean(props.startCreating)] as const,
    ([wantEdit, wantCreate], prev) => {
      if (!prev) return;
      if (wantEdit) {
        beginEditView(props.activeView);
      } else if (wantCreate) {
        backToViewsList();
        setCreatingView(true);
      } else {
        setCreatingView(false);
        backToViewsList();
      }
    },
  );

  function patchDraft(patch: Partial<SavedBaseView>) {
    const cur = editDraft();
    if (!cur) return;
    const next = { ...cur, ...patch };
    setEditDraft(next);
    props.onPatchViewById(cur.id, patch);
  }

  function addHighlightRule() {
    const draft = editDraft();
    if (!draft) return;
    const defaultField =
      nonPageCols().find((c) => /^status$|^priority$|^due/i.test(c)) ??
      nonPageCols()[0] ??
      "title";
    const next: ViewHighlightRule = {
      id: `hl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      field: defaultField,
      op: "is",
      value: "",
      color: "red",
    };
    patchDraft({ highlightRules: [...(draft.highlightRules ?? []), next] });
    setHighlightsOpen(true);
  }

  function updateHighlightRule(id: string, patch: Partial<ViewHighlightRule>) {
    const draft = editDraft();
    if (!draft) return;
    const rules = (draft.highlightRules ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r));
    patchDraft({ highlightRules: rules });
  }

  function removeHighlightRule(id: string) {
    const draft = editDraft();
    if (!draft) return;
    const rules = (draft.highlightRules ?? []).filter((r) => r.id !== id);
    patchDraft({ highlightRules: rules.length > 0 ? rules : undefined });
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

  function saveEditView(closePopover = true) {
    const draft = editDraft();
    if (!draft) return;
    const trimmedName = renameDraft().trim();
    const { id: _id, ...rest } = draft;
    const patch: Partial<SavedBaseView> = {
      ...rest,
      name: trimmedName || draft.name,
    };
    props.onPatchViewById(draft.id, patch);
    backToViewsList();
    if (closePopover) props.onClose();
  }

  onCleanup(() => {
    props.onEditingChange?.(false);
  });

  createEffect(
    () => props.startCreating,
    (creating) => {
      if (creating) {
        setEditingViewId(null);
        setEditDraft(null);
        setCreatingView(true);
      }
    },
  );

  // Keyboard navigation inside the Views dropdown
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      const inField = Boolean(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT"));
      if (e.key === "Escape") {
        if (layoutPickerOpen()) {
          e.preventDefault();
          e.stopPropagation();
          setLayoutPickerOpen(false);
          return;
        }
        if (editedView() && !props.startEditingActive) {
          e.preventDefault();
          e.stopPropagation();
          backToViewsList();
          return;
        }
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
          setEditingViewId(null);
          setEditDraft(null);
          setCreatingView(true);
        }
        return;
      }
      // Direct configure shortcuts: `,` or `Alt+Shift+V`
      const isComma = !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && (e.key === "," || e.code === "Comma");
      const isAltShiftV =
        e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && (e.code === "KeyV" || e.key.toLowerCase() === "v");
      if (!inField && (isComma || isAltShiftV)) {
        e.preventDefault();
        e.stopPropagation();
        if (editedView()) {
          backToViewsList();
          props.onClose();
        } else {
          beginEditView(props.activeView);
        }
        return;
      }
      if (editedView() && !inField && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        backToViewsList();
        return;
      }
      if (inSubPanel() || inField) return;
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
          beginEditView(picked);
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
    setNewOptsOpen(false);
    setCreatingView(false);
    props.onClose();
  }

  function duplicateView(v: SavedBaseView) {
    const copy: SavedBaseView = {
      ...v,
      id: makeViewId(),
      name: `${v.name} copy`,
      filters: v.filters.map((f) => ({ ...f })),
      sorts: v.sorts ? v.sorts.map((s) => ({ ...s })) : undefined,
      hiddenCols: v.hiddenCols ? [...v.hiddenCols] : undefined,
      highlightRules: v.highlightRules ? v.highlightRules.map((r) => ({ ...r })) : undefined,
    };
    props.onChangeViews([...props.viewsList, copy], copy.id);
    beginEditView(copy);
  }

  function deleteViewById(id: string) {
    const list = props.viewsList;
    if (list.length <= 1) return;
    const remaining = list.filter((v) => v.id !== id);
    const nextActive = props.activeView.id === id ? remaining[0].id : props.activeView.id;
    props.onChangeViews(remaining, nextActive);
    if (editingViewId() === id) backToViewsList();
  }

  const inSubPanel = () => Boolean(editedView()) || creatingView();

  return (
    <div class={inSubPanel() ? "base-popover views-popover is-panel" : "base-popover views-popover"} style="left: 0">
      {/* LIST MODE (clean view switcher with drag-to-reorder & right › chevron) */}
      <Show when={!inSubPanel()}>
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
                    title={`Configure "${v.name}" view`}
                    aria-label={`Configure "${v.name}" view`}
                    onClick={(e) => {
                      e.stopPropagation();
                      beginEditView(v);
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
          onClick={() => {
            setEditingViewId(null);
            setCreatingView(true);
          }}
        >
          <span class="vs-add-view-plus">+</span>
          <span>Add view</span>
          <span class="muted desktop-only-hint" style="margin-left: auto; font-size: 11px">Alt+V</span>
        </button>

        <div class="popover-sep" />
        <div class="vs-io-bar">
          <div class="vs-io-group">
            <span class="vs-io-label">Export</span>
            <button type="button" class="popover-ghost vs-io-btn" title="Visible items and columns as CSV" onClick={() => props.onExport("csv")}>
              CSV
            </button>
            <button type="button" class="popover-ghost vs-io-btn" title="Visible items as one Markdown file" onClick={() => props.onExport("md")}>
              .md
            </button>
            <button type="button" class="popover-ghost vs-io-btn" title="Visible items as JSON" onClick={() => props.onExport("json")}>
              JSON
            </button>
          </div>
          <Show when={props.canImport}>
            <div class="vs-io-group">
              <span class="vs-io-label">Import</span>
              <button type="button" class="popover-ghost vs-io-btn" title="Import rows from a CSV file" onClick={() => props.onImportCsv()}>
                CSV
              </button>
              <button type="button" class="popover-ghost vs-io-btn" title="Import Markdown (.md) notes with YAML frontmatter" onClick={() => props.onImportMarkdown()}>
                .md
              </button>
            </div>
          </Show>
        </div>
      </Show>

      {/* EDIT VIEW DRILL-DOWN PANEL */}
      <Show when={editedView()}>
        {(ev) => (
          <div class="popover-subform vs-panel">
            <div class="vs-head">
              <button
                type="button"
                class="vs-back-btn"
                title="Back to views list"
                onClick={() => backToViewsList()}
              >
                ← Views
              </button>
              <div class="vs-head-actions">
                <button
                  type="button"
                  class="vs-ghost-sm"
                  title="Duplicate this view"
                  onClick={() => duplicateView(ev())}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  title="Close"
                  onClick={() => {
                    backToViewsList();
                    props.onClose();
                  }}
                >
                  ×
                </button>
              </div>
            </div>

            {/* Slim Name + Layout Trigger Row */}
            <div class="vs-identity-row">
              <input
                class="input vs-input vs-name-input"
                value={renameDraft()}
                onInput={(e) => {
                  const val = e.currentTarget.value;
                  setRenameDraft(val);
                  const trimmed = val.trim();
                  if (trimmed) patchDraft({ name: trimmed });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveEditView(true);
                  }
                }}
                placeholder="View name…"
              />
              <button
                type="button"
                class={layoutPickerOpen() ? "vs-layout-trigger active" : "vs-layout-trigger"}
                title="Change view layout"
                onClick={() => setLayoutPickerOpen(!layoutPickerOpen())}
              >
                <span class="base-view-icon">
                  <ViewTypeIcon type={ev().type} size={14} />
                </span>
                <span>{viewTypeLabel(ev().type)}</span>
                <IconChevronsUpDown size={12} class="vs-caret" />
              </button>
            </div>

            <Show when={layoutPickerOpen()}>
              <div class="vs-view-tier">
                <span class="vs-presets-label">Core views</span>
                <div class="layout-pills vs-layout-grid">
                  <For each={CORE_VIEW_TYPES}>
                    {(vt) => (
                      <button
                        type="button"
                        class={ev().type === vt.type ? "layout-pill active" : "layout-pill"}
                        title={vt.description}
                        onClick={() => {
                          patchDraft({ type: vt.type });
                          setLayoutPickerOpen(false);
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
                  aria-expanded={editMoreViewsOpen() ? "true" : "false"}
                  onClick={() => setEditMoreViewsOpen(!editMoreViewsOpen())}
                >
                  <span>More views ({MORE_VIEW_TYPES.length})</span>
                  <span class="vs-caret">{editMoreViewsOpen() ? "▾" : "▸"}</span>
                </button>
                <Show when={editMoreViewsOpen()}>
                  <div class="layout-pills vs-layout-grid">
                    <For each={MORE_VIEW_TYPES}>
                      {(vt) => (
                        <button
                          type="button"
                          class={ev().type === vt.type ? "layout-pill active" : "layout-pill"}
                          title={vt.description}
                          onClick={() => {
                            patchDraft({ type: vt.type });
                            setLayoutPickerOpen(false);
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
                <strong>{viewTypeLabel(ev().type)}:</strong> {descriptionForViewType(ev().type)}
              </div>
            </Show>

            <div class="vs-settings-group">
              {/* Board */}
              <Show when={ev().type === "board"}>
                {(() => {
                  const ext = () => ev() as ExtendedSavedBaseView;
                  return (
                    <>
                      <SettingRow label="Group by">
                        <select
                          class="input vs-select"
                          value={ev().groupBy || props.defaultBoardGroupKey}
                          onChange={(e) =>
                            patchDraft({
                              groupBy: e.currentTarget.value,
                              boardColOrder: undefined,
                            } as Partial<SavedBaseView>)
                          }
                        >
                          <For each={props.allColumns}>
                            {(c) => <option value={c}>{c}</option>}
                          </For>
                          <Show when={!props.allColumns.includes("page")}>
                            <option value="page">page</option>
                          </Show>
                          <option value="view">view</option>
                        </select>
                      </SettingRow>
                      <SettingToggle
                        label="Hide empty groups"
                        checked={Boolean(ext().boardHideEmpty)}
                        onChange={(checked) =>
                          patchDraft({ boardHideEmpty: checked || undefined } as Partial<SavedBaseView>)
                        }
                      />
                      <SettingToggle
                        label="Color columns"
                        checked={Boolean(ext().boardColorColumns)}
                        onChange={(checked) =>
                          patchDraft({ boardColorColumns: checked || undefined } as Partial<SavedBaseView>)
                        }
                      />
                      <SettingToggle
                        label="Card cover preview"
                        checked={Boolean(ext().boardShowCover)}
                        onChange={(checked) =>
                          patchDraft({ boardShowCover: checked || undefined } as Partial<SavedBaseView>)
                        }
                      />
                    </>
                  );
                })()}
              </Show>

              {/* Calendar */}
              <Show when={ev().type === "calendar"}>
                <SettingRow label="Range">
                  <div class="segmented vs-seg">
                    <button
                      type="button"
                      class={(ev().calendarSpan ?? "month") === "month" ? "active" : ""}
                      onClick={() => patchDraft({ calendarSpan: "month" })}
                    >
                      Month
                    </button>
                    <button
                      type="button"
                      class={ev().calendarSpan === "week" ? "active" : ""}
                      onClick={() => patchDraft({ calendarSpan: "week" })}
                    >
                      Week
                    </button>
                    <button
                      type="button"
                      class={ev().calendarSpan === "day" ? "active" : ""}
                      onClick={() => patchDraft({ calendarSpan: "day" })}
                    >
                      Day
                    </button>
                  </div>
                </SettingRow>
                <SettingRow label="Date">
                  <select
                    class="input vs-select"
                    value={ev().dateField || props.defaultDateField}
                    onChange={(e) => patchDraft({ dateField: e.currentTarget.value })}
                  >
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="updated_at">updated_at</option>
                  </select>
                </SettingRow>
              </Show>

              {/* Timeline */}
              <Show when={ev().type === "timeline"}>
                <SettingRow label="Start date">
                  <select
                    class="input vs-select"
                    value={ev().startDateField || props.defaultDateField}
                    onChange={(e) => patchDraft({ startDateField: e.currentTarget.value })}
                  >
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="updated_at">updated_at</option>
                  </select>
                </SettingRow>
                <SettingRow label="End date">
                  <select
                    class="input vs-select"
                    value={ev().endDateField ?? props.defaultEndDateField}
                    onChange={(e) => patchDraft({ endDateField: e.currentTarget.value })}
                  >
                    <option value="">None (3-day bar)</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
                <SettingRow label="Zoom" stacked>
                  <div class="segmented vs-seg-full">
                    <For each={(["day", "week", "month", "quarter", "year"] as ExtendedTimelineZoom[])}>
                      {(z) => (
                        <button
                          type="button"
                          class={((ev() as ExtendedSavedBaseView).timelineZoom ?? "month") === z ? "active" : ""}
                          onClick={() => patchDraft({ timelineZoom: z } as Partial<SavedBaseView>)}
                        >
                          {z[0].toUpperCase() + z.slice(1)}
                        </button>
                      )}
                    </For>
                  </div>
                </SettingRow>
              </Show>

              {/* Chronicle */}
              <Show when={ev().type === "chronicle"}>
                <SettingRow label="Layout">
                  <div class="segmented vs-seg">
                    <button
                      type="button"
                      class={(ev().chronicleOrientation ?? "horizontal") === "horizontal" ? "active" : ""}
                      onClick={() => patchDraft({ chronicleOrientation: "horizontal" })}
                    >
                      Horizontal
                    </button>
                    <button
                      type="button"
                      class={ev().chronicleOrientation === "vertical" ? "active" : ""}
                      onClick={() => patchDraft({ chronicleOrientation: "vertical" })}
                    >
                      Vertical
                    </button>
                  </div>
                </SettingRow>
                <SettingRow label="Spacing">
                  <div class="segmented vs-seg">
                    <button
                      type="button"
                      class={(ev().chronicleScale ?? "proportional") === "proportional" ? "active" : ""}
                      onClick={() => patchDraft({ chronicleScale: "proportional" })}
                    >
                      Proportional
                    </button>
                    <button
                      type="button"
                      class={ev().chronicleScale === "even" ? "active" : ""}
                      onClick={() => patchDraft({ chronicleScale: "even" })}
                    >
                      Even
                    </button>
                  </div>
                </SettingRow>
                <SettingRow label="Axis">
                  <select
                    class="input vs-select"
                    value={ev().chronicleDateField ?? props.defaultDateField}
                    onChange={(e) => patchDraft({ chronicleDateField: e.currentTarget.value })}
                  >
                    <option value="">Collection order</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="updated_at">updated_at</option>
                  </select>
                </SettingRow>
                <SettingRow label="Label">
                  <select
                    class="input vs-select"
                    value={ev().chronicleLabelField || ""}
                    onChange={(e) => patchDraft({ chronicleLabelField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Same as axis</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
                <SettingRow label="Era">
                  <select
                    class="input vs-select"
                    value={ev().chronicleEraField || ""}
                    onChange={(e) => patchDraft({ chronicleEraField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Auto / None</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
                <SettingRow label="Summary">
                  <select
                    class="input vs-select"
                    value={ev().chronicleSummaryField || ""}
                    onChange={(e) => patchDraft({ chronicleSummaryField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Page excerpt</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
                <SettingToggle
                  label="Description"
                  checked={ev().showExcerpt !== false}
                  onChange={(checked) => patchDraft({ showExcerpt: checked })}
                />
              </Show>

              {/* Feed */}
              <Show when={ev().type === "feed"}>
                <SettingToggle
                  label="Expand bodies"
                  checked={Boolean(ev().feedShowFull)}
                  onChange={(checked) => patchDraft({ feedShowFull: checked })}
                />
              </Show>

              {/* Atlas */}
              <Show when={ev().type === "atlas"}>
                <SettingRow label="Map image">
                  <input
                    class="input vs-input"
                    value={ev().atlasMapUrl || ""}
                    onInput={(e) => patchDraft({ atlasMapUrl: e.currentTarget.value.trim() || undefined })}
                    placeholder="URL or upload in Atlas"
                  />
                </SettingRow>
                <SettingRow label="Coords">
                  <div class="vs-inline-pair">
                    <input
                      class="input vs-input"
                      title="X coordinate field"
                      value={ev().atlasXField || "map_x"}
                      onInput={(e) => patchDraft({ atlasXField: e.currentTarget.value.trim() || "map_x" })}
                    />
                    <span class="muted" style="font-size: 11px">/</span>
                    <input
                      class="input vs-input"
                      title="Y coordinate field"
                      value={ev().atlasYField || "map_y"}
                      onInput={(e) => patchDraft({ atlasYField: e.currentTarget.value.trim() || "map_y" })}
                    />
                  </div>
                </SettingRow>
                <SettingRow label="Pin color">
                  <select
                    class="input vs-select"
                    value={ev().atlasColorField || ""}
                    onChange={(e) => patchDraft({ atlasColorField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Auto</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
                <SettingRow label="Detail (LOD)">
                  <select
                    class="input vs-select"
                    value={ev().atlasLodField || ""}
                    onChange={(e) => patchDraft({ atlasLodField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Auto (map_lod / tier / zoom)</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
                <SettingToggle
                  label="Zoom LOD"
                  checked={ev().atlasLodEnabled !== false}
                  onChange={(checked) => patchDraft({ atlasLodEnabled: checked })}
                />
              </Show>

              {/* Matrix */}
              <Show when={ev().type === "matrix"}>
                <SettingRow label="Display">
                  <div class="segmented vs-seg">
                    <button
                      type="button"
                      class={(ev().matrixMode ?? "cards") === "cards" ? "active" : ""}
                      onClick={() => patchDraft({ matrixMode: "cards" })}
                    >
                      Cards
                    </button>
                    <button
                      type="button"
                      class={ev().matrixMode === "pivot" ? "active" : ""}
                      onClick={() => patchDraft({ matrixMode: "pivot" })}
                    >
                      Pivot
                    </button>
                  </div>
                </SettingRow>
                <SettingRow label="Rows">
                  <select
                    class="input vs-select"
                    value={ev().matrixRowField || ""}
                    onChange={(e) => patchDraft({ matrixRowField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Auto</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="view">view</option>
                  </select>
                </SettingRow>
                <SettingRow label="Columns">
                  <select
                    class="input vs-select"
                    value={ev().matrixColField || ""}
                    onChange={(e) => patchDraft({ matrixColField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Auto</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="view">view</option>
                  </select>
                </SettingRow>
                <Show when={ev().matrixMode === "pivot"}>
                  <SettingRow label="Metric">
                    <select
                      class="input vs-select"
                      value={ev().matrixMetric ?? "count"}
                      onChange={(e) => patchDraft({ matrixMetric: e.currentTarget.value as ChartMetric })}
                    >
                      <option value="count">Count</option>
                      <option value="sum">Sum</option>
                      <option value="avg">Average</option>
                      <option value="min">Min</option>
                      <option value="max">Max</option>
                    </select>
                  </SettingRow>
                  <Show when={(ev().matrixMetric ?? "count") !== "count"}>
                    <SettingRow label="Value">
                      <select
                        class="input vs-select"
                        value={ev().matrixValueField || props.numericColumns[0] || ""}
                        onChange={(e) => patchDraft({ matrixValueField: e.currentTarget.value })}
                      >
                        <For each={props.numericColumns}>
                          {(c) => <option value={c}>{c}</option>}
                        </For>
                      </select>
                    </SettingRow>
                  </Show>
                </Show>
              </Show>

              {/* Tree */}
              <Show when={ev().type === "tree"}>
                <SettingRow label="Nest by">
                  <select
                    class="input vs-select"
                    value={ev().treeParentField || ""}
                    onChange={(e) => patchDraft({ treeParentField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Parent page</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
              </Show>

              {/* Graph */}
              <Show when={ev().type === "graph"}>
                <SettingRow label="Layout">
                  <div class="segmented vs-seg">
                    <button
                      type="button"
                      class={(ev().graphLayout ?? "force") === "force" ? "active" : ""}
                      onClick={() => patchDraft({ graphLayout: "force" })}
                    >
                      Force
                    </button>
                    <button
                      type="button"
                      class={ev().graphLayout === "hierarchy" ? "active" : ""}
                      onClick={() => patchDraft({ graphLayout: "hierarchy" })}
                    >
                      Hierarchy
                    </button>
                  </div>
                </SettingRow>
                <SettingRow label="Edges">
                  <select
                    class="input vs-select"
                    value={ev().graphEdgeField || ""}
                    onChange={(e) => patchDraft({ graphEdgeField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Relations + [[links]]</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
                <SettingRow label="Color">
                  <select
                    class="input vs-select"
                    value={ev().graphColorField || ""}
                    onChange={(e) => patchDraft({ graphColorField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Auto</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
              </Show>

              {/* Heatmap */}
              <Show when={ev().type === "heatmap"}>
                <SettingRow label="Date">
                  <select
                    class="input vs-select"
                    value={ev().heatmapDateField || props.defaultDateField}
                    onChange={(e) => patchDraft({ heatmapDateField: e.currentTarget.value })}
                  >
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="completed_dates">completed_dates</option>
                    <option value="updated_at">updated_at</option>
                  </select>
                </SettingRow>
                <SettingRow label="Metric">
                  <select
                    class="input vs-select"
                    value={ev().heatmapMetric ?? "count"}
                    onChange={(e) => patchDraft({ heatmapMetric: e.currentTarget.value as "count" | "sum" })}
                  >
                    <option value="count">Count</option>
                    <option value="sum">Sum field</option>
                  </select>
                </SettingRow>
                <Show when={ev().heatmapMetric === "sum"}>
                  <SettingRow label="Value">
                    <select
                      class="input vs-select"
                      value={ev().heatmapValueField || props.numericColumns[0] || ""}
                      onChange={(e) => patchDraft({ heatmapValueField: e.currentTarget.value })}
                    >
                      <For each={props.numericColumns}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </SettingRow>
                </Show>
              </Show>

              {/* Lightbox */}
              <Show when={ev().type === "lightbox"}>
                <SettingRow label="Image">
                  <select
                    class="input vs-select"
                    value={ev().lightboxImageField || ""}
                    onChange={(e) => patchDraft({ lightboxImageField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Cover / first image</option>
                    <For each={nonPageCols()}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </SettingRow>
              </Show>

              {/* Chart */}
              <Show when={ev().type === "chart"}>
                <SettingRow label="Style" stacked>
                  <div class="segmented vs-seg-full">
                    <For each={CHART_KINDS}>
                      {(ck) => (
                        <button
                          type="button"
                          class={(ev().chartKind ?? "bar") === ck.kind ? "active" : ""}
                          onClick={() => patchDraft({ chartKind: ck.kind })}
                        >
                          {ck.label}
                        </button>
                      )}
                    </For>
                  </div>
                </SettingRow>
                <SettingRow label="Group by">
                  <select
                    class="input vs-select"
                    value={ev().chartGroupBy || props.defaultChartGroupBy}
                    onChange={(e) => patchDraft({ chartGroupBy: e.currentTarget.value })}
                  >
                    <For each={props.allColumns}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <Show when={!props.allColumns.includes("collection")}>
                      <option value="collection">collection</option>
                    </Show>
                    <Show when={!props.allColumns.includes("page")}>
                      <option value="page">page</option>
                    </Show>
                    <option value="view">view</option>
                  </select>
                </SettingRow>
                <SettingRow label="Split by">
                  <select
                    class="input vs-select"
                    value={ev().chartSplitBy || ""}
                    onChange={(e) => patchDraft({ chartSplitBy: e.currentTarget.value || undefined })}
                  >
                    <option value="">None (single series)</option>
                    <For each={props.allColumns}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <Show when={!props.allColumns.includes("collection")}>
                      <option value="collection">collection</option>
                    </Show>
                    <Show when={!props.allColumns.includes("page")}>
                      <option value="page">page</option>
                    </Show>
                    <option value="view">view</option>
                  </select>
                </SettingRow>
                <Show
                  when={
                    Boolean(ev().chartSplitBy) &&
                    ((ev().chartKind ?? "bar") === "bar" || ev().chartKind === "hbar")
                  }
                >
                  <SettingRow label="Bars">
                    <div class="segmented vs-seg">
                      <button
                        type="button"
                        class={(ev().chartStackMode ?? "stacked") === "stacked" ? "active" : ""}
                        onClick={() => patchDraft({ chartStackMode: "stacked" })}
                      >
                        Stacked
                      </button>
                      <button
                        type="button"
                        class={ev().chartStackMode === "grouped" ? "active" : ""}
                        onClick={() => patchDraft({ chartStackMode: "grouped" })}
                      >
                        Grouped
                      </button>
                    </div>
                  </SettingRow>
                </Show>
                <SettingRow label="Metric">
                  <select
                    class="input vs-select"
                    value={ev().chartMetric ?? "count"}
                    onChange={(e) => {
                      const nextMetric = e.currentTarget.value as ChartMetric;
                      const patch: Partial<SavedBaseView> = { chartMetric: nextMetric };
                      if (!ev().chartGroupBy && props.defaultChartGroupBy) {
                        patch.chartGroupBy = props.defaultChartGroupBy;
                      }
                      if (nextMetric !== "count" && !ev().chartValueField) {
                        const fallbackVal = props.numericColumns[0] || props.allColumns[0];
                        if (fallbackVal) patch.chartValueField = fallbackVal;
                      }
                      patchDraft(patch);
                    }}
                  >
                    <option value="count">Count</option>
                    <option value="sum">Sum</option>
                    <option value="avg">Average</option>
                    <option value="min">Min</option>
                    <option value="max">Max</option>
                  </select>
                </SettingRow>
                <Show when={(ev().chartMetric ?? "count") !== "count"}>
                  <SettingRow label="Value">
                    <select
                      class="input vs-select"
                      value={ev().chartValueField || props.numericColumns[0] || ""}
                      onChange={(e) => patchDraft({ chartValueField: e.currentTarget.value })}
                    >
                      <For each={props.numericColumns.length > 0 ? props.numericColumns : props.allColumns}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </SettingRow>
                </Show>
              </Show>

              {/* Cards */}
              <Show when={ev().type === "cards"}>
                {(() => {
                  const ext = () => ev() as ExtendedSavedBaseView;
                  const size = (): ExtendedCardSize => ext().cardSize ?? "md";
                  const preview = (): CardPreviewSource => ext().cardPreviewSource ?? "cover";
                  return (
                    <>
                      <SettingRow label="Card size">
                        <div class="segmented vs-seg">
                          <button
                            type="button"
                            class={size() === "sm" ? "active" : ""}
                            onClick={() => patchDraft({ cardSize: "sm" } as unknown as Partial<SavedBaseView>)}
                          >
                            Small
                          </button>
                          <button
                            type="button"
                            class={size() === "md" ? "active" : ""}
                            onClick={() => patchDraft({ cardSize: "md" })}
                          >
                            Medium
                          </button>
                          <button
                            type="button"
                            class={size() === "lg" ? "active" : ""}
                            onClick={() => patchDraft({ cardSize: "lg" })}
                          >
                            Large
                          </button>
                        </div>
                      </SettingRow>
                      <SettingRow label="Card preview">
                        <select
                          class="input vs-select"
                          value={preview()}
                          onChange={(e) =>
                            patchDraft({
                              cardPreviewSource: e.currentTarget.value as CardPreviewSource,
                            } as Partial<SavedBaseView>)
                          }
                        >
                          <option value="cover">Page cover</option>
                          <option value="body">Page content</option>
                          <option value="image_prop">Image property</option>
                          <option value="none">None</option>
                        </select>
                      </SettingRow>
                      <Show when={preview() === "image_prop"}>
                        <SettingRow label="Image field">
                          <select
                            class="input vs-select"
                            value={ext().cardImageField || ""}
                            onChange={(e) =>
                              patchDraft({
                                cardImageField: e.currentTarget.value || undefined,
                              } as Partial<SavedBaseView>)
                            }
                          >
                            <option value="">First image URL</option>
                            <For each={nonPageCols()}>
                              {(c) => <option value={c}>{c}</option>}
                            </For>
                          </select>
                        </SettingRow>
                      </Show>
                      <Show when={preview() !== "none"}>
                        <SettingToggle
                          label="Fit image"
                          checked={Boolean(ext().cardFitImage)}
                          onChange={(checked) =>
                            patchDraft({ cardFitImage: checked || undefined } as Partial<SavedBaseView>)
                          }
                        />
                      </Show>
                      <SettingToggle
                        label="Notes excerpt"
                        checked={ev().showExcerpt !== false}
                        onChange={(checked) => patchDraft({ showExcerpt: checked })}
                      />
                    </>
                  );
                })()}
              </Show>

              {/* Load Limit (Table, List, Cards, Board) */}
              <Show
                when={
                  ev().type === "table" ||
                  ev().type === "list" ||
                  ev().type === "cards" ||
                  ev().type === "board"
                }
              >
                <SettingRow label="Limit" stacked>
                  <div class="segmented vs-seg-full">
                    <For each={[5, 10, 25, 50, 100, 0] as const}>
                      {(lim) => (
                        <button
                          type="button"
                          class={(ev().pageLimit ?? 0) === lim ? "active" : ""}
                          onClick={() => patchDraft({ pageLimit: lim > 0 ? lim : undefined })}
                        >
                          {lim === 0 ? "All" : String(lim)}
                        </button>
                      )}
                    </For>
                  </div>
                </SettingRow>
              </Show>
              {/* Conditional Row / Card Highlights (all views) */}
              <div class="vs-hl-section">
                <div class="vs-hl-head">
                  <button
                    type="button"
                    class="vs-hl-toggle"
                    onClick={() => setHighlightsOpen(!highlightsOpen())}
                  >
                    <span>Highlights</span>
                    <Show when={(ev().highlightRules?.length ?? 0) > 0}>
                      <span class="vs-hl-badge">{ev().highlightRules!.length}</span>
                    </Show>
                    <span class="vs-caret">{highlightsOpen() ? "▾" : "▸"}</span>
                  </button>
                  <button
                    type="button"
                    class="vs-head-add"
                    title="Add conditional highlight rule"
                    onClick={() => addHighlightRule()}
                  >
                    + Rule
                  </button>
                </div>
                <Show when={highlightsOpen()}>
                  <div class="vs-hl-list">
                    <Show
                      when={(ev().highlightRules?.length ?? 0) > 0}
                      fallback={
                        <div class="muted" style="font-size: 11px; padding: 2px 4px">
                          Color rows & cards when a property matches.
                        </div>
                      }
                    >
                      <For each={ev().highlightRules ?? []}>
                        {(rule) => {
                          const colorObj = () =>
                            HIGHLIGHT_COLORS.find((c) => c.color === rule.color) ?? HIGHLIGHT_COLORS[0];
                          const cycleColor = () => {
                            const idx = HIGHLIGHT_COLORS.findIndex((c) => c.color === rule.color);
                            const next = HIGHLIGHT_COLORS[(idx + 1) % HIGHLIGHT_COLORS.length].color;
                            updateHighlightRule(rule.id, { color: next });
                          };
                          return (
                            <div class="vs-hl-rule">
                              <button
                                type="button"
                                class="vs-hl-dot-btn"
                                title={`Highlight color: ${colorObj().label} (click to cycle)`}
                                onClick={cycleColor}
                              >
                                <span class="vs-hl-dot" style={{ background: colorObj().dot }} />
                              </button>
                              <select
                                class="input vs-hl-sel"
                                value={rule.field}
                                onChange={(e) => updateHighlightRule(rule.id, { field: e.currentTarget.value })}
                              >
                                <option value="title">title</option>
                                <For each={nonPageCols()}>
                                  {(c) => <option value={c}>{c}</option>}
                                </For>
                              </select>
                              <select
                                class="input vs-hl-op"
                                value={rule.op}
                                onChange={(e) =>
                                  updateHighlightRule(rule.id, { op: e.currentTarget.value as BaseFilterOp })
                                }
                              >
                                <For each={HIGHLIGHT_OPS}>
                                  {(op) => <option value={op.op}>{op.label}</option>}
                                </For>
                              </select>
                              <Show when={highlightOpNeedsValue(rule.op)}>
                                <input
                                  class="input vs-hl-val"
                                  value={rule.value}
                                  placeholder="value"
                                  onInput={(e) => updateHighlightRule(rule.id, { value: e.currentTarget.value })}
                                />
                              </Show>
                              <button
                                type="button"
                                class="icon-btn danger-hover"
                                title="Remove highlight rule"
                                onClick={() => removeHighlightRule(rule.id)}
                              >
                                ×
                              </button>
                            </div>
                          );
                        }}
                      </For>
                    </Show>
                  </div>
                </Show>
              </div>
            </div>

            <Show when={props.viewsList.length > 1}>
              <div class="vs-footer">
                <button
                  type="button"
                  class="vs-ghost-sm danger"
                  onClick={() => deleteViewById(ev().id)}
                >
                  Delete view
                </button>
              </div>
            </Show>
          </div>
        )}
      </Show>

      {/* NEW VIEW DRILL-DOWN PANEL */}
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
            placeholder="View name (e.g. Timeline, Board…)"
          />
          <Show when={recommendedViews().length > 0}>
            <div class="vs-rec-strip">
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
          <div class="vs-presets-strip">
            <span class="vs-presets-label">Presets</span>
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
          <Show when={newViewType() === "cards" || newViewType() === "board" || newViewType() === "chronicle" || newViewType() === "calendar" || newViewType() === "heatmap" || newViewType() === "atlas" || newViewType() === "matrix" || newViewType() === "graph" || newViewType() === "lightbox"}>
            <div class="vs-new-opts">
              <button
                type="button"
                class="vs-hl-toggle"
                onClick={() => setNewOptsOpen(!newOptsOpen())}
              >
                <span>Initial options</span>
                <span class="vs-caret">{newOptsOpen() ? "▾" : "▸"}</span>
              </button>
              <Show when={newOptsOpen()}>
                <div class="vs-settings-group" style="padding-top: 4px">
                  <Show when={newViewType() === "board"}>
                    <SettingRow label="Group by">
                      <select
                        class="input vs-select"
                        value={newViewPatch().groupBy || props.defaultBoardGroupKey}
                        onChange={(e) => setNewViewPatch((p) => ({ ...p, groupBy: e.currentTarget.value }))}
                      >
                        <For each={props.allColumns}>{(c) => <option value={c}>{c}</option>}</For>
                      </select>
                    </SettingRow>
                  </Show>
                  <Show when={newViewType() === "cards"}>
                    <SettingRow label="Card size">
                      <div class="segmented vs-seg">
                        <button
                          type="button"
                          class={(newViewPatch() as Partial<ExtendedSavedBaseView>).cardSize === "sm" ? "active" : ""}
                          onClick={() =>
                            setNewViewPatch((p) => ({ ...p, cardSize: "sm" } as unknown as Partial<SavedBaseView>))
                          }
                        >
                          Small
                        </button>
                        <button
                          type="button"
                          class={((newViewPatch() as Partial<ExtendedSavedBaseView>).cardSize ?? "md") === "md" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, cardSize: "md" }))}
                        >
                          Medium
                        </button>
                        <button
                          type="button"
                          class={newViewPatch().cardSize === "lg" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, cardSize: "lg" }))}
                        >
                          Large
                        </button>
                      </div>
                    </SettingRow>
                  </Show>
                  <Show when={newViewType() === "chronicle"}>
                    <SettingRow label="Layout">
                      <div class="segmented vs-seg">
                        <button
                          type="button"
                          class={(newViewPatch().chronicleOrientation ?? "horizontal") === "horizontal" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, chronicleOrientation: "horizontal" }))}
                        >
                          Horizontal
                        </button>
                        <button
                          type="button"
                          class={newViewPatch().chronicleOrientation === "vertical" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, chronicleOrientation: "vertical" }))}
                        >
                          Vertical
                        </button>
                      </div>
                    </SettingRow>
                    <SettingRow label="Axis">
                      <select
                        class="input vs-select"
                        value={newViewPatch().chronicleDateField ?? props.defaultDateField}
                        onChange={(e) => setNewViewPatch((p) => ({ ...p, chronicleDateField: e.currentTarget.value }))}
                      >
                        <option value="">Collection order</option>
                        <For each={nonPageCols()}>{(c) => <option value={c}>{c}</option>}</For>
                        <option value="updated_at">updated_at</option>
                      </select>
                    </SettingRow>
                  </Show>
                  <Show when={newViewType() === "calendar" || newViewType() === "heatmap"}>
                    <SettingRow label="Date field">
                      <select
                        class="input vs-select"
                        value={
                          (newViewType() === "heatmap"
                            ? newViewPatch().heatmapDateField
                            : newViewPatch().dateField) || props.defaultDateField
                        }
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setNewViewPatch((p) =>
                            newViewType() === "heatmap" ? { ...p, heatmapDateField: v } : { ...p, dateField: v },
                          );
                        }}
                      >
                        <For each={nonPageCols()}>{(c) => <option value={c}>{c}</option>}</For>
                        <option value="updated_at">updated_at</option>
                      </select>
                    </SettingRow>
                  </Show>
                  <Show when={newViewType() === "matrix"}>
                    <SettingRow label="Mode">
                      <div class="segmented vs-seg">
                        <button
                          type="button"
                          class={(newViewPatch().matrixMode ?? "cards") === "cards" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, matrixMode: "cards" }))}
                        >
                          Cards
                        </button>
                        <button
                          type="button"
                          class={newViewPatch().matrixMode === "pivot" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, matrixMode: "pivot" }))}
                        >
                          Pivot
                        </button>
                      </div>
                    </SettingRow>
                  </Show>
                  <Show when={newViewType() === "atlas"}>
                    <SettingRow label="Map image">
                      <input
                        class="input vs-input"
                        value={newViewPatch().atlasMapUrl || ""}
                        placeholder="Image URL (optional)"
                        onInput={(e) => setNewViewPatch((p) => ({ ...p, atlasMapUrl: e.currentTarget.value || undefined }))}
                      />
                    </SettingRow>
                  </Show>
                  <Show when={newViewType() === "graph"}>
                    <SettingRow label="Layout">
                      <div class="segmented vs-seg">
                        <button
                          type="button"
                          class={(newViewPatch().graphLayout ?? "force") === "force" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, graphLayout: "force" }))}
                        >
                          Force
                        </button>
                        <button
                          type="button"
                          class={newViewPatch().graphLayout === "hierarchy" ? "active" : ""}
                          onClick={() => setNewViewPatch((p) => ({ ...p, graphLayout: "hierarchy" }))}
                        >
                          Hierarchy
                        </button>
                      </div>
                    </SettingRow>
                  </Show>
                  <Show when={newViewType() === "chart"}>
                    <SettingRow label="Group by">
                      <select
                        class="input vs-select"
                        value={newViewPatch().chartGroupBy || props.defaultChartGroupBy}
                        onChange={(e) => setNewViewPatch((p) => ({ ...p, chartGroupBy: e.currentTarget.value }))}
                      >
                        <For each={props.allColumns}>{(c) => <option value={c}>{c}</option>}</For>
                        <Show when={!props.allColumns.includes("collection")}>
                          <option value="collection">collection</option>
                        </Show>
                        <Show when={!props.allColumns.includes("page")}>
                          <option value="page">page</option>
                        </Show>
                        <option value="view">view</option>
                      </select>
                    </SettingRow>
                    <SettingRow label="Split by">
                      <select
                        class="input vs-select"
                        value={newViewPatch().chartSplitBy || ""}
                        onChange={(e) =>
                          setNewViewPatch((p) => ({ ...p, chartSplitBy: e.currentTarget.value || undefined }))
                        }
                      >
                        <option value="">None (single series)</option>
                        <For each={props.allColumns}>{(c) => <option value={c}>{c}</option>}</For>
                        <Show when={!props.allColumns.includes("collection")}>
                          <option value="collection">collection</option>
                        </Show>
                        <Show when={!props.allColumns.includes("page")}>
                          <option value="page">page</option>
                        </Show>
                        <option value="view">view</option>
                      </select>
                    </SettingRow>
                    <SettingRow label="Metric">
                      <select
                        class="input vs-select"
                        value={newViewPatch().chartMetric ?? "count"}
                        onChange={(e) => {
                          const nextMetric = e.currentTarget.value as ChartMetric;
                          setNewViewPatch((p) => ({
                            ...p,
                            chartMetric: nextMetric,
                            ...(nextMetric !== "count" && !p.chartValueField
                              ? { chartValueField: props.numericColumns[0] || props.allColumns[0] || "" }
                              : {}),
                          }));
                        }}
                      >
                        <option value="count">Count</option>
                        <option value="sum">Sum</option>
                        <option value="avg">Average</option>
                        <option value="min">Min</option>
                        <option value="max">Max</option>
                      </select>
                    </SettingRow>
                    <Show when={(newViewPatch().chartMetric ?? "count") !== "count"}>
                      <SettingRow label="Value">
                        <select
                          class="input vs-select"
                          value={newViewPatch().chartValueField || props.numericColumns[0] || ""}
                          onChange={(e) => setNewViewPatch((p) => ({ ...p, chartValueField: e.currentTarget.value }))}
                        >
                          <For each={props.numericColumns.length > 0 ? props.numericColumns : props.allColumns}>
                            {(c) => <option value={c}>{c}</option>}
                          </For>
                        </select>
                      </SettingRow>
                    </Show>
                  </Show>
                  <Show when={newViewType() === "lightbox"}>
                    <SettingRow label="Image field">
                      <select
                        class="input vs-select"
                        value={newViewPatch().lightboxImageField || ""}
                        onChange={(e) =>
                          setNewViewPatch((p) => ({ ...p, lightboxImageField: e.currentTarget.value || undefined }))
                        }
                      >
                        <option value="">Auto (cover / body)</option>
                        <For each={nonPageCols()}>{(c) => <option value={c}>{c}</option>}</For>
                      </select>
                    </SettingRow>
                  </Show>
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
