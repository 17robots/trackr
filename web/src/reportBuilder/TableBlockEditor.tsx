import { createSignal, For, Show, type Accessor } from "solid-js";
import { formatFieldRef } from "../formulas";
import {
  discoverSourceFields,
  evalReportExpr,
  formatReportValue,
  makeStudioId,
  type ReportDocBlock,
  type ReportTableAgg,
  type ReportTableColumn,
  type ReportValueFormat,
} from "../reportStudio";
import type { StudioEditor } from "./studioHelpers";
import { IconAlertTriangle, IconGripVertical } from "../Icons";

export function TableBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const modal = props.studio.modal;
  const { spec, evaluated, patchBlock } = props.studio;
  const blk = props.blk;
  const [dragColId, setDragColId] = createSignal<string | null>(null);
  const [dragOverColId, setDragOverColId] = createSignal<string | null>(null);

  const moveCol = (colId: string, dir: -1 | 1) =>
    patchBlock(blk().id, (b) => {
      const cur = b as Extract<ReportDocBlock, { kind: "table" }>;
      const idx = cur.columns.findIndex((c) => c.id === colId);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= cur.columns.length) return cur;
      const cols = [...cur.columns];
      const [item] = cols.splice(idx, 1);
      cols.splice(nextIdx, 0, item);
      return { ...cur, columns: cols };
    });

  const reorderColDrop = (srcId: string, dstId: string) => {
    if (!srcId || !dstId || srcId === dstId) return;
    patchBlock(blk().id, (b) => {
      const cur = b as Extract<ReportDocBlock, { kind: "table" }>;
      const fromIdx = cur.columns.findIndex((c) => c.id === srcId);
      const toIdx = cur.columns.findIndex((c) => c.id === dstId);
      if (fromIdx < 0 || toIdx < 0) return cur;
      const cols = [...cur.columns];
      const [item] = cols.splice(fromIdx, 1);
      cols.splice(toIdx, 0, item);
      return { ...cur, columns: cols };
    });
  };
  return (
    <Show when={blk().kind === "table"}>
      {(() => {
        const tb = () => blk() as Extract<ReportDocBlock, { kind: "table" }>;
        const boundSrc = () =>
          spec().sources.find((s) => s.id === tb().sourceId) ?? spec().sources[0];
        const sourceRows = () => {
          const s = boundSrc();
          return s ? (evaluated().sourcesById[s.id] ?? []) : [];
        };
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
                {(col, colIdx) => (
                  <div
                    class={[
                      "studio-col-row",
                      dragColId() === col().id ? "dragging" : "",
                      dragOverColId() === col().id && dragColId() !== col().id ? "drop-target" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    draggable="true"
                    onDragStart={(e) => {
                      const target = e.target as HTMLElement | null;
                      if (target && target.closest("input, select, textarea, button")) {
                        e.preventDefault();
                        return;
                      }
                      setDragColId(col().id);
                      e.dataTransfer?.setData("application/x-trackr-report-col", col().id);
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={(e) => {
                      if (!dragColId() || dragColId() === col().id) return;
                      e.preventDefault();
                      if (dragOverColId() !== col().id) setDragOverColId(col().id);
                    }}
                    onDragLeave={() => {
                      if (dragOverColId() === col().id) setDragOverColId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const src = dragColId();
                      setDragColId(null);
                      setDragOverColId(null);
                      if (src && src !== col().id) reorderColDrop(src, col().id);
                    }}
                    onDragEnd={() => {
                      setDragColId(null);
                      setDragOverColId(null);
                    }}
                  >
                    <div class="row" style="gap: 4px">
                      <Show when={tb().columns.length > 1}>
                        <span
                          class="studio-col-drag-grip"
                          title="Drag to reorder column"
                          aria-hidden="true"
                        >
                          <IconGripVertical size={12} />
                        </span>
                      </Show>
                      <input
                        class="input compact"
                        style="flex: 1; min-width: 0"
                        value={col().label}
                        placeholder="Column Header"
                        onInput={(e) => patchCol(col().id, { label: e.currentTarget.value })}
                      />
                      <Show when={col().mode === "field"}>
                        <select
                          class="input compact"
                          style="flex: 1; min-width: 0"
                          aria-label="Column source field"
                          title="Source field"
                          value={col().field ?? "title"}
                          onChange={(e) =>
                            patchCol(col().id, { field: e.currentTarget.value })
                          }
                        >
                          <For each={srcFields()}>
                            {(f) => <option value={f}>{f}</option>}
                          </For>
                        </select>
                      </Show>
                      <button
                        type="button"
                        class={
                          col().mode === "formula"
                            ? "icon-btn studio-col-mode-btn active"
                            : "icon-btn studio-col-mode-btn"
                        }
                        title={
                          col().mode === "formula"
                            ? "Switch to plain field column"
                            : "Switch to ƒ formula expression"
                        }
                        onClick={() =>
                          patchCol(col().id, {
                            mode: col().mode === "formula" ? "field" : "formula",
                          })
                        }
                      >
                        ƒ
                      </button>
                      <Show when={tb().columns.length > 1}>
                        <button
                          type="button"
                          class="icon-btn studio-col-move-btn"
                          title="Move column up (left)"
                          aria-label={`Move ${col().label || "column"} up`}
                          disabled={colIdx() === 0}
                          onClick={() => moveCol(col().id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          class="icon-btn studio-col-move-btn"
                          title="Move column down (right)"
                          aria-label={`Move ${col().label || "column"} down`}
                          disabled={colIdx() === tb().columns.length - 1}
                          onClick={() => moveCol(col().id, 1)}
                        >
                          ↓
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        title="Remove column"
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

                    {/* Dedicated full-width Formula Expression editor when mode === "formula" */}
                    <Show when={col().mode === "formula"}>
                      {(() => {
                        let exprEl: HTMLTextAreaElement | undefined;
                        const insertSnippet = (snippet: string) => {
                          const cur = col().formula ?? "";
                          const start = exprEl?.selectionStart ?? cur.length;
                          const end = exprEl?.selectionEnd ?? cur.length;
                          const next = cur.slice(0, start) + snippet + cur.slice(end);
                          patchCol(col().id, { formula: next });
                          queueMicrotask(() => {
                            if (exprEl) {
                              exprEl.focus();
                              const pos = start + snippet.length;
                              exprEl.setSelectionRange(pos, pos);
                            }
                          });
                        };
                        const preview = () => {
                          const expr = (col().formula ?? "").trim();
                          if (!expr) return null;
                          const rows = sourceRows();
                          const env = evaluated().env;
                          if (rows.length === 0) {
                            const res = evalReportExpr(expr, env);
                            if (!res.ok) return { ok: false as const, text: res.error };
                            const fmt = formatReportValue(res.value, col().format, env.currencySymbol);
                            return { ok: true as const, text: `Result → ${fmt === "" ? "(blank)" : fmt}` };
                          }
                          const firstRes = evalReportExpr(expr, env, rows[0]);
                          if (!firstRes.ok) return { ok: false as const, text: firstRes.error };
                          const firstFmt = formatReportValue(firstRes.value, col().format, env.currencySymbol);
                          let filledCount = 0;
                          let firstNonZeroIdx = -1;
                          let firstNonZeroFmt = "";
                          const scanLimit = Math.min(rows.length, 200);
                          for (let i = 0; i < scanLimit; i++) {
                            const r = evalReportExpr(expr, env, rows[i]);
                            if (!r.ok) continue;
                            const v = r.value;
                            const nonBlank = v !== null && v !== "" && v !== 0;
                            if (nonBlank) {
                              filledCount++;
                              if (firstNonZeroIdx < 0) {
                                firstNonZeroIdx = i;
                                firstNonZeroFmt = formatReportValue(v, col().format, env.currencySymbol);
                              }
                            }
                          }
                          const suffix =
                            scanLimit === rows.length
                              ? ` · ${filledCount}/${rows.length} non-zero`
                              : ` · ${filledCount}/${scanLimit}+ non-zero`;
                          if (firstNonZeroIdx > 0) {
                            const sampleTitle = rows[firstNonZeroIdx].title || `Row ${firstNonZeroIdx + 1}`;
                            return {
                              ok: true as const,
                              text: `Row 1 → ${firstFmt || "(blank)"} · Row ${firstNonZeroIdx + 1} (${sampleTitle}) → ${firstNonZeroFmt}${suffix}`,
                            };
                          }
                          return {
                            ok: true as const,
                            text: `Row 1 → ${firstFmt === "" ? "(blank)" : firstFmt}${suffix}`,
                          };
                        };
                        const paramChips = () =>
                          spec().params.filter((pm) => pm.key.trim().length > 0);
                        return (
                          <div class="expr-editor-box">
                            <textarea
                              ref={exprEl}
                              class="input expr-textarea"
                              rows={2}
                              spellcheck={false}
                              value={col().formula ?? ""}
                              placeholder="e.g. days(Date) * hourly_rate  or  days([End Date] - [Start Date])"
                              onInput={(e) =>
                                patchCol(col().id, { formula: e.currentTarget.value })
                              }
                            />
                            <Show when={preview()}>
                              {(pv) => (
                                <div class={pv().ok ? "expr-preview-line" : "expr-preview-line err"} style={pv().ok ? undefined : "display: inline-flex; align-items: center; gap: 4px"}>
                                  {pv().ok ? pv().text : <><IconAlertTriangle size={12} /> {pv().text}</>}
                                </div>
                              )}
                            </Show>
                            <div class="expr-chips" title="Click to insert a field, report param, or helper at the cursor">
                              <For each={srcFields()}>
                                {(fld) => (
                                  <button
                                    type="button"
                                    class="expr-chip"
                                    title={`Insert row field "${fld}"`}
                                    onClick={() => insertSnippet(formatFieldRef(fld))}
                                  >
                                    {fld}
                                  </button>
                                )}
                              </For>
                              <For each={paramChips()}>
                                {(pm) => (
                                  <button
                                    type="button"
                                    class="expr-chip param"
                                    title={`Insert report param "${pm.label || pm.key}" (current: ${String(evaluated().env.vars[pm.key] ?? "")})`}
                                    onClick={() => insertSnippet(formatFieldRef(pm.key))}
                                  >
                                    @{pm.key}
                                  </button>
                                )}
                              </For>
                              <button
                                type="button"
                                class="expr-chip fn"
                                title="Days of a date/range or difference (end - start)"
                                onClick={() => insertSnippet("days(Date)")}
                              >
                                days()
                              </button>
                              <button
                                type="button"
                                class="expr-chip fn"
                                title="Hours of a date+time range or difference"
                                onClick={() => insertSnippet("hours(Date)")}
                              >
                                hours()
                              </button>
                              <button
                                type="button"
                                class="expr-chip fn"
                                onClick={() => insertSnippet("round( , 2)")}
                              >
                                round()
                              </button>
                              <button
                                type="button"
                                class="expr-chip fn"
                                onClick={() => insertSnippet('if( , "", "")')}
                              >
                                if()
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </Show>
                    <div class="studio-col-fmt-grid">
                      <select
                        class="input compact"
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
