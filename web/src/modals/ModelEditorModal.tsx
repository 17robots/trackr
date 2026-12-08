import { createSignal, For, Show } from "solid-js";
import {
  choiceColorsOf,
  cleanFieldDoc,
  defaultAnnotationOf,
  formulaExprOf,
  isMultiSelectField,
  multiSelectChoicesOf,
  parseMultiValue,
  relationTargetOf,
  rollupSpecOf,
  type FormField,
  type Model,
  type ModelForm,
  type NotionColor,
  type RollupAgg,
  type TrackrNode,
} from "../api";
import { focusInput } from "./dcfFields";
import {
  DefaultValueEditor,
  makeOptionDrafts,
  optionDraftsToResult,
  SelectOptionsEditor,
  type OptionDraft,
  type PropertyDefaultType,
} from "../PropertyEditorParts";

type BuilderFieldKind =
  | "text"
  | "select"
  | "multiselect"
  | "relation"
  | "formula"
  | "rollup"
  | "date"
  | "datetime"
  | "number"
  | "integer"
  | "checkbox"
  | "url"
  | "email"
  | "duration"
  | "tags";

interface BuilderField {
  id: number;
  name: string;
  kind: BuilderFieldKind;
  options: OptionDraft[];
  relationTarget: string;
  formulaExpr: string;
  rollupRelation: string;
  rollupAgg: RollupAgg;
  rollupProp: string;
  defaultVal: string;
  required: boolean;
  doc: string;
}

type PresetFieldSeed = Omit<BuilderField, "id" | "options"> & {
  choices: string;
  choiceColors: Record<string, NotionColor>;
};

function formFieldToBuilder(f: FormField, id: number): BuilderField {
  let kind: BuilderFieldKind = "text";
  const rel = relationTargetOf(f);
  const multi = isMultiSelectField(f);
  const fExpr = formulaExprOf(f);
  const rSpec = rollupSpecOf(f);
  if (fExpr !== null) kind = "formula";
  else if (rSpec !== null) kind = "rollup";
  else if (rel) kind = "relation";
  else if (multi) kind = "multiselect";
  else if (f.widget === "select") kind = "select";
  else if (f.widget === "date") kind = "date";
  else if (f.widget === "datetime") kind = "datetime";
  else if (f.widget === "url") kind = "url";
  else if (f.widget === "email") kind = "email";
  else if (f.widget === "checkbox") kind = "checkbox";
  else if (f.widget === "duration") kind = "duration";
  else if (f.widget === "tags") kind = "tags";
  else if (f.widget === "number") {
    kind = f.dcf_type === "f32" || f.dcf_type === "f64" ? "number" : "integer";
  }
  const choiceList = multi ? multiSelectChoicesOf(f) : f.choices;
  let defaultVal = f.default || "";
  if (multi) {
    defaultVal = parseMultiValue(f.default).join(", ");
  } else if (kind === "date") {
    defaultVal = (f.default || defaultAnnotationOf(f)).trim();
  } else if (kind === "checkbox") {
    defaultVal = f.default === "true" ? "true" : "";
  } else if (kind === "tags") {
    defaultVal = parseMultiValue(f.default).join(", ");
  }
  return {
    id,
    name: f.name,
    kind,
    options: makeOptionDrafts(choiceList, choiceColorsOf(f)),
    relationTarget: rel ?? "any",
    formulaExpr: fExpr ?? "",
    rollupRelation: rSpec?.relation ?? "project",
    rollupAgg: rSpec?.agg ?? "percent_done",
    rollupProp: rSpec?.prop ?? "status",
    defaultVal,
    required: f.required,
    doc: cleanFieldDoc(f),
  };
}

function quoteDcfString(v: string): string {
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function formatDcfDefault(
  kind: BuilderFieldKind,
  val: string,
  validChoices?: string[],
): string {
  const v = val.trim();
  if (!v || kind === "formula" || kind === "rollup") {
    return "";
  }
  if (kind === "checkbox") return v === "true" ? "true" : "";
  if (kind === "number" || kind === "integer") {
    return /^-?\d+(\.\d+)?$/.test(v) ? v : "";
  }
  if (kind === "duration") return v;
  if (kind === "relation") {
    return /^\d+$/.test(v) ? v : "";
  }
  if (kind === "date") {
    if (v.toLowerCase() === "today") return "";
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? quoteDcfString(v) : "";
  }
  if (kind === "datetime" || kind === "url" || kind === "email") {
    return quoteDcfString(v);
  }
  if (kind === "multiselect" || kind === "tags") {
    const items = parseMultiValue(v).filter(
      (x) => !validChoices || validChoices.length === 0 || validChoices.includes(x),
    );
    if (items.length === 0) return "";
    return `[${items.map(quoteDcfString).join(", ")}]`;
  }
  if (kind === "select") {
    if (validChoices && validChoices.length > 0 && !validChoices.includes(v)) {
      return "";
    }
    return /^[A-Za-z0-9_.-]+$/.test(v) ? v : quoteDcfString(v);
  }
  return /^[A-Za-z0-9_.-]+$/.test(v) ? v : quoteDcfString(v);
}

function buildDcfSchema(extendModel: string, fields: BuilderField[]): string {
  const lines: string[] = [];
  if (extendModel.trim()) {
    lines.push(`extend ${extendModel.trim()}`);
  }
  for (const f of fields) {
    const cleanName = f.name.trim().replace(/[^A-Za-z0-9_]/g, "_");
    if (!cleanName) continue;

    const optRes =
      f.kind === "select" || f.kind === "multiselect"
        ? optionDraftsToResult(f.options)
        : null;
    const opts = optRes?.choices ?? [];

    const annotations: string[] = [];
    if (f.kind === "formula") {
      annotations.push(`@formula(${f.formulaExpr.trim() || "title"})`);
    }
    if (f.kind === "rollup") {
      const parts = [
        `relation=${f.rollupRelation.trim() || "project"}`,
        `agg=${f.rollupAgg || "count"}`,
      ];
      if (f.rollupAgg !== "count" && f.rollupProp.trim()) {
        parts.push(`prop=${f.rollupProp.trim()}`);
      }
      annotations.push(`@rollup(${parts.join(",")})`);
    }
    if (f.kind === "relation") {
      annotations.push(`@relation(${f.relationTarget.trim() || "any"})`);
    }
    if (f.kind === "multiselect") {
      annotations.push(`@multiselect(${opts.join(",")})`);
    }
    if ((f.kind === "select" || f.kind === "multiselect") && optRes) {
      const colorPairs = opts
        .filter((o) => optRes.choiceColors[o])
        .map((o) => `${o}:${optRes.choiceColors[o]}`);
      if (colorPairs.length > 0) {
        annotations.push(`@colors(${colorPairs.join(",")})`);
      }
    }
    if (f.kind === "date" && f.defaultVal.trim().toLowerCase() === "today") {
      annotations.push("@default(today)");
    }
    if (f.doc.trim()) {
      annotations.push(f.doc.trim());
    }
    if (annotations.length > 0) {
      lines.push(`/// ${annotations.join(" ")}`);
    }

    let baseType = "string";
    let formatSuffix = "";
    switch (f.kind) {
      case "select": {
        const formatted = opts.map((o) =>
          /^[A-Za-z0-9_.-]+$/.test(o) ? o : quoteDcfString(o),
        );
        baseType = formatted.length > 0 ? formatted.join(" | ") : "string";
        break;
      }
      case "multiselect":
        baseType = "[string]";
        break;
      case "relation":
        baseType = "i64";
        break;
      case "formula":
      case "rollup":
        baseType = "string";
        break;
      case "date":
        baseType = "string";
        formatSuffix = " format date";
        break;
      case "datetime":
        baseType = "string";
        formatSuffix = " format rfc3339";
        break;
      case "url":
        baseType = "string";
        formatSuffix = " format url";
        break;
      case "email":
        baseType = "string";
        formatSuffix = " format email";
        break;
      case "number":
        baseType = "f64";
        break;
      case "integer":
        baseType = "i64";
        break;
      case "checkbox":
        baseType = "bool";
        break;
      case "duration":
        baseType = "duration";
        break;
      case "tags":
        baseType = "[string]";
        break;
      default:
        baseType = "string";
    }
    const isComp = f.kind === "formula" || f.kind === "rollup";
    const def = formatDcfDefault(f.kind, f.defaultVal, opts);
    const optMark = isComp || (!f.required && !def) ? "?" : "";
    const defPart = def ? ` = ${def}` : "";
    lines.push(`${cleanName}${optMark}: ${baseType}${defPart}${formatSuffix}`);
  }
  return lines.join("\n");
}

const PRIMARY_BUILDER_TYPES: {
  kind: BuilderFieldKind;
  label: string;
  icon: string;
  hint: string;
}[] = [
  { kind: "text", label: "Text", icon: "Aa", hint: "string" },
  { kind: "number", label: "Number", icon: "#", hint: "f64" },
  { kind: "select", label: "Select", icon: "◉", hint: "enum choices" },
  { kind: "multiselect", label: "Multi-Select", icon: "▤", hint: "multiple choices" },
  { kind: "checkbox", label: "Checkbox", icon: "✓", hint: "bool" },
  { kind: "date", label: "Date", icon: "◷", hint: "YYYY-MM-DD" },
  { kind: "url", label: "URL", icon: "↗", hint: "url" },
  { kind: "email", label: "Email", icon: "@", hint: "email" },
  { kind: "relation", label: "Relation", icon: "⇄", hint: "linked node" },
  { kind: "formula", label: "Formula", icon: "ƒ", hint: "computed expression" },
  { kind: "rollup", label: "Rollup", icon: "Σ", hint: "relation aggregate" },
];

const EXTRA_DCF_TYPES: {
  kind: BuilderFieldKind;
  label: string;
  icon: string;
  hint: string;
}[] = [
  { kind: "integer", label: "Integer", icon: "#", hint: "i64" },
  { kind: "datetime", label: "Date & Time", icon: "◴", hint: "rfc3339" },
  { kind: "duration", label: "Duration", icon: "◷", hint: "e.g. 30m" },
  { kind: "tags", label: "Tags", icon: "♯", hint: "[string]" },
];

const BUILDER_FIELD_TYPES = [...PRIMARY_BUILDER_TYPES, ...EXTRA_DCF_TYPES];

function fieldTypeMeta(kind: BuilderFieldKind) {
  return BUILDER_FIELD_TYPES.find((t) => t.kind === kind) ?? BUILDER_FIELD_TYPES[0];
}

function parseChoicesList(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const MODEL_PRESETS: {
  id: string;
  label: string;
  icon: string;
  defaultName: string;
  fields: PresetFieldSeed[];
}[] = [
  {
    id: "task",
    label: "Task",
    icon: "✓",
    defaultName: "task",
    fields: [
      {
        name: "status",
        kind: "select",
        choices: "todo, in_progress, done",
        choiceColors: { todo: "gray", in_progress: "blue", done: "green" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "todo",
        required: false,
        doc: "",
      },
      {
        name: "priority",
        kind: "select",
        choices: "low, medium, high",
        choiceColors: { low: "green", medium: "yellow", high: "red" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "medium",
        required: false,
        doc: "",
      },
      {
        name: "due",
        kind: "date",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
      {
        name: "days_left",
        kind: "formula",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "days_until(due)",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "Days until due date",
      },
    ],
  },
  {
    id: "project",
    label: "Project",
    icon: "▣",
    defaultName: "project",
    fields: [
      {
        name: "status",
        kind: "select",
        choices: "planned, active, paused, shipped",
        choiceColors: { planned: "gray", active: "blue", paused: "yellow", shipped: "green" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "active",
        required: false,
        doc: "",
      },
      {
        name: "target_date",
        kind: "date",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
      {
        name: "progress",
        kind: "rollup",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "Percent of linked tasks completed",
      },
    ],
  },
  {
    id: "habit",
    label: "Habit",
    icon: "✦",
    defaultName: "habit",
    fields: [
      {
        name: "done_today",
        kind: "checkbox",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "false",
        required: false,
        doc: "",
      },
      {
        name: "frequency",
        kind: "select",
        choices: "daily, weekdays, weekly",
        choiceColors: { daily: "green", weekdays: "blue", weekly: "purple" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "daily",
        required: false,
        doc: "",
      },
      {
        name: "streak",
        kind: "integer",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "0",
        required: false,
        doc: "",
      },
    ],
  },
  {
    id: "contact",
    label: "Contact",
    icon: "@",
    defaultName: "contact",
    fields: [
      {
        name: "company",
        kind: "text",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
      {
        name: "email",
        kind: "email",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
      {
        name: "stage",
        kind: "select",
        choices: "lead, active, customer, archived",
        choiceColors: { lead: "yellow", active: "blue", customer: "green", archived: "gray" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "lead",
        required: false,
        doc: "",
      },
    ],
  },
  {
    id: "expense",
    label: "Expense",
    icon: "#",
    defaultName: "expense",
    fields: [
      {
        name: "amount",
        kind: "number",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
      {
        name: "category",
        kind: "select",
        choices: "food, software, travel, home, other",
        choiceColors: { food: "orange", software: "blue", travel: "purple", home: "pink", other: "gray" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "other",
        required: false,
        doc: "",
      },
      {
        name: "date",
        kind: "date",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
    ],
  },
  {
    id: "bug",
    label: "Bug",
    icon: "!",
    defaultName: "bug",
    fields: [
      {
        name: "severity",
        kind: "select",
        choices: "low, medium, high, critical",
        choiceColors: { low: "gray", medium: "yellow", high: "orange", critical: "red" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "medium",
        required: false,
        doc: "",
      },
      {
        name: "status",
        kind: "select",
        choices: "open, investigating, fixed",
        choiceColors: { open: "red", investigating: "blue", fixed: "green" },
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "open",
        required: false,
        doc: "",
      },
      {
        name: "link",
        kind: "url",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
    ],
  },
  {
    id: "work_entry",
    label: "Work Log",
    icon: "◷",
    defaultName: "work_entry",
    fields: [
      {
        name: "customer",
        kind: "text",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
      {
        name: "date",
        kind: "date",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "today",
        required: false,
        doc: "",
      },
      {
        name: "hours",
        kind: "number",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "",
        required: false,
        doc: "",
      },
      {
        name: "rate",
        kind: "number",
        choices: "",
        choiceColors: {},
        relationTarget: "any",
        formulaExpr: "",
        rollupRelation: "project",
        rollupAgg: "percent_done",
        rollupProp: "status",
        defaultVal: "150",
        required: false,
        doc: "",
      },
    ],
  },
  {
    id: "blank",
    label: "Blank",
    icon: "+",
    defaultName: "",
    fields: [],
  },
];

function inferFieldKindFromName(rawName: string): BuilderFieldKind {
  const n = rawName.trim().toLowerCase();
  if (!n) return "text";
  if (/^(due|date|start_date|end_date|deadline|birthday|created|scheduled)/.test(n) || /_date$/.test(n)) {
    return "date";
  }
  if (/^(hours|rate|price|amount|cost|total|qty|quantity|count|budget|score|points|age|weight|duration)/.test(n)) {
    return "number";
  }
  if (/^(status|priority|stage|category|type|severity|kind|state)/.test(n)) {
    return "select";
  }
  if (/^(tags|labels|categories)/.test(n)) {
    return "multiselect";
  }
  if (/^(done|paid|active|completed|archived|verified|published|is_|has_)/.test(n)) {
    return "checkbox";
  }
  if (/^(email|mail)/.test(n)) return "email";
  if (/^(url|link|website|href)/.test(n)) return "url";
  return "text";
}

function kindNeedsDetails(kind: BuilderFieldKind): boolean {
  return (
    kind === "select" ||
    kind === "multiselect" ||
    kind === "relation" ||
    kind === "formula" ||
    kind === "rollup"
  );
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
  onClose: () => void;
  onSave: (name: string, schemaDcf: string, scopeNodeId: number | null) => Promise<void>;
  onDelete?: (m: Model) => Promise<void>;
}) {
  let nextFieldId = 100;
  let quickAddInputEl: HTMLInputElement | undefined;
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [mode, setMode] = createSignal<"visual" | "code">("visual");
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
        options: makeOptionDrafts(parseChoicesList(choices), choiceColors),
        defaultVal: f.kind === "checkbox" && f.defaultVal !== "true" ? "" : f.defaultVal,
      };
      nextOrder.push(id);
    }
    setFieldMap(nextMap);
    setFieldOrder(nextOrder);
    setExpandedFieldId(null);
    queueMicrotask(() => quickAddInputEl?.focus());
  }

  const [codeDcf, setCodeDcf] = createSignal(
    props.initial?.schema_dcf ?? buildDcfSchema("", initialFields),
  );

  function switchMode(next: "visual" | "code") {
    if (next === "code" && mode() === "visual") {
      setCodeDcf(buildDcfSchema(extendBase(), fields()));
    }
    setMode(next);
  }

  function updateField(id: number, patch: Partial<BuilderField>) {
    if (!fieldMap()[id]) return;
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
    const list = [...fieldOrder()];
    const idx = list.indexOf(id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const [item] = list.splice(idx, 1);
    list.splice(target, 0, item);
    setFieldOrder(list);
  }

  function removeField(id: number) {
    setFieldOrder((prev) => prev.filter((fid) => fid !== id));
    const nextMap = { ...fieldMap() };
    delete nextMap[id];
    setFieldMap(nextMap);
    if (expandedFieldId() === id) setExpandedFieldId(null);
  }

  const generatedDcf = () => buildDcfSchema(extendBase(), fields());

  async function doSave() {
    if (quickName().trim()) commitQuickAddField();
    if (!name().trim()) return;
    const finalDcf = mode() === "visual" ? generatedDcf() : codeDcf();
    await props.onSave(name().trim(), finalDcf, scopeNodeId());
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    await doSave();
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form
        class="modal model-editor-modal streamlined"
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
                title="Scope: isolated to a single Hub/Node subtree or shared workspace-wide"
                disabled={Boolean(props.initial)}
                value={scopeNodeId() !== null ? String(scopeNodeId()) : ""}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setScopeNodeId(v ? Number(v) : null);
                }}
              >
                <option value="">Global workspace</option>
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
                onClick={() => switchMode("visual")}
              >
                Visual
              </button>
              <button
                type="button"
                class={mode() === "code" ? "active" : ""}
                onClick={() => switchMode("code")}
              >
                DCF
              </button>
            </div>
            <button type="button" class="icon-btn" onClick={props.onClose}>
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
                                    target model or node type
                                  </span>
                                </div>
                                <select
                                  class="input compact"
                                  value={f().relationTarget}
                                  onChange={(e) =>
                                    updateField(fid, { relationTarget: e.currentTarget.value })
                                  }
                                >
                                  <option value="any">Any page / item</option>
                                  <option value="doc">Documents only</option>
                                  <option value="container">Containers only</option>
                                  <For each={props.existingModels}>
                                    {(m) => <option value={m.name}>❖ {m.name}</option>}
                                  </For>
                                </select>
                              </div>
                            </Show>

                            <Show when={f().kind === "formula"}>
                              <div class="default-val-box">
                                <div class="opt-editor-head">
                                  <span>Formula expression</span>
                                  <span class="mono-hint">
                                    days_until(due) · if(c,a,b) · round(n,d)
                                  </span>
                                </div>
                                <input
                                  class="input compact"
                                  style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace"
                                  value={f().formulaExpr}
                                  placeholder='e.g. round(hours * rate, 2) or days_until(due)'
                                  onInput={(e) =>
                                    updateField(fid, { formulaExpr: e.currentTarget.value })
                                  }
                                />
                                <div class="row" style="gap: 5px; flex-wrap: wrap">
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
                                </div>
                              </div>
                            </Show>

                            <Show when={f().kind === "rollup"}>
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
                                      value={f().rollupRelation}
                                      placeholder="e.g. project"
                                      onInput={(e) =>
                                        updateField(fid, { rollupRelation: e.currentTarget.value })
                                      }
                                    />
                                  </div>
                                  <div class="field">
                                    <label>
                                      <span>Aggregation</span>
                                    </label>
                                    <select
                                      class="input compact"
                                      value={f().rollupAgg}
                                      onChange={(e) =>
                                        updateField(fid, {
                                          rollupAgg: e.currentTarget.value as RollupAgg,
                                        })
                                      }
                                    >
                                      <option value="percent_done">% Done (progress bar)</option>
                                      <option value="count">Count linked items</option>
                                      <option value="sum">Sum property</option>
                                      <option value="avg">Average property</option>
                                      <option value="min">Minimum property</option>
                                      <option value="max">Maximum property</option>
                                    </select>
                                  </div>
                                  <Show when={f().rollupAgg !== "count"}>
                                    <div class="field">
                                      <label>
                                        <span>Target Property</span>
                                      </label>
                                      <input
                                        class="input compact"
                                        value={f().rollupProp}
                                        placeholder={
                                          f().rollupAgg === "percent_done" ? "status" : "e.g. hours"
                                        }
                                        onInput={(e) =>
                                          updateField(fid, { rollupProp: e.currentTarget.value })
                                        }
                                      />
                                    </div>
                                  </Show>
                                </div>
                              </div>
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
              onInput={(e) => setCodeDcf(e.currentTarget.value)}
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
            <button type="button" class="btn" onClick={props.onClose}>
              Cancel
            </button>
            <button
              type="submit"
              class="btn primary"
              disabled={!name().trim()}
              title="Save Model (⌘↵)"
            >
              {props.initial ? "Save Model" : "Create Model"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/* --- Node Inspector Modal (Edit Item / Doc Properties + Markdown) --- */

