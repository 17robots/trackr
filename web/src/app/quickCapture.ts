// Quick Capture (Ctrl+J): the collections it can file into, creating the
// captured page, item or container, and saving a capture as a template.

import type { Accessor, Setter } from "solid-js";
import {
  collectionTemplateBlockId,
  isTemplateNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseCollectionTemplates,
  parseFlatDcf,
  resolveDefaultProps,
  type CollectionItemTemplate,
  type ContainerBlock,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { emptyCanvasJson } from "../canvasDiagram";
import type { CaptureCollectionTarget, CaptureCreateKind } from "../QuickCaptureModal";
import { cloneNodeLayoutBlocks, remapEmbedMarkersInBody } from "./templateCloning";
import type { NodesUpdate } from "./workspaceHelpers";
import { explicitView, type PageView } from "../pageView";
import { addRowsTable, bodyForView, newRowView } from "./rowViews";

export interface QuickCaptureDeps {
  currentPageId: () => number | null;
  nodesById: Accessor<Map<number, TrackrNode>>;
  nodes: Accessor<TrackrNode[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  setNodes: (next: NodesUpdate) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  openNode: (n: TrackrNode) => void;
  setGlobalError: Setter<string>;
  setAllBlocks: Setter<ContainerBlock[]>;
  recordRecent: (id: number) => void;
}

export function createQuickCaptureActions(deps: QuickCaptureDeps) {
  const {
    currentPageId, nodesById, nodes, allBlocks, formsByModel, workspace, client, setNodes,
    showToast, openNode, setGlobalError, setAllBlocks, recordRecent,
  } = deps;

  function allCollectionTargets(): CaptureCollectionTarget[] {
    const activeCid = currentPageId();
    const byId = nodesById();
    const allNodesList = nodes();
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
        const nodeTpls: CollectionItemTemplate[] = allNodesList
          .filter((n) => collectionTemplateBlockId(n) === b.id)
          .map((n) => ({
            id: `node_${n.id}`,
            name: n.title,
            icon: typeof n.props.icon === "string" ? n.props.icon : undefined,
            props: n.props,
            body_md: n.body_md,
            nodeId: n.id,
            view: n.view_mode,
          }));
        const allTpls = [...nodeTpls, ...parseCollectionTemplates(cfg)];
        return {
          block: b,
          title: (cfg.title || "Collection").trim() || "Collection",
          containerId: b.container_id,
          containerTitle: byId.get(b.container_id)?.title ?? "Page",
          tag: (cfg.collection_tag || "").trim(),
          models: modelsRaw,
          itemKind: (cfg.item_kind || "").trim(),
          fields: merged?.fields ?? [],
          templates: allTpls,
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

  async function handleSaveTemplateFromQuickCapture(opts: {
    name: string;
    body_md: string;
    props: Record<string, PropValue>;
    collectionBlockId: number | null;
    openInEditor: boolean;
  }): Promise<string | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const cleanProps: Record<string, PropValue> = { ...opts.props };
      delete cleanProps._collection;
      delete cleanProps._unfiled;
      delete cleanProps._page_template;
      delete cleanProps._collection_template;

      if (opts.collectionBlockId !== null) {
        const targetCol = allCollectionTargets().find((c) => c.block.id === opts.collectionBlockId);
        const primaryModel = targetCol?.models[0];
        const created = await client().createNode(ws.id, {
          title: opts.name.trim() || "New Collection Template",
          kind: targetCol?.itemKind === "doc" ? "doc" : "item",
          parent_id: targetCol?.containerId ?? null,
          body_md: opts.body_md,
          models: primaryModel ? [primaryModel] : [],
          props: {
            ...cleanProps,
            _collection_template: String(opts.collectionBlockId),
          },
        });
        setNodes((prev) => [...prev, created]);
        showToast(`Saved template "${created.title}"`);
        if (opts.openInEditor) openNode(created);
        return `node_${created.id}`;
      }

      const created = await client().createNode(ws.id, {
        title: opts.name.trim() || "New Page Template",
        kind: "doc",
        parent_id: null,
        body_md: opts.body_md,
        props: {
          ...cleanProps,
          _page_template: "true",
        },
      });
      setNodes((prev) => [...prev, created]);
      showToast(`Saved page template "${created.title}"`);
      if (opts.openInEditor) openNode(created);
      return `node_${created.id}`;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleQuickCaptureSubmit(opts: {
    title: string;
    body_md: string;
    kind: "item" | "doc" | "container";
    createKind?: CaptureCreateKind;
    containerId: number | null;
    collectionBlockId: number | null;
    props: Record<string, PropValue>;
    models?: string[];
    templateId?: string | null;
    openAfter: boolean;
  }): Promise<TrackrNode | null> {
    const ws = workspace();
    if (!ws) return null;

    const targetCol =
      opts.collectionBlockId !== null
        ? allCollectionTargets().find((c) => c.block.id === opts.collectionBlockId) ?? null
        : null;

    const destParentId = targetCol ? targetCol.containerId : opts.containerId;
    const isCanvas = !targetCol && opts.createKind === "canvas";
    const isCollection = !targetCol && opts.createKind === "collection";
    const isLayout = !targetCol && !isCollection && (opts.createKind === "layout" || opts.kind === "container");
    const desiredKind: "item" | "doc" | "container" = targetCol
      ? targetCol.itemKind === "doc"
        ? "doc"
        : targetCol.itemKind === "item"
          ? "item"
          : opts.kind === "container"
            ? "doc"
            : opts.kind
      : isLayout || isCollection
        ? "container"
        : "doc";

    const modelsToAttach =
      opts.models && opts.models.length > 0
        ? opts.models
        : targetCol && targetCol.models.length > 0
          ? [targetCol.models[0]]
          : [];

    // Inherit default template from target Collection ONLY when caller did not explicitly specify templateId
    let defTplBody = "";
    let defTplProps: Record<string, PropValue> = {};
    let defTplModels: string[] = [];
    let defTplNodeId: number | undefined;
    let defTplView: PageView | null = null;
    if (targetCol && opts.templateId === undefined) {
      const colCfg = parseFlatDcf(targetCol.block.config_dcf);
      const defId = (colCfg.default_template_id || "").trim();
      if (defId) {
        const hit = (targetCol.templates ?? []).find((t) => t.id === defId);
        if (hit) {
          const liveNode = hit.nodeId ? nodes().find((n) => n.id === hit.nodeId) : undefined;
          defTplNodeId = liveNode?.id;
          defTplBody = liveNode ? liveNode.body_md : hit.body_md;
          defTplModels = liveNode && liveNode.models.length > 0 ? liveNode.models : [];
          defTplView = explicitView(liveNode ?? { props: hit.props });
          const rawP: Record<string, PropValue> = {
            ...(liveNode ? liveNode.props : (hit.props ?? {})),
          };
          delete rawP._collection_template;
          delete rawP._page_template;
          delete rawP._collection;
          if (hit.icon && !rawP.icon) rawP.icon = hit.icon;
          defTplProps = rawP;
        }
      }
    }

    const mergedProps: Record<string, PropValue> = {
      ...(modelsToAttach[0] ? resolveDefaultProps(formsByModel()[modelsToAttach[0]]) : {}),
      ...defTplProps,
      ...(isCanvas ? { source_format: "obsidian_canvas", icon: "❖" } : {}),
      ...(targetCol?.tag ? { _collection: targetCol.tag } : {}),
      ...opts.props,
    };

    const finalModels = defTplModels.length > 0 ? defTplModels : modelsToAttach;
    const viewMode: PageView | null = isCanvas
      ? "canvas"
      : isLayout
        ? "layout"
        : isCollection
          ? "collection"
          : (defTplView ??
            (targetCol
              ? newRowView(
                  { parent_id: destParentId, kind: desiredKind, models: finalModels, props: mergedProps },
                  allBlocks(),
                  targetCol.block.id,
                )
              : null));
    let created = await client().createNode(ws.id, {
      title: opts.title,
      kind: desiredKind,
      parent_id: destParentId,
      body_md: isCanvas ? emptyCanvasJson() : bodyForView(viewMode, opts.body_md || defTplBody),
      ...(viewMode ? { view_mode: viewMode } : {}),
      models: finalModels,
      props: mergedProps,
    });
    let extraNodes: TrackrNode[] = [];
    if (defTplNodeId) {
      const cloned = await cloneNodeLayoutBlocks({
        client: client(),
        workspaceId: ws.id,
        sourceNodeId: defTplNodeId,
        targetNodeId: created.id,
        allBlocks: allBlocks(),
        allNodes: nodes(),
      });
      if (cloned.createdBlocks.length > 0) {
        setAllBlocks((prev) => [...prev, ...cloned.createdBlocks]);
      }
      extraNodes = cloned.createdNodes;
      if (cloned.blockIdMap.size > 0 && created.body_md) {
        const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
        if (remappedBody !== created.body_md) {
          created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
        }
      }
    }
    if (viewMode === "collection" && !defTplNodeId) {
      const colBlock = await addRowsTable(client(), ws.id, created);
      setAllBlocks((prev) => [...prev, colBlock]);
    }
    setNodes((prev) => [...prev, created, ...extraNodes]);
    recordRecent(created.id);

    const destLabel = targetCol
      ? `⊞ ${targetCol.title}`
      : destParentId !== null
        ? `${nodesById().get(destParentId)?.title ?? "Parent"}`
        : ws.name;
    showToast(`Created "${created.title}" → ${destLabel}`);
    if (opts.openAfter) {
      openNode(created);
    }
    return created;
  }

  return { allCollectionTargets, handleQuickCaptureSubmit, handleSaveTemplateFromQuickCapture };
}
