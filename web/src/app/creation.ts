// Creating pages, canvases, items and blocks: the instant New Page / Canvas /
// Item commands, quick create from collections, the Add Block modal and
// quick-insert presets (blocks through app/blockAdd.ts).

import type { Accessor, Setter } from "solid-js";
import {
  BUILTIN_TASKS,
  BUILTIN_TEMPLATES,
  encodeFlatDcf,
  isTemplateNode,
  isTemplatesFolderNode,
  parseFlatDcf,
  type PageBlock,
  type PageTemplate,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { emptyCanvasJson } from "../canvasBody";
import type { AddBlock } from "./blockAdd";
import type { WorkspaceTab } from "../workspacePrefs";
import type { AddBlockKind, CreateModalState } from "./modalState";
import { builtinCollectionConfig, makeRowTemplates } from "./templateCloning";
import { uniqueTitle, type NodesUpdate } from "./workspaceHelpers";
import { isPageTile, PAGE_TILE } from "../pageTile";
import { bodyForView, newRowView } from "./rowViews";
import type { PageView } from "../pageView";
import { isNetworkLikeError, queueOfflineCreate } from "./offlineEdits";
import { markFreshNamedPage, registerOptimisticCreate } from "./optimisticNodes";

export type OpenTargetMode = "current" | "newTab" | "split";

export interface CreationDeps {
  workspace: Accessor<Workspace | null>;
  setModalError: Setter<string>;
  client: () => TrackrClient;
  addBlock: AddBlock;
  setAllBlocks: Setter<PageBlock[]>;
  allBlocks: Accessor<PageBlock[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setNodes: (next: NodesUpdate) => void;
  nodes: Accessor<TrackrNode[]>;
  setGlobalError: Setter<string>;
  defaultPageTemplateId: Accessor<string>;
  pageTemplates: () => PageTemplate[];
  patchActiveTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  currentPage: Accessor<TrackrNode | null>;
  openNode: (n: TrackrNode) => void;
  openNodeInNewTab?: (n: TrackrNode) => void;
  openNodeInSplit?: (n: TrackrNode) => void;
  reconcileOptimisticNodeId?: (oldId: number, newId: number) => void;
  setCreateModal: Setter<CreateModalState | null>;
  addBlockHostId: Accessor<number | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setAddBlockKind: Setter<AddBlockKind | null>;
  takeOptimisticId: () => number;
  markLocalMutation: () => void;
  /** Turns a collection block into its own collection page (reportActions). */
  promoteCollectionBlock: (b: PageBlock) => Promise<void>;
  createFromTemplate: (
    tpl: PageTemplate,
    opts: { parent: TrackrNode | null; title: string; open?: boolean },
  ) => Promise<TrackrNode | null>;
}

export function createCreationActions(deps: CreationDeps) {
  const {
    workspace, setModalError, client,
    addBlock, setAllBlocks, allBlocks, showToast, setNodes, nodes, setGlobalError, defaultPageTemplateId,
    pageTemplates, patchActiveTab, currentPage, openNode, openNodeInNewTab, openNodeInSplit,
    reconcileOptimisticNodeId, setCreateModal, addBlockHostId,
    nodesById, setAddBlockKind,
    takeOptimisticId, markLocalMutation, createFromTemplate, promoteCollectionBlock,
  } = deps;

  function openCreatedNode(node: TrackrNode, mode: OpenTargetMode = "current") {
    if (mode === "newTab" && openNodeInNewTab) {
      openNodeInNewTab(node);
    } else if (mode === "split" && openNodeInSplit) {
      openNodeInSplit(node);
    } else {
      openNode(node);
    }
  }

  /**
   * n: a new text page under parent (top level when null), from the default page
   * template, with a title no other page has so a link to it finds it. The
   * caller opens it, and a text parent links to it in its own text.
   */
  async function createChildPage(parent: TrackrNode | null): Promise<TrackrNode | null> {
    const ws = workspace();
    if (!ws) return null;
    const creatingInTemplates = Boolean(parent && (isTemplatesFolderNode(parent) || isTemplateNode(parent)));
    const defTpl = creatingInTemplates ? null : defaultTemplate();
    const title = uniqueTitle(defTpl ? defTpl.name : `Untitled ${new Date().toLocaleDateString()}`, nodes());
    if (defTpl) return createFromTemplate(defTpl, { parent, title, open: false });
    const tempId = takeOptimisticId();
    const optimistic: TrackrNode = {
      id: tempId,
      workspace_id: ws.id,
      parent_id: parent?.id ?? null,
      kind: "page",
      title,
      body_md: "",
      view_mode: "",
      updated_at: new Date().toISOString(),
      models: [],
      props: {},
    };
    setNodes((prev) => [...prev, optimistic]);
    markLocalMutation();
    showToast(`Created "${title}"`);
    const createPromise = client()
      .createNode(ws.id, { title, parent_id: parent?.id ?? null, body_md: "" })
      .then((created) => {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === tempId
              ? {
                  ...created,
                  title: n.title !== optimistic.title ? n.title : created.title,
                  body_md: n.body_md !== optimistic.body_md ? n.body_md : created.body_md,
                }
              : n,
          ),
        );
        reconcileOptimisticNodeId?.(tempId, created.id);
        return created.id;
      })
      .catch((e) => {
        if (isNetworkLikeError(e)) {
          queueOfflineCreate(client().baseUrl, ws.id, tempId, {
            title,
            parent_id: parent?.id ?? null,
            body_md: "",
          });
          showToast(`Created "${title}" offline — will sync when reconnected`);
          return null;
        }
        setNodes((prev) => prev.filter((n) => n.id !== tempId));
        setGlobalError(e instanceof Error ? e.message : String(e));
        return null;
      });
    registerOptimisticCreate(tempId, createPromise);
    return optimistic;
  }

  /** The vault's default page template, if it has one. */
  function defaultTemplate(): PageTemplate | null {
    const id = defaultPageTemplateId();
    return id ? (pageTemplates().find((t) => t.id === id) ?? null) : null;
  }

  // Ctrl/⌘+N (or Alt+N): always create a fresh document and open it in a new tab,
  // never overwriting the current tab (Ctrl+N -> new tab, Ctrl+N -> another new tab).
  function newChildPageOnScreen(opts?: { inNewTab?: boolean }) {
    const inNewTab = opts?.inNewTab !== false;
    const ev = new CustomEvent("trackr:new-child-page", {
      cancelable: true,
      detail: { inNewTab },
    });
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) return;
    void createChildPage(null).then((made) => {
      if (!made) return;
      if (inNewTab && openNodeInNewTab) openNodeInNewTab(made);
      else openNode(made);
    });
  }

  async function handleQuickInsertBlock(
    preset: "tasks" | "notes" | "checklist" | "button_new" | "button_daily",
    host: TrackrNode | null = currentPage(),
  ) {
    const ws = workspace();
    const cur = host;
    if (!ws || !cur) return;
    try {
      if (preset === "tasks") {
        const created = await addBlock(cur, "collection", builtinCollectionConfig("Tasks", BUILTIN_TASKS));
        const rowTemplates = await makeRowTemplates(client(), ws.id, created, BUILTIN_TASKS);
        setNodes((prev) => [...prev, ...rowTemplates]);
        showToast('Inserted "Tasks" collection');
      } else if (preset === "notes" || preset === "checklist") {
        const docNode = await client().createNode(ws.id, {
          title: preset === "checklist" ? "Checklist" : "Quick Notes",
          parent_id: cur.id,
          body_md: preset === "checklist" ? "- [ ] First task\n- [ ] Second task\n" : "",
          models: [],
          props: {},
        });
        setNodes((prev) => [...prev, docNode]);
        await addBlock(cur, PAGE_TILE, { title: docNode.title, node_id: String(docNode.id), display: "card" });
        showToast(preset === "checklist" ? "Inserted Checklist block" : "Inserted Quick Note");
      } else {
        const cfg: Record<string, string> =
          preset === "button_daily"
            ? { label: "◷ Open Today's Note", action: "daily" }
            : { label: "+ New Page", action: "create" };
        await addBlock(cur, "button", cfg);
        showToast(`Inserted "${cfg.label}" button`);
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  // A new page (or canvas) under host, opened at once; the sidebar lists it
  // under its parent.
  async function instantCreateDoc(
    title?: string,
    host: TrackrNode | null = currentPage(),
    openMode: OpenTargetMode = "current",
  ) {
    const ws = workspace();
    if (!ws) return;
    const creatingInTemplates = Boolean(host && (isTemplatesFolderNode(host) || isTemplateNode(host)));
    const defTpl = creatingInTemplates ? null : defaultTemplate();
    const customTitle = title?.trim() || "";
    const docTitle = customTitle || (defTpl ? defTpl.name : `Untitled ${new Date().toLocaleDateString()}`);
    if (defTpl) {
      try {
        const docNode = await createFromTemplate(defTpl, { parent: host, title: docTitle, open: false });
        if (!docNode) return;
        if (customTitle) markFreshNamedPage(docNode.id);
        openCreatedNode(docNode, openMode);
      } catch (e) {
        setGlobalError(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    const tempId = takeOptimisticId();
    const optimistic: TrackrNode = {
      id: tempId,
      workspace_id: ws.id,
      parent_id: host?.id ?? null,
      kind: "page",
      title: docTitle,
      body_md: "",
      view_mode: "",
      updated_at: new Date().toISOString(),
      models: [],
      props: {},
    };
    if (customTitle) markFreshNamedPage(tempId);
    setNodes((prev) => [...prev, optimistic]);
    markLocalMutation();
    showToast(`Created "${docTitle}"`);
    if (openMode === "current") {
      patchActiveTab({ containerId: tempId, containerTab: "page", expandedBlockId: null });
    } else {
      openCreatedNode(optimistic, openMode);
    }
    const createPromise = client()
      .createNode(ws.id, { title: docTitle, parent_id: host?.id ?? null, body_md: "" })
      .then((created) => {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === tempId
              ? {
                  ...created,
                  title: n.title !== optimistic.title ? n.title : created.title,
                  body_md: n.body_md !== optimistic.body_md ? n.body_md : created.body_md,
                }
              : n,
          ),
        );
        reconcileOptimisticNodeId?.(tempId, created.id);
        return created.id;
      })
      .catch((e) => {
        if (isNetworkLikeError(e)) {
          queueOfflineCreate(client().baseUrl, ws.id, tempId, {
            title: docTitle,
            parent_id: host?.id ?? null,
            body_md: "",
          });
          showToast(`Created "${docTitle}" offline — will sync when reconnected`);
          return null;
        }
        setNodes((prev) => prev.filter((n) => n.id !== tempId));
        setGlobalError(e instanceof Error ? e.message : String(e));
        return null;
      });
    registerOptimisticCreate(tempId, createPromise);
    await createPromise;
  }

  async function instantCreateCanvasDiagram(
    title?: string,
    host: TrackrNode | null = currentPage(),
    openMode: OpenTargetMode = "current",
  ) {
    const ws = workspace();
    if (!ws) return;
    const diagramTitle = title?.trim() || `Untitled Diagram`;
    const emptyBody = emptyCanvasJson();
    const tempId = takeOptimisticId();
    const optimistic: TrackrNode = {
      id: tempId,
      workspace_id: ws.id,
      parent_id: host?.id ?? null,
      kind: "page",
      title: diagramTitle,
      body_md: emptyBody,
      view_mode: "canvas",
      updated_at: new Date().toISOString(),
      models: [],
      props: { icon: "❖" },
    };
    setNodes((prev) => [...prev, optimistic]);
    markLocalMutation();
    showToast(`Created diagram "${diagramTitle}"`);
    if (openMode === "current") {
      patchActiveTab({ containerId: tempId, containerTab: "page", expandedBlockId: null });
    } else {
      openCreatedNode(optimistic, openMode);
    }
    const createPromise = client()
      .createNode(ws.id, {
        title: diagramTitle,
        parent_id: host?.id ?? null,
        body_md: emptyBody,
        view_mode: "canvas",
        props: { icon: "❖" },
      })
      .then((created) => {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === tempId
              ? {
                  ...created,
                  title: n.title !== optimistic.title ? n.title : created.title,
                  body_md: n.body_md !== optimistic.body_md ? n.body_md : created.body_md,
                }
              : n,
          ),
        );
        reconcileOptimisticNodeId?.(tempId, created.id);
        return created.id;
      })
      .catch((e) => {
        setNodes((prev) => prev.filter((n) => n.id !== tempId));
        setGlobalError(e instanceof Error ? e.message : String(e));
        return null;
      });
    registerOptimisticCreate(tempId, createPromise);
    await createPromise;
  }

  async function instantCreateItem(title?: string, host: TrackrNode | null = currentPage()) {
    const cur = host;
    if (!cur) return;
    if (title?.trim()) {
      await handleQuickCreate({ title: title.trim() });
      return;
    }
    setModalError("");
    setCreateModal({
      parentId: cur.id,
      parentLabel: cur.title,
    });
  }

  async function handleAddBlock(input: {
    kind: string;
    title: string;
    config_dcf: string;
    existingPageId?: number;
    starter?: string;
    ownPage?: boolean;
  }) {
    const ws = workspace();
    const hostId = addBlockHostId();
    const cur = (hostId !== null ? nodesById().get(hostId) : null) ?? currentPage();
    if (!ws || !cur) return;

    let finalCfg = input.config_dcf;

    if (isPageTile(input) && !input.existingPageId) {
      const page = await client().createNode(ws.id, {
        title: input.title || "New Page",
        parent_id: cur.id,
        body_md: "",
      });
      setNodes((prev) => [...prev, page]);
      const parsed = parseFlatDcf(finalCfg);
      parsed.node_id = String(page.id);
      finalCfg = encodeFlatDcf(parsed);
    }

    // On a text page it goes below the selected row, at the cursor, or at the end.
    const created = await addBlock(cur, input.kind, finalCfg);
    // A collection started from a built-in template gets its row templates.
    const from = BUILTIN_TEMPLATES.find((b) => b.id === input.starter)?.collection;
    if (from) {
      const rowTemplates = await makeRowTemplates(client(), ws.id, created, from);
      setNodes((prev) => [...prev, ...rowTemplates]);
    }
    setAddBlockKind(null);
    // Its own page: made one at once, with a link left here (core promote).
    if (input.ownPage && input.kind === "collection") await promoteCollectionBlock(created);
  }

  async function handleQuickCreate(opts: {
    title: string;
    view?: PageView;
    parentId?: number;
    model?: string;
    models?: string[];
    body_md?: string;
    props?: Record<string, PropValue>;
  }) {
    const ws = workspace();
    const cur = currentPage();
    if (!ws || !cur || !opts.title.trim()) return;
    const cleanTitle = opts.title.trim();
    const targetParent = opts.parentId ?? cur.id;
    const finalModels =
      opts.models && opts.models.length > 0 ? opts.models : opts.model ? [opts.model] : [];
    const finalProps = opts.props ?? {};
    const view = opts.view ?? newRowView({ parent_id: targetParent, models: finalModels, props: finalProps }, allBlocks());
    const body = bodyForView(view, opts.body_md ?? "");
    const tempId = takeOptimisticId();
    const optimistic: TrackrNode = {
      id: tempId,
      workspace_id: ws.id,
      parent_id: targetParent,
      kind: "page",
      title: cleanTitle,
      body_md: body,
      view_mode: view ?? "",
      updated_at: new Date().toISOString(),
      models: finalModels,
      props: finalProps,
    };
    // Optimistic frame-0 insertion!
    setNodes((prev) => [...prev, optimistic]);
    markLocalMutation();
    try {
      const made = await client().createPage(ws.id, {
        title: cleanTitle,
        parent_id: targetParent,
        models: finalModels,
        body_md: body,
        ...(view ? { view_mode: view } : {}),
        props: finalProps,
      });
      const created = made.node;
      if (made.blocks.length > 0) setAllBlocks((prev) => [...prev, ...made.blocks]);
      setNodes((prev) => prev.map((n) => (n.id === tempId ? created : n)));
      showToast(`Added "${created.title}"`);
    } catch (e) {
      setNodes((prev) => prev.filter((n) => n.id !== tempId));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return { createChildPage, newChildPageOnScreen, instantCreateDoc, instantCreateCanvasDiagram, instantCreateItem, handleQuickCreate, handleAddBlock, handleQuickInsertBlock };
}
