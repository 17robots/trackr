import { createSignal, For, Show } from "solid-js";
import type {
  BaseFilterOp,
  CollectionLabelCondition,
  CollectionLabelSpec,
  ViewHighlightColor,
} from "../api";
import {
  describeCollectionLabelRule,
  LABEL_CONDITION_OPTIONS,
  LABEL_FILTER_OPS,
} from "./collectionLabels";

const LABEL_COLORS: { id: ViewHighlightColor; label: string; dotClass: string }[] = [
  { id: "green", label: "Green", dotClass: "ndot-green" },
  { id: "red", label: "Red", dotClass: "ndot-red" },
  { id: "amber", label: "Amber", dotClass: "ndot-yellow" },
  { id: "blue", label: "Blue", dotClass: "ndot-blue" },
  { id: "purple", label: "Purple", dotClass: "ndot-purple" },
  { id: "gray", label: "Gray", dotClass: "ndot-gray" },
];

export function pillColorForLabel(color: ViewHighlightColor): string {
  return color === "amber" ? "yellow" : color;
}

export interface LabelsPopoverProps {
  labels: CollectionLabelSpec[];
  activeIds: ReadonlySet<string>;
  allColumns: string[];
  numericColumns: string[];
  isCalendarView?: boolean;
  onChange: (next: CollectionLabelSpec[]) => void;
  onClose: () => void;
}

export function LabelsPopover(props: LabelsPopoverProps) {
  const [newText, setNewText] = createSignal("");
  const [newColor, setNewColor] = createSignal<ViewHighlightColor>("green");
  const [expandedId, setExpandedId] = createSignal<string | null>(null);

  const nonMetaCols = () => props.allColumns.filter((c) => c !== "page" && c !== "collection");
  const defaultStatusCol = () =>
    nonMetaCols().find((c) => /status|state|approval|stage/i.test(c)) ?? nonMetaCols()[0] ?? "Status";
  const defaultHoursCol = () =>
    props.numericColumns.find((c) => /hour|hrs|duration|time|amount|total/i.test(c)) ??
    props.numericColumns[0] ??
    nonMetaCols()[0] ??
    "Hours";

  function addLabel(spec: Omit<CollectionLabelSpec, "id">) {
    const text = spec.text.trim();
    if (!text) return;
    const id = `lbl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    props.onChange([...props.labels, { ...spec, id, text }]);
    setExpandedId(id);
  }

  function handleQuickAdd(e: SubmitEvent) {
    e.preventDefault();
    const text = newText().trim();
    if (!text) return;
    addLabel({ text, color: newColor(), condition: "always" });
    setNewText("");
  }

  function updateLabel(id: string, patch: Partial<CollectionLabelSpec>) {
    props.onChange(props.labels.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function removeLabel(id: string) {
    props.onChange(props.labels.filter((l) => l.id !== id));
    if (expandedId() === id) setExpandedId(null);
  }

  const needsFilterField = (c: CollectionLabelCondition) =>
    c === "all_match" || c === "any_match" || c === "none_match";
  const needsSumField = (c: CollectionLabelCondition) => c === "sum_lt" || c === "sum_gte";
  const needsCountValue = (c: CollectionLabelCondition) =>
    c === "count_eq" || c === "count_lt" || c === "count_gte";
  const opNeedsValue = (op?: BaseFilterOp) =>
    op !== "is_empty" &&
    op !== "is_not_empty" &&
    op !== "is_today" &&
    op !== "is_overdue" &&
    op !== "is_today_or_overdue" &&
    op !== "this_week" &&
    op !== "this_month" &&
    op !== "last_week" &&
    op !== "last_month";

  return (
    <div
      class="base-popover labels-popover"
      style="left: 0; top: calc(100% + 4px); width: 320px; max-width: min(92vw, 340px)"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <div class="popover-head-row">
        <div class="popover-label" style="padding: 0">
          Collection labels
        </div>
        <button type="button" class="icon-btn" onClick={props.onClose} title="Close">
          ×
        </button>
      </div>
      <div class="muted" style="font-size: 11px; margin: 2px 0 8px">
        {props.isCalendarView
          ? "Manual stamps or live status badges evaluated for the currently viewed week/month."
          : "Manual stamps or live status badges evaluated against this collection’s rows."}
      </div>

      {/* Quick-add form */}
      <form class="labels-quick-add" onSubmit={handleQuickAdd}>
        <input
          class="input compact"
          style="flex: 1; min-width: 0"
          placeholder="Label name (e.g. Approved, Missing…)"
          value={newText()}
          onInput={(e) => setNewText(e.currentTarget.value)}
        />
        <button type="submit" class="btn primary compact" disabled={!newText().trim()}>
          Add
        </button>
      </form>
      <div class="labels-color-row" role="group" aria-label="New label color">
        <For each={LABEL_COLORS}>
          {(c) => (
            <button
              type="button"
              class={newColor() === c.id ? "labels-color-swatch active" : "labels-color-swatch"}
              title={c.label}
              onClick={() => setNewColor(c.id)}
            >
              <span class={`status-mini-dot ${c.dotClass}`} />
            </button>
          )}
        </For>
      </div>

      {/* Quick starter recipes when list is empty */}
      <Show when={props.labels.length === 0}>
        <div class="popover-divider" />
        <div class="popover-label" style="padding: 2px 0 4px">Quick status rules</div>
        <div class="labels-presets">
          <button
            type="button"
            class="vs-preset-chip"
            onClick={() =>
              addLabel({
                text: "All Approved",
                color: "green",
                condition: "all_match",
                field: defaultStatusCol(),
                op: "is",
                value: "Approved",
              })
            }
          >
            <span class="status-mini-dot ndot-green" /> All Approved
          </button>
          <button
            type="button"
            class="vs-preset-chip"
            onClick={() =>
              addLabel({
                text: "Missing",
                color: "red",
                condition: "count_eq",
                value: "0",
              })
            }
          >
            <span class="status-mini-dot ndot-red" /> Missing (0 rows)
          </button>
          <button
            type="button"
            class="vs-preset-chip"
            onClick={() =>
              addLabel({
                text: "Needs Attention",
                color: "amber",
                condition: "any_match",
                field: defaultStatusCol(),
                op: "is",
                value: "Denied",
              })
            }
          >
            <span class="status-mini-dot ndot-yellow" /> Needs Attention
          </button>
          <button
            type="button"
            class="vs-preset-chip"
            onClick={() =>
              addLabel({
                text: "Under 40h",
                color: "amber",
                condition: "sum_lt",
                field: defaultHoursCol(),
                value: "40",
              })
            }
          >
            <span class="status-mini-dot ndot-yellow" /> Under 40h
          </button>
        </div>
      </Show>

      {/* Configured labels list */}
      <Show when={props.labels.length > 0}>
        <div class="popover-divider" />
        <div class="labels-list">
          <For each={props.labels}>
            {(lbl) => {
              const isExpanded = () => expandedId() === lbl.id;
              const isActive = () => props.activeIds.has(lbl.id);
              const pillColor = () => pillColorForLabel(lbl.color);
              return (
                <div class={isExpanded() ? "labels-item is-open" : "labels-item"}>
                  <div
                    class="labels-item-head"
                    onClick={() => setExpandedId(isExpanded() ? null : lbl.id)}
                  >
                    <span class={`npill npill-${pillColor()}`}>
                      <span class={`status-mini-dot ndot-${pillColor()}`} />
                      <span>{lbl.text}</span>
                    </span>
                    <span class="labels-item-meta">
                      <span class={isActive() ? "labels-live-dot on" : "labels-live-dot"} title={isActive() ? "Shown now" : "Hidden (rule not met)"} />
                      <span class="muted" style="font-size: 10.5px">
                        {isActive() ? "On" : "Off"}
                      </span>
                    </span>
                    <button
                      type="button"
                      class="icon-btn danger-hover"
                      title="Remove label"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeLabel(lbl.id);
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <Show when={!isExpanded()}>
                    <div
                      class="muted labels-item-rule-summary"
                      onClick={() => setExpandedId(lbl.id)}
                    >
                      {describeCollectionLabelRule(lbl)}
                    </div>
                  </Show>
                  <Show when={isExpanded()}>
                    <div class="labels-item-editor">
                      <div class="labels-edit-row">
                        <input
                          class="input compact"
                          style="flex: 1; min-width: 0"
                          value={lbl.text}
                          aria-label="Label text"
                          onInput={(e) => updateLabel(lbl.id, { text: e.currentTarget.value })}
                        />
                        <div class="labels-color-row compact">
                          <For each={LABEL_COLORS}>
                            {(c) => (
                              <button
                                type="button"
                                class={lbl.color === c.id ? "labels-color-swatch active" : "labels-color-swatch"}
                                title={c.label}
                                onClick={() => updateLabel(lbl.id, { color: c.id })}
                              >
                                <span class={`status-mini-dot ${c.dotClass}`} />
                              </button>
                            )}
                          </For>
                        </div>
                      </div>
                      <select
                        class="input compact vs-select"
                        aria-label="Show condition"
                        value={lbl.condition}
                        onChange={(e) => {
                          const nextCond = e.currentTarget.value as CollectionLabelCondition;
                          const patch: Partial<CollectionLabelSpec> = { condition: nextCond };
                          if (needsFilterField(nextCond)) {
                            patch.field = lbl.field || defaultStatusCol();
                            patch.op = lbl.op || "is";
                          } else if (needsSumField(nextCond)) {
                            patch.field = lbl.field || defaultHoursCol();
                            patch.value = lbl.value || "40";
                          } else if (needsCountValue(nextCond)) {
                            patch.value = lbl.value || "0";
                          }
                          updateLabel(lbl.id, patch);
                        }}
                      >
                        <For each={LABEL_CONDITION_OPTIONS}>
                          {(opt) => <option value={opt.value}>{opt.label}</option>}
                        </For>
                      </select>

                      <Show when={needsFilterField(lbl.condition)}>
                        <div class="labels-cond-grid">
                          <select
                            class="input compact vs-select"
                            aria-label="Property"
                            value={lbl.field || defaultStatusCol()}
                            onChange={(e) => updateLabel(lbl.id, { field: e.currentTarget.value })}
                          >
                            <For each={nonMetaCols()}>
                              {(c) => <option value={c}>{c}</option>}
                            </For>
                          </select>
                          <select
                            class="input compact vs-select"
                            aria-label="Operator"
                            value={lbl.op || "is"}
                            onChange={(e) => updateLabel(lbl.id, { op: e.currentTarget.value as BaseFilterOp })}
                          >
                            <For each={LABEL_FILTER_OPS}>
                              {(op) => <option value={op.value}>{op.label}</option>}
                            </For>
                          </select>
                          <Show when={opNeedsValue(lbl.op)}>
                            <input
                              class="input compact"
                              placeholder="Value (e.g. Approved)"
                              value={lbl.value ?? ""}
                              onInput={(e) => updateLabel(lbl.id, { value: e.currentTarget.value })}
                            />
                          </Show>
                        </div>
                      </Show>

                      <Show when={needsSumField(lbl.condition)}>
                        <div class="labels-cond-pair">
                          <select
                            class="input compact vs-select"
                            aria-label="Numeric column"
                            value={lbl.field || defaultHoursCol()}
                            onChange={(e) => updateLabel(lbl.id, { field: e.currentTarget.value })}
                          >
                            <For each={nonMetaCols()}>
                              {(c) => <option value={c}>{c}</option>}
                            </For>
                          </select>
                          <input
                            class="input compact"
                            type="number"
                            step="any"
                            placeholder="Threshold (e.g. 40)"
                            value={lbl.value ?? "40"}
                            onInput={(e) => updateLabel(lbl.id, { value: e.currentTarget.value })}
                          />
                        </div>
                      </Show>

                      <Show when={needsCountValue(lbl.condition)}>
                        <input
                          class="input compact"
                          type="number"
                          min="0"
                          placeholder="Row count (e.g. 0)"
                          value={lbl.value ?? "0"}
                          onInput={(e) => updateLabel(lbl.id, { value: e.currentTarget.value })}
                        />
                      </Show>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}
