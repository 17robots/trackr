// Quick Capture (Ctrl+J): the collections it can file into, creating the
// captured page, item or container, and saving a capture as a template.

import type { Accessor, Setter } from "solid-js";
import {
  isTemplateNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseFlatDcf,
  resolveDefaultProps,
  rowTemplatesOf,
  type PageBlock,
  type PageTemplate,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { emptyCanvasJson } from "../canvasDiagram";
import type { CaptureCollectionTarget } from "../QuickCaptureModal";
import { fillFromTemplate } from "./templateCloning";
import type { NodesUpdate } from "./workspaceHelpers";
import { explicitView, type PageView } from "../pageView";
import { addRowsTable, bodyForView, newRowView } from "./rowViews";

export interface QuickCaptureDeps {
  currentPageId: () => number | null;
  nodesById: Accessor<Map<number, TrackrNode>>;
  nodes: Accessor<TrackrNode[]>;
  allBlocks: Accessor<PageBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  setNodes: (next: NodesUpdate) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  openNode: (n: TrackrNode) => void;
  setGlobalError: Setter<string>;
  setAllBlocks: Setter<PageBlock[]>;
  recordRecent: (id: number) => void;
  pageTemplates: () => PageTemplate[];
}

export function createQuickCaptureActions(deps: QuickCaptureDeps) {
  const {
    currentPageId, nodesById, nodes, allBlocks, formsByModel, workspace, client, setNodes,
    showToast, openNode, setGlobalError, setAllBlocks, recordRecent, pageTemplates,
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
        return {
          block: b,
          title: (cfg.title || "Collection").trim() || "Collection",
          containerId: b.container_id,
          containerTitle: byId.get(b.container_id)?.title ?? "Page",
          tag: (cfg.collection_tag || "").trim(),
          models: modelsRaw,
          fields: merged?.fields ?? [],
          templates: rowTemplatesOf(b.id, allNodesList),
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
      delete cleanProps._page_template;
      delete cleanProps._template_collection;

      if (opts.collectionBlockId !== null) {
        const targetCol = allCollectionTargets().find((c) => c.block.id === opts.collectionBlockId);
        const primaryModel = targetCol?.models[0];
        const created = await client().createNode(ws.id, {
          title: opts.name.trim() || "New Collection Template",
          parent_id: targetCol?.containerId ?? null,
          body_md: opts.body_md,
          models: primaryModel ? [primaryModel] : [],
          props: {
            ...cleanProps,
            _page_template: "true",
            _template_collection: String(opts.collectionBlockId),
          },
        });
        setNodes((prev) => [...prev, created]);
        showToast(`Saved template "${created.title}"`);
        if (opts.openInEditor) openNode(created);
        return `node_${created.id}`;
      }

      const created = await client().createNode(ws.id, {
        title: opts.name.trim() || "New Page Template",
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
    view: PageView | null;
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
    const isCanvas = !targetCol && opts.view === "canvas";
    const isCollection = !targetCol && opts.view === "collection";

    // The modal has already merged the template's text and props; the
    // template also brings its view, models and blocks.
    const tpl = opts.templateId
      ? ((targetCol?.templates ?? []).find((t) => t.id === opts.templateId) ??
        pageTemplates().find((t) => t.id === opts.templateId) ??
        null)
      : null;
    const tplNode = tpl?.nodeId ? nodes().find((n) => n.id === tpl.nodeId) : undefined;

    const modelsToAttach =
      opts.models && opts.models.length > 0
        ? opts.models
        : tplNode && tplNode.models.length > 0
          ? tplNode.models
          : targetCol && targetCol.models.length > 0
            ? [targetCol.models[0]]
            : [];
    const tplView: PageView | null = tplNode ? explicitView(tplNode) : tpl?.builtin?.view === "collection" ? "collection" : null;

    const mergedProps: Record<string, PropValue> = {
      ...(modelsToAttach[0] ? resolveDefaultProps(formsByModel()[modelsToAttach[0]]) : {}),
      ...(isCanvas ? { source_format: "obsidian_canvas", icon: "❖" } : {}),
      ...(targetCol?.tag ? { _collection: targetCol.tag } : {}),
      ...opts.props,
    };

    const viewMode: PageView | null = isCanvas
      ? "canvas"
      : isCollection
        ? "collection"
        : (tplView ??
          (targetCol
            ? newRowView(
                { parent_id: destParentId, models: modelsToAttach, props: mergedProps },
                allBlocks(),
                targetCol.block.id,
              )
            : null));
    const made = await client().createNode(ws.id, {
      title: opts.title,
      parent_id: destParentId,
      body_md: isCanvas ? emptyCanvasJson() : bodyForView(viewMode, opts.body_md),
      ...(viewMode ? { view_mode: viewMode } : {}),
      models: modelsToAttach,
      props: mergedProps,
    });
    const filled = tpl
      ? await fillFromTemplate({ client: client(), workspaceId: ws.id, page: made, template: tpl, allBlocks: allBlocks(), allNodes: nodes() })
      : { page: made, createdBlocks: [], createdNodes: [] };
    const created = filled.page;
    if (filled.createdBlocks.length > 0) setAllBlocks((prev) => [...prev, ...filled.createdBlocks]);
    if (viewMode === "collection" && filled.createdBlocks.length === 0) {
      const colBlock = await addRowsTable(client(), ws.id, created);
      setAllBlocks((prev) => [...prev, colBlock]);
    }
    setNodes((prev) => [...prev, created, ...filled.createdNodes]);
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
