// The Data and Params tabs: where rows come from, and the inputs a run asks for.
import { For, Show } from "solid-js";
import { discoverSourceFields, type ReportParamType } from "../reportStudio";
import type { StudioEditor } from "./studioHelpers";

export function DataSourcesTab(props: { studio: StudioEditor }) {
  const modal = props.studio.modal;
  const { spec, availableCollections, evaluated, addDataSource, patchSource, removeSource } = props.studio;
  return (
    <div class="studio-block-list">
      <For each={spec().sources} keyed={(s) => s.id}>
        {(src) => {
          const flds = () =>
            discoverSourceFields(
              src(),
              modal.container,
              modal.allNodes,
              modal.allBlocks,
              modal.formsByModel,
            );
          const matchCount = () => (evaluated().sourcesById[src().id] ?? []).length;
          return (
            <div class="studio-block-card open">
              <div class="studio-block-head">
                <span class="ws-tab-icon">⊞</span>
                <strong>{src().name}</strong>
                <span class="tool-badge">{matchCount()} rows</span>
                <Show when={spec().sources.length > 1}>
                  <button
                    type="button"
                    class="icon-btn danger-hover"
                    style="margin-left: auto"
                    onClick={() => removeSource(src().id)}
                  >
                    ×
                  </button>
                </Show>
              </div>
              <div class="studio-block-editor">
                <div class="studio-grid-2">
                  <label class="field compact">
                    <span>Source Alias (for formulas)</span>
                    <input
                      class="input compact mono-input"
                      value={src().name}
                      onInput={(e) => patchSource(src().id, { name: e.currentTarget.value })}
                    />
                  </label>
                  <label class="field compact">
                    <span>Bound Table / Collection</span>
                    <select
                      class="input compact"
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
                          <option value={String(c.block.id)}>
                            {c.title} {c.isLocal ? "(this page)" : `(${c.pageTitle})`}
                          </option>
                        )}
                      </For>
                    </select>
                  </label>
                </div>

                <div class="studio-subbox">
                  <span class="muted" style="font-size: 11px; font-weight: 600">Period / Date Range Filter</span>
                  <div class="studio-grid-3">
                    <label class="field compact">
                      <span>Date Field</span>
                      <select
                        class="input compact"
                        value={src().dateField ?? ""}
                        onChange={(e) =>
                          patchSource(src().id, { dateField: e.currentTarget.value || undefined })
                        }
                      >
                        <option value="">(None)</option>
                        <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                      </select>
                    </label>
                    <label class="field compact">
                      <span>Start Param</span>
                      <select
                        class="input compact"
                        value={src().startDateParam ?? ""}
                        onChange={(e) =>
                          patchSource(src().id, { startDateParam: e.currentTarget.value || undefined })
                        }
                      >
                        <option value="">(None)</option>
                        <For each={spec().params}>
                          {(p) => <option value={p.key}>{p.label || p.key}</option>}
                        </For>
                      </select>
                    </label>
                    <label class="field compact">
                      <span>End Param</span>
                      <select
                        class="input compact"
                        value={src().endDateParam ?? ""}
                        onChange={(e) =>
                          patchSource(src().id, { endDateParam: e.currentTarget.value || undefined })
                        }
                      >
                        <option value="">(None)</option>
                        <For each={spec().params}>
                          {(p) => <option value={p.key}>{p.label || p.key}</option>}
                        </For>
                      </select>
                    </label>
                  </div>
                </div>

                <div class="studio-subbox">
                  <span class="muted" style="font-size: 11px; font-weight: 600">Field / Customer Filter</span>
                  <div class="studio-grid-2">
                    <label class="field compact">
                      <span>Match Field</span>
                      <select
                        class="input compact"
                        value={src().filterField ?? ""}
                        onChange={(e) =>
                          patchSource(src().id, { filterField: e.currentTarget.value || undefined })
                        }
                      >
                        <option value="">(None)</option>
                        <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                      </select>
                    </label>
                    <label class="field compact">
                      <span>Match Parameter</span>
                      <select
                        class="input compact"
                        value={src().filterParam ?? ""}
                        onChange={(e) =>
                          patchSource(src().id, { filterParam: e.currentTarget.value || undefined })
                        }
                      >
                        <option value="">(Static value below)</option>
                        <For each={spec().params}>
                          {(p) => <option value={p.key}>{p.label || p.key}</option>}
                        </For>
                      </select>
                    </label>
                  </div>
                  <Show when={src().filterField && !src().filterParam}>
                    <input
                      class="input compact"
                      value={src().filterValue ?? ""}
                      placeholder="Static match value..."
                      onInput={(e) => patchSource(src().id, { filterValue: e.currentTarget.value })}
                    />
                  </Show>
                </div>

                <label class="field compact">
                  <span>ƒ Script Filter (optional · supports {"{{param}}"})</span>
                  <input
                    class="input compact mono-input"
                    value={src().filterScript ?? ""}
                    placeholder='e.g. status != "Cancelled" && hours > 0'
                    onInput={(e) =>
                      patchSource(src().id, { filterScript: e.currentTarget.value || undefined })
                    }
                  />
                </label>
                <Show when={evaluated().sourceErrors[src().id]}>
                  {(err) => (
                    <div class="studio-source-error" role="alert" style="color: var(--danger); font-size: 11.5px">
                      {err()}
                    </div>
                  )}
                </Show>

                <div class="studio-grid-2">
                  <label class="field compact">
                    <span>Sort Rows By</span>
                    <select
                      class="input compact"
                      value={src().sortField ?? ""}
                      onChange={(e) =>
                        patchSource(src().id, { sortField: e.currentTarget.value || undefined })
                      }
                    >
                      <option value="">(Default)</option>
                      <For each={flds()}>{(f) => <option value={f}>{f}</option>}</For>
                    </select>
                  </label>
                  <label class="field compact">
                    <span>Direction</span>
                    <select
                      class="input compact"
                      value={src().sortDir ?? "asc"}
                      onChange={(e) =>
                        patchSource(src().id, { sortDir: e.currentTarget.value as "asc" | "desc" })
                      }
                    >
                      <option value="asc">↑ Ascending</option>
                      <option value="desc">↓ Descending</option>
                    </select>
                  </label>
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
