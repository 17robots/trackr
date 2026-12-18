import { type FormField } from "../api";
import { makeOptionDrafts } from "../optionDrafts";
import {
  buildDcfSchema,
  formFieldToBuilder,
  inferFieldKindFromName,
  type BuilderField,
} from "../modals/modelEditor/builderSchema";
import { MODEL_PRESETS } from "../modals/modelEditor/modelPresets";

/** Suggest a clean singular Model name from a Collection's title. */
export function suggestModelName(collectionTitle?: string): string {
  const raw = (collectionTitle ?? "").trim();
  if (!raw || /^collection$/i.test(raw) || /^(table|board|calendar|list|cards)$/i.test(raw)) {
    return "Item";
  }
  if (/ies$/i.test(raw) && raw.length > 4) {
    return raw.slice(0, -3) + "y";
  }
  if (/(ches|shes|xes|zes|ses)$/i.test(raw) && raw.length > 4) {
    return raw.slice(0, -2);
  }
  if (/s$/i.test(raw) && !/ss$/i.test(raw) && raw.length > 3) {
    return raw.slice(0, -1);
  }
  return raw;
}

/** Build a clean DCF schema from a Collection's local FormFields and any untyped extra column names. */
export function buildModelSchemaFromFields(
  fields: readonly FormField[],
  extraCols: readonly string[] = [],
): string {
  const seen = new Set<string>();
  const builderFields: BuilderField[] = [];
  let nextId = 1;

  for (const f of fields) {
    const clean = f.name.trim();
    if (!clean || clean === "page" || clean === "collection" || clean.startsWith("_")) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    builderFields.push(formFieldToBuilder(f, nextId++));
  }

  for (const col of extraCols) {
    const clean = col.trim();
    if (!clean || clean === "page" || clean === "collection" || clean.startsWith("_")) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    builderFields.push({
      id: nextId++,
      name: clean,
      kind: inferFieldKindFromName(clean),
      options: [],
      relationTarget: "any",
      formulaExpr: "",
      rollupRelation: "project",
      rollupAgg: "percent_done",
      rollupProp: "status",
      defaultVal: "",
      required: false,
      doc: "",
    });
  }

  if (builderFields.length === 0) {
    builderFields.push({
      id: 1,
      name: "status",
      kind: "select",
      options: makeOptionDrafts(["todo", "in_progress", "done"], {
        todo: "gray",
        in_progress: "blue",
        done: "green",
      }),
      relationTarget: "any",
      formulaExpr: "",
      rollupRelation: "project",
      rollupAgg: "percent_done",
      rollupProp: "status",
      defaultVal: "todo",
      required: false,
      doc: "",
    });
  }

  return buildDcfSchema("", builderFields);
}

/** Compile one of Trackr's built-in MODEL_PRESETS into a ready-to-save DCF schema. */
export function buildPresetModelSchema(
  presetId: string,
): { name: string; schemaDcf: string } | null {
  const preset = MODEL_PRESETS.find((p) => p.id === presetId);
  if (!preset) return null;
  const builderFields: BuilderField[] = preset.fields.map((seed, idx) => ({
    id: idx + 1,
    name: seed.name,
    kind: seed.kind,
    options: makeOptionDrafts(
      seed.choices
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      seed.choiceColors,
    ),
    relationTarget: seed.relationTarget,
    formulaExpr: seed.formulaExpr,
    rollupRelation: seed.rollupRelation,
    rollupAgg: seed.rollupAgg,
    rollupProp: seed.rollupProp,
    defaultVal: seed.defaultVal,
    required: seed.required,
    doc: seed.doc,
  }));
  return {
    name: preset.label,
    schemaDcf: buildDcfSchema("", builderFields),
  };
}

/** Curated starter presets offered inline when a vault has no Models yet. */
export const QUICK_MODEL_PRESETS = MODEL_PRESETS.filter((p) =>
  ["task", "project", "contact", "work_entry"].includes(p.id),
);
