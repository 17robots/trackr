import { For, Show, type Accessor } from "solid-js";
import {
  discoverSourceFields,
  makeStudioId,
  type ReportDocBlock,
  type ReportTableAgg,
  type ReportTableColumn,
  type ReportValueFormat,
} from "../reportStudio";
import type { StudioEditor } from "./studioHelpers";

export function TableBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const modal = props.studio.modal;
  const { spec, evaluated, patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "table"}>
      {(() => {
        const tb = () => blk() as Extract<ReportDocBlock, { kind: "table" }>;
        const boundSrc = () =>
          spec().sources.find((s) => s.id === tb().sourceId) ?? spec().sources[0];
        const srcFields = () =>
          boundSrc()
            ? discoverSourceFields(
                boundSrc()!,
                modal.container,
                modal.allNodes,
                modal.allBlocks,
                modal.formsByModel,
              )
            : ["title"];
        const patchCol = (colId: string, patch: Partial<ReportTableColumn>) =>
          patchBlock(blk().id, (b) => {
            const cur = b as Extract<ReportDocBlock, { kind: "table" }>;
            return {
              ...cur,
              columns: cur.columns.map((c) =>
                c.id === colId ? { ...c, ...patch } : c,
              ),
            };
          });
        return (
          <>
            <div class="studio-grid-2">
              <label class="field compact">
                <span>Section Heading</span>
                <input
                  class="input compact"
                  value={tb().heading ?? ""}
                  placeholder="Optional heading"
                  onInput={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "table" }>),
                      heading: e.currentTarget.value,
                    }))
                  }
                />
              </label>
              <label class="field compact">
                <span>Data Source</span>
                <select
                  class="input compact"
                  value={tb().sourceId}
                  onChange={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "table" }>),
                      sourceId: e.currentTarget.value,
                    }))
                  }
                >
                  <For each={spec().sources}>
                    {(s) => (
                      <option value={s.id}>
                        {s.name} ({(evaluated().sourcesById[s.id] ?? []).length} rows)
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </div>

            <div class="row" style="gap: 12px; font-size: 12px; flex-wrap: wrap">
              <label class="row" style="gap: 4px; cursor: pointer">
                <input
                  type="checkbox"
                  checked={Boolean(tb().striped)}
                  onChange={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "table" }>),
                      striped: e.currentTarget.checked,
                    }))
                  }
                />
                <span>Striped</span>
              </label>
              <label class="row" style="gap: 4px; cursor: pointer">
                <input
                  type="checkbox"
                  checked={Boolean(tb().bordered)}
                  onChange={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "table" }>),
                      bordered: e.currentTarget.checked,
                    }))
                  }
                />
                <span>Bordered</span>
              </label>
              <label class="row" style="gap: 4px; cursor: pointer">
                <input
                  type="checkbox"
                  checked={Boolean(tb().compact)}
                  onChange={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "table" }>),
                      compact: e.currentTarget.checked,
                    }))
                  }
                />
                <span>Compact</span>
              </label>
            </div>

            <div class="studio-col-list">
              <div class="qr-col-chips" style="margin-bottom: 6px">
                <For each={srcFields()}>
                  {(fld) => {
                    const active = () =>
                      tb().columns.some((c) => c.mode === "field" && c.field === fld);
                    return (
                      <button
                        type="button"
                        class={active() ? "qr-col-chip active" : "qr-col-chip"}
                        onClick={() =>
                          patchBlock(blk().id, (b) => {
                            const cur = b as Extract<ReportDocBlock, { kind: "table" }>;
                            const exists = cur.columns.some((c) => c.mode === "field" && c.field === fld);
                            if (exists) {
                              if (cur.columns.length <= 1) return cur;
                              return {
                                ...cur,
                                columns: cur.columns.filter((c) => !(c.mode === "field" && c.field === fld)),
                              };
                            }
                            return {
                              ...cur,
                              columns: [
                                ...cur.columns,
                                {
                                  id: makeStudioId("col"),
                                  label: fld === "title" ? "Title" : fld,
                                  mode: "field",
                                  field: fld,
                                  format: "text",
                                  align: "left",
                                  summary: "none",
                                },
                              ],
                            };
                          })
                        }
                      >
                        <span>{active() ? "✓" : "+"}</span>
                        <span>{fld}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
              <div class="row" style="justify-content: space-between">
                <span class="muted" style="font-size: 11px">Columns (Field or per-row ƒ Formula)</span>
                <div class="row" style="gap: 6px">
                  <button
                    type="button"
                    class="link-btn"
                    style="font-size: 11px"
                    onClick={() =>
                      patchBlock(blk().id, (b) => {
                        const cur = b as Extract<ReportDocBlock, { kind: "table" }>;
                        return {
                          ...cur,
                          columns: [
                            ...cur.columns,
                            {
                              id: makeStudioId("col"),
                              label: srcFields()[1] ?? "Column",
                              mode: "field",
                              field: srcFields()[1] ?? "title",
                              format: "text",
                              align: "left",
                              summary: "none",
                            },
                          ],
                        };
                      })
                    }
                  >
                    + Field Col
                  </button>
                  <button
                    type="button"
                    class="link-btn"
                    style="font-size: 11px"
                    onClick={() =>
                      patchBlock(blk().id, (b) => {
                        const cur = b as Extract<ReportDocBlock, { kind: "table" }>;
                        return {
                          ...cur,
                          columns: [
                            ...cur.columns,
                            {
                              id: makeStudioId("col"),
                              label: "Amount",
                              mode: "formula",
                              formula: "Hours * Rate",
                              format: "currency",
                              align: "right",
                              summary: "sum",
                            },
                          ],
                        };
                      })
                    }
                  >
                    + ƒ Formula Col
                  </button>
                </div>
              </div>

              <For each={tb().columns} keyed={(c) => c.id}>
                {(col) => (
                  <div class="studio-col-row">
                    <div class="row" style="gap: 4px">
                      <input
                        class="input compact"
                        style="width: 34%"
                        value={col().label}
                        placeholder="Header"
                        onInput={(e) => patchCol(col().id, { label: e.currentTarget.value })}
                      />
                      <select
                        class="input compact"
                        style="width: 78px"
                        value={col().mode}
                        onChange={(e) =>
                          patchCol(col().id, {
                            mode: e.currentTarget.value as "field" | "formula",
                          })
                        }
                      >
                        <option value="field">Field</option>
                        <option value="formula">ƒ Expr</option>
                      </select>
                      <Show
                        when={col().mode === "formula"}
                        fallback={
                          <select
                            class="input compact"
                            style="flex: 1; min-width: 0"
                            value={col().field ?? "title"}
                            onChange={(e) =>
                              patchCol(col().id, { field: e.currentTarget.value })
                            }
                          >
                            <For each={srcFields()}>
                              {(f) => <option value={f}>{f}</option>}
                            </For>
                          </select>
                        }
                      >
                        <input
                          class="input compact mono-input"
                          style="flex: 1; min-width: 0"
                          value={col().formula ?? ""}
                          placeholder="e.g. Hours * Rate"
                          onInput={(e) =>
                            patchCol(col().id, { formula: e.currentTarget.value })
                          }
                        />
                      </Show>
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        onClick={() =>
                          patchBlock(blk().id, (b) => {
                            const cur = b as Extract<ReportDocBlock, { kind: "table" }>;
                            return {
                              ...cur,
                              columns: cur.columns.filter((x) => x.id !== col().id),
                            };
                          })
                        }
                      >
                        ×
                      </button>
                    </div>
                    <div class="row" style="gap: 4px">
                      <select
                        class="input compact"
                        style="flex: 1"
                        title="Value format"
                        value={col().format}
                        onChange={(e) =>
                          patchCol(col().id, {
                            format: e.currentTarget.value as ReportValueFormat,
                          })
                        }
                      >
                        <option value="text">Text</option>
                        <option value="number">Number</option>
                        <option value="currency">Currency</option>
                        <option value="percent">Percent</option>
                        <option value="date">Date</option>
                      </select>
                      <select
                        class="input compact"
                        style="width: 72px"
                        title="Alignment"
                        value={col().align}
                        onChange={(e) =>
                          patchCol(col().id, {
                            align: e.currentTarget.value as "left" | "center" | "right",
                          })
                        }
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                      </select>
                      <select
                        class="input compact"
                        style="flex: 1"
                        title="Footer summary"
                        value={col().summary}
                        onChange={(e) =>
                          patchCol(col().id, {
                            summary: e.currentTarget.value as ReportTableAgg,
                          })
                        }
                      >
                        <option value="none">No footer</option>
                        <option value="sum">Σ Sum</option>
                        <option value="avg">Avg</option>
                        <option value="count">Count</option>
                        <option value="min">Min</option>
                        <option value="max">Max</option>
                      </select>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </>
        );
      })()}
    </Show>
  );
}
