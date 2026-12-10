import {
  choiceColorsOf,
  cleanFieldDoc,
  defaultAnnotationOf,
  formulaExprOf,
  isMultiSelectField,
  multiSelectChoicesOf,
  parseMultiValue,
  quoteDcfString,
  relationTargetOf,
  rollupSpecOf,
  type FormField,
  type NotionColor,
  type RollupAgg,
} from "../../api";
import { makeOptionDrafts, optionDraftsToResult, type OptionDraft } from "../../PropertyEditorParts";

export type BuilderFieldKind =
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

export interface BuilderField {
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

export type PresetFieldSeed = Omit<BuilderField, "id" | "options"> & {
  choices: string;
  choiceColors: Record<string, NotionColor>;
};

export function formFieldToBuilder(f: FormField, id: number): BuilderField {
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

export function buildDcfSchema(extendModel: string, fields: BuilderField[]): string {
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

export const PRIMARY_BUILDER_TYPES: {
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
  { kind: "relation", label: "Relation", icon: "⇄", hint: "linked page" },
  { kind: "formula", label: "Formula", icon: "ƒ", hint: "computed expression" },
  { kind: "rollup", label: "Rollup", icon: "Σ", hint: "relation aggregate" },
];

export const EXTRA_DCF_TYPES: {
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

export function fieldTypeMeta(kind: BuilderFieldKind) {
  return BUILDER_FIELD_TYPES.find((t) => t.kind === kind) ?? BUILDER_FIELD_TYPES[0];
}

export function inferFieldKindFromName(rawName: string): BuilderFieldKind {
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

export function kindNeedsDetails(kind: BuilderFieldKind): boolean {
  return (
    kind === "select" ||
    kind === "multiselect" ||
    kind === "relation" ||
    kind === "formula" ||
    kind === "rollup"
  );
}
