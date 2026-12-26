import "../styles/08-settings.css";
import { createSignal, For, onSettled, Show } from "solid-js";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  isInternalPropKey,
  parseCsvStrings,
  parseMultiValue,
  resolveRelationNodes,
  type Model,
  type ModelForm,
  type RollupAgg,
  type TrackrNode,
} from "../api";
import { focusInput } from "./dcfFields";
import { compileExpr, evaluateFormula, evaluateRollup, formatFieldRef } from "../formulas";
import {
  DefaultValueEditor,
  makeOptionDrafts,
  SelectOptionsEditor,
  type OptionDraft,
  type PropertyDefaultType,
} from "../PropertyEditorParts";
import {
  buildDcfSchema,
  EXTRA_DCF_TYPES,
  fieldTypeMeta,
  formFieldToBuilder,
  inferFieldKindFromName,
  kindNeedsDetails,
  PRIMARY_BUILDER_TYPES,
  type BuilderField,
  type BuilderFieldKind,
} from "./modelEditor/builderSchema";
import { MODEL_PRESETS } from "./modelEditor/modelPresets";

export type ExtendedRollupAgg =
  | "percent_done"
  | "count"
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "show_original"
  | "show_unique"
  | "count_empty"
  | "percent_checked"
  | "earliest_date"
  | "latest_date";

export const ALL_ROLLUP_AGG_OPTIONS: ReadonlyArray<{ value: ExtendedRollupAgg; label: string }> = [
  { value: "percent_done", label: "% Done (progress bar)" },
  { value: "count", label: "Count linked pages" },
  { value: "sum", label: "Sum property" },
  { value: "avg", label: "Average property" },
  { value: "min", label: "Minimum property" },
  { value: "max", label: "Maximum property" },
  { value: "show_original", label: "Show original values" },
  { value: "show_unique", label: "Show unique values" },
  { value: "count_empty", label: "Count empty" },
  { value: "percent_checked", label: "% Checked (progress bar)" },
  { value: "earliest_date", label: "Earliest date" },
  { value: "latest_date", label: "Latest date" },
];

export const FORMULA_FUNCTION_GROUPS: ReadonlyArray<{
  id: string;
  label: string;
  fns: ReadonlyArray<{ sig: string; snippet: string; desc: string }>;
}> = [
  {
    id: "date",
    label: "Date",
    fns: [
      { sig: "today()", snippet: "today()", desc: "Today's ISO date" },
      { sig: "days(end - start)", snippet: "days([End Date] - [Start Date])", desc: "Days between two dates" },
      { sig: "days_until(date)", snippet: "days_until(due)", desc: "Days from today until date" },
      { sig: "days_since(date)", snippet: "days_since(due)", desc: "Days elapsed since date" },
      { sig: "add_days(date, n)", snippet: "add_days(due, 7)", desc: "Offset date by N days" },
      { sig: "date_diff(a, b, unit)", snippet: 'date_diff(end, start, "days")', desc: "Difference in days/weeks/months" },
      { sig: "start_date(range)", snippet: "start_date(date)", desc: "Start date of a date range" },
      { sig: "end_date(range)", snippet: "end_date(date)", desc: "End date of a date range" },
      { sig: "is_overdue(date)", snippet: "is_overdue(due)", desc: "True if date is before today" },
      { sig: "is_today(date)", snippet: "is_today(due)", desc: "True if date is today" },
      { sig: "this_week(date)", snippet: "this_week(due)", desc: "True if date is within 7 days" },
    ],
  },
  {
    id: "math",
    label: "Math",
    fns: [
      { sig: "round(n, digits)", snippet: "round(n, 2)", desc: "Round to decimal places" },
      { sig: "floor(n)", snippet: "floor(n)", desc: "Round down" },
      { sig: "ceil(n)", snippet: "ceil(n)", desc: "Round up" },
      { sig: "abs(n)", snippet: "abs(n)", desc: "Absolute value" },
      { sig: "sqrt(n)", snippet: "sqrt(n)", desc: "Square root" },
      { sig: "min(a, b)", snippet: "min(a, b)", desc: "Smallest number" },
      { sig: "max(a, b)", snippet: "max(a, b)", desc: "Largest number" },
      { sig: "num(val)", snippet: "num(val)", desc: "Convert text to number" },
      { sig: "currency(n)", snippet: "currency(n)", desc: "Format as currency" },
      { sig: "percent(n)", snippet: "percent(n)", desc: "Format as percentage" },
      { sig: "fixed(n, digits)", snippet: "fixed(n, 2)", desc: "Fixed decimal places" },
    ],
  },
  {
    id: "logic",
    label: "Logic",
    fns: [
      { sig: "if(cond, a, b)", snippet: 'if(status == "done", "Complete", "Open")', desc: "Conditional branch" },
      { sig: "coalesce(a, b)", snippet: 'coalesce(a, "Default")', desc: "First non-blank value" },
      { sig: "empty(val)", snippet: "empty(field)", desc: "True when blank" },
      { sig: "filled(val)", snippet: "filled(field)", desc: "True when non-blank" },
      { sig: 'in(val, "a", "b")', snippet: 'in(status, "done", "shipped")', desc: "Matches any option" },
      { sig: 'has_tag("tag")', snippet: 'has_tag("urgent")', desc: "Has hashtag or tag prop" },
      { sig: 'has_model("name")', snippet: 'has_model("task")', desc: "Has attached model" },
    ],
  },
  {
    id: "text",
    label: "Text",
    fns: [
      { sig: "concat(a, b)", snippet: 'concat(a, " ", b)', desc: "Join text values" },
      { sig: "upper(str)", snippet: "upper(str)", desc: "Uppercase text" },
      { sig: "lower(str)", snippet: "lower(str)", desc: "Lowercase text" },
      { sig: "trim(str)", snippet: "trim(str)", desc: "Trim whitespace" },
      { sig: "len(str)", snippet: "len(str)", desc: "Character length" },
      { sig: 'contains(str, "sub")', snippet: 'contains(title, "bug")', desc: "Case-insensitive substring check" },
      { sig: 'starts_with(str, "pre")', snippet: 'starts_with(title, "Q1")', desc: "Prefix check" },
      { sig: 'ends_with(str, "suf")', snippet: 'ends_with(title, "v2")', desc: "Suffix check" },
      { sig: 'matches(str, "pat")', snippet: 'matches(title, "^PRO-[0-9]+")', desc: "Regex match" },
    ],
  },
  {
    id: "list",
    label: "List & Rollup",
    fns: [
      { sig: 'rollup("rel", "prop", "sum")', snippet: 'rollup("project", "hours", "sum")', desc: "Aggregate related items" },
      { sig: 'children_rollup("prop", "count")', snippet: 'children_rollup("status", "percent_done")', desc: "Aggregate child pages" },
      { sig: 'prop("Name")', snippet: 'prop("Status")', desc: "Read property by exact name" },
      { sig: "me()", snippet: "me()", desc: "Current signed-in user" },
      { sig: "self()", snippet: "self()", desc: "Current host page title" },
    ],
  },
];

/** Evaluates any of the 12 rollup aggregations for live preview inside ModelEditorModal. */
export function previewRollupValue(
  node: TrackrNode,
  relationKey: string,
  agg: string,
  propKey: string,
  allNodes: TrackrNode[],
): string {
  const rel = relationKey.trim();
  if (!rel) return "(select relation)";
  const coreAggs = new Set(["count", "sum", "avg", "min", "max", "percent_done"]);
  if (coreAggs.has(agg)) {
    return (
      evaluateRollup(
        node,
        { relation: rel, agg: agg as RollupAgg, prop: propKey.trim() || undefined },
        allNodes,
      ).display || "0"
    );
  }
  const linked = resolveRelationNodes(allNodes, node.props[rel]);
  // Also include reverse-linked nodes pointing to `node.id` via `rel`
  const seen = new Set(linked.map((n) => n.id));
  const relLow = rel.toLowerCase();
  for (const cand of allNodes) {
    if (cand.id === node.id || seen.has(cand.id)) continue;
    for (const [k, v] of Object.entries(cand.props)) {
      if (k.toLowerCase() !== relLow) continue;
      const ids = String(v ?? "")
        .split(",")
        .map((s) => Number(s.trim()));
      if (ids.includes(node.id)) {
        seen.add(cand.id);
        linked.push(cand);
      }
    }
  }
  const prop = propKey.trim();
  const vals = linked.map((n) => (prop ? n.props[prop] : n.title));
  if (agg === "show_original") {
    const nonEmpty = vals.map((v) => String(v ?? "").trim()).filter(Boolean);
    return nonEmpty.length > 0 ? nonEmpty.slice(0, 6).join(", ") : "(empty)";
  }
  if (agg === "show_unique") {
    const uniq = Array.from(new Set(vals.map((v) => String(v ?? "").trim()).filter(Boolean)));
    return uniq.length > 0 ? uniq.slice(0, 6).join(", ") : "(empty)";
  }
  if (agg === "count_empty") {
    const emptyCount = vals.filter((v) => v === undefined || v === null || String(v).trim() === "").length;
    return String(emptyCount);
  }
  if (agg === "percent_checked") {
    if (linked.length === 0) return "0%";
    const checked = vals.filter((v) => v === true || String(v ?? "").trim().toLowerCase() === "true").length;
    return `${Math.round((checked / linked.length) * 100)}%`;
  }
  if (agg === "earliest_date" || agg === "latest_date") {
    const dates = vals
      .map((v) => {
        const m = String(v ?? "").trim().match(/^(\d{4}-\d{2}-\d{2})/);
        return m ? m[1] : "";
      })
      .filter(Boolean)
      .sort();
    if (dates.length === 0) return "—";
    return agg === "earliest_date" ? dates[0] : dates[dates.length - 1];
  }
  return String(linked.length);
}

export function ModelEditorModal(props: {
  initial?: Model | null;
  initialName?: string;
  scopeNode?: TrackrNode | null;
  initialScopeNodeId?: number | null;
  autoAddField?: boolean;
  initialForm?: ModelForm;
  existingModels: Model[];
  allNodes?: TrackrNode[];
  error: string;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onClose: () => void;
  onSave: (name: string, schemaDcf: string, scopeNodeId: number | null) => Promise<void>;
  onDelete?: (m: Model) => Promise<void>;
}) {
  let nextFieldId = 100;
  let dialogRef: HTMLFormElement | undefined;
  let quickAddInputEl: HTMLInputElement | undefined;
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [mode, setMode] = createSignal<"visual" | "code">("visual");
  const [dcfDirty, setDcfDirty] = createSignal(false);
  const [visualDirty, setVisualDirty] = createSignal(false);
  useDialogA11y(() => dialogRef);
  const [scopeNodeId, setScopeNodeId] = createSignal<number | null>(
    props.initial
      ? (props.initial.scope_node_id ?? null)
      : (props.initialScopeNodeId ?? props.scopeNode?.id ?? null),
  );
  const [name, setName] = createSignal(props.initial?.name ?? props.initialName ?? "");
  const extendMatch = (props.initial?.schema_dcf ?? "").match(/^extend\s+([A-Za-z0-9_./-]+)/m);
  const [extendBase, setExtendBase] = createSignal<string>(extendMatch ? extendMatch[1] : "");
  const initialFields: BuilderField[] =
    props.initialForm && props.initialForm.fields.length > 0
      ? props.initialForm.fields.map((f, idx) => formFieldToBuilder(f, idx + 1))
      : [];
  const initMap: Record<number, BuilderField> = {};
  for (const fld of initialFields) initMap[fld.id] = fld;
  const [fieldOrder, setFieldOrder] = createSignal<number[]>(initialFields.map((f) => f.id));
  const [fieldMap, setFieldMap] = createSignal<Record<number, BuilderField>>(initMap);
  const fields = (): BuilderField[] =>
    fieldOrder()
      .map((id) => fieldMap()[id])
      .filter((x): x is BuilderField => Boolean(x));

  const [expandedFieldId, setExpandedFieldId] = createSignal<number | null>(null);
  const [quickName, setQuickName] = createSignal("");
  const [quickKind, setQuickKind] = createSignal<BuilderFieldKind>("text");
  const [quickKindPinned, setQuickKindPinned] = createSignal(false);

  function applyPreset(presetId: string) {
    const preset = MODEL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (!name().trim() && preset.defaultName) {
      setName(preset.defaultName);
    }
    const nextMap: Record<number, BuilderField> = {};
    const nextOrder: number[] = [];
    for (const f of preset.fields) {
      nextFieldId += 1;
      const id = nextFieldId;
      const { choices, choiceColors, ...rest } = f;
      nextMap[id] = {
        ...rest,
        id,
        options: makeOptionDrafts(parseCsvStrings(choices), choiceColors),
        defaultVal: f.kind === "checkbox" && f.defaultVal !== "true" ? "" : f.defaultVal,
      };
      nextOrder.push(id);
    }
    setFieldMap(nextMap);
    setFieldOrder(nextOrder);
    setExpandedFieldId(null);
    queueMicrotask(() => quickAddInputEl?.focus());
  }

  const initialNameVal = props.initial?.name ?? props.initialName ?? "";
  const initialDcfVal = props.initial?.schema_dcf ?? buildDcfSchema("", initialFields);
  const [codeDcf, setCodeDcf] = createSignal(initialDcfVal);

  async function switchMode(next: "visual" | "code") {
    if (next === mode()) return;
    if (next === "visual" && mode() === "code" && dcfDirty()) {
      if (props.askConfirm) {
        const ok = await props.askConfirm({
          title: "Switch to Visual builder?",
          message:
            "You edited the DCF code directly. Visual mode does not parse custom DCF edits — switching back will preserve your DCF code unless you edit fields in Visual mode.",
          confirmLabel: "Switch to Visual",
        });
        if (!ok) return;
      }
    }
    if (next === "code" && mode() === "visual") {
      // Preserve hand-edited DCF code unless the user actually modified fields in Visual mode.
      if (!dcfDirty() || visualDirty()) {
        if (dcfDirty() && visualDirty() && props.askConfirm) {
          const overwrite = await props.askConfirm({
            title: "Overwrite custom DCF code?",
            message:
              "You modified both Visual fields and DCF code. Replace DCF code with the Visual builder schema?",
            confirmLabel: "Use Visual schema",
            danger: true,
          });
          if (overwrite) {
            setCodeDcf(buildDcfSchema(extendBase(), fields()));
            setDcfDirty(false);
            setVisualDirty(false);
          }
        } else if (!dcfDirty()) {
          setCodeDcf(buildDcfSchema(extendBase(), fields()));
          setVisualDirty(false);
        }
      }
    }
    setMode(next);
  }

  function updateField(id: number, patch: Partial<BuilderField>) {
    if (!fieldMap()[id]) return;
    setVisualDirty(true);
    setFieldMap((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...patch } } : prev));
  }

  function updateFieldOptions(id: number, nextOpts: OptionDraft[]) {
    const cur = fieldMap()[id];
    if (!cur) return;
    let nextDefault = cur.defaultVal;
    const prevById = new Map(cur.options.map((o) => [o.id, o.label.trim().replace(/,/g, "")]));
    const nextById = new Map(nextOpts.map((o) => [o.id, o.label.trim().replace(/,/g, "")]));
    const validNextLabels = new Set(Array.from(nextById.values()).filter(Boolean));

    if (cur.kind === "select" && nextDefault) {
      let updated = nextDefault;
      for (const [oid, prevLabel] of prevById.entries()) {
        if (!prevLabel || prevLabel !== nextDefault) continue;
        const after = nextById.get(oid);
        updated = after ?? "";
        break;
      }
      if (updated && !validNextLabels.has(updated)) updated = "";
      nextDefault = updated;
    } else if (cur.kind === "multiselect" && nextDefault) {
      const curVals = parseMultiValue(nextDefault);
      const renamedMap = new Map<string, string>();
      for (const [oid, prevLabel] of prevById.entries()) {
        const after = nextById.get(oid);
        if (prevLabel && after && prevLabel !== after) {
          renamedMap.set(prevLabel, after);
        }
      }
      const mapped = curVals
        .map((v) => renamedMap.get(v) ?? v)
        .filter((v) => validNextLabels.has(v));
      nextDefault = Array.from(new Set(mapped)).join(", ");
    }

    updateField(id, { options: nextOpts, defaultVal: nextDefault });
  }

  function commitQuickAddField() {
    const raw = quickName().trim();
    if (!raw) return;
    const kind = quickKind();
    nextFieldId += 1;
    const id = nextFieldId;
    const defaultOpts =
      kind === "select" && raw.toLowerCase() === "status"
        ? makeOptionDrafts(["todo", "in_progress", "done"], {
            todo: "gray",
            in_progress: "blue",
            done: "green",
          })
        : kind === "select" && raw.toLowerCase() === "priority"
          ? makeOptionDrafts(["low", "medium", "high"], {
              low: "gray",
              medium: "yellow",
              high: "red",
            })
          : [];
    setFieldMap((prev) => ({
      ...prev,
      [id]: {
        id,
        name: raw,
        kind,
        options: defaultOpts,
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
    }));
    setFieldOrder((prev) => [...prev, id]);
    setVisualDirty(true);
    setQuickName("");
    setQuickKind("text");
    setQuickKindPinned(false);
    if (kindNeedsDetails(kind)) {
      setExpandedFieldId(id);
    } else {
      queueMicrotask(() => quickAddInputEl?.focus());
    }
  }

  function moveField(id: number, dir: -1 | 1) {
    setVisualDirty(true);
    setFieldOrder((prev) => {
      const list = [...prev];
      const idx = list.indexOf(id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= list.length) return prev;
      const [item] = list.splice(idx, 1);
      list.splice(target, 0, item);
      return list;
    });
  }

  function removeField(id: number) {
    setVisualDirty(true);
    setFieldOrder((prev) => prev.filter((fid) => fid !== id));
    setFieldMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (expandedFieldId() === id) setExpandedFieldId(null);
  }

  const generatedDcf = () => buildDcfSchema(extendBase(), fields());

  const isDirty = () =>
    name().trim() !== initialNameVal.trim() ||
    dcfDirty() ||
    visualDirty() ||
    quickName().trim().length > 0;

  async function requestClose() {
    if (saving()) return;
    if (isDirty() && props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Discard model changes?",
        message: "You have unsaved changes to this model. Discard them and close?",
        confirmLabel: "Discard",
        danger: true,
      });
      if (!ok) return;
    }
    props.onClose();
  }

  onSettled(() => {
    const onWinKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals.length > 0 && modals[modals.length - 1] !== dialogRef) return;
      e.preventDefault();
      e.stopPropagation();
      void requestClose();
    };
    window.addEventListener("keydown", onWinKey);
    return () => window.removeEventListener("keydown", onWinKey);
  });

  async function doSave() {
    if (saving()) return;
    if (quickName().trim()) commitQuickAddField();
    if (!name().trim()) return;
    setSaving(true);
    try {
      const finalDcf =
        mode() === "code" || (dcfDirty() && !visualDirty()) ? codeDcf() : generatedDcf();
      await props.onSave(name().trim(), finalDcf, scopeNodeId());
    } finally {
      setSaving(false);
    }
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    await doSave();
  }

  return (
    <div class="modal-backdrop" {...backdropCloser(() => void requestClose())}>
      <form
        ref={dialogRef}
        class="modal model-editor-modal streamlined"
        role="dialog"
        aria-modal="true"
        aria-label={props.initial ? `Edit model ${props.initial.name}` : "New model"}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void doSave();
          }
        }}
        onSubmit={(e) => void submit(e)}
      >
        {/* Compact Hero Header: Model Name + Extends + Visual/DCF */}
        <div class="model-top-bar">
          <div class="model-name-wrap">
            <span class="model-hero-glyph">❖</span>
            <input
              class="model-name-hero"
              ref={(el) => {
                if (!props.initial && !props.autoAddField) focusInput(el);
              }}
              autofocus={!props.initial && !props.autoAddField}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && mode() === "visual") {
                  e.preventDefault();
                  quickAddInputEl?.focus();
                }
              }}
              placeholder="Model name (e.g. task, invoice_line)…"
            />
            <Show when={name().trim()}>
              <span class="mono-hint">{name().trim()}.dcf</span>
            </Show>
          </div>
          <div class="row" style="gap: 6px; flex-shrink: 0">
            <Show when={props.scopeNode || scopeNodeId() !== null}>
              <select
                class="model-extends-select"
                title="Scope: isolated to a single page subtree or shared across the vault"
                disabled={Boolean(props.initial)}
                value={scopeNodeId() !== null ? String(scopeNodeId()) : ""}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setScopeNodeId(v ? Number(v) : null);
                }}
              >
                <option value="">Whole vault</option>
                <Show when={props.scopeNode}>
                  {(sn) => <option value={String(sn().id)}>Scoped: {sn().title}</option>}
                </Show>
                <Show
                  when={
                    scopeNodeId() !== null &&
                    scopeNodeId() !== props.scopeNode?.id
                  }
                >
                  <option value={String(scopeNodeId())}>
                    Scoped:{" "}
                    {props.allNodes?.find((n) => n.id === scopeNodeId())?.title ??
                      `#${scopeNodeId()}`}
                  </option>
                </Show>
              </select>
            </Show>
            <Show when={mode() === "visual" && props.existingModels.some((m) => m.name !== name())}>
              <select
                class="model-extends-select"
                title="Optional parent model to inherit fields from"
                value={extendBase()}
                onChange={(e) => setExtendBase(e.currentTarget.value)}
              >
                <option value="">No parent</option>
                <For each={props.existingModels.filter((m) => m.name !== name())}>
                  {(m) => <option value={m.name}>extends {m.name}</option>}
                </For>
              </select>
            </Show>
            <div class="segmented">
              <button
                type="button"
                class={mode() === "visual" ? "active" : ""}
                onClick={() => void switchMode("visual")}
              >
                Visual
              </button>
              <button
                type="button"
                class={mode() === "code" ? "active" : ""}
                onClick={() => void switchMode("code")}
              >
                DCF
              </button>
            </div>
            <button type="button" class="icon-btn" aria-label="Close" onClick={() => void requestClose()}>
              ×
            </button>
          </div>
        </div>

        <Show when={props.error}>{(e) => <div class="error-banner">{e()}</div>}</Show>

        {/* 1-Click Starter Model Presets (when creating a new model) */}
        <Show when={!props.initial && mode() === "visual"}>
          <div class="preset-bar">
            <span class="muted" style="font-size: 11.5px; flex-shrink: 0">
              Templates:
            </span>
            <div class="row" style="gap: 4px; flex-wrap: wrap">
              <For each={MODEL_PRESETS}>
                {(p) => (
                  <button
                    type="button"
                    class="ghost-pill"
                    onClick={() => applyPreset(p.id)}
                  >
                    <span>{p.icon}</span>
                    <span>{p.label}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        {/* STREAMLINED VISUAL BUILDER */}
        <Show when={mode() === "visual"}>
          <div class="model-fields-section">
            <Show when={fields().length > 0}>
              <div class="model-field-list">
                <For each={fieldOrder()}>
                  {(fid, idx) => {
                    const f = () => fieldMap()[fid]!;
                    const meta = () => fieldTypeMeta(f().kind);
                    const isOpen = () => expandedFieldId() === fid;
                    const optCount = () =>
                      f().options.filter((o) => o.label.trim().length > 0).length;

                    function pickKind(nextKind: BuilderFieldKind) {
                      const cur = f();
                      let nextDef = cur.defaultVal;
                      if (nextKind === "checkbox") {
                        nextDef = nextDef === "true" ? "true" : "";
                      } else if (nextKind === "date") {
                        if (
                          nextDef.toLowerCase() !== "today" &&
                          !/^\d{4}-\d{2}-\d{2}$/.test(nextDef)
                        ) {
                          nextDef = "";
                        }
                      } else if (nextKind === "number" || nextKind === "integer") {
                        if (nextDef && Number.isNaN(Number(nextDef))) nextDef = "";
                      } else if (nextKind === "relation") {
                        if (nextDef && !/^\d+$/.test(nextDef)) nextDef = "";
                      } else if (nextKind === "formula" || nextKind === "rollup") {
                        nextDef = "";
                      }
                      updateField(fid, { kind: nextKind, defaultVal: nextDef });
                      if (kindNeedsDetails(nextKind)) {
                        setExpandedFieldId(fid);
                      }
                    }

                    return (
                      <div class={isOpen() ? "model-field-card open" : "model-field-card"}>
                        {/* Compact 1-line Property Row */}
                        <div
                          class="model-field-head"
                          onClick={() => setExpandedFieldId(isOpen() ? null : fid)}
                        >
                          <span class="prop-type-glyph field-type-glyph" title={meta().label}>
                            {meta().icon}
                          </span>

                          <input
                            type="search"
                            name="search"
                            autocomplete="off"
                            data-bwignore="true"
                            data-1p-ignore="true"
                            data-lpignore="true"
                            data-form-type="other"
                            class="field-name-input"
                            value={f().name}
                            placeholder="e.g. Status, Priority…"
                            onClick={(e) => e.stopPropagation()}
                            onInput={(e) => updateField(fid, { name: e.currentTarget.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                                e.preventDefault();
                                quickAddInputEl?.focus();
                              }
                            }}
                          />

                          <select
                            class="model-row-type-select"
                            value={f().kind}
                            title="Property type"
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              pickKind(e.currentTarget.value as BuilderFieldKind)
                            }
                          >
                            <optgroup label="Core">
                              <For each={PRIMARY_BUILDER_TYPES}>
                                {(pt) => (
                                  <option value={pt.kind}>{pt.label}</option>
                                )}
                              </For>
                            </optgroup>
                            <optgroup label="More DCF">
                              <For each={EXTRA_DCF_TYPES}>
                                {(pt) => (
                                  <option value={pt.kind}>{pt.label}</option>
                                )}
                              </For>
                            </optgroup>
                          </select>

                          <div class="field-head-badges">
                            <Show when={f().required && f().kind !== "formula" && f().kind !== "rollup"}>
                              <span class="pill accent">req</span>
                            </Show>
                            <Show when={f().kind === "relation" && !isOpen()}>
                              <span class="pill">⇄ {f().relationTarget || "any"}</span>
                            </Show>
                            <Show when={f().kind === "formula" && !isOpen()}>
                              <span class="pill accent">ƒ {f().formulaExpr || "expr"}</span>
                            </Show>
                            <Show when={f().kind === "rollup" && !isOpen()}>
                              <span class="pill accent">
                                Σ {f().rollupAgg}({f().rollupRelation})
                              </span>
                            </Show>
                            <Show
                              when={
                                (f().kind === "select" || f().kind === "multiselect") &&
                                optCount() > 0 &&
                                !isOpen()
                              }
                            >
                              <span class="pill">{optCount()} opts</span>
                            </Show>
                            <Show when={f().defaultVal && !isOpen()}>
                              <span class="pill">= {f().defaultVal}</span>
                            </Show>
                          </div>

                          <div class="field-head-actions" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              class="icon-btn"
                              title="Move up"
                              disabled={idx() === 0}
                              onClick={() => moveField(fid, -1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              class="icon-btn"
                              title="Move down"
                              disabled={idx() === fieldOrder().length - 1}
                              onClick={() => moveField(fid, 1)}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              class={isOpen() ? "icon-btn active" : "icon-btn"}
                              title={isOpen() ? "Hide options & defaults" : "Edit options, default & settings"}
                              onClick={() => setExpandedFieldId(isOpen() ? null : fid)}
                            >
                              {isOpen() ? "▾" : "⋯"}
                            </button>
                            <button
                              type="button"
                              class="icon-btn danger-hover"
                              title="Remove property"
                              onClick={() => removeField(fid)}
                            >
                              ×
                            </button>
                          </div>
                        </div>

                        {/* Expanded Property Details (Options, Relation, Formula, Rollup, Default, Required) */}
                        <Show when={isOpen()}>
                          <div class="model-field-details">
                            <Show when={f().kind === "select" || f().kind === "multiselect"}>
                              <SelectOptionsEditor
                                items={f().options}
                                allowReorder
                                onChange={(next) => updateFieldOptions(fid, next)}
                              />
                            </Show>

                            <Show when={f().kind === "relation"}>
                              <div class="default-val-box">
                                <div class="opt-editor-head">
                                  <span>Relates to</span>
                                  <span class="muted" style="font-size: 10.5px">
                                    links any page, collection, canvas, or row
                                  </span>
                                </div>
                                <select
                                  class="input compact"
                                  value={f().relationTarget}
                                  onChange={(e) =>
                                    updateField(fid, { relationTarget: e.currentTarget.value })
                                  }
                                >
                                  <option value="any">Anything (any page, collection, or canvas)</option>
                                  <For each={props.existingModels}>
                                    {(m) => <option value={m.name}>Prioritize ❖ {m.name} (still links anything)</option>}
                                  </For>
                                </select>
                              </div>
                            </Show>

                            <Show when={f().kind === "formula"}>
                              {(() => {
                                let formulaEl: HTMLTextAreaElement | undefined;
                                const [fnRefOpen, setFnRefOpen] = createSignal(false);
                                const [fnRefTab, setFnRefTab] = createSignal(FORMULA_FUNCTION_GROUPS[0].id);
                                const otherFields = () =>
                                  fields()
                                    .filter((x) => x.id !== fid && x.name.trim())
                                    .map((x) => x.name.trim());
                                const formulaPreview = () => {
                                  const expr = (f().formulaExpr ?? "").trim();
                                  if (!expr) return null;
                                  const compiled = compileExpr(expr);
                                  if (!compiled.ok) {
                                    return { error: compiled.error, rows: [] as { title: string; output: string; err?: string }[] };
                                  }
                                  const modelName = (name() || props.initial?.name || "").trim().toLowerCase();
                                  const pool = (props.allNodes ?? []).filter(
                                    (n) => !n.props?._trashed && !n.props?._template,
                                  );
                                  let samples = modelName
                                    ? pool.filter((n) => n.models.some((m) => m.toLowerCase() === modelName)).slice(0, 3)
                                    : [];
                                  if (samples.length === 0) {
                                    // Synthesize a sample row from the model's other fields so brand-new models preview live too!
                                    const synthProps: Record<string, string | number | boolean> = {};
                                    for (const other of fields()) {
                                      const oname = other.name.trim();
                                      if (!oname || other.id === fid) continue;
                                      if (other.defaultVal?.trim()) synthProps[oname] = other.defaultVal.trim();
                                      else if (other.kind === "number" || other.kind === "duration") synthProps[oname] = 10;
                                      else if (other.kind === "date") synthProps[oname] = "2026-12-22";
                                      else if (other.kind === "checkbox") synthProps[oname] = true;
                                      else synthProps[oname] = other.options?.[0]?.label || "Sample";
                                    }
                                    samples = [
                                      {
                                        id: 0,
                                        workspace_id: 0,
                                        parent_id: null,
                                        kind: "page",
                                        title: "Sample item",
                                        body_md: "",
                                        view_mode: "text",
                                        updated_at: new Date().toISOString(),
                                        models: modelName ? [name() || props.initial?.name || ""] : [],
                                        props: synthProps,
                                      },
                                    ];
                                  }
                                  return {
                                    error: undefined,
                                    rows: samples.map((n) => {
                                      const res = evaluateFormula(n, expr, props.allNodes);
                                      return {
                                        title: n.title || "Untitled",
                                        output: res.display || "(empty)",
                                        err: res.error,
                                      };
                                    }),
                                  };
                                };
                                const insertAt = (snippet: string) => {
                                  const cur = f().formulaExpr ?? "";
                                  const start = formulaEl?.selectionStart ?? cur.length;
                                  const end = formulaEl?.selectionEnd ?? cur.length;
                                  const next = cur.slice(0, start) + snippet + cur.slice(end);
                                  updateField(fid, { formulaExpr: next });
                                  queueMicrotask(() => {
                                    if (formulaEl) {
                                      formulaEl.focus();
                                      const pos = start + snippet.length;
                                      formulaEl.setSelectionRange(pos, pos);
                                    }
                                  });
                                };
                                return (
                                  <div class="default-val-box">
                                    <div class="opt-editor-head">
                                      <span>Formula expression</span>
                                      <span class="mono-hint">
                                        days([End Date] - [Start Date]) · if(c,a,b) · round(n,d)
                                      </span>
                                    </div>
                                    <textarea
                                      ref={formulaEl}
                                      class="input expr-textarea"
                                      rows={2}
                                      spellcheck={false}
                                      value={f().formulaExpr}
                                      placeholder='e.g. days([End Date] - [Start Date]) or round(hours * rate, 2)'
                                      onInput={(e) =>
                                        updateField(fid, { formulaExpr: e.currentTarget.value })
                                      }
                                    />
                                    <Show when={otherFields().length > 0}>
                                      <div class="expr-chips">
                                        <For each={otherFields()}>
                                          {(fname) => (
                                            <button
                                              type="button"
                                              class="expr-chip"
                                              onClick={() => insertAt(formatFieldRef(fname))}
                                            >
                                              {fname}
                                            </button>
                                          )}
                                        </For>
                                      </div>
                                    </Show>
                                    <div class="row" style="gap: 5px; flex-wrap: wrap">
                                      <button
                                        type="button"
                                        class="ghost-pill"
                                        onClick={() =>
                                          updateField(fid, {
                                            formulaExpr: "days([End Date] - [Start Date])",
                                          })
                                        }
                                      >
                                        days(end - start)
                                      </button>
                                      <button
                                        type="button"
                                        class="ghost-pill"
                                        onClick={() => updateField(fid, { formulaExpr: "days_until(due)" })}
                                      >
                                        days_until(due)
                                      </button>
                                      <button
                                        type="button"
                                        class="ghost-pill"
                                        onClick={() =>
                                          updateField(fid, {
                                            formulaExpr: 'if(days_until(due) < 0, "Overdue", "On track")',
                                          })
                                        }
                                      >
                                        Overdue check
                                      </button>
                                      <button
                                        type="button"
                                        class="ghost-pill"
                                        onClick={() => updateField(fid, { formulaExpr: "round(hours * rate, 2)" })}
                                      >
                                        hours × rate
                                      </button>
                                      <button
                                        type="button"
                                        class="ghost-pill"
                                        onClick={() => updateField(fid, { formulaExpr: 'currency(hours * rate)' })}
                                      >
                                        currency()
                                      </button>
                                      <button
                                        type="button"
                                        class={fnRefOpen() ? "ghost-pill active" : "ghost-pill"}
                                        style="margin-left: auto"
                                        onClick={() => setFnRefOpen(!fnRefOpen())}
                                      >
                                        {fnRefOpen() ? "▾" : "▸"} ƒ Functions
                                      </button>
                                    </div>
                                    <Show when={fnRefOpen()}>
                                      <div class="formula-fn-ref">
                                        <div class="formula-fn-tabs" role="tablist">
                                          <For each={FORMULA_FUNCTION_GROUPS}>
                                            {(grp) => (
                                              <button
                                                type="button"
                                                role="tab"
                                                aria-selected={fnRefTab() === grp.id ? "true" : "false"}
                                                class={fnRefTab() === grp.id ? "formula-fn-tab active" : "formula-fn-tab"}
                                                onClick={() => setFnRefTab(grp.id)}
                                              >
                                                {grp.label}
                                              </button>
                                            )}
                                          </For>
                                        </div>
                                        <div class="formula-fn-list">
                                          <For
                                            each={
                                              FORMULA_FUNCTION_GROUPS.find((g) => g.id === fnRefTab())?.fns ?? []
                                            }
                                          >
                                            {(fn) => (
                                              <button
                                                type="button"
                                                class="formula-fn-item"
                                                title={`Insert ${fn.snippet} — ${fn.desc}`}
                                                onClick={() => insertAt(fn.snippet)}
                                              >
                                                <code class="formula-fn-sig">{fn.sig}</code>
                                                <span class="formula-fn-desc">{fn.desc}</span>
                                              </button>
                                            )}
                                          </For>
                                        </div>
                                      </div>
                                    </Show>
                                    <Show when={formulaPreview()}>
                                      {(pv) => (
                                        <div class={pv().error ? "formula-preview-box is-err" : "formula-preview-box"}>
                                          <Show
                                            when={!pv().error}
                                            fallback={<span>Syntax error: {pv().error}</span>}
                                          >
                                            <div class="formula-preview-head">Live preview</div>
                                            <For each={pv().rows}>
                                              {(r) => (
                                                <div class="formula-preview-row">
                                                  <span class="formula-preview-title">{r.title}</span>
                                                  <span class="muted">→</span>
                                                  <code class={r.err ? "formula-preview-err" : "formula-preview-val"}>
                                                    {r.err ? `ERR: ${r.err}` : r.output}
                                                  </code>
                                                </div>
                                              )}
                                            </For>
                                          </Show>
                                        </div>
                                      )}
                                    </Show>
                                  </div>
                                );
                              })()}
                            </Show>

                            <Show when={f().kind === "rollup"}>
                              {(() => {
                                const relDatalistId = `rollup-rel-list-${fid}`;
                                const propDatalistId = `rollup-prop-list-${fid}`;
                                const relationOptions = () => {
                                  const out: string[] = [];
                                  const seen = new Set<string>();
                                  for (const fld of fields()) {
                                    if (fld.kind === "relation" && fld.name.trim()) {
                                      const k = fld.name.trim();
                                      if (!seen.has(k.toLowerCase())) {
                                        seen.add(k.toLowerCase());
                                        out.push(k);
                                      }
                                    }
                                  }
                                  for (const m of props.existingModels) {
                                    const re = /@relation\([^)]*\)\s*(?:\n\s*)?([A-Za-z0-9_]+)/g;
                                    let mm: RegExpExecArray | null;
                                    while ((mm = re.exec(m.schema_dcf))) {
                                      const k = mm[1].trim();
                                      if (k && !seen.has(k.toLowerCase())) {
                                        seen.add(k.toLowerCase());
                                        out.push(k);
                                      }
                                    }
                                  }
                                  return out;
                                };
                                const targetPropOptions = () => {
                                  const out: string[] = [];
                                  const seen = new Set<string>();
                                  const addKey = (k: string) => {
                                    const clean = k.trim();
                                    if (!clean || isInternalPropKey(clean)) return;
                                    const low = clean.toLowerCase();
                                    if (!seen.has(low)) {
                                      seen.add(low);
                                      out.push(clean);
                                    }
                                  };
                                  const relField = fields().find(
                                    (x) =>
                                      x.kind === "relation" &&
                                      x.name.trim().toLowerCase() === f().rollupRelation.trim().toLowerCase(),
                                  );
                                  const targetModelName = relField?.relationTarget?.trim();
                                  if (targetModelName && targetModelName !== "any") {
                                    const targetModel = props.existingModels.find(
                                      (m) => m.name.toLowerCase() === targetModelName.toLowerCase(),
                                    );
                                    if (targetModel) {
                                      for (const line of targetModel.schema_dcf.split(/\r?\n/)) {
                                        const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\??\s*:/);
                                        if (m) addKey(m[1]);
                                      }
                                    }
                                  }
                                  const pool = (props.allNodes ?? []).filter(
                                    (n) => !n.props?._trashed && !n.props?._template,
                                  );
                                  for (const n of pool.slice(0, 120)) {
                                    for (const k of Object.keys(n.props)) addKey(k);
                                    if (out.length >= 24) break;
                                  }
                                  for (const fallback of ["status", "hours", "due", "done", "priority", "amount"]) {
                                    addKey(fallback);
                                  }
                                  return out;
                                };
                                const rollupPreviewRows = () => {
                                  const relKey = f().rollupRelation.trim();
                                  if (!relKey) return [];
                                  const pool = (props.allNodes ?? []).filter(
                                    (n) => !n.props?._trashed && !n.props?._template,
                                  );
                                  if (pool.length === 0) return [];
                                  const modelName = (name() || props.initial?.name || "").trim().toLowerCase();
                                  let samples = modelName
                                    ? pool.filter((n) => n.models.some((m) => m.toLowerCase() === modelName)).slice(0, 3)
                                    : [];
                                  if (samples.length === 0) {
                                    samples = pool
                                      .filter((n) => n.props[relKey] !== undefined && String(n.props[relKey]).trim() !== "")
                                      .slice(0, 3);
                                  }
                                  return samples.map((n) => ({
                                    title: n.title || "Untitled",
                                    output: previewRollupValue(
                                      n,
                                      relKey,
                                      String(f().rollupAgg),
                                      f().rollupProp,
                                      pool,
                                    ),
                                  }));
                                };
                                return (
                                  <div class="default-val-box">
                                    <div class="opt-editor-head">
                                      <span>Rollup aggregation</span>
                                      <span class="muted" style="font-size: 10.5px">
                                        aggregates linked items
                                      </span>
                                    </div>
                                    <div class="field-details-grid">
                                      <div class="field">
                                        <label>
                                          <span>Relation Field</span>
                                        </label>
                                        <input
                                          class="input compact"
                                          list={relDatalistId}
                                          value={f().rollupRelation}
                                          placeholder="e.g. project"
                                          onInput={(e) =>
                                            updateField(fid, { rollupRelation: e.currentTarget.value })
                                          }
                                        />
                                        <datalist id={relDatalistId}>
                                          <For each={relationOptions()}>
                                            {(opt) => <option value={opt} />}
                                          </For>
                                        </datalist>
                                        <Show when={relationOptions().length > 0}>
                                          <div class="expr-chips" style="margin-top: 4px">
                                            <For each={relationOptions().slice(0, 6)}>
                                              {(opt) => (
                                                <button
                                                  type="button"
                                                  class={
                                                    f().rollupRelation.trim().toLowerCase() === opt.toLowerCase()
                                                      ? "expr-chip active"
                                                      : "expr-chip"
                                                  }
                                                  onClick={() => updateField(fid, { rollupRelation: opt })}
                                                >
                                                  ⇄ {opt}
                                                </button>
                                              )}
                                            </For>
                                          </div>
                                        </Show>
                                      </div>
                                      <div class="field">
                                        <label>
                                          <span>Aggregation</span>
                                        </label>
                                        <select
                                          class="input compact"
                                          value={String(f().rollupAgg)}
                                          onChange={(e) =>
                                            updateField(fid, {
                                              rollupAgg: e.currentTarget.value as unknown as RollupAgg,
                                            })
                                          }
                                        >
                                          <For each={ALL_ROLLUP_AGG_OPTIONS}>
                                            {(opt) => <option value={opt.value}>{opt.label}</option>}
                                          </For>
                                        </select>
                                      </div>
                                      <Show when={String(f().rollupAgg) !== "count"}>
                                        <div class="field">
                                          <label>
                                            <span>Target Property</span>
                                          </label>
                                          <input
                                            class="input compact"
                                            list={propDatalistId}
                                            value={f().rollupProp}
                                            placeholder={
                                              String(f().rollupAgg) === "percent_done"
                                                ? "status"
                                                : String(f().rollupAgg) === "earliest_date" ||
                                                    String(f().rollupAgg) === "latest_date"
                                                  ? "e.g. due"
                                                  : "e.g. hours"
                                            }
                                            onInput={(e) =>
                                              updateField(fid, { rollupProp: e.currentTarget.value })
                                            }
                                          />
                                          <datalist id={propDatalistId}>
                                            <For each={targetPropOptions()}>
                                              {(opt) => <option value={opt} />}
                                            </For>
                                          </datalist>
                                          <Show when={targetPropOptions().length > 0}>
                                            <div class="expr-chips" style="margin-top: 4px">
                                              <For each={targetPropOptions().slice(0, 6)}>
                                                {(opt) => (
                                                  <button
                                                    type="button"
                                                    class={
                                                      f().rollupProp.trim().toLowerCase() === opt.toLowerCase()
                                                        ? "expr-chip active"
                                                        : "expr-chip"
                                                    }
                                                    onClick={() => updateField(fid, { rollupProp: opt })}
                                                  >
                                                    {opt}
                                                  </button>
                                                )}
                                              </For>
                                            </div>
                                          </Show>
                                        </div>
                                      </Show>
                                    </div>
                                    <Show when={rollupPreviewRows().length > 0}>
                                      <div class="formula-preview-box">
                                        <div class="formula-preview-head">Live rollup preview</div>
                                        <For each={rollupPreviewRows()}>
                                          {(r) => (
                                            <div class="formula-preview-row">
                                              <span class="formula-preview-title">{r.title}</span>
                                              <span class="muted">→</span>
                                              <code class="formula-preview-val">{r.output}</code>
                                            </div>
                                          )}
                                        </For>
                                      </div>
                                    </Show>
                                  </div>
                                );
                              })()}
                            </Show>

                            <Show when={f().kind !== "formula" && f().kind !== "rollup"}>
                              <DefaultValueEditor
                                type={f().kind as PropertyDefaultType}
                                value={f().defaultVal}
                                options={f().options}
                                relationTarget={f().relationTarget}
                                allNodes={props.allNodes ?? []}
                                onChange={(next) => updateField(fid, { defaultVal: next })}
                              />
                            </Show>

                            <div class="model-field-meta-row">
                              <input
                                class="input compact"
                                style="flex: 1; min-width: 0"
                                value={f().doc}
                                placeholder="Description / tooltip (optional)…"
                                onInput={(e) => updateField(fid, { doc: e.currentTarget.value })}
                              />
                              <Show when={f().kind !== "formula" && f().kind !== "rollup"}>
                                <label class="popover-check-row model-req-check">
                                  <input
                                    type="checkbox"
                                    checked={f().required}
                                    onChange={(e) =>
                                      updateField(fid, { required: e.currentTarget.checked })
                                    }
                                  />
                                  <span>Required</span>
                                </label>
                              </Show>
                            </div>
                          </div>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>

            {/* Rapid-Fire Inline "+ Add Property" Row */}
            <div class="model-quick-add-row">
              <span class="prop-type-glyph field-type-glyph" title="New property type">
                {fieldTypeMeta(quickKind()).icon}
              </span>
              <input
                ref={(el) => {
                  quickAddInputEl = el;
                  if (props.initial || props.autoAddField) focusInput(el);
                }}
                class="field-name-input"
                value={quickName()}
                placeholder="+ Add property (type name & press Enter — auto-detects date, hours, status…)"
                onInput={(e) => {
                  const val = e.currentTarget.value;
                  setQuickName(val);
                  if (!quickKindPinned()) {
                    setQuickKind(inferFieldKindFromName(val));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    commitQuickAddField();
                  }
                }}
              />
              <select
                class="model-row-type-select"
                value={quickKind()}
                onChange={(e) => {
                  setQuickKind(e.currentTarget.value as BuilderFieldKind);
                  setQuickKindPinned(true);
                }}
              >
                <optgroup label="Core">
                  <For each={PRIMARY_BUILDER_TYPES}>
                    {(pt) => <option value={pt.kind}>{pt.label}</option>}
                  </For>
                </optgroup>
                <optgroup label="More DCF">
                  <For each={EXTRA_DCF_TYPES}>
                    {(pt) => <option value={pt.kind}>{pt.label}</option>}
                  </For>
                </optgroup>
              </select>
              <button
                type="button"
                class="btn compact"
                disabled={!quickName().trim()}
                onClick={commitQuickAddField}
              >
                + Add
              </button>
            </div>
          </div>
        </Show>

        {/* DCF CODE EDITOR */}
        <Show when={mode() === "code"}>
          <div class="field">
            <label>
              <span>DCF 0.6 Schema</span>
              <span class="mono-hint">extend base · field?: type = default · a | b</span>
            </label>
            <textarea
              class="input"
              ref={(el) => focusInput(el)}
              style="min-height: 240px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; line-height: 1.6"
              value={codeDcf()}
              onInput={(e) => {
                setCodeDcf(e.currentTarget.value);
                setDcfDirty(true);
              }}
            />
          </div>
        </Show>

        {/* Footer */}
        <div class="modal-footer" style="justify-content: space-between">
          <div class="row" style="gap: 6px">
            <Show when={props.initial && props.onDelete}>
              <Show
                when={confirmDelete()}
                fallback={
                  <button
                    type="button"
                    class="btn danger-outline-btn"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </button>
                }
              >
                <button
                  type="button"
                  class="btn danger"
                  onClick={async () => {
                    if (props.initial) await props.onDelete?.(props.initial);
                  }}
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  class="btn"
                  onClick={() => setConfirmDelete(false)}
                >
                  Keep
                </button>
              </Show>
            </Show>
            <span class="muted" style="font-size: 11px">
              {fields().length} {fields().length === 1 ? "property" : "properties"} · ⌘↵ save
            </span>
          </div>
          <div class="row" style="gap: 8px">
            <button type="button" class="btn" disabled={saving()} onClick={() => void requestClose()}>
              Cancel
            </button>
            <button
              type="submit"
              class="btn primary"
              disabled={!name().trim() || saving()}
              title="Save Model (⌘↵)"
            >
              {saving() ? "Saving…" : props.initial ? "Save Model" : "Create Model"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/* --- Node Inspector Modal (Edit Item / Doc Properties + Markdown) --- */

