import {
  choiceColorsOf,
  isMultiSelectField,
  multiSelectChoicesOf,
  parseMultiValue,
  resolveDynamicSelectChoices,
  selectSourceCollectionIdOf,
  type NotionColor,
} from "../api";
import type { CollectionState } from "./collectionState";

// Reading and editing the choices of select and multi-select columns.
export function createSelectOptionActions(deps: CollectionState) {
  const {
    props,
    poolNodes,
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
    manualChoices: string[];
    colors: Record<string, NotionColor>;
    sourceCollectionId: number | null;
    sourceTitle: string;
  } {
    const fld = fieldByCol(col);
    const isMulti = Boolean(fld && isMultiSelectField(fld));
    const defined = isMulti && fld ? multiSelectChoicesOf(fld) : (fld?.choices ?? []);
    const colors = fld ? choiceColorsOf(fld) : {};
    const sourceCollectionId = selectSourceCollectionIdOf(fld);
    const dyn = sourceCollectionId
      ? resolveDynamicSelectChoices(sourceCollectionId, poolNodes(), props.allBlocks)
      : { sourceBlock: null, sourceTitle: "", choices: [] };

    if (dyn.choices.length > 0 || sourceCollectionId) {
      const seen = new Set<string>();
      const merged: string[] = [];
      for (const c of dyn.choices) {
        const low = c.toLowerCase();
        if (!seen.has(low)) {
          seen.add(low);
          merged.push(c);
        }
      }
      for (const c of defined) {
        const low = c.toLowerCase();
        if (!seen.has(low)) {
          seen.add(low);
          merged.push(c);
        }
      }
      return {
        type: isMulti ? "multiselect" : "select",
        choices: merged,
        manualChoices: [...defined],
        colors,
        sourceCollectionId,
        sourceTitle: dyn.sourceTitle,
      };
    }

    // Item values only stand in for choices when the field defines none; a
    // deleted choice must not come back from items that still hold it.
    if (defined.length > 0) {
      return {
        type: isMulti ? "multiselect" : "select",
        choices: [...defined],
        manualChoices: [...defined],
        colors,
        sourceCollectionId: null,
        sourceTitle: "",
      };
    }
    const seen = new Set<string>(defined);
    const merged = [...defined];
    for (const extra of existingChoicesListForCol(col)) {
      if (!seen.has(extra)) {
        seen.add(extra);
        merged.push(extra);
      }
    }
    return {
      type: isMulti ? "multiselect" : "select",
      choices: merged,
      manualChoices: [...defined],
      colors,
      sourceCollectionId: null,
      sourceTitle: "",
    };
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
    // When backed by a dynamic source collection, only persist manual overrides as static choices
    // while keeping dynamic collection items live!
    const dynSet = cur.sourceCollectionId
      ? new Set(
          resolveDynamicSelectChoices(cur.sourceCollectionId, poolNodes(), props.allBlocks).choices.map(
            (c) => c.toLowerCase(),
          ),
        )
      : null;
    const next = updater({
      type: cur.type,
      choices: cur.choices,
      colors: cur.colors,
    });
    const persistedChoices = dynSet
      ? next.choices.filter((c) => !dynSet.has(c.toLowerCase()))
      : next.choices;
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
        choices: persistedChoices,
        choiceColors: next.colors,
        ...(cur.sourceCollectionId ? { sourceCollectionId: cur.sourceCollectionId } : {}),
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
