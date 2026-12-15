import { createSignal, For, onCleanup, Show } from "solid-js";
import type { CollectionExportFormat } from "../exporting";
import type { BaseViewStyle, ChartMetric, SavedBaseView } from "../api";
import { CHART_KINDS, iconForViewType, makeViewId, VIEW_TYPES } from "../collectionEngine";

export interface ViewsPopoverProps {
  /** Open straight on the New View form (Alt+V). */
  startCreating?: boolean;
  viewsList: SavedBaseView[];
  activeView: SavedBaseView;
  allColumns: string[];
  numericColumns: string[];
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

export function ViewsPopover(props: ViewsPopoverProps) {
  const [creatingView, setCreatingView] = createSignal(props.startCreating ?? false);
  const [newViewName, setNewViewName] = createSignal("");
  const [newViewType, setNewViewType] = createSignal<BaseViewStyle>("table");
  const [editingViewId, setEditingViewId] = createSignal<string | null>(null);
  const [editDraft, setEditDraft] = createSignal<SavedBaseView | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");

  const editedView = () => editDraft();

  function beginEditView(v: SavedBaseView) {
    setCreatingView(false);
    setEditingViewId(v.id);
    setEditDraft({ ...v });
    setRenameDraft(v.name);
    props.onEditingChange?.(true);
  }

  function cancelEditView() {
    setEditingViewId(null);
    setEditDraft(null);
    props.onEditingChange?.(false);
  }

  function patchDraft(patch: Partial<SavedBaseView>) {
    setEditDraft((cur) => (cur ? { ...cur, ...patch } : cur));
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
    setEditingViewId(null);
    setEditDraft(null);
    props.onEditingChange?.(false);
    if (closePopover) props.onClose();
  }

  onCleanup(() => {
    props.onEditingChange?.(false);
  });

  function createView(ev: SubmitEvent) {
    ev.preventDefault();
    const type = newViewType();
    const fallbackName = type[0].toUpperCase() + type.slice(1);
    const name = newViewName().trim() || fallbackName;
    const created: SavedBaseView = {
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
    if (editingViewId() === id) cancelEditView();
  }

  return (
    <div
      class="base-popover"
      style="left: 0; min-width: 296px; max-height: min(82vh, 660px); overflow-y: auto"
    >
      <div class="row" style="justify-content: space-between; align-items: center; padding-right: 4px">
        <div class="popover-label">Views</div>
        <button
          type="button"
          class="icon-btn"
          title="Close views menu"
          onClick={() => {
            cancelEditView();
            props.onClose();
          }}
        >
          ×
        </button>
      </div>

      <div class="popover-list">
        <For each={props.viewsList}>
          {(v, idx) => {
            const isCur = () => v.id === props.activeView.id;
            const isEditingThis = () => editingViewId() === v.id;
            return (
              <div class={isCur() ? "popover-view-row active" : "popover-view-row"}>
                <button
                  type="button"
                  class="popover-view-select"
                  onClick={() => {
                    props.onChangeViews(props.viewsList, v.id);
                    cancelEditView();
                    setCreatingView(false);
                    props.onClose();
                  }}
                >
                  <span class="base-view-icon">{iconForViewType(v.type)}</span>
                  <span class="popover-item-label">{v.name}</span>
                  <span class="popover-item-meta">{v.type}</span>
                  <Show when={isCur()}>
                    <span class="popover-check">✓</span>
                  </Show>
                </button>
                <div class="popover-view-actions">
                  <Show when={props.viewsList.length > 1}>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Move up"
                      disabled={idx() === 0}
                      onClick={() => props.onMoveViewOrder(v.id, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Move down"
                      disabled={idx() === props.viewsList.length - 1}
                      onClick={() => props.onMoveViewOrder(v.id, 1)}
                    >
                      ↓
                    </button>
                  </Show>
                  <button
                    type="button"
                    class={isEditingThis() ? "icon-btn active-icon" : "icon-btn"}
                    title={`Edit "${v.name}" view`}
                    onClick={() => {
                      if (isEditingThis()) {
                        cancelEditView();
                      } else {
                        beginEditView(v);
                      }
                    }}
                  >
                    ✎
                  </button>
                  <Show when={props.viewsList.length > 1}>
                    <button
                      type="button"
                      class="icon-btn danger-hover"
                      title={`Delete "${v.name}" view`}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteViewById(v.id);
                      }}
                    >
                      ×
                    </button>
                  </Show>
                </div>
              </div>
            );
          }}
        </For>
      </div>

      {/* Edit ANY Selected View */}
      <Show when={editedView()}>
        {(ev) => (
          <>
            <div class="popover-sep" />
            <div class="popover-subform">
              <div class="row" style="justify-content: space-between">
                <span class="popover-label" style="padding: 0">
                  Edit "{ev().name}"
                </span>
                <button
                  type="button"
                  class="popover-ghost"
                  onClick={() => duplicateView(ev())}
                >
                  Duplicate
                </button>
              </div>

              <input
                class="input compact"
                value={renameDraft()}
                onInput={(e) => setRenameDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveEditView(true);
                  }
                }}
                placeholder="View name..."
              />

              <div class="layout-pills">
                <For each={VIEW_TYPES}>
                  {(vt) => (
                    <button
                      type="button"
                      class={ev().type === vt.type ? "layout-pill active" : "layout-pill"}
                      onClick={() => patchDraft({ type: vt.type })}
                    >
                      <span>{vt.icon}</span>
                      <span>{vt.label}</span>
                    </button>
                  )}
                </For>
              </div>

              {/* Board-specific Group By option */}
              <Show when={ev().type === "board"}>
                <div class="field">
                  <label><span>Group columns by</span></label>
                  <select
                    class="input compact"
                    value={ev().groupBy || props.defaultBoardGroupKey}
                    onChange={(e) => patchDraft({ groupBy: e.currentTarget.value })}
                  >
                    <For each={props.allColumns}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <Show when={!props.allColumns.includes("page")}>
                      <option value="page">page (where each row lives)</option>
                    </Show>
                    <option value="view">view (text / canvas / collection)</option>
                  </select>
                </div>
              </Show>

              {/* Calendar-specific Date Field option */}
              <Show when={ev().type === "calendar"}>
                <div class="field">
                  <label><span>Date property</span></label>
                  <select
                    class="input compact"
                    value={ev().dateField || props.defaultDateField}
                    onChange={(e) => patchDraft({ dateField: e.currentTarget.value })}
                  >
                    <For each={props.allColumns.filter((c) => c !== "page")}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="updated_at">updated_at</option>
                  </select>
                </div>
              </Show>

              {/* Timeline-specific Start/End Date & Zoom options */}
              <Show when={ev().type === "timeline"}>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>Start date</span></label>
                    <select
                      class="input compact"
                      value={ev().startDateField || props.defaultDateField}
                      onChange={(e) => patchDraft({ startDateField: e.currentTarget.value })}
                    >
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                      <option value="updated_at">updated_at</option>
                    </select>
                  </div>
                  <div class="field" style="flex: 1">
                    <label><span>End date</span></label>
                    <select
                      class="input compact"
                      value={ev().endDateField ?? props.defaultEndDateField}
                      onChange={(e) => patchDraft({ endDateField: e.currentTarget.value })}
                    >
                      <option value="">None (3-day bar)</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </div>
                </div>
              </Show>

              {/* Chronicle-specific Orientation, Scale, Axis, Display Label, Era & Summary options */}
              <Show when={ev().type === "chronicle"}>
                <div class="row" style="justify-content: space-between; gap: 6px">
                  <span class="muted" style="font-size: 12px">Layout</span>
                  <div class="segmented">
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
                </div>
                <div class="row" style="justify-content: space-between; gap: 6px">
                  <span class="muted" style="font-size: 12px">Spacing</span>
                  <div class="segmented">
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
                </div>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>Date / Axis field</span></label>
                    <select
                      class="input compact"
                      value={ev().chronicleDateField ?? props.defaultDateField}
                      onChange={(e) => patchDraft({ chronicleDateField: e.currentTarget.value })}
                    >
                      <option value="">Collection order</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                      <option value="updated_at">updated_at</option>
                    </select>
                  </div>
                  <div class="field" style="flex: 1">
                    <label><span>Display label</span></label>
                    <select
                      class="input compact"
                      value={ev().chronicleLabelField || ""}
                      onChange={(e) =>
                        patchDraft({ chronicleLabelField: e.currentTarget.value || undefined })
                      }
                    >
                      <option value="">Same as axis</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </div>
                </div>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>Era / Group</span></label>
                    <select
                      class="input compact"
                      value={ev().chronicleEraField || ""}
                      onChange={(e) =>
                        patchDraft({ chronicleEraField: e.currentTarget.value || undefined })
                      }
                    >
                      <option value="">Auto / None</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </div>
                  <div class="field" style="flex: 1">
                    <label><span>Summary field</span></label>
                    <select
                      class="input compact"
                      value={ev().chronicleSummaryField || ""}
                      onChange={(e) =>
                        patchDraft({ chronicleSummaryField: e.currentTarget.value || undefined })
                      }
                    >
                      <option value="">Page excerpt</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </div>
                </div>
                <label class="popover-check-row" style="padding: 3px 2px">
                  <input
                    type="checkbox"
                    checked={ev().showExcerpt !== false}
                    onChange={(e) => patchDraft({ showExcerpt: e.currentTarget.checked })}
                  />
                  <span>Show spotlight description</span>
                </label>
              </Show>

              {/* Feed-specific options */}
              <Show when={ev().type === "feed"}>
                <label class="popover-check-row" style="padding: 3px 2px">
                  <input
                    type="checkbox"
                    checked={Boolean(ev().feedShowFull)}
                    onChange={(e) => patchDraft({ feedShowFull: e.currentTarget.checked })}
                  />
                  <span>Expand full Markdown bodies by default</span>
                </label>
              </Show>

              {/* Atlas Pin Map options */}
              <Show when={ev().type === "atlas"}>
                <div class="field">
                  <label><span>Custom map image URL</span></label>
                  <input
                    class="input compact"
                    value={ev().atlasMapUrl || ""}
                    onInput={(e) => patchDraft({ atlasMapUrl: e.currentTarget.value.trim() || undefined })}
                    placeholder="https://... or upload directly in Atlas view"
                  />
                </div>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>X coordinate field</span></label>
                    <input
                      class="input compact"
                      value={ev().atlasXField || "map_x"}
                      onInput={(e) => patchDraft({ atlasXField: e.currentTarget.value.trim() || "map_x" })}
                    />
                  </div>
                  <div class="field" style="flex: 1">
                    <label><span>Y coordinate field</span></label>
                    <input
                      class="input compact"
                      value={ev().atlasYField || "map_y"}
                      onInput={(e) => patchDraft({ atlasYField: e.currentTarget.value.trim() || "map_y" })}
                    />
                  </div>
                </div>
                <div class="field">
                  <label><span>Pin color property</span></label>
                  <select
                    class="input compact"
                    value={ev().atlasColorField || ""}
                    onChange={(e) => patchDraft({ atlasColorField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Auto (status / model)</option>
                    <For each={props.allColumns.filter((c) => c !== "page")}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </div>
              </Show>

              {/* Matrix 2D Grid options */}
              <Show when={ev().type === "matrix"}>
                <div class="row" style="justify-content: space-between; gap: 6px">
                  <span class="muted" style="font-size: 12px">Display</span>
                  <div class="segmented">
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
                </div>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>Rows property</span></label>
                    <select
                      class="input compact"
                      value={ev().matrixRowField || ""}
                      onChange={(e) => patchDraft({ matrixRowField: e.currentTarget.value || undefined })}
                    >
                      <option value="">Auto</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                      <option value="view">view</option>
                    </select>
                  </div>
                  <div class="field" style="flex: 1">
                    <label><span>Columns property</span></label>
                    <select
                      class="input compact"
                      value={ev().matrixColField || ""}
                      onChange={(e) => patchDraft({ matrixColField: e.currentTarget.value || undefined })}
                    >
                      <option value="">Auto</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                      <option value="view">view</option>
                    </select>
                  </div>
                </div>
                <Show when={ev().matrixMode === "pivot"}>
                  <div class="row" style="gap: 6px">
                    <div class="field" style="flex: 1">
                      <label><span>Pivot metric</span></label>
                      <select
                        class="input compact"
                        value={ev().matrixMetric ?? "count"}
                        onChange={(e) =>
                          patchDraft({ matrixMetric: e.currentTarget.value as ChartMetric })
                        }
                      >
                        <option value="count">Count</option>
                        <option value="sum">Sum</option>
                        <option value="avg">Average</option>
                        <option value="min">Min</option>
                        <option value="max">Max</option>
                      </select>
                    </div>
                    <Show when={(ev().matrixMetric ?? "count") !== "count"}>
                      <div class="field" style="flex: 1">
                        <label><span>Value field</span></label>
                        <select
                          class="input compact"
                          value={ev().matrixValueField || props.numericColumns[0] || ""}
                          onChange={(e) => patchDraft({ matrixValueField: e.currentTarget.value })}
                        >
                          <For each={props.numericColumns}>
                            {(c) => <option value={c}>{c}</option>}
                          </For>
                        </select>
                      </div>
                    </Show>
                  </div>
                </Show>
              </Show>

              {/* Tree Hierarchy options */}
              <Show when={ev().type === "tree"}>
                <div class="field">
                  <label><span>Nest by</span></label>
                  <select
                    class="input compact"
                    value={ev().treeParentField || ""}
                    onChange={(e) => patchDraft({ treeParentField: e.currentTarget.value || undefined })}
                  >
                    <option value="">Page hierarchy (parent page)</option>
                    <For each={props.allColumns.filter((c) => c !== "page")}>
                      {(c) => <option value={c}>Property: {c}</option>}
                    </For>
                  </select>
                </div>
              </Show>

              {/* Collection Relation Graph options */}
              <Show when={ev().type === "graph"}>
                <div class="row" style="justify-content: space-between; gap: 6px">
                  <span class="muted" style="font-size: 12px">Layout</span>
                  <div class="segmented">
                    <button
                      type="button"
                      class={(ev().graphLayout ?? "force") === "force" ? "active" : ""}
                      onClick={() => patchDraft({ graphLayout: "force" })}
                    >
                      Force Web
                    </button>
                    <button
                      type="button"
                      class={ev().graphLayout === "hierarchy" ? "active" : ""}
                      onClick={() => patchDraft({ graphLayout: "hierarchy" })}
                    >
                      Hierarchy
                    </button>
                  </div>
                </div>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>Edge source</span></label>
                    <select
                      class="input compact"
                      value={ev().graphEdgeField || ""}
                      onChange={(e) => patchDraft({ graphEdgeField: e.currentTarget.value || undefined })}
                    >
                      <option value="">All relations + [[links]]</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </div>
                  <div class="field" style="flex: 1">
                    <label><span>Node color</span></label>
                    <select
                      class="input compact"
                      value={ev().graphColorField || ""}
                      onChange={(e) => patchDraft({ graphColorField: e.currentTarget.value || undefined })}
                    >
                      <option value="">Auto (status / model)</option>
                      <For each={props.allColumns.filter((c) => c !== "page")}>
                        {(c) => <option value={c}>{c}</option>}
                      </For>
                    </select>
                  </div>
                </div>
              </Show>

              {/* Year Heatmap options */}
              <Show when={ev().type === "heatmap"}>
                <div class="field">
                  <label><span>Date source</span></label>
                  <select
                    class="input compact"
                    value={ev().heatmapDateField || props.defaultDateField}
                    onChange={(e) => patchDraft({ heatmapDateField: e.currentTarget.value })}
                  >
                    <For each={props.allColumns.filter((c) => c !== "page")}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <option value="completed_dates">completed_dates (habits)</option>
                    <option value="updated_at">updated_at</option>
                  </select>
                </div>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>Metric</span></label>
                    <select
                      class="input compact"
                      value={ev().heatmapMetric ?? "count"}
                      onChange={(e) =>
                        patchDraft({ heatmapMetric: e.currentTarget.value as "count" | "sum" })
                      }
                    >
                      <option value="count">Count entries</option>
                      <option value="sum">Sum field</option>
                    </select>
                  </div>
                  <Show when={ev().heatmapMetric === "sum"}>
                    <div class="field" style="flex: 1">
                      <label><span>Value field</span></label>
                      <select
                        class="input compact"
                        value={ev().heatmapValueField || props.numericColumns[0] || ""}
                        onChange={(e) => patchDraft({ heatmapValueField: e.currentTarget.value })}
                      >
                        <For each={props.numericColumns}>
                          {(c) => <option value={c}>{c}</option>}
                        </For>
                      </select>
                    </div>
                  </Show>
                </div>
              </Show>

              {/* Lightbox / Gallery Strip options */}
              <Show when={ev().type === "lightbox"}>
                <div class="field">
                  <label><span>Image property</span></label>
                  <select
                    class="input compact"
                    value={ev().lightboxImageField || ""}
                    onChange={(e) =>
                      patchDraft({ lightboxImageField: e.currentTarget.value || undefined })
                    }
                  >
                    <option value="">Cover or first body image</option>
                    <For each={props.allColumns.filter((c) => c !== "page")}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                  </select>
                </div>
              </Show>

              {/* Chart-specific Style, Group By & Metric options */}
              <Show when={ev().type === "chart"}>
                <div class="field">
                  <label><span>Chart style</span></label>
                  <div class="segmented" style="width: 100%">
                    <For each={CHART_KINDS}>
                      {(ck) => (
                        <button
                          type="button"
                          style="flex: 1"
                          class={(ev().chartKind ?? "bar") === ck.kind ? "active" : ""}
                          onClick={() => patchDraft({ chartKind: ck.kind })}
                        >
                          {ck.label}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
                <div class="field">
                  <label><span>Group by (X-axis / slices)</span></label>
                  <select
                    class="input compact"
                    value={ev().chartGroupBy || props.defaultChartGroupBy}
                    onChange={(e) => patchDraft({ chartGroupBy: e.currentTarget.value })}
                  >
                    <For each={props.allColumns}>
                      {(c) => <option value={c}>{c}</option>}
                    </For>
                    <Show when={!props.allColumns.includes("page")}>
                      <option value="page">page (where each row lives)</option>
                    </Show>
                    <option value="view">view</option>
                  </select>
                </div>
                <div class="row" style="gap: 6px">
                  <div class="field" style="flex: 1">
                    <label><span>Metric</span></label>
                    <select
                      class="input compact"
                      value={ev().chartMetric ?? "count"}
                      onChange={(e) =>
                        patchDraft({ chartMetric: e.currentTarget.value as ChartMetric })
                      }
                    >
                      <option value="count">Count pages</option>
                      <option value="sum">Sum</option>
                      <option value="avg">Average</option>
                      <option value="min">Min</option>
                      <option value="max">Max</option>
                    </select>
                  </div>
                  <Show when={(ev().chartMetric ?? "count") !== "count"}>
                    <div class="field" style="flex: 1">
                      <label><span>Field</span></label>
                      <select
                        class="input compact"
                        value={ev().chartValueField || props.numericColumns[0] || ""}
                        onChange={(e) => patchDraft({ chartValueField: e.currentTarget.value })}
                      >
                        <For each={props.numericColumns.length > 0 ? props.numericColumns : props.allColumns}>
                          {(c) => <option value={c}>{c}</option>}
                        </For>
                      </select>
                    </div>
                  </Show>
                </div>
              </Show>

              {/* Cards-specific Size & Excerpt options */}
              <Show when={ev().type === "cards"}>
                <div class="row" style="justify-content: space-between">
                  <span class="muted" style="font-size: 12px">Card size</span>
                  <div class="segmented">
                    <button
                      type="button"
                      class={(ev().cardSize ?? "md") === "md" ? "active" : ""}
                      onClick={() => patchDraft({ cardSize: "md" })}
                    >
                      Medium
                    </button>
                    <button
                      type="button"
                      class={ev().cardSize === "lg" ? "active" : ""}
                      onClick={() => patchDraft({ cardSize: "lg" })}
                    >
                      Large
                    </button>
                  </div>
                </div>
                <label class="popover-check-row" style="padding: 3px 2px">
                  <input
                    type="checkbox"
                    checked={ev().showExcerpt !== false}
                    onChange={(e) => patchDraft({ showExcerpt: e.currentTarget.checked })}
                  />
                  <span>Show notes excerpt</span>
                </label>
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
                <div class="field">
                  <label><span>Load limit</span></label>
                  <div class="segmented" style="width: 100%">
                    <For each={[5, 10, 25, 50, 100, 0] as const}>
                      {(lim) => (
                        <button
                          type="button"
                          style="flex: 1; padding: 4px 2px"
                          class={(ev().pageLimit ?? 0) === lim ? "active" : ""}
                          onClick={() => patchDraft({ pageLimit: lim > 0 ? lim : undefined })}
                        >
                          {lim === 0 ? "All" : String(lim)}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>

              <div class="row" style="justify-content: space-between; margin-top: 4px; gap: 6px">
                <Show
                  when={props.viewsList.length > 1}
                  fallback={<span class="muted" style="font-size: 11.5px">Only view</span>}
                >
                  <button
                    type="button"
                    class="popover-ghost danger"
                    onClick={() => deleteViewById(ev().id)}
                  >
                    Delete
                  </button>
                </Show>
                <div class="row" style="gap: 4px">
                  <button
                    type="button"
                    class="popover-ghost"
                    onClick={() => cancelEditView()}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    class="btn primary compact"
                    onClick={() => saveEditView(true)}
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </Show>

      <div class="popover-sep" />

      {/* Add New Custom View */}
      <Show
        when={creatingView()}
        fallback={
          <button
            type="button"
            class="popover-item add-view-btn"
            onClick={() => {
              setEditingViewId(null);
              setCreatingView(true);
            }}
          >
            <span>+</span>
            <span>Add view</span>
          </button>
        }
      >
        <form class="popover-subform" onSubmit={createView}>
          <div class="popover-label">
            New View <span class="muted" style="font-weight: 400">· ↑↓ type · ↵ add</span>
          </div>
          <input
            class="input compact"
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
                  return VIEW_TYPES[(idx + step + VIEW_TYPES.length) % VIEW_TYPES.length].type;
                });
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setCreatingView(false);
                props.onClose();
              }
            }}
            placeholder="e.g. Active, Gallery, Kanban..."
          />
          <div class="layout-pills">
            <For each={VIEW_TYPES}>
              {(vt) => (
                <button
                  type="button"
                  class={
                    newViewType() === vt.type ? "layout-pill active" : "layout-pill"
                  }
                  onClick={() => setNewViewType(vt.type)}
                >
                  <span>{vt.icon}</span>
                  <span>{vt.label}</span>
                </button>
              )}
            </For>
          </div>
          <div class="row" style="justify-content: flex-end; gap: 6px">
            <button
              type="button"
              class="popover-ghost"
              onClick={() => setCreatingView(false)}
            >
              Cancel
            </button>
            <button type="submit" class="btn primary compact">
              Add view
            </button>
          </div>
        </form>
      </Show>

      <div class="popover-sep" />
      <div class="popover-actions-row">
        <span class="muted" style="font-size: 12px">Export</span>
        <button type="button" class="popover-ghost" title="Visible items and columns as CSV" onClick={() => props.onExport("csv")}>
          ↓ CSV
        </button>
        <button type="button" class="popover-ghost" title="Visible items as one Markdown file" onClick={() => props.onExport("md")}>
          ↓ .md
        </button>
        <button type="button" class="popover-ghost" title="Visible items as JSON" onClick={() => props.onExport("json")}>
          ↓ JSON
        </button>
      </div>
      <Show when={props.canImport}>
        <div class="popover-actions-row">
          <span class="muted" style="font-size: 12px">Import</span>
          <button
            type="button"
            class="popover-ghost"
            title="Import rows from a CSV file into this collection"
            onClick={() => props.onImportCsv()}
          >
            ↑ CSV
          </button>
          <button
            type="button"
            class="popover-ghost"
            title="Import Markdown (.md) notes with YAML frontmatter"
            onClick={() => props.onImportMarkdown()}
          >
            ↑ .md
          </button>
        </div>
      </Show>
    </div>
  );
}
