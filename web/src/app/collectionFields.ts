// Editing a collection's fields: add, upsert (rename, retype, rename choices)
// and delete, including rewriting the props of every item that uses them.

import type { Accessor } from "solid-js";
import {
  collectReferencedSourceBlockIds,
  encodeFlatDcf,
  formatMultiValue,
  isBackingList,
  isBackingListNodeEmpty,
  isTrashedNode,
  parseCollectionFields,
  parseMultiValue,
  parseFlatDcf,
  resolveCollectionNodes,
  selectSourceCollectionIdOf,
  type CollectionFieldSpec,
  type ModelForm,
  type PageBlock,
  type PropValue,
  type SavedBaseView,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { removeFieldFromViews, renameFieldInViews } from "../collection/collectionHelpers";
import { PAGE_TILE } from "../pageTile";
import { isCollectionPage } from "../pageView";
import type { HistoryEntry } from "./modalState";
import type { NodesUpdate } from "./workspaceHelpers";

export interface LinkedDatabaseSelection {
  block: PageBlock;
  containerTitle: string;
  title: string;
}

/**
 * Builds the block payload for a 1-click "Linked view of database" embed.
 * - Full-page database -> embedded `PAGE_TILE` (`display = card`) with its own independent
 *   initial `views_json` / `active_view` / `view` copied from the source database.
 * - Inline database -> linked `collection` block referencing `source_collections = <id>`
 *   inheriting the source schema (`model`, `models`, `fields_json`, `extra_fields`, `open_in`)
 *   and starting with its own independent copy of `views_json`.
 */
export function buildLinkedDatabaseBlockConfig(
  col: LinkedDatabaseSelection,
  sourcePage?: TrackrNode | null,
  customTitle?: string,
): {
  kind: string;
  title: string;
  config_dcf: string;
  existingPageId?: number;
} {
  const srcCfg = parseFlatDcf(col.block.config_dcf);
  const blockTitle = (customTitle ?? "").trim() || col.title || srcCfg.title || "Linked view";
  const defaultViews = JSON.stringify([
    {
      id: "default",
      name: "Table",
      type: "table",
      filters: [],
      sortField: "title",
      sortDir: "asc",
    },
  ]);
  const viewsJson = srcCfg.views_json || defaultViews;
  const activeView = srcCfg.active_view || "default";
  const viewType = srcCfg.view || "table";

  if (sourcePage && isCollectionPage(sourcePage)) {
    const cfg: Record<string, string> = {
      title: blockTitle,
      node_id: String(sourcePage.id),
      display: "card",
      view: viewType,
      active_view: activeView,
      views_json: viewsJson,
    };
    return {
      kind: PAGE_TILE,
      title: blockTitle,
      config_dcf: encodeFlatDcf(cfg),
      existingPageId: sourcePage.id,
    };
  }

  const cfg: Record<string, string> = {
    title: blockTitle,
    scope: "none",
    source_collections: String(col.block.id),
    include_own: "false",
    model: srcCfg.model ?? "",
    models: srcCfg.models ?? srcCfg.model ?? "",
    fields_json: srcCfg.fields_json ?? "",
    extra_fields: srcCfg.extra_fields ?? "",
    open_in: srcCfg.open_in || "center",
    view: viewType,
    active_view: activeView,
    views_json: viewsJson,
  };
  return {
    kind: "collection",
    title: blockTitle,
    config_dcf: encodeFlatDcf(cfg),
  };
}

export interface CollectionFieldDeps {
  allBlocks: Accessor<PageBlock[]>;
  formsByModel?: Accessor<Record<string, ModelForm>>;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  workspace: Accessor<Workspace | null>;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (next: NodesUpdate) => void;
  client: () => TrackrClient;
  showToast: (msg: string, canUndo?: boolean) => void;
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  pushHistory?: (entry: HistoryEntry) => void;
  runHistoryGroup?: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
  deletePages?: (nodeIds: number[], label: string, toast: string) => Promise<boolean>;
  updateNodeClearProps?: (
    wsId: number,
    nodeId: number,
    patch: { props?: Record<string, PropValue | null> },
    clearedKeys: string[],
  ) => Promise<TrackrNode>;
}

export function createCollectionFieldActions(deps: CollectionFieldDeps) {
  const {
    allBlocks, formsByModel, commitBlock, workspace, nodes, setNodes, client, showToast,
    askConfirm, pushHistory, runHistoryGroup,
    deletePages, updateNodeClearProps,
  } = deps;

  /**
   * When a property is deleted, switched away from a private backing list, or its creation popover
   * is cancelled:
   * - If another property/model still references the backing list, leave it alone.
   * - If unreferenced and empty, move it to Trash (undoable, zero clutter).
   * - If unreferenced and non-empty, clear `_backing_list` so it surfaces in the `Hidden` drawer.
   */
  async function reconcileDetachedBackingList(
    sourceBlockId: number | null | undefined,
    overrideBlock?: PageBlock,
    toastPrefix?: string,
  ): Promise<"none" | "trashed" | "moved_to_hidden"> {
    if (!sourceBlockId) return "none";
    const ws = workspace();
    if (!ws) return "none";
    const curBlocks = allBlocks();
    const effectiveBlocks = overrideBlock
      ? curBlocks.map((blk) => (blk.id === overrideBlock.id ? overrideBlock : blk))
      : curBlocks;
    const sourceBlock = effectiveBlocks.find(
      (blk) => blk.kind === "collection" && (blk.id === sourceBlockId || blk.container_id === sourceBlockId),
    );
    if (!sourceBlock) return "none";
    const curNodes = nodes();
    const backingNode = curNodes.find((n) => n.id === sourceBlock.container_id);
    if (!backingNode || !isBackingList(backingNode) || isTrashedNode(backingNode)) return "none";

    const referenced = collectReferencedSourceBlockIds(
      curNodes,
      effectiveBlocks,
      formsByModel?.() ?? null,
    );
    if (referenced.has(sourceBlock.id) || referenced.has(backingNode.id)) return "none";

    const listTitle = (backingNode.title || "").trim() || "List";
    if (isBackingListNodeEmpty(sourceBlock, backingNode, curNodes, effectiveBlocks)) {
      if (deletePages) {
        const msg = toastPrefix
          ? `${toastPrefix} · empty backing list "${listTitle}" moved to Trash`
          : `Removed unused private list "${listTitle}" → Trash`;
        await deletePages([backingNode.id], `Remove empty backing list "${listTitle}"`, msg);
        return "trashed";
      }
      return "none";
    }

    if (updateNodeClearProps) {
      const updated = await updateNodeClearProps(ws.id, backingNode.id, {}, ["_backing_list"]);
      setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      showToast(
        toastPrefix
          ? `${toastPrefix} · "${listTitle}" moved to Hidden`
          : `Moved "${listTitle}" to Hidden`,
      );
      return "moved_to_hidden";
    }
    return "none";
  }

  async function discardUnusedBackingList(sourceBlockId: number) {
    await reconcileDetachedBackingList(sourceBlockId);
  }

  // Rewrites cfg.views_json in place; true when anything changed.
  function migrateViews(cfg: Record<string, string>, fn: (views: SavedBaseView[]) => SavedBaseView[]): boolean {
    if (!cfg.views_json) return false;
    try {
      const saved = JSON.parse(cfg.views_json) as SavedBaseView[];
      if (!Array.isArray(saved) || saved.length === 0) return false;
      const next = JSON.stringify(fn(saved));
      if (next === JSON.stringify(saved)) return false;
      cfg.views_json = next;
      return true;
    } catch {
      return false; // malformed views_json
    }
  }

  // A rename must not take the name of another field: it would merge the two
  // and overwrite the other field's values.
  function fieldNameTaken(block: PageBlock, cfg: Record<string, string>, name: string): boolean {
    if (name === "title" || name === "kind" || name === "view" || name === "updated_at" || name === "page") return true;
    if (parseCollectionFields(cfg).some((f) => f.name === name)) return true;
    const extra = (cfg.extra_fields || "").split(",").map((s) => s.trim());
    if (extra.includes(name)) return true;
    return resolveCollectionNodes(block, nodes(), allBlocks()).some(
      (n) => n.props[name] !== undefined && n.props[name] !== "",
    );
  }

  function addExtraFieldToBlock(b: PageBlock, fieldName: string) {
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

  async function cleanupReciprocalRelation(
    sourceBlockId: number,
    sourceFieldName: string,
    reverseBlockId: number,
    reverseFieldName: string,
  ): Promise<{ prev: PageBlock; next: PageBlock } | null> {
    const targetBlk = allBlocks().find(
      (blk) => blk.kind === "collection" && blk.id === reverseBlockId && blk.id !== sourceBlockId,
    );
    if (!targetBlk) return null;
    const tCfg = parseFlatDcf(targetBlk.config_dcf);
    const tFields = parseCollectionFields(tCfg);
    const targetLow = reverseFieldName.trim().toLowerCase();
    const srcLow = sourceFieldName.trim().toLowerCase();
    let changed = false;
    const nextTFields = tFields.map((f) => {
      const matchesByName = f.name.trim().toLowerCase() === targetLow;
      const matchesByPointer =
        f.reverseBlockId === sourceBlockId &&
        (f.reverseField ?? "").trim().toLowerCase() === srcLow;
      if (!matchesByName && !matchesByPointer) return f;
      if (!f.twoWay && !f.reverseField && !f.reverseBlockId) return f;
      changed = true;
      const cleaned: CollectionFieldSpec = { ...f, twoWay: false };
      delete cleaned.reverseField;
      delete cleaned.reverseBlockId;
      return cleaned;
    });
    if (!changed) return null;
    tCfg.fields_json = JSON.stringify(nextTFields);
    const nextTargetBlk: PageBlock = { ...targetBlk, config_dcf: encodeFlatDcf(tCfg) };
    await commitBlock(nextTargetBlk, false);
    return { prev: { ...targetBlk }, next: nextTargetBlk };
  }

  async function updateReciprocalPointer(
    sourceBlockId: number,
    oldSourceName: string,
    newSourceName: string,
    reverseBlockId: number,
    reverseFieldName: string,
  ) {
    const targetBlk = allBlocks().find(
      (blk) => blk.kind === "collection" && blk.id === reverseBlockId && blk.id !== sourceBlockId,
    );
    if (!targetBlk) return;
    const tCfg = parseFlatDcf(targetBlk.config_dcf);
    const tFields = parseCollectionFields(tCfg);
    const targetLow = reverseFieldName.trim().toLowerCase();
    const oldSrcLow = oldSourceName.trim().toLowerCase();
    let changed = false;
    const nextTFields = tFields.map((f) => {
      const matchesByName = f.name.trim().toLowerCase() === targetLow;
      const matchesByPointer =
        f.reverseBlockId === sourceBlockId &&
        (f.reverseField ?? "").trim().toLowerCase() === oldSrcLow;
      if (!matchesByName && !matchesByPointer) return f;
      if (f.reverseField === newSourceName && f.reverseBlockId === sourceBlockId) return f;
      changed = true;
      return {
        ...f,
        twoWay: true,
        reverseField: newSourceName,
        reverseBlockId: sourceBlockId,
      };
    });
    if (!changed) return;
    tCfg.fields_json = JSON.stringify(nextTFields);
    await commitBlock({ ...targetBlk, config_dcf: encodeFlatDcf(tCfg) }, false);
  }

  async function upsertCollectionField(
    b: PageBlock,
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) {
    const cleanName = spec.name.trim().replace(/,/g, "");
    if (!cleanName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    const existingSpecs = parseCollectionFields(cfg);
    if (prevName && prevName !== cleanName && fieldNameTaken(fresh, cfg, cleanName)) {
      showToast(`A property named "${cleanName}" already exists`);
      return;
    }
    const matchName = prevName || cleanName;
    const idx = existingSpecs.findIndex((f) => f.name === matchName || f.name === cleanName);
    const prevSpec = idx >= 0 ? existingSpecs[idx] : undefined;

    // Preserve existing two-way relation metadata unless explicitly changed/cleared by the caller.
    const cleanSpec: CollectionFieldSpec = { ...spec, name: cleanName };
    if (prevSpec && prevSpec.type === "relation" && cleanSpec.type === "relation") {
      if (!("twoWay" in spec) && prevSpec.twoWay !== undefined) {
        cleanSpec.twoWay = prevSpec.twoWay;
      }
      if (cleanSpec.twoWay === false) {
        delete cleanSpec.reverseField;
        delete cleanSpec.reverseBlockId;
      } else {
        if (!("reverseField" in spec) && prevSpec.reverseField !== undefined) {
          cleanSpec.reverseField = prevSpec.reverseField;
        }
        if (!("reverseBlockId" in spec) && prevSpec.reverseBlockId !== undefined) {
          cleanSpec.reverseBlockId = prevSpec.reverseBlockId;
        }
      }
    } else if (cleanSpec.type !== "relation" || cleanSpec.twoWay === false) {
      delete cleanSpec.twoWay;
      delete cleanSpec.reverseField;
      delete cleanSpec.reverseBlockId;
    }

    const prevSourceId = prevSpec ? selectSourceCollectionIdOf(prevSpec) : null;
    const nextSourceId =
      cleanSpec.type === "select" || cleanSpec.type === "multiselect"
        ? selectSourceCollectionIdOf(cleanSpec)
        : null;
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
    if (prevName && prevName !== cleanName) {
      migrateViews(cfg, (views) => renameFieldInViews(views, prevName, cleanName));
    }

    const updatedBlock: PageBlock = { ...fresh, config_dcf: encodeFlatDcf(cfg) };
    await commitBlock(updatedBlock, false);

    // Clean up stale reciprocal spec if two-way was disabled, retyped, or retargeted.
    if (
      prevSpec?.type === "relation" &&
      prevSpec.twoWay &&
      prevSpec.reverseBlockId &&
      prevSpec.reverseField?.trim()
    ) {
      const stillSameTarget =
        cleanSpec.type === "relation" &&
        Boolean(cleanSpec.twoWay) &&
        cleanSpec.reverseBlockId === prevSpec.reverseBlockId &&
        (cleanSpec.reverseField ?? "").trim().toLowerCase() === prevSpec.reverseField.trim().toLowerCase();
      if (!stillSameTarget) {
        await cleanupReciprocalRelation(
          fresh.id,
          prevSpec.name,
          prevSpec.reverseBlockId,
          prevSpec.reverseField,
        );
      }
    }

    // Automatic Two-Way Relation: create or sync the reciprocal relation column on the target collection block
    if (cleanSpec.type === "relation" && cleanSpec.twoWay && cleanSpec.reverseField?.trim() && cleanSpec.reverseBlockId) {
      const targetBlk = allBlocks().find(
        (blk) => blk.kind === "collection" && blk.id === cleanSpec.reverseBlockId && blk.id !== fresh.id,
      );
      if (targetBlk) {
        const tCfg = parseFlatDcf(targetBlk.config_dcf);
        const tFields = parseCollectionFields(tCfg);
        const revName = cleanSpec.reverseField.trim();
        const reciprocal: CollectionFieldSpec = {
          name: revName,
          type: "relation",
          relationTarget: "any",
          twoWay: true,
          reverseField: cleanName,
          reverseBlockId: fresh.id,
        };
        const tIdx = tFields.findIndex((f) => f.name.toLowerCase() === revName.toLowerCase());
        const nextTFields =
          tIdx >= 0
            ? tFields.map((f, i) => (i === tIdx ? { ...f, ...reciprocal } : f))
            : [...tFields, reciprocal];
        tCfg.fields_json = JSON.stringify(nextTFields);
        await commitBlock({ ...targetBlk, config_dcf: encodeFlatDcf(tCfg) }, false);
      }
    }

    // Migrate item property values if property was renamed or select/multiselect options were renamed
    const ws = workspace();
    const hasPropRename = Boolean(prevName && prevName !== cleanName);
    // A choice renamed to "" was deleted: it is cleared from every item.
    const renameEntries = Object.entries(choiceRenames ?? {}).filter(
      ([oldOpt, newOpt]) => oldOpt && oldOpt !== newOpt,
    );
    const hasChoiceRenames = renameEntries.length > 0;
    if (ws && (hasPropRename || hasChoiceRenames)) {
      const renameMap = new Map(renameEntries);
      const sourceKey = hasPropRename && prevName ? prevName : cleanName;
      const remapVal = (raw: PropValue): PropValue => {
        if (!hasChoiceRenames) return raw;
        if (typeof raw === "string") {
          if (spec.type === "multiselect") {
            const items = parseMultiValue(raw).map((item) => renameMap.get(item) ?? item);
            return formatMultiValue(items, raw.trim().startsWith("[") ? "list" : undefined);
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
          (prev) => prev.map((n) => {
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

    const baseToast = hasPropRename
      ? `Updated "${cleanName}" (${spec.type})`
      : !hasChoiceRenames
        ? idx >= 0
          ? `Updated "${cleanName}" (${spec.type})`
          : `Added "${cleanName}" (${spec.type})`
        : "";
    let detachedOutcome: "none" | "trashed" | "moved_to_hidden" = "none";
    if (prevSourceId && prevSourceId !== nextSourceId) {
      detachedOutcome = await reconcileDetachedBackingList(
        prevSourceId,
        updatedBlock,
        baseToast || `Updated "${cleanName}"`,
      );
    }
    if (detachedOutcome === "none" && baseToast) {
      showToast(baseToast);
    }
  }

  async function renameExtraFieldOnBlock(b: PageBlock, oldName: string, newName: string) {
    const ws = workspace();
    const cleanNew = newName.trim().replace(/,/g, "");
    if (!ws || !cleanNew || cleanNew === oldName) return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    if (fieldNameTaken(fresh, cfg, cleanNew)) {
      showToast(`A property named "${cleanNew}" already exists`);
      return;
    }
    const existingSpecs = parseCollectionFields(cfg);
    const oldSpec = existingSpecs.find((f) => f.name === oldName);
    if (oldSpec) {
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
    migrateViews(cfg, (views) => renameFieldInViews(views, oldName, cleanNew));
    await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);

    if (
      oldSpec?.type === "relation" &&
      oldSpec.twoWay &&
      oldSpec.reverseBlockId &&
      oldSpec.reverseField?.trim()
    ) {
      await updateReciprocalPointer(
        fresh.id,
        oldName,
        cleanNew,
        oldSpec.reverseBlockId,
        oldSpec.reverseField,
      );
    }

    const affected = resolveCollectionNodes(fresh, nodes(), allBlocks()).filter(
      (n) => n.props[oldName] !== undefined && n.props[oldName] !== "",
    );
    if (affected.length === 0) return;
    const affectedIds = new Set(affected.map((n) => n.id));
    setNodes(
      (prev) => prev.map((n) => {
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

  async function deleteExtraFieldOnBlock(b: PageBlock, fieldName: string) {
    const ws = workspace();
    if (!ws || !fieldName) return;
    if (fieldName === "page" || fieldName === "collection" || fieldName === "view") return;
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const affected = resolveCollectionNodes(fresh, nodes(), allBlocks()).filter(
      (n) => n.props[fieldName] !== undefined && n.props[fieldName] !== "",
    );

    if (askConfirm) {
      const count = affected.length;
      const impact =
        count === 0
          ? "No rows currently have a value for this property. It will be removed from all views."
          : `This will clear "${fieldName}" on ${count} ${count === 1 ? "row" : "rows"} and remove the column from all views.`;
      const ok = await askConfirm({
        title: `Delete property "${fieldName}"?`,
        message: `${impact}${pushHistory ? " You can undo this right after deleting." : ""}`,
        confirmLabel: count > 0 ? `Delete (${count} ${count === 1 ? "row" : "rows"})` : "Delete property",
        danger: true,
      });
      if (!ok) return;
    }

    const executeDelete = async () => {
      const prevBlockSnapshot: PageBlock = { ...fresh };
      const cfg = parseFlatDcf(fresh.config_dcf);
      let blockChanged = false;
      const existingSpecs = parseCollectionFields(cfg);
      const deletedSpec = existingSpecs.find((f) => f.name === fieldName);
      const prevSourceId = selectSourceCollectionIdOf(deletedSpec);
      if (deletedSpec) {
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
      // Clean any view references to the deleted property (columns, sorts, groups, filters, dates, charts)
      if (migrateViews(cfg, (views) => removeFieldFromViews(views, fieldName))) blockChanged = true;
      const updatedBlock: PageBlock = blockChanged
        ? { ...fresh, config_dcf: encodeFlatDcf(cfg) }
        : fresh;
      if (blockChanged) {
        await commitBlock(updatedBlock, false);
      }
      let reciprocalChange: { prev: PageBlock; next: PageBlock } | null = null;
      if (
        deletedSpec?.type === "relation" &&
        deletedSpec.twoWay &&
        deletedSpec.reverseBlockId &&
        deletedSpec.reverseField?.trim()
      ) {
        reciprocalChange = await cleanupReciprocalRelation(
          fresh.id,
          deletedSpec.name,
          deletedSpec.reverseBlockId,
          deletedSpec.reverseField,
        );
      }

      const savedValues: { id: number; value: PropValue }[] = affected.map((n) => ({
        id: n.id,
        value: n.props[fieldName],
      }));
      if (savedValues.length > 0) {
        const affectedIds = new Set(savedValues.map((s) => s.id));
        setNodes(
          (prev) => prev.map((n) => {
            if (!affectedIds.has(n.id)) return n;
            const nextProps = { ...n.props };
            delete nextProps[fieldName];
            return { ...n, props: nextProps };
          }),
        );
        await Promise.all(
          savedValues.map((s) => client().updateNode(ws.id, s.id, { props: { [fieldName]: "" } })),
        );
      }

      if (pushHistory && (blockChanged || reciprocalChange !== null || savedValues.length > 0)) {
        const wsId = ws.id;
        pushHistory({
          label: `Delete property "${fieldName}"`,
          undo: async () => {
            if (blockChanged) {
              await commitBlock(prevBlockSnapshot, false);
            }
            if (reciprocalChange) {
              await commitBlock(reciprocalChange.prev, false);
            }
            if (savedValues.length > 0) {
              const valueById = new Map(savedValues.map((s) => [s.id, s.value]));
              setNodes(
                (prev) => prev.map((n) => {
                  const val = valueById.get(n.id);
                  if (val === undefined) return n;
                  return { ...n, props: { ...n.props, [fieldName]: val } };
                }),
              );
              await Promise.all(
                savedValues.map((s) =>
                  client().updateNode(wsId, s.id, { props: { [fieldName]: s.value } }),
                ),
              );
            }
          },
          redo: async () => {
            if (blockChanged) {
              await commitBlock(updatedBlock, false);
            }
            if (reciprocalChange) {
              await commitBlock(reciprocalChange.next, false);
            }
            if (savedValues.length > 0) {
              const affectedIds = new Set(savedValues.map((s) => s.id));
              setNodes(
                (prev) => prev.map((n) => {
                  if (!affectedIds.has(n.id)) return n;
                  const nextProps = { ...n.props };
                  delete nextProps[fieldName];
                  return { ...n, props: nextProps };
                }),
              );
              await Promise.all(
                savedValues.map((s) =>
                  client().updateNode(wsId, s.id, { props: { [fieldName]: "" } }),
                ),
              );
            }
          },
        });
      }

      const detachedOutcome = prevSourceId
        ? await reconcileDetachedBackingList(
            prevSourceId,
            updatedBlock,
            `Deleted property "${fieldName}"`,
          )
        : "none";
      return { detachedOutcome, count: savedValues.length };
    };

    const { detachedOutcome, count } = runHistoryGroup
      ? await runHistoryGroup(`Delete property "${fieldName}"`, executeDelete)
      : await executeDelete();

    if (detachedOutcome === "none") {
      const rowSuffix = count > 0 ? ` (${count} ${count === 1 ? "row" : "rows"})` : "";
      showToast(`Deleted property "${fieldName}"${rowSuffix}`, Boolean(pushHistory));
    }
  }

  return {
    addExtraFieldToBlock,
    upsertCollectionField,
    renameExtraFieldOnBlock,
    deleteExtraFieldOnBlock,
    discardUnusedBackingList,
  };
}
