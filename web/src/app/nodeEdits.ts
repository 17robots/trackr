// Editing a page in place: title renames that rewrite [[links]], property and
// view changes with undo, switching between page and layout view, and promoting
// checklist lines or collection fields.

import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  isTrashedNode,
  parseCollectionFields,
  parseFlatDcf,
  parseMultiValue,
  resolveDefaultProps,
  type ContainerBlock,
  type Model,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { isCanvasPageNode } from "../canvasDiagram";
import { rewriteWikilinksInMarkdown, wikilinkUnsafeTitleChars } from "../markdownHelpers";
import { isCollectionPage, VIEW_NAMES, viewSwitchBlocked, type PageView } from "../pageView";
import type { WorkspaceTab } from "../workspacePrefs";
import type { BodySaveQueue } from "./bodySaveQueue";
import type { HistoryEntry, PeekState } from "./modalState";
import { isSidebarContainer, type NodesUpdate } from "./workspaceHelpers";

export interface NodeEditDeps {
  client: () => TrackrClient;
  workspace: Accessor<Workspace | null>;
  models: Accessor<Model[]>;
  setModels: Setter<Model[]>;
  setFormsByModelId: Setter<Record<number, ModelForm>>;
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  activeContainerId: () => number | null;
  rootContainers: Accessor<TrackrNode[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  setNodes: (next: NodesUpdate) => void;
  handleQuickBodyChange: (node: TrackrNode, nextBody: string) => Promise<void>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setNodeSettingsId: Setter<number | null>;
  setExpandedBlockId: (next: number | null) => void;
  collectionDefaultSurfaceForNode: (node: TrackrNode | null | undefined, sourceBlockId?: number) => "doc" | "grid" | null;
  setExpanded: Setter<Record<number, boolean>>;
  patchFocusedPaneTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  focusedTab: () => WorkspaceTab | null;
  peekNode: () => TrackrNode | null;
  setPeekState: Setter<PeekState | null>;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  markLocalMutation: () => void;
  pushHistory: (entry: HistoryEntry) => void;
  bodySaves: BodySaveQueue<TrackrNode>;
  saveBody: (wsId: number, nodeId: number, body: string) => Promise<TrackrNode | null>;
  setRawNodes: Setter<TrackrNode[]>;
}

export function createNodeEditActions(deps: NodeEditDeps) {
  const {
    client, workspace, models, setModels, setFormsByModelId, commitBlock, showToast, setGlobalError,
    activeContainerId, rootContainers, allBlocks, formsByModel, setNodes, handleQuickBodyChange,
    nodesById, setNodeSettingsId, setExpandedBlockId, collectionDefaultSurfaceForNode, setExpanded,
    patchFocusedPaneTab, focusedTab, peekNode, setPeekState, isLayoutSurface, markLocalMutation,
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
    let updated = await client().updateNode(wsId, nodeId, patch);
    // Pre-restart fallback: if an older server binary ignores JSON null in props, clear to "" so filters stay clean.
    const stuckKeys = clearedKeys.filter((k) => String(updated.props?.[k] ?? "").trim() !== "");
    if (stuckKeys.length > 0) {
      const fallbackProps: Record<string, PropValue> = {};
      for (const k of stuckKeys) fallbackProps[k] = "";
      updated = await client().updateNode(wsId, nodeId, { props: fallbackProps });
    }
    return updated;
  }

  async function handlePromoteCollectionToModel(block: ContainerBlock) {
    const ws = workspace();
    if (!ws) return;
    const cfg = parseFlatDcf(block.config_dcf);
    const localFields = parseCollectionFields(cfg);
    if (localFields.length === 0) return;
    const baseSlug = (cfg.title || "collection")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "collection";
    let modelName = baseSlug;
    let suffix = 2;
    while (models().some((m) => m.name === modelName)) {
      modelName = `${baseSlug}_${suffix}`;
      suffix += 1;
    }
    const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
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
            ? choices.map((c) => (/^[A-Za-z0-9_.-]+$/.test(c) ? c : q(c))).join(" | ")
            : "string";
        if (defRaw && (choices.length === 0 || choices.includes(defRaw))) {
          defExpr = /^[A-Za-z0-9_.-]+$/.test(defRaw) ? defRaw : q(defRaw);
        }
      } else if (f.type === "multiselect") {
        baseType = "[string]";
        const items = parseMultiValue(defRaw);
        if (items.length > 0) defExpr = `[${items.map(q).join(", ")}]`;
      } else if (f.type === "number") {
        baseType = "f64";
        if (/^-?\d+(\.\d+)?$/.test(defRaw)) defExpr = defRaw;
      } else if (f.type === "checkbox") {
        baseType = "bool";
        if (defRaw === "true") defExpr = "true";
      } else if (f.type === "date") {
        formatSuffix = " format date";
        if (/^\d{4}-\d{2}-\d{2}$/.test(defRaw)) defExpr = q(defRaw);
      } else if (f.type === "url") {
        formatSuffix = " format url";
        if (defRaw) defExpr = q(defRaw);
      } else if (f.type === "email") {
        formatSuffix = " format email";
        if (defRaw) defExpr = q(defRaw);
      } else if (f.type === "relation") {
        baseType = "i64";
        if (/^\d+$/.test(defRaw)) defExpr = defRaw;
      } else if (defRaw) {
        defExpr = /^[A-Za-z0-9_.-]+$/.test(defRaw) ? defRaw : q(defRaw);
      }
      const optMark = defExpr ? "" : "?";
      lines.push(`${cleanName}${optMark}: ${baseType}${defExpr ? ` = ${defExpr}` : ""}${formatSuffix}`);
    }
    const schemaDcf = lines.join("\n") || "notes?: string";
    try {
      const scopeId = block.container_id || null;
      const saved = await client().upsertModel(ws.id, modelName, schemaDcf, scopeId);
      const rest = models().filter((m) => m.id !== saved.id);
      setModels([...rest, saved].sort((a, b) => a.name.localeCompare(b.name)));
      const form = await client().getModelForm(ws.id, saved.name, saved.scope_node_id);
      setFormsByModelId((prev) => ({ ...prev, [saved.id]: form }));
      const nextCfg: Record<string, string> = { ...cfg, model: saved.name };
      delete nextCfg.fields_json;
      await commitBlock({ ...block, config_dcf: encodeFlatDcf(nextCfg) });
      showToast(`Promoted to model "${saved.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handlePromoteChecklistLine(node: TrackrNode, lineText: string, lineIdx: number) {
    const ws = workspace();
    if (!ws) return;
    const targetParentId = node.parent_id ?? activeContainerId() ?? rootContainers()[0]?.id ?? null;
    if (targetParentId === null) return;
    const colBlock = allBlocks().find(
      (b) => b.container_id === targetParentId && b.kind === "collection",
    );
    const colCfg = colBlock ? parseFlatDcf(colBlock.config_dcf) : {};
    const colModel = colCfg.model?.trim() || "";
    try {
      const created = await client().createNode(ws.id, {
        title: lineText,
        kind: "item",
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
      showToast(`Promoted "${created.title}" to Collection item`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function nearestSidebarContainerParentId(node: TrackrNode): number | null {
    const byId = nodesById();
    let pid = node.parent_id;
    let guard = 0;
    while (pid !== null && guard < 16) {
      const p = byId.get(pid);
      if (!p) break;
      if (isSidebarContainer(p) && p.id !== node.id) return p.id;
      pid = p.parent_id;
      guard++;
    }
    return null;
  }

  async function handleSwitchSurface(node: TrackrNode, target: "doc" | "grid") {
    // Canvas and full-page collection pages keep their own view.
    if (isCanvasPageNode(node) || isCollectionPage(node)) return;
    setNodeSettingsId(null);
    setExpandedBlockId(null);
    // A row that matches its collection's row view keeps the default; any
    // other page states its view.
    const colSurface = collectionDefaultSurfaceForNode(node);
    const savedSurface = colSurface && target === colSurface ? "" : target;
    const staysSidebarContainer = savedSurface === "grid";

    if (target === "grid") {
      if (staysSidebarContainer) {
        const parentContId = nearestSidebarContainerParentId(node);
        if (parentContId !== null) {
          setExpanded((prev) => ({ ...prev, [parentContId]: true }));
        }
        // Update focused pane's tab immediately so switching feels instantaneous
        patchFocusedPaneTab({
          containerId: node.id,
          openNodeId: null,
          containerTab: "layout",
          expandedBlockId: null,
        });
      } else if (focusedTab()?.containerId === node.id) {
        const fallbackParentId =
          nearestSidebarContainerParentId(node) ??
          rootContainers().find((c) => c.id !== node.id)?.id ??
          activeContainerId();
        patchFocusedPaneTab({
          containerId: fallbackParentId ?? undefined,
          openNodeId: node.id,
          containerTab: "layout",
          expandedBlockId: null,
        });
      } else {
        patchFocusedPaneTab({
          openNodeId: node.id,
          containerTab: "layout",
          expandedBlockId: null,
        });
      }
    } else if (focusedTab()?.containerId === node.id) {
      const fallbackParentId =
        nearestSidebarContainerParentId(node) ??
        rootContainers().find((c) => c.id !== node.id)?.id ??
        activeContainerId();
      patchFocusedPaneTab({
        containerId: fallbackParentId ?? undefined,
        openNodeId: node.id,
        containerTab: "layout",
        expandedBlockId: null,
      });
    }
    showToast(
      target === "grid"
        ? `Switched "${node.title}" → Layout view (Alt+Shift+L)`
        : `Switched "${node.title}" → Page view (Alt+Shift+L)`,
    );
    await handleViewChange(node, savedSurface === "grid" ? "layout" : savedSurface === "doc" ? "text" : "");
  }

  /** The view a page shows in now. */
  function shownView(node: TrackrNode): PageView {
    if (isCanvasPageNode(node)) return "canvas";
    if (isCollectionPage(node)) return "collection";
    return isLayoutSurface(node) ? "layout" : "text";
  }

  /**
   * Switches a page to any view from the view picker. Text and layout go
   * through handleSwitchSurface; canvas and collection set the view directly,
   * and the tab follows the page like it does for layout.
   */
  async function handleSwitchView(node: TrackrNode, target: PageView) {
    const current = shownView(node);
    if (current === target) return;
    const blocked = viewSwitchBlocked(current, target, node.body_md);
    if (blocked) {
      showToast(blocked);
      return;
    }
    if ((current === "text" || current === "layout") && (target === "text" || target === "layout")) {
      await handleSwitchSurface(node, target === "layout" ? "grid" : "doc");
      return;
    }
    setNodeSettingsId(null);
    setExpandedBlockId(null);
    // An empty canvas still keeps its (empty) canvas data as its text; drop it.
    if (current === "canvas" && node.body_md.trim()) await handleQuickBodyChange(node, "");
    const fresh = nodesById().get(node.id) ?? node;
    if (target === "collection") {
      if (peekNode()?.id === node.id) setPeekState(null);
      const parentContId = nearestSidebarContainerParentId(node);
      if (parentContId !== null) setExpanded((prev) => ({ ...prev, [parentContId]: true }));
      patchFocusedPaneTab({ containerId: node.id, openNodeId: null, containerTab: "layout", expandedBlockId: null });
    } else if (focusedTab()?.containerId === node.id) {
      const fallbackParentId =
        nearestSidebarContainerParentId(node) ??
        rootContainers().find((c) => c.id !== node.id)?.id ??
        activeContainerId();
      patchFocusedPaneTab({
        containerId: fallbackParentId ?? undefined,
        openNodeId: node.id,
        containerTab: "layout",
        expandedBlockId: null,
      });
    } else if (peekNode()?.id !== node.id) {
      patchFocusedPaneTab({ openNodeId: node.id, containerTab: "layout", expandedBlockId: null });
    }
    showToast(`Switched "${node.title}" → ${VIEW_NAMES[target]} view`);
    await handleViewChange(fresh, target);
  }

  function toggleCurrentNodeSurface() {
    const ft = focusedTab();
    const target =
      peekNode() ??
      (ft
        ? ft.openNodeId !== null
          ? (nodesById().get(ft.openNodeId) ?? null)
          : (nodesById().get(ft.containerId) ?? null)
        : null);
    if (!target || isCanvasPageNode(target)) return;
    if (peekNode()) setPeekState(null);
    const nextSurface: "doc" | "grid" = isLayoutSurface(target) ? "doc" : "grid";
    void handleSwitchSurface(target, nextSurface);
  }

  /** Sets a page's view ("" = the default where it lives), with undo. */
  async function handleViewChange(node: TrackrNode, view: PageView | "") {
    const ws = workspace();
    if (!ws) return;
    const prevView = node.view_mode;
    // Pages saved before views existed keep their choice in _surface; clear it.
    const legacy = node.props._surface !== undefined ? { _surface: null } : undefined;
    const apply = async (v: string, props?: Record<string, PropValue | null>) => {
      setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, view_mode: v } : n)));
      const r = await client().updateNode(ws.id, node.id, { view_mode: v, ...(props ? { props } : {}) });
      setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
    };
    try {
      await apply(view, legacy);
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

  async function handleQuickPropChange(node: TrackrNode, key: string, val: PropValue) {
    const ws = workspace();
    if (!ws) return;
    const prevVal = node.props[key];
    const prevNode = node;
    // Optimistic UI update on frame 0!
    setNodes(
      (prev) => prev.map((n) => (n.id === node.id ? { ...n, props: { ...n.props, [key]: val } } : n)),
    );
    try {
      const updated = await client().updateNode(ws.id, node.id, { props: { [key]: val } });
      setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      markLocalMutation();
      if (prevVal !== val) {
        const undoVal: PropValue = prevVal !== undefined ? prevVal : "";
        pushHistory({
          label: `Set ${key} on "${node.title}"`,
          undo: async () => {
            setNodes(
              (prev) => prev.map((n) =>
                n.id === node.id ? { ...n, props: { ...n.props, [key]: undoVal } } : n,
              ),
            );
            const r = await client().updateNode(ws.id, node.id, { props: { [key]: undoVal } });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
          redo: async () => {
            setNodes(
              (prev) => prev.map((n) =>
                n.id === node.id ? { ...n, props: { ...n.props, [key]: val } } : n,
              ),
            );
            const r = await client().updateNode(ws.id, node.id, { props: { [key]: val } });
            setNodes((prev) => prev.map((n) => (n.id === r.id ? r : n)));
          },
        });
      }
    } catch (e) {
      // Rollback cleanly if validation failed
      setNodes((prev) => prev.map((n) => (n.id === prevNode.id ? prevNode : n)));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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
    const candidateIds = onlyIds
      ? [...onlyIds]
      : (await client().listNodes(wsId)).nodes
          .filter((n) => !isTrashedNode(n) && n.body_md?.includes("[["))
          .map((n) => n.id);
    const ids: number[] = [];
    let links = 0;
    let skipped = 0;
    await Promise.all(
      candidateIds.map(async (id) => {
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
      }),
    );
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

    const setTitle = (title: string) =>
      setRawNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, title } : n)));
    const renameOnServer = async (from: string, to: string, onlyIds?: ReadonlySet<number>) => {
      setTitle(to);
      try {
        const updatedSelf = await client().updateNode(ws.id, node.id, { title: to });
        setRawNodes((prev) =>
          prev.map((n) =>
            n.id === updatedSelf.id
              ? { ...n, title: updatedSelf.title, updated_at: updatedSelf.updated_at }
              : n,
          ),
        );
      } catch (e) {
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

  return {
    updateNodeClearProps, handlePromoteCollectionToModel, handlePromoteChecklistLine,
    handleSwitchSurface, handleSwitchView, toggleCurrentNodeSurface, handleQuickPropChange, handleQuickRename,
  };
}
