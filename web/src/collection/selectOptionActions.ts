import {
  choiceColorsOf,
  isMultiSelectField,
  multiSelectChoicesOf,
  parseMultiValue,
  type NotionColor,
} from "../api";
import type { CollectionState } from "./collectionState";

// Reading and editing the choices of select and multi-select columns.
export function createSelectOptionActions(deps: CollectionState) {
  const {
    props,
    isSharedModelField,
    fieldByCol,
  } = deps;

  function existingChoicesListForCol(col: string): string[] {
    const vals = new Set<string>();
    for (const n of props.nodes) {
      const raw = n.props[col];
      if (raw === undefined || raw === null) continue;
      for (const part of String(raw).split(",")) {
        const clean = part.trim();
        if (clean) vals.add(clean);
      }
    }
    return Array.from(vals).slice(0, 16);
  }

  function currentOptionsForCol(col: string): {
    type: "select" | "multiselect";
    choices: string[];
    colors: Record<string, NotionColor>;
  } {
    const fld = fieldByCol(col);
    const isMulti = Boolean(fld && isMultiSelectField(fld));
    const defined = isMulti && fld ? multiSelectChoicesOf(fld) : (fld?.choices ?? []);
    const colors = fld ? choiceColorsOf(fld) : {};
    // Item values only stand in for choices when the field defines none; a
    // deleted choice must not come back from items that still hold it.
    if (defined.length > 0) {
      return { type: isMulti ? "multiselect" : "select", choices: [...defined], colors };
    }
    const seen = new Set<string>(defined);
    const merged = [...defined];
    for (const extra of existingChoicesListForCol(col)) {
      if (!seen.has(extra)) {
        seen.add(extra);
        merged.push(extra);
      }
    }
    return { type: isMulti ? "multiselect" : "select", choices: merged, colors };
  }

  function mutateSelectOptions(
    col: string,
    updater: (cur: {
      type: "select" | "multiselect";
      choices: string[];
      colors: Record<string, NotionColor>;
    }) => {
      choices: string[];
      colors: Record<string, NotionColor>;
      choiceRenames?: Record<string, string>;
    },
  ) {
    if (!props.onSaveFieldSpec || isSharedModelField(col)) return;
    const fld = fieldByCol(col);
    const cur = currentOptionsForCol(col);
    const next = updater(cur);
    let nextDefault = (fld?.default ?? "").trim();
    if (nextDefault) {
      const renameMap = new Map(Object.entries(next.choiceRenames ?? {}));
      if (cur.type === "multiselect") {
        nextDefault = parseMultiValue(nextDefault)
          .map((v) => renameMap.get(v) ?? v)
          .filter((v) => next.choices.includes(v))
          .join(", ");
      } else {
        const mapped = renameMap.get(nextDefault) ?? nextDefault;
        nextDefault = next.choices.includes(mapped) ? mapped : "";
      }
    }
    props.onSaveFieldSpec(
      {
        name: col,
        type: cur.type,
        choices: next.choices,
        choiceColors: next.colors,
        ...(nextDefault ? { defaultValue: nextDefault } : {}),
      },
      col,
      next.choiceRenames,
    );
  }

  return {
    existingChoicesListForCol,
    currentOptionsForCol,
    mutateSelectOptions,
  };
}

export type SelectOptionActions = ReturnType<typeof createSelectOptionActions>;
