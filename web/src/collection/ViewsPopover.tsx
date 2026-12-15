import { createSignal, For, Show } from "solid-js";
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
  const [renameDraft, setRenameDraft] = createSignal("");

  const editedView = () => {
    const id = editingViewId();
    if (!id) return null;
    return props.viewsList.find((v) => v.id === id) ?? null;
  };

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
    setEditingViewId(copy.id);
    setRenameDraft(copy.name);
  }

  function deleteViewById(id: string) {
    const list = props.viewsList;
    if (list.length <= 1) return;
    const remaining = list.filter((v) => v.id !== id);
    const nextActive = props.activeView.id === id ? remaining[0].id : props.activeView.id;
    props.onChangeViews(remaining, nextActive);
    if (editingViewId() === id) setEditingViewId(null);
  }

  return (
    <div class="base-popover" style="left: 0; min-width: 290px">
      <div class="popover-label">Views</div>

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
                    setEditingViewId(null);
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
                        setEditingViewId(null);
                      } else {
                        setCreatingView(false);
                        setEditingViewId(v.id);
                        setRenameDraft(v.name);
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
                onBlur={() => {
                  const n = renameDraft().trim();
                  if (n && n !== ev().name) props.onPatchViewById(ev().id, { name: n });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const n = renameDraft().trim();
                    if (n) props.onPatchViewById(ev().id, { name: n });
                    setEditingViewId(null);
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
                      onClick={() => props.onPatchViewById(ev().id, { type: vt.type })}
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
                    onChange={(e) =>
                      props.onPatchViewById(ev().id, { groupBy: e.currentTarget.value })
                    }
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
                    onChange={(e) =>
                      props.onPatchViewById(ev().id, { dateField: e.currentTarget.value })
                    }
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
                      onChange={(e) =>
                        props.onPatchViewById(ev().id, { startDateField: e.currentTarget.value })
                      }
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
                      onChange={(e) =>
                        props.onPatchViewById(ev().id, { endDateField: e.currentTarget.value })
                      }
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
                      onClick={() => props.onPatchViewById(ev().id, { chronicleOrientation: "horizontal" })}
                    >
                      Horizontal
                    </button>
                    <button
                      type="button"
                      class={ev().chronicleOrientation === "vertical" ? "active" : ""}
                      onClick={() => props.onPatchViewById(ev().id, { chronicleOrientation: "vertical" })}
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
                      onClick={() => props.onPatchViewById(ev().id, { chronicleScale: "proportional" })}
                    >
                      Proportional
                    </button>
                    <button
                      type="button"
                      class={ev().chronicleScale === "even" ? "active" : ""}
                      onClick={() => props.onPatchViewById(ev().id, { chronicleScale: "even" })}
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
                      onChange={(e) =>
                        props.onPatchViewById(ev().id, { chronicleDateField: e.currentTarget.value })
                      }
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
                        props.onPatchViewById(ev().id, { chronicleLabelField: e.currentTarget.value || undefined })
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
                        props.onPatchViewById(ev().id, { chronicleEraField: e.currentTarget.value || undefined })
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
                        props.onPatchViewById(ev().id, { chronicleSummaryField: e.currentTarget.value || undefined })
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
                    onChange={(e) =>
                      props.onPatchViewById(ev().id, { showExcerpt: e.currentTarget.checked })
                    }
                  />
                  <span>Show spotlight description</span>
                </label>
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
                          onClick={() => props.onPatchViewById(ev().id, { chartKind: ck.kind })}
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
                    onChange={(e) =>
                      props.onPatchViewById(ev().id, { chartGroupBy: e.currentTarget.value })
                    }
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
                        props.onPatchViewById(ev().id, {
                          chartMetric: e.currentTarget.value as ChartMetric,
                        })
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
                        onChange={(e) =>
                          props.onPatchViewById(ev().id, {
                            chartValueField: e.currentTarget.value,
                          })
                        }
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
                      onClick={() => props.onPatchViewById(ev().id, { cardSize: "md" })}
                    >
                      Medium
                    </button>
                    <button
                      type="button"
                      class={ev().cardSize === "lg" ? "active" : ""}
                      onClick={() => props.onPatchViewById(ev().id, { cardSize: "lg" })}
                    >
                      Large
                    </button>
                  </div>
                </div>
                <label class="popover-check-row" style="padding: 3px 2px">
                  <input
                    type="checkbox"
                    checked={ev().showExcerpt !== false}
                    onChange={(e) =>
                      props.onPatchViewById(ev().id, { showExcerpt: e.currentTarget.checked })
                    }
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
                          onClick={() =>
                            props.onPatchViewById(ev().id, {
                              pageLimit: lim > 0 ? lim : undefined,
                            })
                          }
                        >
                          {lim === 0 ? "All" : String(lim)}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>

              <div class="row" style="justify-content: space-between; margin-top: 2px">
                <Show
                  when={props.viewsList.length > 1}
                  fallback={<span class="muted" style="font-size: 11.5px">Only view</span>}
                >
                  <button
                    type="button"
                    class="popover-ghost danger"
                    onClick={() => deleteViewById(ev().id)}
                  >
                    Delete view
                  </button>
                </Show>
                <button
                  type="button"
                  class="popover-ghost accent"
                  onClick={() => {
                    const n = renameDraft().trim();
                    if (n && n !== ev().name) props.onPatchViewById(ev().id, { name: n });
                    setEditingViewId(null);
                  }}
                >
                  Done
                </button>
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
