// New Item (Ctrl+N): resolves available collection targets and creates a page
// at a chosen location (workspace root, under a page, or inside a collection).

import type { Accessor, Setter } from "solid-js";
import {
  isTemplateNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseFlatDcf,
  resolveDefaultProps,
  type PageBlock,
  type PageTemplate,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { CaptureCollectionTarget } from "../paletteHelpers";
import type { createTemplateActions } from "./templateActions";
import type { NodesUpdate } from "./workspaceHelpers";
import type { PageView } from "../pageView";
import { newRowView } from "./rowViews";
import {
  markFreshNamedPage,
  mergeResolvedOptimisticNode,
  registerOptimisticCreate,
} from "./optimisticNodes";

export interface NewItemActionDeps {
  currentPageId: () => number | null;
  nodesById: Accessor<Map<number, TrackrNode>>;
  allBlocks: Accessor<PageBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  setNodes: (next: NodesUpdate) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  openNode: (n: TrackrNode) => void;
  takeOptimisticId?: () => number;
  reconcileOptimisticNodeId?: (oldId: number, newId: number) => void;
  setGlobalError?: Setter<string>;
  setAllBlocks: Setter<PageBlock[]>;
  recordRecent: (id: number) => void;
  pageTemplates: () => PageTemplate[];
  createFromTemplate: ReturnType<typeof createTemplateActions>["createFromTemplate"];
}

export function createNewItemActions(deps: NewItemActionDeps) {
  const {
    currentPageId, nodesById, allBlocks, formsByModel, workspace, client, setNodes,
    showToast, openNode, takeOptimisticId, reconcileOptimisticNodeId, setGlobalError, setAllBlocks, recordRecent, pageTemplates, createFromTemplate,
  } = deps;

  function allCollectionTargets(): CaptureCollectionTarget[] {
    const activeCid = currentPageId();
    const byId = nodesById();
    return allBlocks()
      .filter((b) => {
        if (b.kind !== "collection") return false;
        const owner = byId.get(b.container_id);
        return !owner || !isTemplateNode(owner);
      })
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const modelsRaw = (cfg.models || cfg.model || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const merged = mergeCollectionForm(
          modelsRaw[0] ? formsByModel()[modelsRaw[0]] : undefined,
          parseCollectionFields(cfg),
        );
        return {
          block: b,
          title: (cfg.title || "Collection").trim() || "Collection",
          containerId: b.container_id,
          containerTitle: byId.get(b.container_id)?.title ?? "Page",
          tag: (cfg.collection_tag || "").trim(),
          models: modelsRaw,
          fields: merged?.fields ?? [],
          defaultTemplateId: (cfg.default_template_id || "").trim() || undefined,
        };
      })
      .sort((a, b) => {
        const aLocal = a.containerId === activeCid ? 0 : 1;
        const bLocal = b.containerId === activeCid ? 0 : 1;
        if (aLocal !== bLocal) return aLocal - bLocal;
        return a.title.localeCompare(b.title);
      });
  }

  async function handleNewItemSubmit(opts: {
    title: string;
    body_md: string;
    view?: PageView | null;
    containerId: number | null;
    collectionBlockId: number | null;
    props?: Record<string, PropValue>;
    models?: string[];
    templateId?: string | null;
    openAfter?: boolean;
  }): Promise<TrackrNode | null> {
    const ws = workspace();
    if (!ws) return null;

    const targetCol =
      opts.collectionBlockId !== null
        ? allCollectionTargets().find((c) => c.block.id === opts.collectionBlockId) ?? null
        : null;

    const destParentId = targetCol ? targetCol.containerId : opts.containerId;
    const isCanvas = !targetCol && opts.view === "canvas";
    const isCollection = !targetCol && opts.view === "collection";
    const openAfter = opts.openAfter !== false;

    const tpl = opts.templateId ? (pageTemplates().find((t) => t.id === opts.templateId) ?? null) : null;
    if (tpl) {
      const made = await createFromTemplate(tpl, {
        parent: destParentId !== null ? (nodesById().get(destParentId) ?? null) : null,
        title: opts.title,
        collectionBlock: targetCol?.block,
        body: opts.body_md,
        props: opts.props ?? {},
        models: opts.models,
        view: isCanvas || isCollection ? (opts.view ?? null) : null,
        open: openAfter,
      });
      if (made) recordRecent(made.id);
      return made;
    }

    const modelsToAttach =
      opts.models && opts.models.length > 0
        ? opts.models
        : targetCol && targetCol.models.length > 0
          ? [targetCol.models[0]]
          : [];

    const mergedProps: Record<string, PropValue> = {
      ...(modelsToAttach[0] ? resolveDefaultProps(formsByModel()[modelsToAttach[0]]) : {}),
      ...(isCanvas ? { icon: "❖" } : {}),
      ...(targetCol?.tag ? { _collection: targetCol.tag } : {}),
      ...(opts.props ?? {}),
    };

    const viewMode: PageView | null = isCanvas
      ? "canvas"
      : isCollection
        ? "collection"
        : targetCol
          ? newRowView({ parent_id: destParentId, models: modelsToAttach, props: mergedProps }, allBlocks(), targetCol.block.id)
          : null;

    const isNamedTextPage = !isCanvas && !isCollection && !opts.title.trim().startsWith("Untitled");

    // Optimistic frame-0 open for plain text pages (no server-side collection/canvas block generation needed).
    if (openAfter && !isCanvas && !isCollection && !targetCol && takeOptimisticId && reconcileOptimisticNodeId) {
      const tempId = takeOptimisticId();
      const optimistic: TrackrNode = {
        id: tempId,
        workspace_id: ws.id,
        parent_id: destParentId,
        kind: "page",
        title: opts.title,
        body_md: opts.body_md,
        view_mode: "",
        updated_at: new Date().toISOString(),
        models: modelsToAttach,
        props: mergedProps,
      };
      if (isNamedTextPage) markFreshNamedPage(tempId);
      setNodes((prev) => [...prev, optimistic]);
      openNode(optimistic);
      const destLabel =
        destParentId !== null
          ? `${nodesById().get(destParentId)?.title ?? "Parent"}`
          : ws.name;
      showToast(`Created "${optimistic.title}" → ${destLabel}`);
      const createPromise = client()
        .createPage(ws.id, {
          title: opts.title,
          parent_id: destParentId,
          body_md: opts.body_md,
          models: modelsToAttach,
          props: mergedProps,
        })
        .then((made) => {
          const created = made.node;
          if (made.blocks.length > 0) setAllBlocks((prev) => [...prev, ...made.blocks]);
          if (made.pages.length > 0) setNodes((prev) => [...prev, ...made.pages]);
          setNodes((prev) =>
            prev.map((n) => (n.id === tempId ? mergeResolvedOptimisticNode(n, optimistic, created) : n)),
          );
          reconcileOptimisticNodeId(tempId, created.id);
          recordRecent(created.id);
          return created.id;
        })
        .catch((e) => {
          setNodes((prev) => prev.filter((n) => n.id !== tempId));
          setGlobalError?.(e instanceof Error ? e.message : String(e));
          return null;
        });
      registerOptimisticCreate(tempId, createPromise);
      return optimistic;
    }

    const made = await client().createPage(ws.id, {
      title: opts.title,
      parent_id: destParentId,
      body_md: opts.body_md,
      ...(viewMode ? { view_mode: viewMode } : {}),
      models: modelsToAttach,
      props: mergedProps,
      ...(targetCol ? { collection_block: targetCol.block.id } : {}),
    });
    const created = made.node;
    if (made.blocks.length > 0) setAllBlocks((prev) => [...prev, ...made.blocks]);
    if (made.pages.length > 0) setNodes((prev) => [...prev, ...made.pages]);
    setNodes((prev) => [...prev, created]);
    recordRecent(created.id);

    const destLabel = targetCol
      ? `⊞ ${targetCol.title}`
      : destParentId !== null
        ? `${nodesById().get(destParentId)?.title ?? "Parent"}`
        : ws.name;
    showToast(`Created "${created.title}" → ${destLabel}`);
    if (openAfter) {
      if (isNamedTextPage) markFreshNamedPage(created.id);
      openNode(created);
    }
    return created;
  }

  return { allCollectionTargets, handleNewItemSubmit };
}
