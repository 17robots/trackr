import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  FORM_HIDDEN_PROP_KEYS,
  isCanvasBlock,
  isTrashedNode,
  mergeCollectionForm,
  parseCollectionFields,
  parseFlatDcf,
  resolveDefaultProps,
  templateCollectionId,
  templateOfNode,
  templatePageInput,
  type PageBlock,
  type ModelForm,
  type PageTemplate,
  type BlockPlace,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { OpenDisplayMode } from "../NodePageView";
import { templateContextLabelForNode as resolveTemplateContextLabel } from "./nodeInheritance";
import { buildBuiltinBlocks, copiedProps } from "./templateCloning";
import type { AddBlock } from "./blockAdd";
import { flushText } from "./deletion";
import type { NodesUpdate } from "./workspaceHelpers";
import { explicitView } from "../pageView";
import { bodyForView, newRowView } from "./rowViews";
import type { PageView } from "../pageView";

// Props a page form doesn't show; a template still gives them to the pages
// made from it through a form.
const FORM_HIDDEN_PROPS = FORM_HIDDEN_PROP_KEYS;

// Template actions: save a page as a template, make a page from one, and the
// templates of a collection (new, edit, delete, default). A row template is a
// page template scoped to its collection, so one path makes pages from both.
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
    openNode,
    openNodeFromCollection,
    commitBlock,
    currentPage,
    defaultPageTemplateId,
    setDefaultPageTemplate,
    templatesNodeId,
    setTemplatesNodeId,
    showToast,
    setGlobalError,
    addBlock,
    bodiesSettled,
    bodyOfNode,
  } = deps;

  const templateContextLabelForNode = (node: TrackrNode) =>
    resolveTemplateContextLabel(node, allBlocks());

  const isTemplateNodeDefault = (node: TrackrNode): boolean => {
    const colBlkId = templateCollectionId(node);
    if (colBlkId !== null) {
      const blk = allBlocks().find((b) => b.id === colBlkId);
      if (!blk) return false;
      const cfg = parseFlatDcf(blk.config_dcf);
      return (cfg.default_template_id || "").trim() === `node_${node.id}`;
    }
    return defaultPageTemplateId() === `node_${node.id}`;
  };

  async function handleSetCollectionDefaultTemplate(blockId: number, tplId: string | null) {
    const blk = allBlocks().find((b) => b.id === blockId);
    if (!blk) return;
    const nextCfg = parseFlatDcf(blk.config_dcf);
    nextCfg.default_template_id = tplId ?? "";
    await commitBlock({ ...blk, config_dcf: encodeFlatDcf(nextCfg) });
    if (tplId) {
      const hit = tplId.startsWith("node_") ? nodes().find((n) => n.id === Number(tplId.slice(5))) : undefined;
      showToast(`Set "${hit?.title || "template"}" as default template for "${nextCfg.title || "Collection"}"`);
    } else {
      showToast(`Cleared default template for "${nextCfg.title || "Collection"}"`);
    }
  }

  async function handleToggleDefaultTemplateNode(node: TrackrNode) {
    const colBlkId = templateCollectionId(node);
    const tplId = `node_${node.id}`;
    const already = isTemplateNodeDefault(node);
    if (colBlkId !== null) {
      await handleSetCollectionDefaultTemplate(colBlkId, already ? null : tplId);
      return;
    }
    setDefaultPageTemplate(already ? null : tplId);
    showToast(
      already
        ? `Removed "${node.title}" as default page template`
        : `Set "${node.title}" as default page template`,
    );
  }

  /** Puts pages and blocks the server made into the app's state. */
  function addMade(pages: TrackrNode[], blocks: PageBlock[]) {
    if (pages.length > 0) setNodes((prev) => [...prev, ...pages]);
    if (blocks.length > 0) setAllBlocks((prev) => [...prev, ...blocks]);
  }

  /** A built-in's blocks on page, in order, each after the one before (the first at `place`). */
  async function addBuiltinBlocks(wsId: number, tpl: PageTemplate, page: TrackrNode, place: BlockPlace) {
    if (!tpl.builtin) return;
    let at = place;
    const made = await buildBuiltinBlocks(client(), wsId, tpl.builtin, page, async (kind, cfg) => {
      const blk = await addBlock(page, kind, cfg, at);
      at = { after_block: blk.id };
      return blk;
    });
    addMade(made.pages, made.blocks);
  }

  /** Ensures the workspace has a live `Templates` folder page and returns its ID. */
  async function ensureTemplatesFolder(): Promise<number | null> {
    const ws = workspace();
    if (!ws) return null;
    const curId = templatesNodeId();
    if (curId !== null) {
      const hit = nodes().find((n) => n.id === curId && !isTrashedNode(n));
      if (hit) return hit.id;
    }
    const existing = nodes().find(
      (n) => n.parent_id === null && !isTrashedNode(n) && n.title.trim().toLowerCase() === "templates",
    );
    if (existing) {
      setTemplatesNodeId(existing.id);
      return existing.id;
    }
    const created = await client().createNode(ws.id, {
      title: "Templates",
      parent_id: null,
      body_md: "",
      view_mode: "text",
    });
    setNodes((prev) => (prev.some((x) => x.id === created.id) ? prev : [...prev, created]));
    setTemplatesNodeId(created.id);
    return created.id;
  }

  async function handleSavePageAsTemplate(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const tplTitle = node.title.trim() || "Untitled Template";
      const folderId = await ensureTemplatesFolder();
      // The server copies the page's blocks onto the template (core create_page).
      flushText();
      await bodiesSettled([node.id]);
      const made = await client().createPage(ws.id, {
        ...templatePageInput({
          title: tplTitle,
          templatesFolderId: folderId,
          view_mode: explicitView(node) ?? "",
          models: node.models,
          body_md: bodyOfNode(node.id) ?? node.body_md,
          props: copiedProps(node.props),
        }),
        template: node.id,
      });
      const blockCount = allBlocks().filter((b) => b.container_id === node.id && isCanvasBlock(b)).length;
      addMade([made.node, ...made.pages], made.blocks);
      const blkNote = blockCount > 0 ? ` (${blockCount} ${blockCount === 1 ? "block" : "blocks"})` : "";
      showToast(`Saved "${tplTitle}" in Templates${blkNote}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Makes a page from a template: its title, view, body, props and blocks. A
   * row template (or any template given a collection) makes a row of that
   * collection, with the collection's defaults; any other goes under parent
   * (the current page when not given; top level when null). A form that
   * showed the template's text and fields passes them back edited: `body`
   * and `props` then stand for the template's, which adds only the props the
   * form doesn't show (its icon, width and format).
   */
  async function createFromTemplate(
    tpl: PageTemplate,
    opts: {
      parent?: TrackrNode | null;
      title?: string;
      collectionBlock?: PageBlock;
      extraProps?: Record<string, PropValue>;
      body?: string;
      props?: Record<string, PropValue>;
      /** Models and a view chosen in a form, over the template's. */
      models?: string[];
      view?: PageView | null;
      /** false leaves the new page closed. */
      open?: boolean;
    } = {},
  ): Promise<TrackrNode | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const tplNode = tpl.nodeId ? nodes().find((n) => n.id === tpl.nodeId) : undefined;
      // Only create as a collection row when explicitly invoked from a collection (no silent redirection).
      const col = opts.collectionBlock;
      const tplProps: Record<string, PropValue> = tplNode ? copiedProps(tplNode.props) : tpl.icon ? { icon: tpl.icon } : {};
      let props: Record<string, PropValue> = tplProps;
      if (opts.props) {
        props = { ...opts.props };
        for (const key of FORM_HIDDEN_PROPS) {
          if (tplProps[key] !== undefined && props[key] === undefined) props[key] = tplProps[key];
        }
      }
      let models = opts.models?.length ? opts.models : (tplNode?.models ?? []);
      let parentId = opts.parent === undefined ? (currentPage()?.id ?? null) : (opts.parent?.id ?? null);
      let openIn: OpenDisplayMode = "center";
      if (col) {
        const cfg = parseFlatDcf(col.config_dcf);
        const primaryModel = (cfg.models || cfg.model || "").split(",")[0]?.trim() || "";
        const merged = mergeCollectionForm(
          primaryModel ? formsByModel()[primaryModel] : undefined,
          parseCollectionFields(cfg),
          cfg.title || "Collection",
        );
        const colTag = (cfg.collection_tag || "").trim();
        props = { ...resolveDefaultProps(merged), ...props, ...(opts.extraProps ?? {}), ...(colTag ? { _collection: colTag } : {}) };
        if (models.length === 0 && primaryModel) models = [primaryModel];
        parentId = col.container_id;
        if (cfg.open_in === "side" || cfg.open_in === "full") openIn = cfg.open_in;
      } else if (opts.extraProps) {
        props = { ...props, ...opts.extraProps };
      }
      const view =
        opts.view ??
        (tplNode ? explicitView(tplNode) : tpl.builtin?.view === "collection" ? "collection" : null) ??
        (col ? newRowView({ parent_id: parentId, models, props }, allBlocks(), col.id) : null);
      const stamp = new Date().toLocaleDateString();
      const title =
        opts.title?.trim() ||
        (tpl.builtin?.defaultTitle
          ? tpl.builtin.defaultTitle
          : tpl.titlePrefix
            ? `${tpl.titlePrefix}${stamp}`
            : col
              ? tpl.name
              : `${tpl.name} (${stamp})`);
      // A template page's blocks are copied by the server, and a collection
      // page gets its table when the template brought none (core
      // create_page). A built-in's blocks are added after, in order.
      const builtinTable = !tplNode && tpl.builtin?.view === "collection" && !!tpl.builtin.collection;
      const made = await client().createPage(ws.id, {
        title,
        parent_id: parentId,
        view_mode: view ?? "",
        models,
        props: Object.keys(props).length > 0 ? props : undefined,
        body_md: bodyForView(view, opts.body ?? (tplNode ? tplNode.body_md : tpl.body_md)),
        template: tplNode ? tplNode.id : -1,
        ...(builtinTable ? { own_blocks: true } : {}),
      });
      addMade([made.node, ...made.pages], made.blocks);
      if (!tplNode) await addBuiltinBlocks(ws.id, tpl, made.node, {});
      const page = nodes().find((n) => n.id === made.node.id) ?? made.node;
      if (opts.open === false) {
        // The caller shows it.
      } else if (col) {
        openNodeFromCollection(page, col, openIn);
      } else {
        openNode(page);
      }
      showToast(`Created "${page.title}" from "${tpl.name}"`);
      return page;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleNewCollectionTemplate(b: PageBlock) {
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
      const folderId = await ensureTemplatesFolder();
      const created = await client().createNode(
        ws.id,
        templatePageInput({
          title: "New Template",
          templatesFolderId: folderId,
          models: primaryModel ? [primaryModel] : [],
          props: resolveDefaultProps(merged),
          body_md: "",
        }),
      );
      setNodes((prev) => [...prev, created]);
      openNode(created);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleEditCollectionTemplate(tpl: PageTemplate) {
    const existing = tpl.nodeId ? nodes().find((n) => n.id === tpl.nodeId) : undefined;
    if (existing) openNode(existing);
  }

  // The template page goes to Trash as one undo step, as any page (tabs on
  // it move to its parent). A collection's default that names it reads as
  // no default while it is in Trash, and as it again once it is back.
  async function handleDeleteCollectionTemplate(_b: PageBlock, tpl: PageTemplate) {
    const tplNodeId = tpl.nodeId;
    if (!workspace() || !tplNodeId) return;
    await deps.deletePages([tplNodeId], `Delete template "${tpl.name}"`, `Deleted template "${tpl.name}"`);
  }

  /**
   * Puts a template into page at `place`: a template page's text and copies
   * of its blocks (core insert_template), or a built-in's blocks (its text
   * the editor put in already). Answers whether it went in.
   */
  async function insertTemplate(tpl: PageTemplate, page: TrackrNode, place: BlockPlace): Promise<boolean> {
    const ws = workspace();
    if (!ws) return false;
    try {
      if (tpl.nodeId) {
        flushText();
        await bodiesSettled([page.id]);
        const made = await client().insertTemplate(ws.id, page.id, tpl.nodeId, place.at_offset);
        setNodes((prev) => prev.map((n) => (n.id === made.node.id ? { ...n, body_md: made.node.body_md, updated_at: made.node.updated_at } : n)));
        addMade(made.pages, made.blocks);
      } else {
        await addBuiltinBlocks(ws.id, tpl, page, place);
      }
      return true;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  async function handleUseTemplateNode(tplNode: TrackrNode) {
    // Always create the new page at top level so using a template while viewing it
    // never nests the new page inside the Templates folder.
    await createFromTemplate(templateOfNode(tplNode), { parent: null });
  }

  return {
    ensureTemplatesFolder,
    templateContextLabelForNode,
    isTemplateNodeDefault,
    handleSetCollectionDefaultTemplate,
    handleToggleDefaultTemplateNode,
    handleSavePageAsTemplate,
    createFromTemplate,
    handleNewCollectionTemplate,
    handleEditCollectionTemplate,
    handleDeleteCollectionTemplate,
    handleUseTemplateNode,
    insertTemplate,
  };
}

interface TemplateActionDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (next: NodesUpdate) => void;
  allBlocks: Accessor<PageBlock[]>;
  setAllBlocks: Setter<PageBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  openNode: (n: TrackrNode) => void;
  openNodeFromCollection: (node: TrackrNode, block: PageBlock, mode: OpenDisplayMode) => void;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  /** Pages to Trash as one undo step (app/deletion.ts). */
  deletePages: (nodeIds: number[], label: string, toast: string) => Promise<boolean>;
  currentPage: Accessor<TrackrNode | null>;
  owningCollectionsForNode: (node: TrackrNode) => PageBlock[];
  defaultPageTemplateId: Accessor<string>;
  setDefaultPageTemplate: (tplId: string | null) => void;
  templatesNodeId: Accessor<number | null>;
  setTemplatesNodeId: (nodeId: number | null) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
  /** Adds a block to a page (core add_block, app/blockAdd.ts). */
  addBlock: AddBlock;
  bodiesSettled: (nodeIds: Iterable<number>) => Promise<void>;
  /** A page's newest text: unsaved text first. */
  bodyOfNode: (nodeId: number) => string | undefined;
}
