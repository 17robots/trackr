import { createSignal, For, onCleanup, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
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

export function ViewsPopover(props: ViewsPopoverProps) {
  const [creatingView, setCreatingView] = createSignal(props.startCreating ?? false);
  const [newViewName, setNewViewName] = createSignal("");
  const [newViewType, setNewViewType] = createSignal<BaseViewStyle>("table");
  const [editingViewId, setEditingViewId] = createSignal<string | null>(null);
  const [editDraft, setEditDraft] = createSignal<SavedBaseView | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  const [layoutPickerOpen, setLayoutPickerOpen] = createSignal(false);

  const editedView = () => editDraft();
  const nonPageCols = () => props.allColumns.filter((c) => c !== "page");
  const viewTypeLabel = (t: BaseViewStyle) => VIEW_TYPES.find((vt) => vt.type === t)?.label ?? t;

  function beginEditView(v: SavedBaseView) {
    setCreatingView(false);
    setEditingViewId(v.id);
    setEditDraft({ ...v });
    setRenameDraft(v.name);
    setLayoutPickerOpen(false);
    props.onEditingChange?.(true);
  }

  function cancelEditView() {
    setEditingViewId(null);
    setEditDraft(null);
    setLayoutPickerOpen(false);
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
    setLayoutPickerOpen(false);
    props.onEditingChange?.(false);
    if (closePopover) props.onClose();
  }

  onCleanup(() => {
    props.onEditingChange?.(false);
  });

  function createView(ev: SubmitEvent) {
    ev.preventDefault();
    const type = newViewType();
    const fallbackName = viewTypeLabel(type);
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

  const inSubPanel = () => Boolean(editedView()) || creatingView();

  return (
    <div class="base-popover views-popover" style="left: 0">
      {/* LIST MODE (default) */}
      <Show when={!inSubPanel()}>
        <div class="vs-head">
          <span class="vs-head-title">Views</span>
          <div class="vs-head-actions">
            <button
              type="button"
              class="vs-head-add add-view-btn"
              onClick={() => {
                setEditingViewId(null);
                setCreatingView(true);
              }}
            >
              + New
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Close views menu"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>
        </div>

        <div class="popover-list vs-view-list">
          <For each={props.viewsList}>
            {(v, idx) => {
              const isCur = () => v.id === props.activeView.id;
              return (
                <div class={isCur() ? "popover-view-row active" : "popover-view-row"}>
                  <button
                    type="button"
                    class="popover-view-select view-row-main"
                    onClick={() => {
                      props.onChangeViews(props.viewsList, v.id);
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
                  <div class="popover-view-actions vs-hover-actions">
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
                      class="icon-btn"
                      title={`Edit "${v.name}" view`}
                      onClick={() => beginEditView(v)}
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

        <div class="popover-sep" />
        <div class="vs-io-bar">
          <div class="vs-io-group">
            <span class="vs-io-label">Export</span>
            <button type="button" class="popover-ghost vs-io-btn" title="Visible items and columns as CSV" onClick={() => props.onExport("csv")}>
              ↓ CSV
            </button>
            <button type="button" class="popover-ghost vs-io-btn" title="Visible items as one Markdown file" onClick={() => props.onExport("md")}>
              ↓ .md
            </button>
            <button type="button" class="popover-ghost vs-io-btn" title="Visible items as JSON" onClick={() => props.onExport("json")}>
              ↓ JSON
            </button>
          </div>
          <Show when={props.canImport}>
            <div class="vs-io-group">
              <span class="vs-io-label">Import</span>
              <button type="button" class="popover-ghost vs-io-btn" title="Import rows from a CSV file" onClick={() => props.onImportCsv()}>
                ↑ CSV
              </button>
              <button type="button" class="popover-ghost vs-io-btn" title="Import Markdown (.md) notes with YAML frontmatter" onClick={() => props.onImportMarkdown()}>
                ↑ .md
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
                onClick={() => cancelEditView()}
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
                    cancelEditView();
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
                onInput={(e) => setRenameDraft(e.currentTarget.value)}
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
                <span>{iconForViewType(ev().type)}</span>
                <span>{viewTypeLabel(ev().type)}</span>
                <span class="vs-caret">▾</span>
              </button>
            </div>

            <Show when={layoutPickerOpen()}>
              <div class="layout-pills vs-layout-grid">
                <For each={VIEW_TYPES}>
                  {(vt) => (
                    <button
                      type="button"
                      class={ev().type === vt.type ? "layout-pill active" : "layout-pill"}
                      onClick={() => {
                        patchDraft({ type: vt.type });
                        setLayoutPickerOpen(false);
                      }}
                    >
                      <span class="layout-pill-ico">{vt.icon}</span>
                      <span>{vt.label}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <div class="vs-settings-group">
              {/* Board */}
              <Show when={ev().type === "board"}>
                <SettingRow label="Group by">
                  <select
                    class="input vs-select"
                    value={ev().groupBy || props.defaultBoardGroupKey}
                    onChange={(e) => patchDraft({ groupBy: e.currentTarget.value })}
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
              </Show>

              {/* Calendar */}
              <Show when={ev().type === "calendar"}>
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
                    <Show when={!props.allColumns.includes("page")}>
                      <option value="page">page</option>
                    </Show>
                    <option value="view">view</option>
                  </select>
                </SettingRow>
                <SettingRow label="Metric">
                  <select
                    class="input vs-select"
                    value={ev().chartMetric ?? "count"}
                    onChange={(e) => patchDraft({ chartMetric: e.currentTarget.value as ChartMetric })}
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
                <SettingRow label="Card size">
                  <div class="segmented vs-seg">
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
                </SettingRow>
                <SettingToggle
                  label="Notes excerpt"
                  checked={ev().showExcerpt !== false}
                  onChange={(checked) => patchDraft({ showExcerpt: checked })}
                />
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
            </div>

            <div class="vs-footer">
              <Show
                when={props.viewsList.length > 1}
                fallback={<span class="muted" style="font-size: 11px">Only view</span>}
              >
                <button
                  type="button"
                  class="vs-ghost-sm danger"
                  onClick={() => deleteViewById(ev().id)}
                >
                  Delete
                </button>
              </Show>
              <div class="row" style="gap: 4px">
                <button
                  type="button"
                  class="vs-ghost-sm"
                  onClick={() => cancelEditView()}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  class="btn primary compact"
                  style="padding: 3px 10px; font-size: 12px"
                  onClick={() => saveEditView(true)}
                >
                  Save
                </button>
              </div>
            </div>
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
                  return VIEW_TYPES[(idx + step + VIEW_TYPES.length) % VIEW_TYPES.length].type;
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
          <div class="layout-pills vs-layout-grid">
            <For each={VIEW_TYPES}>
              {(vt) => (
                <button
                  type="button"
                  class={newViewType() === vt.type ? "layout-pill active" : "layout-pill"}
                  onClick={() => setNewViewType(vt.type)}
                >
                  <span class="layout-pill-ico">{vt.icon}</span>
                  <span>{vt.label}</span>
                </button>
              )}
            </For>
          </div>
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
