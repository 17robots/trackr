// Editors for the computed blocks: calculations, equations and item lists.
import { For, Show, type Accessor } from "solid-js";
import {
  discoverSourceFields,
  firstUnusedName,
  makeStudioId,
  type ReportCalcRow,
  type ReportDocBlock,
  type ReportValueFormat,
} from "../reportStudio";
import type { StudioEditor } from "./studioHelpers";
import { IconAlertTriangle } from "../Icons";

export function CalculationsBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const { spec, evaluated, patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "calculations"}>
      {(() => {
        const cb = () =>
          blk() as Extract<ReportDocBlock, { kind: "calculations" }>;
        const patchRow = (rowId: string, patch: Partial<ReportCalcRow>) =>
          patchBlock(blk().id, (b) => {
            const cur = b as Extract<ReportDocBlock, { kind: "calculations" }>;
            return {
              ...cur,
              rows: cur.rows.map((r) =>
                r.id === rowId ? { ...r, ...patch } : r,
              ),
            };
          });
        return (
          <>
            <div class="studio-grid-2">
              <label class="field compact">
                <span>Heading</span>
                <input
                  class="input compact"
                  value={cb().heading ?? ""}
                  placeholder="Optional heading"
                  onInput={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "calculations" }>),
                      heading: e.currentTarget.value,
                    }))
                  }
                />
              </label>
              <label class="field compact">
                <span>Layout</span>
                <select
                  class="input compact"
                  value={cb().layout}
                  onChange={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "calculations" }>),
                      layout: e.currentTarget.value as "totals" | "kpis",
                    }))
                  }
                >
                  <option value="totals">Invoice Totals Box</option>
                  <option value="kpis">KPI Summary Cards</option>
                </select>
              </label>
            </div>

            <div class="muted" style="font-size: 11px">
              Use <code>sum("work", "Hours * Rate")</code>, <code>avg()</code>, <code>count()</code>, params, or prior row keys (e.g. <code>subtotal * 0.08</code>).
            </div>

            <For each={cb().rows} keyed={(r) => r.id}>
              {(row) => {
                const live = () => evaluated().calcResults[row().id];
                let exprEl: HTMLTextAreaElement | undefined;
                const insertExpr = (snippet: string) => {
                  const cur = row().expr ?? "";
                  const start = exprEl?.selectionStart ?? cur.length;
                  const end = exprEl?.selectionEnd ?? cur.length;
                  const next = cur.slice(0, start) + snippet + cur.slice(end);
                  patchRow(row().id, { expr: next });
                  queueMicrotask(() => {
                    if (exprEl) {
                      exprEl.focus();
                      const pos = start + snippet.length;
                      exprEl.setSelectionRange(pos, pos);
                    }
                  });
                };
                const availVars = () => {
                  const out: string[] = [];
                  for (const p of spec().params) {
                    if (p.key.trim()) out.push(p.key.trim());
                  }
                  for (const b of spec().blocks) {
                    if (b.kind !== "calculations") continue;
                    for (const r of b.rows) {
                      if (r.id === row().id) return out;
                      if (r.key.trim()) out.push(r.key.trim());
                    }
                  }
                  return out;
                };
                return (
                  <div class="studio-col-row">
                    <div class="row" style="gap: 4px">
                      <input
                        class="input compact mono-input"
                        style="width: 30%"
                        value={row().key}
                        placeholder="var_key"
                        title="Variable name usable in later formulas"
                        onInput={(e) => patchRow(row().id, { key: e.currentTarget.value })}
                      />
                      <input
                        class="input compact"
                        style="flex: 1; min-width: 0"
                        value={row().label}
                        placeholder="Label (e.g. Subtotal)"
                        onInput={(e) => patchRow(row().id, { label: e.currentTarget.value })}
                      />
                      <span
                        class={live()?.error ? "studio-live-val err" : "studio-live-val"}
                      >
                        {live()?.error ? "ERR" : (live()?.formatted ?? "0")}
                      </span>
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        onClick={() =>
                          patchBlock(blk().id, (b) => {
                            const cur = b as Extract<ReportDocBlock, { kind: "calculations" }>;
                            return {
                              ...cur,
                              rows: cur.rows.filter((x) => x.id !== row().id),
                            };
                          })
                        }
                      >
                        ×
                      </button>
                    </div>
                    <div class="expr-editor-box">
                      <textarea
                        ref={exprEl}
                        class="input expr-textarea"
                        rows={2}
                        spellcheck={false}
                        value={row().expr}
                        placeholder='e.g. sum("work", "days([End Date] - [Start Date])")'
                        onInput={(e) => patchRow(row().id, { expr: e.currentTarget.value })}
                      />
                      <Show when={live()?.error}>
                        <div class="expr-preview-line err" style="display: inline-flex; align-items: center; gap: 4px"><IconAlertTriangle size={12} /> {live()!.error}</div>
                      </Show>
                      <div class="expr-chips">
                        <For each={spec().sources}>
                          {(s) => (
                            <button
                              type="button"
                              class="expr-chip fn"
                              onClick={() => insertExpr(`sum(${JSON.stringify(s.name)}, "")`)}
                            >
                              sum("{s.name}", …)
                            </button>
                          )}
                        </For>
                        <For each={availVars()}>
                          {(v) => (
                            <button
                              type="button"
                              class="expr-chip"
                              onClick={() => insertExpr(v)}
                            >
                              {v}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                    <div class="row" style="gap: 8px; justify-content: space-between">
                      <select
                        class="input compact"
                        style="width: 110px"
                        value={row().format}
                        onChange={(e) =>
                          patchRow(row().id, {
                            format: e.currentTarget.value as ReportValueFormat,
                          })
                        }
                      >
                        <option value="currency">Currency</option>
                        <option value="number">Number</option>
                        <option value="percent">Percent</option>
                        <option value="text">Text</option>
                      </select>
                      <label class="row" style="gap: 4px; font-size: 11.5px; cursor: pointer" title="Emphasize total row">
                        <input
                          type="checkbox"
                          checked={Boolean(row().emphasize)}
                          onChange={(e) =>
                            patchRow(row().id, { emphasize: e.currentTarget.checked })
                          }
                        />
                        <span>Bold total</span>
                      </label>
                    </div>
                  </div>
                );
              }}
            </For>

            <button
              type="button"
              class="link-btn"
              style="font-size: 11.5px; align-self: flex-start"
              onClick={() =>
                patchBlock(blk().id, (b) => {
                  const cur = b as Extract<ReportDocBlock, { kind: "calculations" }>;
                  return {
                    ...cur,
                    rows: [
                      ...cur.rows,
                      {
                        id: makeStudioId("c"),
                        key: firstUnusedName(
                          "calc_",
                          spec().blocks.flatMap((x) => (x.kind === "calculations" ? x.rows.map((r) => r.key) : [])),
                        ),
                        label: "New Calculation",
                        expr: "0",
                        format: "currency",
                      },
                    ],
                  };
                })
              }
            >
              + Add calculation row
            </button>
          </>
        );
      })()}
    </Show>
  );
}

export function EquationBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const { patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "equation"}>
      {(() => {
        const eb = () => blk() as Extract<ReportDocBlock, { kind: "equation" }>;
        const insertSym = (sym: string) =>
          patchBlock(blk().id, (b) => {
            const cur = b as Extract<ReportDocBlock, { kind: "equation" }>;
            return { ...cur, math: cur.math + sym };
          });
        return (
          <>
            <label class="field compact">
              <span>Caption / Label</span>
              <input
                class="input compact"
                value={eb().label ?? ""}
                placeholder="e.g. Total Billing Formula"
                onInput={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "equation" }>),
                    label: e.currentTarget.value,
                  }))
                }
              />
            </label>
            <label class="field compact">
              <span>Typeset Equation (supports \frac, \sum, \sqrt, \times, ^, _)</span>
              <input
                class="input compact mono-input"
                value={eb().math}
                onInput={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "equation" }>),
                    math: e.currentTarget.value,
                  }))
                }
              />
            </label>
            <div class="row" style="gap: 4px; flex-wrap: wrap">
              <For each={["\\frac{a}{b}", "\\sum ", "\\times ", "\\sqrt{x}", "^{2}", "_{i}", "\\pm ", "\\approx "]}>
                {(sym) => (
                  <button
                    type="button"
                    class="filter-chip"
                    onClick={() => insertSym(sym)}
                  >
                    {sym.trim()}
                  </button>
                )}
              </For>
            </div>
            <label class="field compact">
              <span>Live Evaluated Expression (optional)</span>
              <textarea
                class="input expr-textarea"
                rows={2}
                spellcheck={false}
                value={eb().evalExpr ?? ""}
                placeholder="e.g. subtotal + tax  or  days([End Date] - [Start Date])"
                onInput={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "equation" }>),
                    evalExpr: e.currentTarget.value,
                  }))
                }
              />
            </label>
            <label class="field compact">
              <span>Result Format</span>
              <select
                class="input compact"
                value={eb().format ?? "number"}
                onChange={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "equation" }>),
                    format: e.currentTarget.value as ReportValueFormat,
                  }))
                }
              >
                <option value="number">Number</option>
                <option value="currency">Currency</option>
                <option value="percent">Percent</option>
                <option value="text">Text</option>
              </select>
            </label>
            <label class="row" style="gap: 6px; font-size: 12px; cursor: pointer">
              <input
                type="checkbox"
                checked={eb().showEvaluated !== false}
                onChange={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "equation" }>),
                    showEvaluated: e.currentTarget.checked,
                  }))
                }
              />
              <span>Show live evaluated value (= …)</span>
            </label>
          </>
        );
      })()}
    </Show>
  );
}

export function ItemsBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const modal = props.studio.modal;
  const { spec, evaluated, patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "items"}>
      {(() => {
        type ItemsBlock = Extract<ReportDocBlock, { kind: "items" }>;
        const ib = () => blk() as ItemsBlock;
        const patchItems = (patch: Partial<ItemsBlock>) =>
          patchBlock(blk().id, (b) => ({ ...(b as ItemsBlock), ...patch }));
        const boundSrc = () => spec().sources.find((x) => x.id === ib().sourceId) ?? spec().sources[0];
        const srcFields = () =>
          boundSrc()
            ? discoverSourceFields(boundSrc()!, modal.container, modal.allNodes, modal.allBlocks, modal.formsByModel).filter(
                (f) => f !== "title" && f !== "updated_at",
              )
            : [];
        return (
          <>
            <div class="studio-grid-2">
              <label class="field compact">
                <span>Section Heading</span>
                <input class="input compact" value={ib().heading ?? ""} placeholder="Optional heading" onInput={(e) => patchItems({ heading: e.currentTarget.value })} />
              </label>
              <label class="field compact">
                <span>Data Source</span>
                <select class="input compact" value={ib().sourceId} onChange={(e) => patchItems({ sourceId: e.currentTarget.value })}>
                  <For each={spec().sources}>
                    {(x) => (
                      <option value={x.id}>
                        {x.name} ({(evaluated().sourcesById[x.id] ?? []).length} rows)
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </div>
            <label class="field compact">
              <span>Fields under each title (comma-separated; * = all, empty = none)</span>
              <input class="input compact" value={ib().fields} placeholder={srcFields().slice(0, 3).join(", ")} onInput={(e) => patchItems({ fields: e.currentTarget.value })} />
            </label>
            <div class="row" style="gap: 12px; font-size: 12px; flex-wrap: wrap">
              <label class="row" style="gap: 4px; cursor: pointer">
                <input type="checkbox" checked={ib().showBody} onChange={(e) => patchItems({ showBody: e.currentTarget.checked })} />
                Include each page's body
              </label>
              <select class="input compact" style="width: auto" value={ib().layout} onChange={(e) => patchItems({ layout: e.currentTarget.value as ItemsBlock["layout"] })}>
                <option value="sections">One after another</option>
                <option value="cards">Cards (two columns)</option>
              </select>
            </div>
          </>
        );
      })()}
    </Show>
  );
}
