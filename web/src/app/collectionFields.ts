// Editing a collection's fields: add, upsert (rename, retype, rename choices)
// and delete, including rewriting the props of every item that uses them.

import type { Accessor } from "solid-js";
import {
  encodeFlatDcf,
  parseCollectionFields,
  parseFlatDcf,
  resolveCollectionNodes,
  type CollectionFieldSpec,
  type ContainerBlock,
  type PropValue,
  type SavedBaseView,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";

export interface CollectionFieldDeps {
  allBlocks: Accessor<ContainerBlock[]>;
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  workspace: Accessor<Workspace | null>;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (nextActive: TrackrNode[]) => void;
  client: () => TrackrClient;
  showToast: (msg: string, canUndo?: boolean) => void;
}

export function createCollectionFieldActions(deps: CollectionFieldDeps) {
  const {
    allBlocks, commitBlock, workspace, nodes, setNodes, client, showToast,
  } = deps;

  function addExtraFieldToBlock(b: ContainerBlock, fieldName: string) {
    const clean = fieldName.trim().replace(/,/g, "");
    if (!clean) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const existing = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.includes(clean)) return;
    cfg.extra_fields = [...existing, clean].join(", ");
    void commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) });
  }

  async function upsertCollectionField(
    b: ContainerBlock,
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) {
    const cleanName = spec.name.trim().replace(/,/g, "");
    if (!cleanName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const existingSpecs = parseCollectionFields(cfg);
    const matchName = prevName || cleanName;
    const cleanSpec: CollectionFieldSpec = { ...spec, name: cleanName };
    const idx = existingSpecs.findIndex((f) => f.name === matchName || f.name === cleanName);
    const nextSpecs =
      idx >= 0
        ? existingSpecs.map((f, i) => (i === idx ? cleanSpec : f))
        : [...existingSpecs, cleanSpec];
    cfg.fields_json = JSON.stringify(nextSpecs);

    // Keep extra_fields clean (remove old name if renamed)
    const extra = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (prevName && prevName !== cleanName && extra.includes(prevName)) {
      cfg.extra_fields = extra.map((f) => (f === prevName ? cleanName : f)).join(", ");
    }

    // Keep saved views in sync when a property is renamed
    if (cfg.views_json && prevName && prevName !== cleanName) {
      try {
        const saved = JSON.parse(cfg.views_json) as SavedBaseView[];
        if (Array.isArray(saved) && saved.length > 0) {
          const nextSaved = saved.map((v) => {
            const copy: SavedBaseView = { ...v };
            if (copy.hiddenCols) copy.hiddenCols = copy.hiddenCols.map((c) => (c === prevName ? cleanName : c));
            if (copy.sortField === prevName) copy.sortField = cleanName;
            if (copy.groupBy === prevName) copy.groupBy = cleanName;
            if (copy.dateField === prevName) copy.dateField = cleanName;
            if (copy.startDateField === prevName) copy.startDateField = cleanName;
            if (copy.endDateField === prevName) copy.endDateField = cleanName;
            if (copy.chartGroupBy === prevName) copy.chartGroupBy = cleanName;
            if (copy.chartValueField === prevName) copy.chartValueField = cleanName;
            if (Array.isArray(copy.filters) && copy.filters.some((f) => f.field === prevName)) {
              copy.filters = copy.filters.map((f) =>
                f.field === prevName ? { ...f, field: cleanName } : f,
              );
            }
            return copy;
          });
          cfg.views_json = JSON.stringify(nextSaved);
        }
      } catch {
        // ignore malformed views_json
      }
    }

    await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);

    // Migrate item property values if property was renamed or select/multiselect options were renamed
    const ws = workspace();
    const hasPropRename = Boolean(prevName && prevName !== cleanName);
    const renameEntries = Object.entries(choiceRenames ?? {}).filter(
      ([oldOpt, newOpt]) => oldOpt && newOpt && oldOpt !== newOpt,
    );
    const hasChoiceRenames = renameEntries.length > 0;
    if (ws && (hasPropRename || hasChoiceRenames)) {
      const renameMap = new Map(renameEntries);
      const sourceKey = hasPropRename && prevName ? prevName : cleanName;
      const remapVal = (raw: PropValue): PropValue => {
        if (!hasChoiceRenames) return raw;
        if (typeof raw === "string") {
          if (spec.type === "multiselect") {
            return raw
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
              .map((item) => renameMap.get(item) ?? item)
              .join(", ");
          }
          return renameMap.get(raw.trim()) ?? raw;
        }
        return raw;
      };
      const updates: { node: TrackrNode; nextVal: PropValue }[] = [];
      for (const n of resolveCollectionNodes(fresh, nodes(), allBlocks())) {
        const curVal = n.props[sourceKey];
        if (curVal === undefined || curVal === "") continue;
        const nextVal = remapVal(curVal);
        if (hasPropRename || JSON.stringify(nextVal) !== JSON.stringify(curVal)) {
          updates.push({ node: n, nextVal });
        }
      }
      if (updates.length > 0) {
        const updateMap = new Map(updates.map((u) => [u.node.id, u.nextVal]));
        setNodes(
          nodes().map((n) => {
            if (!updateMap.has(n.id)) return n;
            const nextProps = { ...n.props, [cleanName]: updateMap.get(n.id)! };
            if (hasPropRename && prevName) delete nextProps[prevName];
            return { ...n, props: nextProps };
          }),
        );
        await Promise.all(
          updates.map((u) =>
            client().updateNode(ws.id, u.node.id, {
              props:
                hasPropRename && prevName
                  ? { [cleanName]: u.nextVal, [prevName]: "" }
                  : { [cleanName]: u.nextVal },
            }),
          ),
        );
      }
    }

    if (hasPropRename) {
      showToast(`Updated "${cleanName}" (${spec.type})`);
    } else if (!hasChoiceRenames) {
      showToast(idx >= 0 ? `Updated "${cleanName}" (${spec.type})` : `Added "${cleanName}" (${spec.type})`);
    }
  }

  async function renameExtraFieldOnBlock(b: ContainerBlock, oldName: string, newName: string) {
    const ws = workspace();
    const cleanNew = newName.trim().replace(/,/g, "");
    if (!ws || !cleanNew || cleanNew === oldName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const existingSpecs = parseCollectionFields(cfg);
    if (existingSpecs.some((f) => f.name === oldName)) {
      cfg.fields_json = JSON.stringify(
        existingSpecs.map((f) => (f.name === oldName ? { ...f, name: cleanNew } : f)),
      );
    }
    const existing = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const nextFields = existing.includes(oldName)
      ? existing.map((f) => (f === oldName ? cleanNew : f))
      : [...existing, cleanNew];
    cfg.extra_fields = Array.from(new Set(nextFields)).join(", ");
    await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);

    const affected = resolveCollectionNodes(fresh, nodes(), allBlocks()).filter(
      (n) => n.props[oldName] !== undefined && n.props[oldName] !== "",
    );
    if (affected.length === 0) return;
    const affectedIds = new Set(affected.map((n) => n.id));
    setNodes(
      nodes().map((n) => {
        if (!affectedIds.has(n.id)) return n;
        const val = n.props[oldName];
        const nextProps = { ...n.props, [cleanNew]: val };
        delete nextProps[oldName];
        return { ...n, props: nextProps };
      }),
    );
    await Promise.all(
      affected.map((n) =>
        client().updateNode(ws.id, n.id, {
          props: { [cleanNew]: n.props[oldName], [oldName]: "" },
        }),
      ),
    );
    showToast(`Renamed "${oldName}" → "${cleanNew}"`);
  }

  async function deleteExtraFieldOnBlock(b: ContainerBlock, fieldName: string) {
    const ws = workspace();
    if (!ws || !fieldName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    let blockChanged = false;
    const existingSpecs = parseCollectionFields(cfg);
    if (existingSpecs.some((f) => f.name === fieldName)) {
      const remainingSpecs = existingSpecs.filter((f) => f.name !== fieldName);
      if (remainingSpecs.length > 0) cfg.fields_json = JSON.stringify(remainingSpecs);
      else delete cfg.fields_json;
      blockChanged = true;
    }
    const existing = (cfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.includes(fieldName)) {
      const remainingExtra = existing.filter((f) => f !== fieldName);
      if (remainingExtra.length > 0) cfg.extra_fields = remainingExtra.join(", ");
      else delete cfg.extra_fields;
      blockChanged = true;
    }
    // Clean any view references to the deleted property (hiddenCols, groupBy, filters, sort, dates, charts)
    if (cfg.views_json) {
      try {
        const saved = JSON.parse(cfg.views_json) as SavedBaseView[];
        if (Array.isArray(saved) && saved.length > 0) {
          let viewsTouched = false;
          const nextSaved = saved.map((v) => {
            const copy: SavedBaseView = { ...v };
            if (copy.hiddenCols?.includes(fieldName)) {
              copy.hiddenCols = copy.hiddenCols.filter((c) => c !== fieldName);
              viewsTouched = true;
            }
            if (copy.sortField === fieldName) {
              copy.sortField = "title";
              viewsTouched = true;
            }
            if (copy.groupBy === fieldName) {
              delete copy.groupBy;
              viewsTouched = true;
            }
            if (copy.dateField === fieldName) {
              delete copy.dateField;
              viewsTouched = true;
            }
            if (copy.startDateField === fieldName) {
              delete copy.startDateField;
              viewsTouched = true;
            }
            if (copy.endDateField === fieldName) {
              delete copy.endDateField;
              viewsTouched = true;
            }
            if (copy.chartGroupBy === fieldName) {
              delete copy.chartGroupBy;
              viewsTouched = true;
            }
            if (copy.chartValueField === fieldName) {
              delete copy.chartValueField;
              viewsTouched = true;
            }
            if (Array.isArray(copy.filters) && copy.filters.some((f) => f.field === fieldName)) {
              copy.filters = copy.filters.filter((f) => f.field !== fieldName);
              viewsTouched = true;
            }
            return copy;
          });
          if (viewsTouched) {
            cfg.views_json = JSON.stringify(nextSaved);
            blockChanged = true;
          }
        }
      } catch {
        // ignore malformed views_json
      }
    }
    if (blockChanged) {
      await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
    }
    const affected = resolveCollectionNodes(fresh, nodes(), allBlocks()).filter(
      (n) => n.props[fieldName] !== undefined && n.props[fieldName] !== "",
    );
    if (affected.length > 0) {
      const affectedIds = new Set(affected.map((n) => n.id));
      setNodes(
        nodes().map((n) => {
          if (!affectedIds.has(n.id)) return n;
          const nextProps = { ...n.props };
          delete nextProps[fieldName];
          return { ...n, props: nextProps };
        }),
      );
      await Promise.all(
        affected.map((n) => client().updateNode(ws.id, n.id, { props: { [fieldName]: "" } })),
      );
    }
    showToast(`Deleted property "${fieldName}"`);
  }

  return { addExtraFieldToBlock, upsertCollectionField, renameExtraFieldOnBlock, deleteExtraFieldOnBlock };
}
