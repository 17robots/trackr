import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import type { BaseFilterOp, BaseViewStyle, ChartMetric, SavedBaseView, ViewHighlightRule } from "../api";
import { CHART_KINDS, descriptionForViewType, makeViewId, VIEW_TYPES } from "../collectionEngine";
import { HIGHLIGHT_COLORS, HIGHLIGHT_OPS, highlightOpNeedsValue } from "./highlightRules";
import { IconChevronsUpDown, IconX, ViewTypeIcon } from "../Icons";
import { CORE_VIEW_TYPE_IDS, CORE_VIEW_TYPES, MORE_VIEW_TYPES } from "./ViewsPopover";
import type {
  CardPreviewSource,
  ExtendedCardSize,
  ExtendedSavedBaseView,
  ExtendedTimelineZoom,
} from "./collectionHelpers";

const CORE_VIEW_TYPE_SET = new Set<BaseViewStyle>(CORE_VIEW_TYPE_IDS);

export interface ViewCustomizeDrawerProps {
  viewsList: SavedBaseView[];
  activeView: SavedBaseView;
  allColumns: string[];
  numericColumns: string[];
  defaultBoardGroupKey: string;
  defaultDateField: string;
  defaultEndDateField: string;
  defaultChartGroupBy: string;
  onChangeViews: (views: SavedBaseView[], activeId: string) => void;
  onPatchViewById: (id: string, patch: Partial<SavedBaseView>) => void;
  onClose: () => void;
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

function cloneView(v: SavedBaseView): SavedBaseView {
  return {
    ...v,
    filters: v.filters.map((f) => ({ ...f })),
    sorts: v.sorts ? v.sorts.map((s) => ({ ...s })) : undefined,
    hiddenCols: v.hiddenCols ? [...v.hiddenCols] : undefined,
    highlightRules: v.highlightRules ? v.highlightRules.map((r) => ({ ...r })) : undefined,
  };
}

export function ViewCustomizeDrawer(props: ViewCustomizeDrawerProps) {
  const [draft, setDraft] = createSignal<SavedBaseView>(cloneView(props.activeView));
  const [renameDraft, setRenameDraft] = createSignal(props.activeView.name);
  const [tab, setTab] = createSignal<"layout" | "highlights">("layout");
  const [layoutPickerOpen, setLayoutPickerOpen] = createSignal(false);
  const [moreViewsOpen, setMoreViewsOpen] = createSignal(!CORE_VIEW_TYPE_SET.has(props.activeView.type));

  // Keep draft synced if the active view id changes while the drawer is open.
  createEffect(
    () => props.activeView.id,
    (id, prev) => {
      if (prev !== undefined && id !== prev) {
        const snap = cloneView(props.activeView);
        setDraft(snap);
        setRenameDraft(snap.name);
        setLayoutPickerOpen(false);
        setMoreViewsOpen(!CORE_VIEW_TYPE_SET.has(snap.type));
      }
    },
  );

  const nonPageCols = () => props.allColumns.filter((c) => c !== "page");
  const viewTypeLabel = (t: BaseViewStyle) => VIEW_TYPES.find((vt) => vt.type === t)?.label ?? t;

  function patchDraft(patch: Partial<SavedBaseView>) {
    const cur = draft();
    const next = { ...cur, ...patch };
    setDraft(next);
    props.onPatchViewById(cur.id, patch);
  }

  function addHighlightRule() {
    const cur = draft();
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
    patchDraft({ highlightRules: [...(cur.highlightRules ?? []), next] });
    setTab("highlights");
  }

  function updateHighlightRule(id: string, patch: Partial<ViewHighlightRule>) {
    const cur = draft();
    const rules = (cur.highlightRules ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r));
    patchDraft({ highlightRules: rules });
  }

  function removeHighlightRule(id: string) {
    const cur = draft();
    const rules = (cur.highlightRules ?? []).filter((r) => r.id !== id);
    patchDraft({ highlightRules: rules.length > 0 ? rules : undefined });
  }

  function duplicateView() {
    const v = draft();
    const copy: SavedBaseView = {
      ...cloneView(v),
      id: makeViewId(),
      name: `${v.name} copy`,
    };
    props.onChangeViews([...props.viewsList, copy], copy.id);
    setDraft(cloneView(copy));
    setRenameDraft(copy.name);
  }

  function deleteCurrentView() {
    const list = props.viewsList;
    if (list.length <= 1) return;
    const id = draft().id;
    const remaining = list.filter((v) => v.id !== id);
    const nextActive = props.activeView.id === id ? remaining[0].id : props.activeView.id;
    props.onChangeViews(remaining, nextActive);
    props.onClose();
  }

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (layoutPickerOpen()) {
          setLayoutPickerOpen(false);
          return;
        }
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const ev = () => draft();
  const highlightCount = () => ev().highlightRules?.length ?? 0;

  return (
    <Portal>
      <div
        class="view-customize-drawer-backdrop"
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <aside
          class="view-customize-drawer"
          role="dialog"
          aria-modal="false"
          aria-label="Customize view"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div class="vcd-header">
            <div class="vcd-title-group">
              <span class="base-view-icon">
                <ViewTypeIcon type={ev().type} size={15} />
              </span>
              <span class="vcd-title">Customize view</span>
            </div>
            <div class="vs-head-actions">
              <button
                type="button"
                class="vs-ghost-sm"
                title="Duplicate this view"
                onClick={() => duplicateView()}
              >
                Duplicate
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Close (Esc)"
                aria-label="Close customize view panel"
                onClick={() => props.onClose()}
              >
                <IconX size={14} />
              </button>
            </div>
          </div>

          <div class="vcd-identity">
            <div class="vs-identity-row">
              <input
                class="input vs-input vs-name-input"
                value={renameDraft()}
                aria-label="View name"
                onInput={(e) => {
                  const val = e.currentTarget.value;
                  setRenameDraft(val);
                  const trimmed = val.trim();
                  if (trimmed) patchDraft({ name: trimmed });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    props.onClose();
                  }
                }}
                placeholder="View name…"
              />
              <button
                type="button"
                class={layoutPickerOpen() ? "vs-layout-trigger active" : "vs-layout-trigger"}
                title="Change view layout"
                aria-expanded={layoutPickerOpen() ? "true" : "false"}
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
              <div class="vs-view-tier" style="margin-top: 8px">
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
              <div class="vs-layout-desc" style="margin-top: 6px">
                <strong>{viewTypeLabel(ev().type)}:</strong> {descriptionForViewType(ev().type)}
              </div>
            </Show>

            <div class="segmented vcd-tabs" role="tablist" aria-label="Customize view sections">
              <button
                type="button"
                role="tab"
                aria-selected={tab() === "layout" ? "true" : "false"}
                class={tab() === "layout" ? "active" : ""}
                onClick={() => setTab("layout")}
              >
                Layout
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab() === "highlights" ? "true" : "false"}
                class={tab() === "highlights" ? "active" : ""}
                onClick={() => setTab("highlights")}
              >
                Highlights
                <Show when={highlightCount() > 0}>
                  <span class="vs-hl-badge" style="margin-left: 5px">{highlightCount()}</span>
                </Show>
              </button>
            </div>
          </div>

          <div class="vcd-body">
            <Show when={tab() === "layout"}>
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
                          label="Page excerpt"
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
                  <SettingRow label="Item limit" stacked>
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
            </Show>

            <Show when={tab() === "highlights"}>
              <div class="vcd-highlights">
                <div class="vs-hl-head" style="margin-bottom: 6px">
                  <span class="muted" style="font-size: 12px">
                    Highlight items when a property matches
                  </span>
                  <button
                    type="button"
                    class="vs-head-add"
                    title="Add conditional highlight rule"
                    onClick={() => addHighlightRule()}
                  >
                    + Rule
                  </button>
                </div>
                <div class="vs-hl-list">
                  <Show
                    when={highlightCount() > 0}
                    fallback={
                      <div class="vcd-empty-rules">
                        <div class="muted" style="font-size: 12px">
                          No highlight rules yet.
                        </div>
                        <button
                          type="button"
                          class="btn compact"
                          onClick={() => addHighlightRule()}
                        >
                          + Add highlight rule
                        </button>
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
              </div>
            </Show>
          </div>

          <Show when={props.viewsList.length > 1}>
            <div class="vcd-footer">
              <button
                type="button"
                class="vs-ghost-sm danger"
                onClick={() => deleteCurrentView()}
              >
                Delete view
              </button>
            </div>
          </Show>
        </aside>
      </div>
    </Portal>
  );
}
