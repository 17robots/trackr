// The Data and Params tabs: where rows come from, and the inputs a run asks for.
import { createSignal, For, Show } from "solid-js";
import { formatFieldRef } from "../formulas";
import {
  discoverSourceFields,
  makeStudioId,
  type ReportParamType,
  type ReportSourceFilterOp,
  type ReportSourceFilterRule,
} from "../reportStudio";
import type { StudioEditor } from "./studioHelpers";

const FILTER_OP_OPTIONS: { op: ReportSourceFilterOp; label: string; needsVal: boolean }[] = [
  { op: "is", label: "is", needsVal: true },
  { op: "is_not", label: "is not", needsVal: true },
  { op: "contains", label: "contains", needsVal: true },
  { op: "not_contains", label: "doesn't contain", needsVal: true },
  { op: "gt", label: ">", needsVal: true },
  { op: "gte", label: "≥", needsVal: true },
  { op: "lt", label: "<", needsVal: true },
  { op: "lte", label: "≤", needsVal: true },
  { op: "is_empty", label: "is empty", needsVal: false },
  { op: "is_not_empty", label: "is not empty", needsVal: false },
];

export function DataSourcesTab(props: { studio: StudioEditor }) {
  const modal = props.studio.modal;
  const { spec, availableCollections, evaluated, addDataSource, patchSource, removeSource } = props.studio;
  return (
    <div class="studio-block-list">
      <For each={spec().sources} keyed={(s) => s.id}>
        {(src) => {
          const [scriptOpen, setScriptOpen] = createSignal(Boolean(src().filterScript?.trim()));
          const flds = () =>
            discoverSourceFields(
              src(),
              modal.container,
              modal.allNodes,
              modal.allBlocks,
              modal.formsByModel,
            );
          const matchCount = () => (evaluated().sourcesById[src().id] ?? []).length;
          const rules = () => src().filterRules ?? [];
          const hasDateFilter = () => Boolean(src().dateField?.trim());
          const hasLegacyFilter = () => Boolean(src().filterField?.trim());
          const showScript = () => scriptOpen() || Boolean(src().filterScript?.trim());
          const activeFilterCount = () =>
            (hasDateFilter() ? 1 : 0) +
            (hasLegacyFilter() ? 1 : 0) +
            rules().length +
            (src().filterScript?.trim() ? 1 : 0);

          const addDateFilter = () => {
            const fields = flds();
            const dateFld =
              fields.find((f) => /^date$/i.test(f)) ??
              fields.find((f) => /date|due/i.test(f)) ??
              fields[0] ??
              "updated_at";
            const dateParams = spec().params.filter((p) => p.type === "date" && p.key.trim());
            const startP = dateParams.find((p) => /start|from/i.test(p.key)) ?? dateParams[0];
            const endP =
              dateParams.find((p) => p.key !== startP?.key && /end|to/i.test(p.key)) ??
              dateParams.find((p) => p.key !== startP?.key);
            patchSource(src().id, {
              dateField: dateFld,
              startDateParam: src().startDateParam || startP?.key || undefined,
              endDateParam: src().endDateParam || endP?.key || undefined,
            });
          };

          const addRule = () => {
            const next: ReportSourceFilterRule = {
              id: makeStudioId("rf"),
              field: flds()[0] ?? "title",
              op: "is_not",
              value: "",
            };
            patchSource(src().id, { filterRules: [...rules(), next] });
          };

          const patchRule = (ruleId: string, patch: Partial<ReportSourceFilterRule>) => {
            patchSource(src().id, {
              filterRules: rules().map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
            });
          };

          const removeRule = (ruleId: string) => {
            const next = rules().filter((r) => r.id !== ruleId);
            patchSource(src().id, { filterRules: next.length > 0 ? next : undefined });
          };

          const colOptionLabel = (c: { title: string; pageTitle: string; isLocal: boolean }) => {
            if (c.isLocal && c.title.trim().toLowerCase() === c.pageTitle.trim().toLowerCase()) {
              return c.title;
            }
            if (c.isLocal) return `${c.title} (this page)`;
            if (c.title.trim().toLowerCase() === c.pageTitle.trim().toLowerCase()) {
              return c.title;
            }
            return `${c.title} (${c.pageTitle})`;
          };

          let scriptEl: HTMLTextAreaElement | undefined;
          const insertScript = (snippet: string) => {
            const cur = src().filterScript ?? "";
            const start = scriptEl?.selectionStart ?? cur.length;
            const end = scriptEl?.selectionEnd ?? cur.length;
            const next = cur.slice(0, start) + snippet + cur.slice(end);
            patchSource(src().id, { filterScript: next });
            queueMicrotask(() => {
              if (scriptEl) {
                scriptEl.focus();
                const pos = start + snippet.length;
                scriptEl.setSelectionRange(pos, pos);
              }
            });
          };

          return (
            <div class="studio-block-card open">
              <div class="studio-block-head studio-src-head">
                <span class="ws-tab-icon">⊞</span>
                <input
                  class="studio-alias-inline"
                  value={src().name}
                  placeholder="alias"
                  aria-label="Source alias for formulas"
                  title='Source alias used in formulas (e.g. sum("work", ...))'
                  onClick={(e) => e.stopPropagation()}
                  onInput={(e) => patchSource(src().id, { name: e.currentTarget.value })}
                />
                <span class="tool-badge">
                  {matchCount()} {matchCount() === 1 ? "row" : "rows"}
                </span>
                <Show when={spec().sources.length > 1}>
                  <button
                    type="button"
                    class="icon-btn danger-hover"
                    title="Remove data source"
                    onClick={() => removeSource(src().id)}
                  >
                    ×
                  </button>
                </Show>
              </div>

              <div class="studio-block-editor studio-src-body">
                {/* 1. Primary Collection Picker */}
                <div class="studio-kv-row">
                  <span class="studio-kv-label">Collection</span>
                  <select
                    class="input compact studio-kv-control"
                    aria-label="Bound Table / Collection"
                    value={src().collectionBlockId ? String(src().collectionBlockId) : ""}
                    onChange={(e) => {
                      const bid = Number(e.currentTarget.value || 0);
                      const col = availableCollections().find((c) => c.block.id === bid);
                      patchSource(src().id, {
                        collectionBlockId: bid > 0 ? bid : undefined,
                        collectionTag: col?.tag || undefined,
                      });
                    }}
                  >
                    <option value="">All items in {modal.container.title}</option>
                    <For each={availableCollections()}>
                      {(c) => (
                        <option value={String(c.block.id)}>{colOptionLabel(c)}</option>
                      )}
                    </For>
                  </select>
                </div>

                {/* 2. Single-row Sort */}
                <div class="studio-kv-row">
                  <span class="studio-kv-label">Sort</span>
                  <div class="studio-kv-control row" style="gap: 5px">
                    <select
                      class="input compact"
                      style="flex: 1; min-width: 0"
                      aria-label="Sort Rows By"
                      value={src().sortField ?? ""}
                      onChange={(e) =>
                        patchSource(src().id, { sortField: e.currentTarget.value || undefined })
                      }
                    >
                      <option value="">Default order</option>
                      <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                    </select>
                    <Show when={Boolean(src().sortField)}>
                      <div class="segmented studio-sort-seg" role="group" aria-label="Sort direction">
                        <button
                          type="button"
                          class={(src().sortDir ?? "asc") === "asc" ? "active" : ""}
                          title="Ascending"
                          onClick={() => patchSource(src().id, { sortDir: "asc" })}
                        >
                          ↑ Asc
                        </button>
                        <button
                          type="button"
                          class={src().sortDir === "desc" ? "active" : ""}
                          title="Descending"
                          onClick={() => patchSource(src().id, { sortDir: "desc" })}
                        >
                          ↓ Desc
                        </button>
                      </div>
                    </Show>
                  </div>
                </div>

                {/* 3. Unified Progressive Filters */}
                <div class="studio-filters-block">
                  <div class="row" style="justify-content: space-between; align-items: center">
                    <span class="studio-kv-label">
                      Filters
                      <Show when={activeFilterCount() > 0}>
                        <span class="muted" style="margin-left: 5px">({activeFilterCount()})</span>
                      </Show>
                    </span>
                  </div>

                  {/* Active Date Range Filter */}
                  <Show when={hasDateFilter()}>
                    <div class="studio-filter-card">
                      <div class="row" style="gap: 5px">
                        <span class="studio-filter-tag">Date</span>
                        <select
                          class="input compact"
                          style="flex: 1; min-width: 0"
                          aria-label="Date Field"
                          value={src().dateField ?? ""}
                          onChange={(e) =>
                            patchSource(src().id, { dateField: e.currentTarget.value || undefined })
                          }
                        >
                          <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                        </select>
                        <button
                          type="button"
                          class="icon-btn danger-hover"
                          title="Remove date range filter"
                          onClick={() =>
                            patchSource(src().id, {
                              dateField: undefined,
                              startDateParam: undefined,
                              endDateParam: undefined,
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                      <div class="row" style="gap: 5px; align-items: center">
                        <select
                          class="input compact"
                          style="flex: 1; min-width: 0"
                          aria-label="Start Param"
                          value={src().startDateParam ?? ""}
                          onChange={(e) =>
                            patchSource(src().id, {
                              startDateParam: e.currentTarget.value || undefined,
                            })
                          }
                        >
                          <option value="">Any start</option>
                          <For each={spec().params}>
                            {(p) => <option value={p.key}>{p.label || p.key}</option>}
                          </For>
                        </select>
                        <span class="muted" style="font-size: 11px">→</span>
                        <select
                          class="input compact"
                          style="flex: 1; min-width: 0"
                          aria-label="End Param"
                          value={src().endDateParam ?? ""}
                          onChange={(e) =>
                            patchSource(src().id, {
                              endDateParam: e.currentTarget.value || undefined,
                            })
                          }
                        >
                          <option value="">Any end</option>
                          <For each={spec().params}>
                            {(p) => <option value={p.key}>{p.label || p.key}</option>}
                          </For>
                        </select>
                      </div>
                    </div>
                  </Show>

                  {/* Legacy single-field equality filter (for existing saved reports) */}
                  <Show when={hasLegacyFilter()}>
                    <div class="studio-filter-card">
                      <div class="row" style="gap: 5px">
                        <select
                          class="input compact"
                          style="flex: 1; min-width: 0"
                          value={src().filterField ?? ""}
                          onChange={(e) =>
                            patchSource(src().id, { filterField: e.currentTarget.value || undefined })
                          }
                        >
                          <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                        </select>
                        <span class="studio-filter-tag">is</span>
                        <Show
                          when={Boolean(src().filterParam)}
                          fallback={
                            <input
                              class="input compact"
                              style="flex: 1; min-width: 0"
                              value={src().filterValue ?? ""}
                              placeholder="Value..."
                              onInput={(e) =>
                                patchSource(src().id, { filterValue: e.currentTarget.value })
                              }
                            />
                          }
                        >
                          <select
                            class="input compact"
                            style="flex: 1; min-width: 0"
                            value={src().filterParam ?? ""}
                            onChange={(e) =>
                              patchSource(src().id, {
                                filterParam: e.currentTarget.value || undefined,
                              })
                            }
                          >
                            <For each={spec().params}>
                              {(p) => <option value={p.key}>@{p.label || p.key}</option>}
                            </For>
                          </select>
                        </Show>
                        <button
                          type="button"
                          class="icon-btn danger-hover"
                          title="Remove filter"
                          onClick={() =>
                            patchSource(src().id, {
                              filterField: undefined,
                              filterParam: undefined,
                              filterValue: undefined,
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  </Show>

                  {/* Visual Filter Rules */}
                  <For each={rules()} keyed={(r) => r.id}>
                    {(rule) => {
                      const needsVal = () =>
                        FILTER_OP_OPTIONS.find((o) => o.op === rule().op)?.needsVal ?? true;
                      const usingParam = () => Boolean(rule().param);
                      return (
                        <div class="studio-filter-card">
                          <div class="row" style="gap: 5px">
                            <select
                              class="input compact"
                              style="flex: 1; min-width: 0"
                              aria-label="Filter field"
                              value={rule().field}
                              onChange={(e) =>
                                patchRule(rule().id, { field: e.currentTarget.value })
                              }
                            >
                              <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                            </select>
                            <select
                              class="input compact"
                              style="width: 118px; flex-shrink: 0"
                              aria-label="Filter operator"
                              value={rule().op}
                              onChange={(e) =>
                                patchRule(rule().id, {
                                  op: e.currentTarget.value as ReportSourceFilterOp,
                                })
                              }
                            >
                              <For each={FILTER_OP_OPTIONS}>
                                {(o) => <option value={o.op}>{o.label}</option>}
                              </For>
                            </select>
                            <button
                              type="button"
                              class="icon-btn danger-hover"
                              title="Remove filter rule"
                              onClick={() => removeRule(rule().id)}
                            >
                              ×
                            </button>
                          </div>
                          <Show when={needsVal()}>
                            <div class="row" style="gap: 5px">
                              <Show
                                when={usingParam()}
                                fallback={
                                  <>
                                    <input
                                      class="input compact"
                                      style="flex: 1; min-width: 0"
                                      value={rule().value ?? ""}
                                      placeholder={
                                        /date|due|deadline|updated_at|created_at/i.test(rule().field)
                                          ? "YYYY-MM-DD or today"
                                          : "Value (e.g. PTO)..."
                                      }
                                      onInput={(e) =>
                                        patchRule(rule().id, { value: e.currentTarget.value })
                                      }
                                    />
                                    <Show when={/date|due|deadline|updated_at|created_at/i.test(rule().field)}>
                                      <input
                                        type="date"
                                        class="input compact filter-date-pick"
                                        title="Pick a date"
                                        aria-label="Pick a date"
                                        value={
                                          /^\d{4}-\d{2}-\d{2}$/.test((rule().value ?? "").trim())
                                            ? (rule().value ?? "").trim()
                                            : ""
                                        }
                                        onChange={(e) => {
                                          if (e.currentTarget.value) {
                                            patchRule(rule().id, { value: e.currentTarget.value });
                                          }
                                        }}
                                      />
                                    </Show>
                                  </>
                                }
                              >
                                <select
                                  class="input compact"
                                  style="flex: 1; min-width: 0"
                                  value={rule().param ?? ""}
                                  onChange={(e) =>
                                    patchRule(rule().id, {
                                      param: e.currentTarget.value || undefined,
                                    })
                                  }
                                >
                                  <For each={spec().params}>
                                    {(p) => <option value={p.key}>@{p.label || p.key}</option>}
                                  </For>
                                </select>
                              </Show>
                              <Show when={spec().params.length > 0}>
                                <button
                                  type="button"
                                  class={
                                    usingParam()
                                      ? "icon-btn studio-col-mode-btn active"
                                      : "icon-btn studio-col-mode-btn"
                                  }
                                  title={
                                    usingParam()
                                      ? "Switch to static value"
                                      : "Match against a report parameter"
                                  }
                                  onClick={() =>
                                    patchRule(rule().id, {
                                      param: usingParam()
                                        ? undefined
                                        : (spec().params[0]?.key || undefined),
                                    })
                                  }
                                >
                                  @
                                </button>
                              </Show>
                            </div>
                          </Show>
                        </div>
                      );
                    }}
                  </For>

                  {/* Optional Script Filter (hidden until added or populated) */}
                  <Show when={showScript()}>
                    <div class="studio-filter-card">
                      <div class="row" style="justify-content: space-between; align-items: center">
                        <span class="studio-filter-tag">ƒ Script</span>
                        <button
                          type="button"
                          class="icon-btn danger-hover"
                          title="Clear and hide script filter"
                          onClick={() => {
                            setScriptOpen(false);
                            patchSource(src().id, { filterScript: undefined });
                          }}
                        >
                          ×
                        </button>
                      </div>
                      <textarea
                        ref={scriptEl}
                        class="input expr-textarea"
                        rows={2}
                        spellcheck={false}
                        value={src().filterScript ?? ""}
                        placeholder='e.g. title != "PTO" && status != "Cancelled"'
                        onInput={(e) =>
                          patchSource(src().id, { filterScript: e.currentTarget.value || undefined })
                        }
                      />
                      <div class="expr-chips">
                        <For each={flds()}>
                          {(fld) => (
                            <button
                              type="button"
                              class="expr-chip"
                              onClick={() => insertScript(formatFieldRef(fld))}
                            >
                              {fld}
                            </button>
                          )}
                        </For>
                        <For each={spec().params.filter((p) => p.key.trim())}>
                          {(p) => (
                            <button
                              type="button"
                              class="expr-chip param"
                              onClick={() => insertScript(`{{${p.key}}}`)}
                            >
                              @{p.key}
                            </button>
                          )}
                        </For>
                      </div>
                      <Show when={evaluated().sourceErrors[src().id]}>
                        {(err) => (
                          <div class="expr-preview-line err" role="alert">
                            ⚠ {err()}
                          </div>
                        )}
                      </Show>
                    </div>
                  </Show>

                  {/* Progressive Add Filter chips */}
                  <div class="studio-filter-add-row">
                    <Show when={!hasDateFilter()}>
                      <button type="button" class="expr-chip fn" onClick={addDateFilter}>
                        + Date range
                      </button>
                    </Show>
                    <button type="button" class="expr-chip fn" onClick={addRule}>
                      + Rule
                    </button>
                    <Show when={!showScript()}>
                      <button
                        type="button"
                        class="expr-chip fn"
                        onClick={() => {
                          setScriptOpen(true);
                          queueMicrotask(() => scriptEl?.focus());
                        }}
                      >
                        + ƒ Script
                      </button>
                    </Show>
                  </div>
                </div>
              </div>
            </div>
          );
        }}
      </For>

      <button type="button" class="btn compact" onClick={addDataSource}>
        + Add Another Data Source
      </button>
    </div>
  );
}

export function ParamsTab(props: { studio: StudioEditor }) {
  const modal = props.studio.modal;
  const { spec, addParam, patchParam, removeParam } = props.studio;
  return (
    <div class="studio-block-list">
      <div class="muted" style="font-size: 12px">
        Parameters appear at the top of Preview &amp; when running the report (e.g., pick a Customer and billing period to dynamically generate an invoice).
      </div>
      <For each={spec().params} keyed={(x) => x.id}>
        {(p) => {
          const src = () =>
            spec().sources.find((s) => s.id === p().sourceId) ?? spec().sources[0];
          const flds = () =>
            src()
              ? discoverSourceFields(
                  src()!,
                  modal.container,
                  modal.allNodes,
                  modal.allBlocks,
                  modal.formsByModel,
                )
              : ["title"];
          return (
            <div class="studio-col-row">
              <div class="row" style="gap: 4px">
                <input
                  class="input compact mono-input"
                  style="width: 34%"
                  value={p().key}
                  placeholder="key"
                  onInput={(e) => patchParam(p().id, { key: e.currentTarget.value })}
                />
                <input
                  class="input compact"
                  style="flex: 1"
                  value={p().label}
                  placeholder="Display Label"
                  onInput={(e) => patchParam(p().id, { label: e.currentTarget.value })}
                />
                <button
                  type="button"
                  class="icon-btn danger-hover"
                  onClick={() => removeParam(p().id)}
                >
                  ×
                </button>
              </div>
              <div class="row" style="gap: 4px">
                <select
                  class="input compact"
                  style="width: 96px"
                  value={p().type}
                  onChange={(e) =>
                    patchParam(p().id, { type: e.currentTarget.value as ReportParamType })
                  }
                >
                  <option value="text">Text</option>
                  <option value="date">Date</option>
                  <option value="number">Number</option>
                  <option value="select">Select</option>
                </select>
                <input
                  class="input compact"
                  style="flex: 1"
                  value={p().defaultValue ?? ""}
                  placeholder="Default (e.g. {{today}} or {{month_start}})"
                  onInput={(e) => patchParam(p().id, { defaultValue: e.currentTarget.value })}
                />
              </div>
              <Show when={p().type === "select"}>
                <div class="studio-grid-2">
                  <label class="field compact">
                    <span>Options From Source Field</span>
                    <select
                      class="input compact"
                      value={p().sourceField ?? ""}
                      onChange={(e) =>
                        patchParam(p().id, {
                          sourceId: src()?.id,
                          sourceField: e.currentTarget.value || undefined,
                        })
                      }
                    >
                      <option value="">(Static choices only)</option>
                      <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                    </select>
                  </label>
                  <label class="field compact">
                    <span>Extra Choices (CSV)</span>
                    <input
                      class="input compact"
                      value={p().choices ?? ""}
                      placeholder="Option A, Option B"
                      onInput={(e) => patchParam(p().id, { choices: e.currentTarget.value })}
                    />
                  </label>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
      <button type="button" class="btn compact" onClick={addParam}>
        + Add Parameter
      </button>
    </div>
  );
}
