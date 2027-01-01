// Editing a page in place: title renames that rewrite [[links]], property and
// view changes with undo, and promoting
// checklist lines or collection fields.

import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  extractWikilinks,
  getWikilinkBacklinkIndex,
  isTrashedNode,
  parseCollectionFields,
  parseCsvStrings,
  parseFlatDcf,
  parseFlatDcfReadonly,
  parseMultiValue,
  quoteDcfString,
  resolveCollectionNodes,
  resolveDefaultProps,
  type FormField,
  type PageBlock,
  type Model,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { splitCanvasBody } from "../canvasBody";
import { isCanvasPageNode } from "../pageView";
import { wikilinkUnsafeTitleChars } from "../markdownLeaf";
import { isCollectionPage, isRow, VIEW_NAMES, viewSwitchBlocked, type PageView } from "../pageView";
import type { WorkspaceTab } from "../workspacePrefs";
import type { BodySaveQueue } from "./bodySaveQueue";
import type { HistoryEntry } from "./modalState";
import { computeRecurringCompletionPatch } from "../calendarRecurrence";
import { buildModelSchemaFromFields, buildPresetModelSchema } from "./modelGraduation";
import { isNetworkLikeError, queueOfflinePropEdit, queueOfflineTitleEdit } from "./offlineEdits";
import { canEdit, VIEW_ONLY_MESSAGE } from "./access";
import type { NodesUpdate } from "./workspaceHelpers";
import { resolveNodeId, waitForRealNodeId } from "./optimisticNodes";
import { shallowArrayEqual, shallowRecordEqual } from "../reactive";

export interface NodeEditDeps {
  client: () => TrackrClient;
  workspace: Accessor<Workspace | null>;
  models: Accessor<Model[]>;
  setModels: Setter<Model[]>;
  setFormsByModelId: Setter<Record<number, ModelForm>>;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  allBlocks: Accessor<PageBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  setNodes: (next: NodesUpdate) => void;
  handleQuickBodyChange: (node: TrackrNode, nextBody: string) => Promise<void>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  nodes?: Accessor<TrackrNode[]>;
  setNodeSettingsId: Setter<number | null>;
  setExpandedBlockId: (next: number | null) => void;
  setExpanded: Setter<Record<number, boolean>>;
  patchFocusedPaneTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  focusedTab: () => WorkspaceTab | null;
  peekNode: () => TrackrNode | null;
  markLocalMutation: () => void;
  pushHistory: (entry: HistoryEntry) => void;
  bodySaves: BodySaveQueue<TrackrNode>;
  saveBody: (wsId: number, nodeId: number, body: string) => Promise<TrackrNode | null>;
  setRawNodes: Setter<TrackrNode[]>;
  refreshPageBlocks: (wsId: number, containerId: number) => Promise<void>;
}

export function createNodeEditActions(deps: NodeEditDeps) {
  const {
    client, workspace, models, setModels, setFormsByModelId, commitBlock, showToast, setGlobalError,
    allBlocks, formsByModel, setNodes, handleQuickBodyChange,
    nodesById, setNodeSettingsId, setExpandedBlockId, setExpanded,
    patchFocusedPaneTab, focusedTab, peekNode, markLocalMutation,
    pushHistory, bodySaves, saveBody, setRawNodes,
  } = deps;

  async function updateNodeClearProps(
    wsId: number,
    nodeId: number,
    patch: {
      title?: string;
      parent_id?: number | null;
      body_md?: string;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
    clearedKeys: string[],
  ): Promise<TrackrNode> {
    if (clearedKeys.length === 0) {
      return client().updateNode(wsId, nodeId, patch);
    }
    const propsPatch: Record<string, PropValue | null> = { ...(patch.props ?? {}) };
    for (const key of clearedKeys) {
      if (!(key in propsPatch)) {
        propsPatch[key] = null;
      }
    }
    return client().updateNode(wsId, nodeId, { ...patch, props: propsPatch });
  }

  async function handlePromoteCollectionToModel(
    block: PageBlock,
    customName?: string,
    extraFieldsOverride?: { fields?: FormField[]; extraCols?: string[] },
  ) {
    const ws = workspace();
    if (!ws) return;
    const cfg = parseFlatDcf(block.config_dcf);
    const localFields = parseCollectionFields(cfg);
    const extraCsv = parseCsvStrings(cfg.extra_fields);
    const extraCols = extraFieldsOverride?.extraCols ?? extraCsv;
    if (localFields.length === 0 && (extraFieldsOverride?.fields?.length ?? 0) === 0 && extraCols.length === 0) {
      return;
    }
    const rawName = (customName ?? "").trim();
    const baseName = rawName
      ? rawName.replace(/[^A-Za-z0-9 _-]+/g, "").trim() || "Item"
      : (cfg.title || "collection")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "") || "collection";
    let modelName = baseName;
    let suffix = 2;
    while (models().some((m) => m.name.toLowerCase() === modelName.toLowerCase())) {
      modelName = `${baseName}_${suffix}`;
      suffix += 1;
    }

    let schemaDcf = "";
    if (extraFieldsOverride?.fields && extraFieldsOverride.fields.length > 0) {
      schemaDcf = buildModelSchemaFromFields(extraFieldsOverride.fields, extraCols);
    } else if (localFields.length > 0) {
      const lines: string[] = [];
      for (const f of localFields) {
        const cleanName = f.name.trim().replace(/[^A-Za-z0-9_]/g, "_").toLowerCase();
        if (!cleanName) continue;
        const ann: string[] = [];
        const choices = (f.choices ?? []).map((c) => c.trim()).filter(Boolean);
        if (f.type === "relation") ann.push(`@relation(${f.relationTarget || "any"})`);
        if (f.type === "multiselect") ann.push(`@multiselect(${choices.join(",")})`);
        if ((f.type === "select" || f.type === "multiselect") && f.choiceColors) {
          const cp = choices.filter((c) => f.choiceColors?.[c]).map((c) => `${c}:${f.choiceColors![c]}`);
          if (cp.length > 0) ann.push(`@colors(${cp.join(",")})`);
        }
        const defRaw = (f.defaultValue ?? "").trim();
        if (f.type === "date" && defRaw.toLowerCase() === "today") ann.push("@default(today)");
        if (ann.length > 0) lines.push(`/// ${ann.join(" ")}`);
        let baseType = "string";
        let formatSuffix = "";
        let defExpr = "";
        if (f.type === "select") {
          baseType =
            choices.length > 0
              ? choices.map((c) => (/^[A-Za-z0-9_.-]+$/.test(c) ? c : quoteDcfString(c))).join(" | ")
              : "string";
          if (defRaw && (choices.length === 0 || choices.includes(defRaw))) {
            defExpr = /^[A-Za-z0-9_.-]+$/.test(defRaw) ? defRaw : quoteDcfString(defRaw);
          }
        } else if (f.type === "multiselect") {
          baseType = "[string]";
          const items = parseMultiValue(defRaw);
          if (items.length > 0) defExpr = `[${items.map(quoteDcfString).join(", ")}]`;
        } else if (f.type === "number" || f.type === "currency") {
          baseType = "f64";
          if (/^-?\d+(\.\d+)?$/.test(defRaw)) defExpr = defRaw;
        } else if (f.type === "checkbox") {
          baseType = "bool";
          if (defRaw === "true") defExpr = "true";
        } else if (f.type === "date") {
          formatSuffix = " format date";
          if (/^\d{4}-\d{2}-\d{2}$/.test(defRaw)) defExpr = quoteDcfString(defRaw);
        } else if (f.type === "url") {
          formatSuffix = " format url";
          if (defRaw) defExpr = quoteDcfString(defRaw);
        } else if (f.type === "email") {
          formatSuffix = " format email";
          if (defRaw) defExpr = quoteDcfString(defRaw);
        } else if (f.type === "relation") {
          baseType = "i64";
          if (/^\d+$/.test(defRaw)) defExpr = defRaw;
        } else if (defRaw) {
          defExpr = /^[A-Za-z0-9_.-]+$/.test(defRaw) ? defRaw : quoteDcfString(defRaw);
        }
        const optMark = defExpr ? "" : "?";
        lines.push(`${cleanName}${optMark}: ${baseType}${defExpr ? ` = ${defExpr}` : ""}${formatSuffix}`);
      }
      schemaDcf = lines.join("\n") || "notes?: string";
    } else {
      schemaDcf = buildModelSchemaFromFields([], extraCols);
    }

    try {
      // Save globally so the graduated Model can immediately be reused across collections & pages.
      const saved = await client().upsertModel(ws.id, modelName, schemaDcf, null);
      setModels((prev) =>
        [...prev.filter((m) => m.id !== saved.id), saved].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
      const form = await client().getModelForm(ws.id, saved.name, saved.scope_node_id);
      setFormsByModelId((prev) => ({ ...prev, [saved.id]: form }));

      // Attach the newly created Model to all existing rows in this collection so none disappear.
      const localNodes = deps.nodes ? deps.nodes() : Array.from(nodesById().values());
      const existingRows = resolveCollectionNodes(block, localNodes, allBlocks());
      const updatedIds = new Set<number>();
      for (const row of existingRows) {
        if (!row.models.includes(saved.name)) {
          const nextModels = [...row.models, saved.name];
          await client().updateNode(ws.id, row.id, { models: nextModels });
          updatedIds.add(row.id);
        }
      }
      if (updatedIds.size > 0) {
        setNodes((prev) =>
          prev.map((n) =>
            updatedIds.has(n.id) && !n.models.includes(saved.name)
              ? { ...n, models: [...n.models, saved.name] }
              : n,
          ),
        );
      }

      const nextCfg: Record<string, string> = { ...cfg, model: saved.name, models: saved.name };
      delete nextCfg.fields_json;
      delete nextCfg.extra_fields;
      await commitBlock({ ...block, config_dcf: encodeFlatDcf(nextCfg) });
      showToast(
        updatedIds.size > 0
          ? `Saved "${saved.name}" Model and attached it to ${updatedIds.size} ${updatedIds.size === 1 ? "page" : "pages"}`
          : `Saved "${saved.name}" Model`,
      );
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleCreatePresetModel(presetId: string, node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const built = buildPresetModelSchema(presetId);
    if (!built) return;
    try {
      const saved = await client().upsertModel(ws.id, built.name, built.schemaDcf, null);
      setModels((prev) =>
        [...prev.filter((m) => m.id !== saved.id), saved].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
      const form = await client().getModelForm(ws.id, saved.name, saved.scope_node_id);
      setFormsByModelId((prev) => ({ ...prev, [saved.id]: form }));
      if (!node.models.includes(saved.name)) {
        const nextModels = [...node.models, saved.name];
        const targetId = await waitForRealNodeId(node.id);
        if (targetId === null) return;
        const updated = await client().updateNode(ws.id, targetId, { models: nextModels });
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      }
      showToast(`Created & attached "${saved.name}" Model`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handlePromoteChecklistLine(node: TrackrNode, lineText: string, lineIdx: number) {
    const ws = workspace();
    if (!ws) return;
    // A top-level page keeps the promoted item as its own child.
    const targetParentId = node.parent_id ?? node.id;
    const colBlock = allBlocks().find(
      (b) => b.container_id === targetParentId && b.kind === "collection",
    );
    const colCfg = colBlock ? parseFlatDcf(colBlock.config_dcf) : {};
    const colModel = colCfg.model?.trim() || "";
    try {
      const created = await client().createNode(ws.id, {
        title: lineText,
        parent_id: targetParentId,
        body_md: "",
        models: colModel ? [colModel] : [],
        props: colModel ? resolveDefaultProps(formsByModel()[colModel]) : {},
      });
      setNodes((prev) => [...prev, created]);
      const lines = node.body_md.split("\n");
      if (lines[lineIdx] !== undefined) {
        lines[lineIdx] = lines[lineIdx].replace(lineText, `[[${created.title}]]`);
        void handleQuickBodyChange(node, lines.join("\n"));
      }
      showToast(`Promoted "${created.title}" to a collection page`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  // The focused pane follows a page switched to a layout, canvas or collection
  // view (the tab keeps showing the same page; it may just not have been there).
  function showInFocusedPane(node: TrackrNode) {
    const ft = focusedTab();
    if (ft?.containerId === node.id && ft.expandedBlockId === null && ft.containerTab === "page") return;
    patchFocusedPaneTab({ containerId: node.id, containerTab: "page", expandedBlockId: null });
  }

  // The nearest page above this one that the sidebar tree lists (rows are not in it).
  function nearestTreeParentId(node: TrackrNode): number | null {
    const byId = nodesById();
    let pid = node.parent_id;
    let guard = 0;
    while (pid !== null && guard < 16) {
      const p = byId.get(pid);
      if (!p) break;
      if (!isRow(p) && p.id !== node.id) return p.id;
      pid = p.parent_id;
      guard++;
    }
    return null;
  }

  /** The view a page shows in now. */
  function shownView(node: TrackrNode): PageView {
    if (isCanvasPageNode(node)) return "canvas";
    if (isCollectionPage(node)) return "collection";
    return "text";
  }

  /** Switches a page to any view from the view picker; the tab follows the page. */
  async function handleSwitchView(node: TrackrNode, target: PageView) {
    const current = shownView(node);
    if (current === target) return;
    const blocked = viewSwitchBlocked(current, target, node.body_md);
    if (blocked) {
      showToast(blocked);
      return;
    }
    setNodeSettingsId(null);
    setExpandedBlockId(null);
    // An empty diagram still keeps its (empty) canvas data in the body; the text stays.
    if (current === "canvas") {
      const prose = splitCanvasBody(node.body_md).prose;
      if (prose !== node.body_md) await handleQuickBodyChange(node, prose);
    }
    const fresh = nodesById().get(node.id) ?? node;
    if (target === "collection") {
      const parentContId = nearestTreeParentId(node);
      if (parentContId !== null) setExpanded((prev) => ({ ...prev, [parentContId]: true }));
    }
    if (peekNode()?.id !== node.id) showInFocusedPane(node);
    showToast(`Switched "${node.title}" → ${VIEW_NAMES[target]} view`);
    await handleViewChange(fresh, target);
  }

  /** Sets a page's view ("" = the default where it lives), with undo. */
  async function handleViewChange(node: TrackrNode, view: PageView | "") {
    const ws = workspace();
    if (!ws) return;
    const prevView = node.view_mode;
    const apply = async (v: string, props?: Record<string, PropValue | null>) => {
      const curId = resolveNodeId(node.id);
      setNodes((prev) => prev.map((n) => (n.id === curId || n.id === node.id ? { ...n, view_mode: v } : n)));
      const targetId = await waitForRealNodeId(node.id);
      if (targetId === null) return;
      const r = await client().updateNode(ws.id, targetId, { view_mode: v, ...(props ? { props } : {}) });
      setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
      // Core gives a page switched to collection its table.
      if (r.view_mode === "collection") await deps.refreshPageBlocks(ws.id, targetId);
    };
    try {
      await apply(view);
      markLocalMutation();
      if (prevView !== view) {
        pushHistory({
          label: `Change the view of "${node.title}"`,
          undo: () => apply(prevView),
          redo: () => apply(view),
        });
      }
    } catch (e) {
      setNodes((prev) => prev.map((n) => (n.id === node.id ? node : n)));
      showToast(`Could not change the view: ${(e as Error).message}`);
    }
  }

  type PendingPropBatch = {
    wsId: number;
    nodeId: number;
    baseNode: TrackrNode;
    patch: Record<string, PropValue>;
    prevPatch: Record<string, PropValue>;
    mirrorPatch: Map<number, Record<string, PropValue>>;
    mirrorPrevPatch: Map<number, Record<string, PropValue>>;
    rollNextDate?: string;
    promise: Promise<void>;
    resolve: () => void;
  };
  const pendingPropBatches = new Map<string, PendingPropBatch>();

  function applyMirrorMapToNodes(
    nodeId: number,
    selfPatch: Record<string, PropValue>,
    mirrorMap: Map<number, Record<string, PropValue>>,
  ) {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id === nodeId) return { ...n, props: { ...n.props, ...selfPatch } };
        const mPatch = mirrorMap.get(n.id);
        return mPatch ? { ...n, props: { ...n.props, ...mPatch } } : n;
      }),
    );
  }

  function reconcileServerPropUpdate(prev: TrackrNode[], updated: TrackrNode): TrackrNode[] {
    let idx = -1;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i].id === updated.id) {
        idx = i;
        break;
      }
    }
    if (idx < 0) return prev;
    const cur = prev[idx];
    if (
      cur.title === updated.title &&
      cur.parent_id === updated.parent_id &&
      cur.kind === updated.kind &&
      cur.view_mode === updated.view_mode &&
      shallowArrayEqual(cur.models, updated.models) &&
      shallowRecordEqual(cur.props, updated.props)
    ) {
      // Optimistic state already matches the server response; update timestamp in place
      // to avoid cloning the entire N-node array a second time per click.
      (cur as { updated_at: string }).updated_at = updated.updated_at;
      return prev;
    }
    const next = prev.slice();
    next[idx] = updated;
    return next;
  }

  async function executePropsBatch(
    wsId: number,
    baseNode: TrackrNode,
    patch: Record<string, PropValue>,
    prevPatch: Record<string, PropValue>,
    mirrorPatch: Map<number, Record<string, PropValue>>,
    mirrorPrevPatch: Map<number, Record<string, PropValue>>,
    rollNextDate?: string,
  ) {
    const keys = Object.keys(patch);
    if (keys.length === 0) return;
    try {
      const targetId = await waitForRealNodeId(baseNode.id);
      if (targetId === null) return;
      const updated = await client().updateNode(wsId, targetId, { props: patch });
      setNodes((prev) => reconcileServerPropUpdate(prev, updated));
      markLocalMutation();
      const changed = keys.some((k) => baseNode.props[k] !== patch[k]);
      if (changed) {
        const label = rollNextDate
          ? `Rolled "${baseNode.title}" to ${rollNextDate}`
          : keys.length === 1
            ? `Set ${keys[0]} on "${baseNode.title}"`
            : `Updated ${keys.join(", ")} on "${baseNode.title}"`;
        pushHistory({
          label,
          undo: async () => {
            const rid = resolveNodeId(targetId);
            applyMirrorMapToNodes(rid, prevPatch, mirrorPrevPatch);
            const r = await client().updateNode(wsId, rid, { props: prevPatch });
            setNodes((prev) => reconcileServerPropUpdate(prev, r));
          },
          redo: async () => {
            const rid = resolveNodeId(targetId);
            applyMirrorMapToNodes(rid, patch, mirrorPatch);
            const r = await client().updateNode(wsId, rid, { props: patch });
            setNodes((prev) => reconcileServerPropUpdate(prev, r));
          },
        });
        if (rollNextDate) {
          showToast(`↻ Rolled "${baseNode.title}" forward to ${rollNextDate}`, true);
        }
      }
    } catch (e) {
      if (isNetworkLikeError(e)) {
        for (const [k, v] of Object.entries(patch)) {
          queueOfflinePropEdit(client().baseUrl, wsId, resolveNodeId(baseNode.id), k, v, baseNode.updated_at, baseNode.props);
        }
        showToast("Saved offline — will sync when online");
        return;
      }
      // Rollback cleanly if validation failed (including mirrored two-way targets)
      applyMirrorMapToNodes(resolveNodeId(baseNode.id), prevPatch, mirrorPrevPatch);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleQuickPropsChange(node: TrackrNode, rawPatch: Record<string, PropValue>) {
    const ws = workspace();
    if (!ws) return;
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      return;
    }
    const entries = Object.entries(rawPatch);
    if (entries.length === 0) return;

    const batchKey = `${ws.id}:${node.id}`;
    let batch = pendingPropBatches.get(batchKey);
    if (!batch) {
      let resolveFn!: () => void;
      const promise = new Promise<void>((res) => {
        resolveFn = res;
      });
      batch = {
        wsId: ws.id,
        nodeId: node.id,
        baseNode: node,
        patch: {},
        prevPatch: {},
        mirrorPatch: new Map(),
        mirrorPrevPatch: new Map(),
        promise,
        resolve: resolveFn,
      };
      pendingPropBatches.set(batchKey, batch);
      const currentBatch = batch;
      queueMicrotask(() => {
        pendingPropBatches.delete(batchKey);
        void executePropsBatch(
          currentBatch.wsId,
          currentBatch.baseNode,
          currentBatch.patch,
          currentBatch.prevPatch,
          currentBatch.mirrorPatch,
          currentBatch.mirrorPrevPatch,
          currentBatch.rollNextDate,
        ).finally(() => currentBatch.resolve());
      });
    }

    const mergedNow: Record<string, PropValue> = {};
    for (const [k, v] of entries) {
      const roll = computeRecurringCompletionPatch(batch.baseNode, k, v);
      const subPatch: Record<string, PropValue> = roll ? roll.patch : { [k]: v };
      if (roll) batch.rollNextDate = roll.nextDate;
      for (const [sk, sv] of Object.entries(subPatch)) {
        if (!(sk in batch.prevPatch)) {
          batch.prevPatch[sk] = batch.baseNode.props[sk] !== undefined ? batch.baseNode.props[sk] : "";
        }
        batch.patch[sk] = sv;
        mergedNow[sk] = sv;
      }
    }

    // Optimistic UI update on frame 0 (including collection-scoped Two-Way Relation mirroring!)
    const mirrorDeltas = new Map<number, Record<string, PropValue>>();
    type ScopedTwoWayRule = { reverseField: string; reverseBlockId?: number };
    const twoWayRules = new Map<string, ScopedTwoWayRule[]>();
    const curBlocks = allBlocks();
    const candidateTwoWayBlocks: PageBlock[] = [];
    for (let i = 0; i < curBlocks.length; i++) {
      const blk = curBlocks[i];
      if (blk.kind === "collection" && blk.config_dcf && blk.config_dcf.includes("twoWay")) {
        candidateTwoWayBlocks.push(blk);
      }
    }

    if (candidateTwoWayBlocks.length > 0) {
      const curNodesList = deps.nodes ? deps.nodes() : Array.from(nodesById().values());
      const blocksById = new Map<number, PageBlock>(curBlocks.map((b) => [b.id, b]));
      const collectionMemberIds = new Map<number, Set<number>>();
      const membersOfBlock = (blk: PageBlock): Set<number> => {
        let cached = collectionMemberIds.get(blk.id);
        if (!cached) {
          cached = new Set(resolveCollectionNodes(blk, curNodesList, curBlocks).map((n) => n.id));
          collectionMemberIds.set(blk.id, cached);
        }
        return cached;
      };

      for (const blk of candidateTwoWayBlocks) {
        const rawFields = parseFlatDcfReadonly(blk.config_dcf).fields_json;
        if (!rawFields || !rawFields.includes("twoWay")) continue;
        // Scope two-way rules to collections that actually contain the edited node.
        if (!membersOfBlock(blk).has(node.id)) continue;
        for (const f of parseCollectionFields({ fields_json: rawFields })) {
          if (f.type === "relation" && f.twoWay && f.reverseField?.trim()) {
            let revField = f.reverseField.trim();
            const revBlockId =
              typeof f.reverseBlockId === "number" && f.reverseBlockId > 0
                ? f.reverseBlockId
                : undefined;
            if (revBlockId !== undefined) {
              const targetBlk = blocksById.get(revBlockId);
              if (!targetBlk || targetBlk.kind !== "collection") continue;
              const targetFields = parseCollectionFields(parseFlatDcfReadonly(targetBlk.config_dcf));
              const reciprocal = targetFields.find(
                (tf) =>
                  tf.type === "relation" &&
                  tf.twoWay &&
                  tf.reverseBlockId === blk.id &&
                  (tf.reverseField ?? "").trim() === f.name,
              );
              if (reciprocal?.name?.trim()) revField = reciprocal.name.trim();
            }
            const list = twoWayRules.get(f.name) ?? [];
            if (!list.some((r) => r.reverseField === revField && r.reverseBlockId === revBlockId)) {
              list.push({ reverseField: revField, reverseBlockId: revBlockId });
            }
            twoWayRules.set(f.name, list);
          }
        }
      }
      if (twoWayRules.size > 0) {
        const parseRel = (v: PropValue | undefined): number[] => {
          if (v === undefined || v === null || v === "") return [];
          return String(v)
            .split(",")
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isFinite(n) && n > 0);
        };
        const fmtRel = (ids: number[]): PropValue =>
          ids.length === 0 ? "" : ids.length === 1 ? ids[0] : ids.join(",");
        const recordMirror = (target: TrackrNode, rev: string, nextRelVal: PropValue) => {
          const prevMap = batch!.mirrorPrevPatch.get(target.id) ?? {};
          if (!(rev in prevMap)) {
            prevMap[rev] = target.props[rev] !== undefined ? target.props[rev] : "";
            batch!.mirrorPrevPatch.set(target.id, prevMap);
          }
          const nextMap = batch!.mirrorPatch.get(target.id) ?? {};
          nextMap[rev] = nextRelVal;
          batch!.mirrorPatch.set(target.id, nextMap);
          mirrorDeltas.set(target.id, { ...(mirrorDeltas.get(target.id) ?? {}), [rev]: nextRelVal });
        };
        for (const [k, nextVal] of Object.entries(mergedNow)) {
          const rules = twoWayRules.get(k);
          if (!rules) continue;
          const prevIds = new Set(parseRel(node.props[k]));
          const nextIds = new Set(parseRel(nextVal));
          for (const rule of rules) {
            const rev = rule.reverseField;
            const targetBlk =
              rule.reverseBlockId !== undefined ? blocksById.get(rule.reverseBlockId) : undefined;
            const targetMembers = targetBlk ? membersOfBlock(targetBlk) : null;
            for (const tid of nextIds) {
              if (prevIds.has(tid) || (tid === node.id && rev === k)) continue;
              if (targetMembers && !targetMembers.has(tid)) continue;
              const target = nodesById().get(tid);
              if (!target) continue;
              const cur = parseRel(mirrorDeltas.get(tid)?.[rev] ?? target.props[rev]);
              if (!cur.includes(node.id)) cur.push(node.id);
              recordMirror(target, rev, fmtRel(cur));
            }
            for (const tid of prevIds) {
              if (nextIds.has(tid) || (tid === node.id && rev === k)) continue;
              if (targetMembers && !targetMembers.has(tid)) continue;
              const target = nodesById().get(tid);
              if (!target) continue;
              const cur = parseRel(mirrorDeltas.get(tid)?.[rev] ?? target.props[rev]).filter(
                (id) => id !== node.id,
              );
              recordMirror(target, rev, fmtRel(cur));
            }
          }
        }
      }
    }

    applyMirrorMapToNodes(node.id, mergedNow, mirrorDeltas);
    return batch.promise;
  }

  async function handleQuickPropChange(node: TrackrNode, key: string, val: PropValue) {
    return handleQuickPropsChange(node, { [key]: val });
  }

  // Fast case-insensitive check for whether a markdown body contains a [[from]] / [[from|alias]] /
  // [[from#heading]] / [[from#^block]] wikilink referencing `fromLow`.
  function bodyReferencesWikilink(body: string | undefined, fromLow: string): boolean {
    if (!body || !fromLow || !body.includes("[[")) return false;
    if (!body.toLowerCase().includes(fromLow)) return false;
    for (const target of extractWikilinks(body)) {
      if (target.trim().toLowerCase() === fromLow) return true;
    }
    return false;
  }

  // Runs `worker` across `items` with at most `concurrency` in-flight promises at a time.
  async function runWithConcurrency<T>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T) => Promise<void>,
  ): Promise<void> {
    if (items.length === 0) return;
    const limit = Math.max(1, Math.min(concurrency, items.length));
    let cursor = 0;
    const runners: Promise<void>[] = [];
    for (let i = 0; i < limit; i++) {
      runners.push(
        (async () => {
          while (cursor < items.length) {
            const idx = cursor++;
            await worker(items[idx]);
          }
        })(),
      );
    }
    await Promise.all(runners);
  }

  // Rewrites [[from]] links to [[to]] on the server. Each body is fetched fresh right before
  // it is rewritten (the local cache can be stale while an editor is focused), so edits made
  // elsewhere are kept. A node that changes between the fetch and the write is retried once,
  // then skipped. Nodes with a queued local save are rewritten from that newer text instead.
  async function rewriteLinksOnServer(
    wsId: number,
    from: string,
    to: string,
    onlyIds?: ReadonlySet<number>,
  ): Promise<{ ids: number[]; links: number; skipped: number }> {
    const fromLow = from.trim().toLowerCase();
    if (!fromLow) return { ids: [], links: 0, skipped: 0 };

    let candidateIds: number[];
    if (onlyIds) {
      candidateIds = [...onlyIds];
    } else {
      const candidateSet = new Set<number>();
      const localNodes = deps.nodes ? deps.nodes() : Array.from(nodesById().values());
      const hasOmittedBodies = localNodes.some((n) => n.body_omitted);

      // 1. O(1) lookup against the local wikilink backlink index + any queued local saves.
      if (localNodes.length > 0) {
        const hits = getWikilinkBacklinkIndex(localNodes).get(fromLow);
        if (hits) {
          for (const h of hits) {
            if (h.propKey === null && !isTrashedNode(h.node)) {
              candidateSet.add(h.node.id);
            }
          }
        }
        for (const n of localNodes) {
          if (isTrashedNode(n) || candidateSet.has(n.id)) continue;
          const queued = bodySaves.latestBody(`${wsId}:${n.id}`);
          if (queued !== undefined && bodyReferencesWikilink(queued, fromLow)) {
            candidateSet.add(n.id);
          }
        }
      }

      // 2. When bodies are lazily omitted (large vaults) or local cache is empty, ask the server
      //    for matching candidates via `searchNodes` instead of downloading the entire vault.
      if (localNodes.length === 0 || hasOmittedBodies) {
        try {
          const searchRes = await client().searchNodes(wsId, from, 500);
          for (const n of searchRes.nodes) {
            if (isTrashedNode(n)) continue;
            if (n.body_omitted || bodyReferencesWikilink(n.body_md, fromLow)) {
              candidateSet.add(n.id);
            }
          }
        } catch {
          // Fallback for older servers without /search: list nodes but strictly filter by `from`.
          const listed = await client().listNodes(wsId);
          for (const n of listed.nodes) {
            if (isTrashedNode(n)) continue;
            if (n.body_omitted || bodyReferencesWikilink(n.body_md, fromLow)) {
              candidateSet.add(n.id);
            }
          }
        }
      }

      candidateIds = [...candidateSet];
    }

    const { rewriteWikilinksInMarkdown } = await import("../markdownHelpers");
    const ids: number[] = [];
    let links = 0;
    let skipped = 0;
    const RENAME_CONCURRENCY = 6;
    await runWithConcurrency(candidateIds, RENAME_CONCURRENCY, async (id) => {
      const key = `${wsId}:${id}`;
      // A node with a queued local save: rewrite that newer text and queue it after.
      const rewriteQueued = () => {
        const queued = bodySaves.latestBody(key);
        if (queued === undefined) return false;
        const res = rewriteWikilinksInMarkdown(queued, from, to);
        if (res.count > 0) {
          ids.push(id);
          links += res.count;
          void saveBody(wsId, id, res.next);
        }
        return true;
      };
      if (rewriteQueued()) return;
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const fresh = await client().getNode(wsId, id);
          const res = rewriteWikilinksInMarkdown(fresh.body_md, from, to);
          if (res.count === 0) return;
          const check = await client().getNode(wsId, id);
          if (rewriteQueued()) return;
          if (check.updated_at !== fresh.updated_at || check.body_md !== fresh.body_md) continue;
          const updated = await client().updateNode(wsId, id, { body_md: res.next });
          setRawNodes((prev) =>
            prev.map((n) =>
              n.id === updated.id ? { ...n, body_md: updated.body_md, updated_at: updated.updated_at } : n,
            ),
          );
          ids.push(id);
          links += res.count;
          return;
        }
      } catch {
        // Counted as skipped below; the rename itself still stands.
      }
      skipped++;
    });
    return { ids, links, skipped };
  }

  async function handleQuickRename(node: TrackrNode, nextTitle: string) {
    const ws = workspace();
    if (!ws || !nextTitle.trim() || nextTitle.trim() === node.title) return;
    const prevTitle = node.title;
    const clean = nextTitle.trim();
    const unsafe = wikilinkUnsafeTitleChars(clean);
    if (unsafe.length > 0) {
      setGlobalError(
        `Page titles can't contain ${unsafe.join(" ")} because [[links]] use them. "${prevTitle}" was not renamed.`,
      );
      return;
    }

    const setTitle = (title: string) => {
      const resolvedId = resolveNodeId(node.id);
      setRawNodes((prev) =>
        prev.map((n) => (n.id === node.id || n.id === resolvedId ? { ...n, title } : n)),
      );
    };
    const renameOnServer = async (from: string, to: string, onlyIds?: ReadonlySet<number>) => {
      setTitle(to);
      let targetId: number | null = null;
      try {
        targetId = await waitForRealNodeId(node.id);
        if (targetId === null) {
          return { ids: [] as number[], links: 0, skipped: 0 };
        }
        const updatedSelf = await client().updateNode(ws.id, targetId, { title: to });
        setRawNodes((prev) =>
          prev.map((n) =>
            n.id === updatedSelf.id
              ? { ...n, title: updatedSelf.title, updated_at: updatedSelf.updated_at }
              : n,
          ),
        );
      } catch (e) {
        if (isNetworkLikeError(e)) {
          const resolvedId = targetId ?? resolveNodeId(node.id);
          if (resolvedId > 0) {
            queueOfflineTitleEdit(client().baseUrl, ws.id, resolvedId, { title: to }, node.updated_at);
            showToast(`Renamed "${to}" offline — will sync when reconnected`);
            return { ids: [] as number[], links: 0, skipped: 0 };
          }
        }
        setTitle(from);
        throw e;
      }
      return rewriteLinksOnServer(ws.id, from, to, onlyIds);
    };
    const reportSkipped = (to: string, from: string, skipped: number) => {
      if (skipped === 0) return false;
      setGlobalError(
        `Renamed to "${to}", but ${skipped} page${skipped === 1 ? "" : "s"} couldn't be updated and still link to "${from}".`,
      );
      return true;
    };

    try {
      const result = await renameOnServer(prevTitle, clean);
      const changedIds = new Set(result.ids);
      pushHistory({
        label:
          result.links > 0 ? `Rename "${prevTitle}" (${result.links} links)` : `Rename "${prevTitle}"`,
        undo: async () => {
          const r = await renameOnServer(clean, prevTitle, changedIds);
          reportSkipped(prevTitle, clean, r.skipped);
        },
        redo: async () => {
          const r = await renameOnServer(prevTitle, clean, changedIds);
          reportSkipped(clean, prevTitle, r.skipped);
        },
      });

      if (!reportSkipped(clean, prevTitle, result.skipped) && result.links > 0) {
        showToast(
          `Renamed to "${clean}" · updated ${result.links} link${result.links === 1 ? "" : "s"}`,
          true,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function rewriteIncomingWikilinks(
    oldTitle: string,
    newTitle: string,
  ): Promise<{ ids: number[]; links: number; skipped: number }> {
    const ws = workspace();
    if (!ws) return { ids: [], links: 0, skipped: 0 };
    return rewriteLinksOnServer(ws.id, oldTitle, newTitle);
  }

  return {
    updateNodeClearProps, handlePromoteCollectionToModel, handleCreatePresetModel, handlePromoteChecklistLine,
    handleSwitchView, handleQuickPropChange, handleQuickPropsChange, handleQuickRename,
    rewriteIncomingWikilinks,
  };
}
