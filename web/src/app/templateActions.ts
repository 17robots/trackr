import type { Accessor, Setter } from "solid-js";
import {
  collectionTemplateBlockId,
  encodeFlatDcf,
  isPageTemplateNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseCollectionTemplates,
  parseFlatDcf,
  resolveDefaultProps,
  type CollectionItemTemplate,
  type ContainerBlock,
  type ModelForm,
  type PageTemplate,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { OpenDisplayMode } from "../NodePageView";
import { templateContextLabelForNode as resolveTemplateContextLabel } from "./nodeInheritance";
import { cloneNodeLayoutBlocks, remapEmbedMarkersInBody } from "./templateCloning";
import type { NodesUpdate } from "./workspaceHelpers";
import { moveTabsOffPages, type WorkspaceTab } from "../workspacePrefs";
import { isCollectionPage, explicitView, templateView } from "../pageView";
import { PAGE_TILE } from "../pageTile";

// Page, layout and collection-item template actions: save as template, create
// from template, edit, delete, and per-collection default templates.
// Extracted from App.tsx; App passes its state in.
export function createTemplateActions(deps: TemplateActionDeps) {
  const {
    workspace,
    client,
    nodes,
    setNodes,
    allBlocks,
    setAllBlocks,
    formsByModel,
    setTabs,
    openNode,
    openNodeFromCollection,
    commitBlock,
    isLayoutSurface,
    canvasBlocksForNode,
    activeLayoutHostNode,
    owningCollectionsForNode,
    defaultPageTemplateId,
    setDefaultPageTemplate,
    showToast,
    setGlobalError,
  } = deps;

  const templateContextLabelForNode = (node: TrackrNode) =>
    resolveTemplateContextLabel(node, allBlocks());

  const isTemplateNodeDefault = (node: TrackrNode): boolean => {
    const colBlkId = collectionTemplateBlockId(node);
    if (colBlkId !== null) {
      const blk = allBlocks().find((b) => b.id === colBlkId);
      if (!blk) return false;
      const cfg = parseFlatDcf(blk.config_dcf);
      return (cfg.default_template_id || "").trim() === `node_${node.id}`;
    }
    if (isPageTemplateNode(node)) {
      return defaultPageTemplateId() === `node_${node.id}`;
    }
    return false;
  };

  async function handleSetCollectionDefaultTemplate(blockId: number, tplId: string | null) {
    const blk = allBlocks().find((b) => b.id === blockId);
    if (!blk) return;
    const nextCfg = parseFlatDcf(blk.config_dcf);
    nextCfg.default_template_id = tplId ?? "";
    await commitBlock({ ...blk, config_dcf: encodeFlatDcf(nextCfg) });
    if (tplId) {
      const liveMatch = tplId.startsWith("node_")
        ? nodes().find((n) => n.id === Number(tplId.slice(5)))
        : undefined;
      const cfgMatch = parseCollectionTemplates(nextCfg).find((t) => t.id === tplId);
      const tplLabel = liveMatch?.title || cfgMatch?.name || "template";
      showToast(`Set "${tplLabel}" as default template for "${nextCfg.title || "Collection"}"`);
    } else {
      showToast(`Cleared default template for "${nextCfg.title || "Collection"}"`);
    }
  }

  async function handleToggleDefaultTemplateNode(node: TrackrNode) {
    const colBlkId = collectionTemplateBlockId(node);
    const tplId = `node_${node.id}`;
    if (colBlkId !== null) {
      const already = isTemplateNodeDefault(node);
      await handleSetCollectionDefaultTemplate(colBlkId, already ? null : tplId);
      return;
    }
    if (isPageTemplateNode(node)) {
      const already = defaultPageTemplateId() === tplId;
      setDefaultPageTemplate(already ? null : tplId);
      showToast(
        already
          ? `Removed "${node.title}" as default page template`
          : `Set "${node.title}" as default page template`,
      );
    }
  }

  async function handleSavePageAsTemplate(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const tplTitle = node.title.trim() || "Untitled Template";
      const ownerCol = owningCollectionsForNode(node)[0] ?? null;
      const baseProps: Record<string, PropValue> = { ...node.props };
      delete baseProps._collection;
      delete baseProps._collection_template;
      delete baseProps._page_template;
      delete baseProps._trashed;
      delete baseProps._trashed_at;
      delete baseProps._surface;
      delete baseProps.page_view;
      const tplView = explicitView(node) ?? (isLayoutSurface(node) ? "layout" : "");

      const tplProps: Record<string, PropValue> = ownerCol
        ? {
            ...baseProps,
            _collection_template: String(ownerCol.id),
          }
        : {
            _page_template: "true",
            ...(typeof baseProps.icon === "string" && baseProps.icon.trim()
              ? { icon: baseProps.icon.trim() }
              : {}),
            ...(baseProps.full_width !== undefined && baseProps.full_width !== ""
              ? { full_width: baseProps.full_width }
              : {}),
          };

      let created = await client().createNode(ws.id, {
        title: tplTitle,
        kind: ownerCol ? node.kind : "doc",
        parent_id: ownerCol ? ownerCol.container_id : null,
        view_mode: tplView,
        models: ownerCol ? node.models : [],
        body_md: node.body_md,
        props: tplProps,
      });

      const cloned = await cloneNodeLayoutBlocks({
        client: client(),
        workspaceId: ws.id,
        sourceNodeId: node.id,
        targetNodeId: created.id,
        allBlocks: allBlocks(),
        allNodes: nodes(),
      });

      if (cloned.blockIdMap.size > 0 && created.body_md) {
        const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
        if (remappedBody !== created.body_md) {
          created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
        }
      }

      setNodes((prev) => [...prev, created, ...cloned.createdNodes]);
      if (cloned.createdBlocks.length > 0) {
        setAllBlocks((prev) => [...prev, ...cloned.createdBlocks]);
      }
      const colLabel = ownerCol
        ? (parseFlatDcf(ownerCol.config_dcf).title || "Collection").trim()
        : "";
      const blkNote =
        cloned.createdBlocks.length > 0
          ? ` (${cloned.createdBlocks.length} layout ${cloned.createdBlocks.length === 1 ? "block" : "blocks"})`
          : "";
      showToast(
        ownerCol
          ? `Saved "${tplTitle}" as a template in "${colLabel}"${blkNote}`
          : `Saved "${tplTitle}" as a Page / Layout Template${blkNote}`,
      );
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  // A page from a page template under parent (top level when null); a layout parent gets a tile for it.
  async function handleCreateDocFromTemplate(
    tpl: PageTemplate,
    parent: TrackrNode | null = activeLayoutHostNode(),
    titleOverride?: string,
  ) {
    const ws = workspace();
    const cur = parent;
    if (!ws) return;
    try {
      const liveTplNode = tpl.nodeId ? nodes().find((n) => n.id === tpl.nodeId) : undefined;
      const dateStamp = new Date().toLocaleDateString();
      const title =
        titleOverride?.trim() || (tpl.titlePrefix ? `${tpl.titlePrefix}${dateStamp}` : `${tpl.name} (${dateStamp})`);
      const initProps: Record<string, PropValue> = {};
      if (tpl.icon) initProps.icon = tpl.icon;
      if (liveTplNode) {
        if (liveTplNode.props.full_width !== undefined && liveTplNode.props.full_width !== "") {
          initProps.full_width = liveTplNode.props.full_width;
        }
      }
      let created = await client().createNode(ws.id, {
        title,
        kind: "doc",
        parent_id: cur?.id ?? null,
        view_mode: liveTplNode ? (explicitView(liveTplNode) ?? "") : "",
        body_md: liveTplNode ? liveTplNode.body_md : tpl.body_md,
        props: Object.keys(initProps).length > 0 ? initProps : undefined,
      });
      const extraNodes: TrackrNode[] = [];
      const extraBlocks: ContainerBlock[] = [];
      if (liveTplNode) {
        const cloned = await cloneNodeLayoutBlocks({
          client: client(),
          workspaceId: ws.id,
          sourceNodeId: liveTplNode.id,
          targetNodeId: created.id,
          allBlocks: allBlocks(),
          allNodes: nodes(),
        });
        extraNodes.push(...cloned.createdNodes);
        extraBlocks.push(...cloned.createdBlocks);
        if (cloned.blockIdMap.size > 0 && created.body_md) {
          const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
          if (remappedBody !== created.body_md) {
            created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
          }
        }
      }
      if (cur && isLayoutSurface(cur) && !isCollectionPage(cur)) {
        const curBlocks = canvasBlocksForNode(cur.id);
        const nextRowY = curBlocks.reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: PAGE_TILE,
          config_dcf: encodeFlatDcf({ title: created.title, node_id: String(created.id) }),
          x: 0,
          y: nextRowY,
          w: 12,
          h: 2,
        });
        extraBlocks.push(docBlock);
      }
      setNodes((prev) => [...prev, created, ...extraNodes]);
      if (extraBlocks.length > 0) {
        setAllBlocks((prev) => [...prev, ...extraBlocks]);
      }
      openNode(created);
      showToast(`Created page from "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDeletePageTemplate(tpl: PageTemplate) {
    const ws = workspace();
    if (!ws || tpl.builtin || !tpl.nodeId) return;
    try {
      await client().deleteNode(ws.id, tpl.nodeId);
      setNodes((prev) => prev.filter((n) => n.id !== tpl.nodeId));
      if (defaultPageTemplateId() === tpl.id) setDefaultPageTemplate(null);
      showToast(`Deleted template "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleCreateItemFromTemplate(
    b: ContainerBlock,
    tpl: CollectionItemTemplate,
    extraProps?: Record<string, PropValue>,
  ) {
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      const localSpecs = parseCollectionFields(cfg);
      const primaryModel = (cfg.models || cfg.model || "").split(",")[0]?.trim() || "";
      const merged = mergeCollectionForm(
        primaryModel ? formsByModel()[primaryModel] : undefined,
        localSpecs,
        cfg.title || "Collection",
      );
      const liveTplNode = tpl.nodeId ? nodes().find((n) => n.id === tpl.nodeId) : undefined;
      const tplTitle = liveTplNode ? liveTplNode.title : tpl.name;
      const tplBody = liveTplNode ? liveTplNode.body_md : tpl.body_md;
      const tplModels =
        liveTplNode && liveTplNode.models.length > 0
          ? liveTplNode.models
          : primaryModel
            ? [primaryModel]
            : [];
      const colTag = (cfg.collection_tag || "").trim();
      const rawTplProps: Record<string, PropValue> = {
        ...(liveTplNode ? liveTplNode.props : (tpl.props ?? {})),
      };
      delete rawTplProps._collection_template;
      delete rawTplProps._page_template;
      delete rawTplProps._collection;
      const propsOut: Record<string, PropValue> = {
        ...resolveDefaultProps(merged),
        ...(tpl.icon && !rawTplProps.icon ? { icon: tpl.icon } : {}),
        ...rawTplProps,
        ...(extraProps ?? {}),
        ...(colTag ? { _collection: colTag } : {}),
      };
      let created = await client().createNode(ws.id, {
        title: tpl.titlePrefix ? `${tpl.titlePrefix}${tplTitle}` : tplTitle,
        kind: cfg.item_kind === "doc" ? "doc" : "item",
        parent_id: fresh.container_id,
        view_mode: (liveTplNode ? explicitView(liveTplNode) : templateView(tpl.props, tpl.view)) ?? "",
        models: tplModels,
        props: propsOut,
        body_md: tplBody,
      });
      const cloned = liveTplNode
        ? await cloneNodeLayoutBlocks({
            client: client(),
            workspaceId: ws.id,
            sourceNodeId: liveTplNode.id,
            targetNodeId: created.id,
            allBlocks: allBlocks(),
            allNodes: nodes(),
          })
        : { createdBlocks: [], createdNodes: [], blockIdMap: new Map<number, number>() };
      if (cloned.blockIdMap.size > 0 && created.body_md) {
        const remappedBody = remapEmbedMarkersInBody(created.body_md, cloned.blockIdMap);
        if (remappedBody !== created.body_md) {
          created = await client().updateNode(ws.id, created.id, { body_md: remappedBody });
        }
      }
      setNodes((prev) => [...prev, created, ...cloned.createdNodes]);
      if (cloned.createdBlocks.length > 0) {
        setAllBlocks((prev) => [...prev, ...cloned.createdBlocks]);
      }
      const openMode: OpenDisplayMode =
        cfg.open_in === "side" || cfg.open_in === "full"
          ? (cfg.open_in as OpenDisplayMode)
          : "center";
      openNodeFromCollection(created, fresh, openMode);
      showToast(`Created from "${tplTitle}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleNewCollectionTemplate(b: ContainerBlock) {
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      const localSpecs = parseCollectionFields(cfg);
      const primaryModel = (cfg.models || cfg.model || "").split(",")[0]?.trim() || "";
      const merged = mergeCollectionForm(
        primaryModel ? formsByModel()[primaryModel] : undefined,
        localSpecs,
        cfg.title || "Collection",
      );
      const created = await client().createNode(ws.id, {
        title: "New Template",
        kind: "item",
        parent_id: fresh.container_id,
        models: primaryModel ? [primaryModel] : [],
        props: {
          ...resolveDefaultProps(merged),
          _collection_template: String(fresh.id),
        },
        body_md: "",
      });
      setNodes((prev) => [...prev, created]);
      openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleEditCollectionTemplate(b: ContainerBlock, tpl: CollectionItemTemplate) {
    if (tpl.nodeId) {
      const existing = nodes().find((n) => n.id === tpl.nodeId);
      if (existing) {
        openNode(existing);
        return;
      }
    }
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      const primaryModel = (cfg.models || cfg.model || "").split(",")[0]?.trim() || "";
      const created = await client().createNode(ws.id, {
        title: tpl.name,
        kind: "item",
        parent_id: fresh.container_id,
        models: primaryModel ? [primaryModel] : [],
        props: {
          ...(tpl.icon ? { icon: tpl.icon } : {}),
          ...(tpl.props ?? {}),
          _collection_template: String(fresh.id),
        },
        body_md: tpl.body_md,
      });
      setNodes((prev) => [...prev, created]);
      // Remove the static preset copy so there are no duplicates
      const remaining = parseCollectionTemplates(cfg).filter((x) => x.id !== tpl.id);
      if (remaining.length > 0) cfg.item_templates_json = JSON.stringify(remaining);
      else delete cfg.item_templates_json;
      await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
      openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDeleteCollectionTemplate(b: ContainerBlock, tpl: CollectionItemTemplate) {
    const ws = workspace();
    if (!ws) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      let cfgDirty = false;
      if (cfg.default_template_id === tpl.id) {
        delete cfg.default_template_id;
        cfgDirty = true;
      }
      if (tpl.nodeId) {
        const tplNodeId = tpl.nodeId;
        const tplParentId = nodes().find((n) => n.id === tplNodeId)?.parent_id ?? null;
        await client().deleteNode(ws.id, tplNodeId);
        setNodes((prev) => prev.filter((n) => n.id !== tplNodeId));
        setTabs((prev) => moveTabsOffPages(prev, new Set([tplNodeId]), (id) =>
          id === tplNodeId ? tplParentId : nodes().find((n) => n.id === id)?.parent_id));
      } else {
        const remaining = parseCollectionTemplates(cfg).filter((x) => x.id !== tpl.id);
        if (remaining.length > 0) cfg.item_templates_json = JSON.stringify(remaining);
        else delete cfg.item_templates_json;
        cfgDirty = true;
      }
      if (cfgDirty) {
        await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
      }
      showToast(`Deleted template "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleNewPageTemplate() {
    const ws = workspace();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: "New Template",
        kind: "doc",
        parent_id: null,
        body_md: "",
        props: { _page_template: "true" },
      });
      setNodes((prev) => [...prev, created]);
      openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleEditPageTemplate(tpl: PageTemplate) {
    if (tpl.nodeId) {
      const existing = nodes().find((n) => n.id === tpl.nodeId);
      if (existing) {
        openNode(existing);
        return;
      }
    }
    const ws = workspace();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, {
        title: tpl.name,
        kind: "doc",
        parent_id: null,
        body_md: tpl.body_md,
        props: {
          _page_template: "true",
          ...(tpl.icon ? { icon: tpl.icon } : {}),
        },
      });
      setNodes((prev) => [...prev, created]);
      openNode(created);
      showToast(`Opened editable copy of "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleUseTemplateNode(tplNode: TrackrNode) {
    const tplBlkId = collectionTemplateBlockId(tplNode);
    if (tplBlkId !== null) {
      const blk = allBlocks().find((b) => b.id === tplBlkId);
      if (blk) {
        await handleCreateItemFromTemplate(blk, {
          id: `node_${tplNode.id}`,
          name: tplNode.title,
          icon: typeof tplNode.props.icon === "string" ? tplNode.props.icon : undefined,
          props: tplNode.props,
          body_md: tplNode.body_md,
          nodeId: tplNode.id,
        });
        return;
      }
    }
    await handleCreateDocFromTemplate({
      id: `node_${tplNode.id}`,
      name: tplNode.title,
      icon: typeof tplNode.props.icon === "string" ? tplNode.props.icon : "⊞",
      body_md: tplNode.body_md,
      nodeId: tplNode.id,
    });
  }

  async function handleSaveCollectionTemplates(
    b: ContainerBlock,
    nextTemplates: CollectionItemTemplate[],
  ) {
    const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
    const cfg = parseFlatDcf(fresh.config_dcf);
    if (nextTemplates.length > 0) cfg.item_templates_json = JSON.stringify(nextTemplates);
    else delete cfg.item_templates_json;
    await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
    showToast("Saved templates");
  }


  return {
    templateContextLabelForNode,
    isTemplateNodeDefault,
    handleSetCollectionDefaultTemplate,
    handleToggleDefaultTemplateNode,
    handleSavePageAsTemplate,
    handleCreateDocFromTemplate,
    handleDeletePageTemplate,
    handleCreateItemFromTemplate,
    handleNewCollectionTemplate,
    handleEditCollectionTemplate,
    handleDeleteCollectionTemplate,
    handleNewPageTemplate,
    handleEditPageTemplate,
    handleUseTemplateNode,
    handleSaveCollectionTemplates,
  };
}

interface TemplateActionDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (next: NodesUpdate) => void;
  allBlocks: Accessor<ContainerBlock[]>;
  setAllBlocks: Setter<ContainerBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  setTabs: Setter<WorkspaceTab[]>;
  openNode: (n: TrackrNode) => void;
  openNodeFromCollection: (node: TrackrNode, block: ContainerBlock, mode: OpenDisplayMode) => void;
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  activeLayoutHostNode: Accessor<TrackrNode | null>;
  owningCollectionsForNode: (node: TrackrNode) => ContainerBlock[];
  defaultPageTemplateId: Accessor<string>;
  setDefaultPageTemplate: (tplId: string | null) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
}
