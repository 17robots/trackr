import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  isCanvasBlock,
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
  type PropValue,
  type TemplateInsert,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { OpenDisplayMode } from "../NodePageView";
import { templateContextLabelForNode as resolveTemplateContextLabel } from "./nodeInheritance";
import { copiedProps, fillFromTemplate, insertTemplateContent, type FilledPage } from "./templateCloning";
import type { NodesUpdate } from "./workspaceHelpers";
import { moveTabsOffPages, type WorkspaceTab } from "../workspacePrefs";
import { explicitView } from "../pageView";
import { addRowsTable, bodyForView, newRowView } from "./rowViews";
import type { PageView } from "../pageView";

// Props a page form doesn't show; a template still gives them to the pages
// made from it through a form.
const FORM_HIDDEN_PROPS = ["icon", "full_width", "source_format"];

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
    setTabs,
    openNode,
    openNodeFromCollection,
    commitBlock,
    currentPage,
    owningCollectionsForNode,
    defaultPageTemplateId,
    setDefaultPageTemplate,
    showToast,
    setGlobalError,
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

  /** Puts a filled page and everything made for it into the app's state. */
  function addFilled(filled: FilledPage) {
    setNodes((prev) => [...prev, filled.page, ...filled.createdNodes]);
    if (filled.createdBlocks.length > 0) setAllBlocks((prev) => [...prev, ...filled.createdBlocks]);
  }

  async function handleSavePageAsTemplate(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const tplTitle = node.title.trim() || "Untitled Template";
      // A row saved as a template is a row template of its collection.
      const ownerCol = owningCollectionsForNode(node)[0] ?? null;
      const created = await client().createNode(
        ws.id,
        templatePageInput({
          title: tplTitle,
          collection: ownerCol,
          view_mode: explicitView(node) ?? "",
          models: node.models,
          body_md: node.body_md,
          props: copiedProps(node.props),
        }),
      );
      const blockCount = allBlocks().filter((b) => b.container_id === node.id && isCanvasBlock(b)).length;
      addFilled(
        await fillFromTemplate({
          client: client(),
          workspaceId: ws.id,
          page: created,
          template: { nodeId: node.id },
          allBlocks: allBlocks(),
          allNodes: nodes(),
        }),
      );
      const colLabel = ownerCol ? (parseFlatDcf(ownerCol.config_dcf).title || "Collection").trim() : "";
      const blkNote = blockCount > 0 ? ` (${blockCount} ${blockCount === 1 ? "block" : "blocks"})` : "";
      showToast(
        ownerCol
          ? `Saved "${tplTitle}" as a template in "${colLabel}"${blkNote}`
          : `Saved "${tplTitle}" as a page template${blkNote}`,
      );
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
      const colId = opts.collectionBlock?.id ?? tpl.collectionBlockId;
      const col = colId ? (allBlocks().find((b) => b.id === colId) ?? opts.collectionBlock) : undefined;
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
        (tpl.titlePrefix ? `${tpl.titlePrefix}${stamp}` : col ? tpl.name : `${tpl.name} (${stamp})`);
      const created = await client().createNode(ws.id, {
        title,
        parent_id: parentId,
        view_mode: view ?? "",
        models,
        props: Object.keys(props).length > 0 ? props : undefined,
        body_md: bodyForView(view, opts.body ?? (tplNode ? tplNode.body_md : tpl.body_md)),
      });
      const filled = await fillFromTemplate({
        client: client(),
        workspaceId: ws.id,
        page: created,
        template: tpl,
        allBlocks: allBlocks(),
        allNodes: nodes(),
      });
      // A collection page made from a template with no table gets its own.
      if (view === "collection" && !filled.createdBlocks.some((b) => b.container_id === created.id && b.kind === "collection")) {
        filled.createdBlocks.push(await addRowsTable(client(), ws.id, filled.page));
      }
      addFilled(filled);
      if (opts.open === false) {
        // The caller shows it.
      } else if (col) {
        openNodeFromCollection(filled.page, col, openIn);
      } else {
        openNode(filled.page);
      }
      showToast(`Created "${filled.page.title}" from "${tpl.name}"`);
      return filled.page;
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
      const created = await client().createNode(
        ws.id,
        templatePageInput({
          title: "New Template",
          collection: fresh,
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

  async function handleDeleteCollectionTemplate(b: PageBlock, tpl: PageTemplate) {
    const ws = workspace();
    const tplNodeId = tpl.nodeId;
    if (!ws || !tplNodeId) return;
    try {
      const fresh = allBlocks().find((x) => x.id === b.id) ?? b;
      const cfg = parseFlatDcf(fresh.config_dcf);
      const tplParentId = nodes().find((n) => n.id === tplNodeId)?.parent_id ?? null;
      await client().deleteNode(ws.id, tplNodeId);
      setNodes((prev) => prev.filter((n) => n.id !== tplNodeId));
      setTabs((prev) => moveTabsOffPages(prev, new Set([tplNodeId]), (id) =>
        id === tplNodeId ? tplParentId : nodes().find((n) => n.id === id)?.parent_id));
      if (cfg.default_template_id === tpl.id) {
        delete cfg.default_template_id;
        await commitBlock({ ...fresh, config_dcf: encodeFlatDcf(cfg) }, false);
      }
      showToast(`Deleted template "${tpl.name}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Copies a template's blocks onto page and returns its text to insert there, or null. */
  async function insertTemplate(tpl: PageTemplate, page: TrackrNode): Promise<TemplateInsert | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const made = await insertTemplateContent({
        client: client(),
        workspaceId: ws.id,
        page,
        template: tpl,
        allBlocks: allBlocks(),
        allNodes: nodes(),
      });
      const place = () => {
        if (made.createdNodes.length > 0) setNodes((prev) => [...prev, ...made.createdNodes]);
        if (made.createdBlocks.length > 0) setAllBlocks((prev) => [...prev, ...made.createdBlocks]);
      };
      return { text: made.text, place };
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleUseTemplateNode(tplNode: TrackrNode) {
    await createFromTemplate(templateOfNode(tplNode));
  }

  return {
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
  setTabs: Setter<WorkspaceTab[]>;
  openNode: (n: TrackrNode) => void;
  openNodeFromCollection: (node: TrackrNode, block: PageBlock, mode: OpenDisplayMode) => void;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  currentPage: Accessor<TrackrNode | null>;
  owningCollectionsForNode: (node: TrackrNode) => PageBlock[];
  defaultPageTemplateId: Accessor<string>;
  setDefaultPageTemplate: (tplId: string | null) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
}
