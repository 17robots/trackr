// Quick Capture (Ctrl+J): the collections it can file into, creating the
// captured page, item or container, and saving a capture as a template.

import type { Accessor, Setter } from "solid-js";
import {
  isTemplateNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseFlatDcf,
  resolveDefaultProps,
  templatePageInput,
  type PageBlock,
  type PageTemplate,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { CaptureCollectionTarget } from "../QuickCaptureModal";
import type { createTemplateActions } from "./templateActions";
import type { NodesUpdate } from "./workspaceHelpers";
import type { PageView } from "../pageView";
import { newRowView } from "./rowViews";

export interface QuickCaptureDeps {
  currentPageId: () => number | null;
  nodesById: Accessor<Map<number, TrackrNode>>;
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
  createFromTemplate: ReturnType<typeof createTemplateActions>["createFromTemplate"];
}

export function createQuickCaptureActions(deps: QuickCaptureDeps) {
  const {
    currentPageId, nodesById, allBlocks, formsByModel, workspace, client, setNodes,
    showToast, openNode, setGlobalError, setAllBlocks, recordRecent, pageTemplates,
    createFromTemplate,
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

      const targetCol = opts.collectionBlockId !== null ? allCollectionTargets().find((c) => c.block.id === opts.collectionBlockId) : undefined;
      const primaryModel = targetCol?.models[0];
      const created = await client().createNode(
        ws.id,
        templatePageInput({
          title: opts.name.trim() || (targetCol ? "New Collection Template" : "New Page Template"),
          collection: targetCol?.block ?? null,
          body_md: opts.body_md,
          models: primaryModel ? [primaryModel] : [],
          props: cleanProps,
        }),
      );
      setNodes((prev) => [...prev, created]);
      showToast(targetCol ? `Saved template "${created.title}"` : `Saved page template "${created.title}"`);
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

    // The modal has already merged the template's text and props; the one
    // template path brings its view, models and blocks.
    const tpl = opts.templateId ? (pageTemplates().find((t) => t.id === opts.templateId) ?? null) : null;
    if (tpl) {
      const made = await createFromTemplate(tpl, {
        parent: destParentId !== null ? (nodesById().get(destParentId) ?? null) : null,
        title: opts.title,
        collectionBlock: targetCol?.block,
        body: opts.body_md,
        props: opts.props,
        models: opts.models,
        view: isCanvas || isCollection ? opts.view : null,
        open: opts.openAfter,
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
      ...(isCanvas ? { source_format: "obsidian_canvas", icon: "❖" } : {}),
      ...(targetCol?.tag ? { _collection: targetCol.tag } : {}),
      ...opts.props,
    };

    const viewMode: PageView | null = isCanvas
      ? "canvas"
      : isCollection
        ? "collection"
        : targetCol
          ? newRowView({ parent_id: destParentId, models: modelsToAttach, props: mergedProps }, allBlocks(), targetCol.block.id)
          : null;
    // The modal chose the template (none here), so the collection's default doesn't apply.
    const made = await client().createPage(ws.id, {
      title: opts.title,
      parent_id: destParentId,
      body_md: opts.body_md,
      ...(viewMode ? { view_mode: viewMode } : {}),
      models: modelsToAttach,
      props: mergedProps,
      ...(targetCol ? { collection_block: targetCol.block.id, template: -1 } : {}),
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
    if (opts.openAfter) {
      openNode(created);
    }
    return created;
  }

  return { allCollectionTargets, handleQuickCaptureSubmit, handleSaveTemplateFromQuickCapture };
}
