// Blocks embedded in a page's body: collections, linked pages, sub-pages,
// buttons and canvases (each made and placed by core add_block), plus
// running a button.

import type { Accessor, Setter } from "solid-js";
import {
  parseFlatDcf,
  type BlockPlace,
  type BaseViewStyle,
  type PageBlock,
  type SavedBaseView,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { emptyCanvasJson } from "../canvasDiagram";
import type { CreateModalState } from "./modalState";
import { isCollectionPage } from "../pageView";
import { PAGE_TILE } from "../pageTile";
import { reportIdOfButton } from "../reports";
import type { AddBlock } from "./blockAdd";

export interface DocBlockDeps {
  workspace: Accessor<Workspace | null>;
  markLocalMutation: () => void;
  nodesById: Accessor<Map<number, TrackrNode>>;
  client: () => TrackrClient;
  setRawNodes: Setter<TrackrNode[]>;
  addBlock: AddBlock;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  setEditBlockModal: Setter<PageBlock | null>;
  triggerAutomationById: (autoId: number, itemId?: number) => void;
  handleRunReportById: (reportId: number) => Promise<void>;
  openDailyNote: () => Promise<void>;
  openNode: (n: TrackrNode) => void;
  currentPage: Accessor<TrackrNode | null>;
  setModalError: Setter<string>;
  setCreateModal: Setter<CreateModalState | null>;
}

export function createDocBlockActions(deps: DocBlockDeps) {
  const {
    workspace, markLocalMutation, nodesById, client, setRawNodes, addBlock,
    showToast, setGlobalError, setEditBlockModal, triggerAutomationById,
    handleRunReportById, openDailyNote, openNode, currentPage,
    setModalError, setCreateModal,
  } = deps;

  /** A tile showing `target` on `host`: a card, or a link row. */
  function addTile(host: TrackrNode, target: TrackrNode, card: boolean, place?: BlockPlace) {
    const cfg: Record<string, string> = { title: target.title, node_id: String(target.id) };
    if (card) cfg.display = "card";
    return addBlock(host, PAGE_TILE, cfg, place);
  }

  async function handleAddDocPageLink(
    hostNode: TrackrNode,
    opts?: { containerId?: number; title?: string },
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      let targetPage: TrackrNode | null = null;
      if (opts?.containerId) {
        targetPage = nodesById().get(opts.containerId) ?? null;
      }
      if (!targetPage) {
        const title = (opts?.title || "Sub-page").trim() || "Sub-page";
        const created = await client().createNode(ws.id, {
          title,
          parent_id: hostNode.id,
        });
        targetPage = created;
        setRawNodes((prev) => [...prev, created]);
      }
      const created = await addTile(hostNode, targetPage, isCollectionPage(targetPage), place);
      showToast(`Embedded page "${targetPage.title}"`);
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocNode(
    hostNode: TrackrNode,
    targetNode: TrackrNode,
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    if (!workspace() || hostNode.id === targetNode.id) return null;
    try {
      const created = await addTile(hostNode, targetNode, true, place);
      showToast(`Embedded "${targetNode.title}" in ${hostNode.title}`);
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleCreateSubPageInNode(
    hostNode: TrackrNode,
    title?: string,
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const pageTitle = (title || "Untitled Page").trim() || "Untitled Page";
      const createdNode = await client().createNode(ws.id, {
        title: pageTitle,
        parent_id: hostNode.id,
        body_md: "",
      });
      setRawNodes((prev) => [...prev, createdNode]);
      const createdBlk = await addTile(hostNode, createdNode, false, place);
      showToast(`Created sub-page "${createdNode.title}"`);
      return createdBlk;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocButton(hostNode: TrackrNode, place?: BlockPlace): Promise<PageBlock | null> {
    if (!workspace()) return null;
    try {
      const created = await addBlock(hostNode, "button", { label: "New Page", action: "create" }, place);
      setEditBlockModal(created);
      showToast("Added action button");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocCanvas(hostNode: TrackrNode, place?: BlockPlace): Promise<PageBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const diagramNode = await client().createNode(ws.id, {
        title: "Diagram",
        parent_id: hostNode.id,
        body_md: emptyCanvasJson(),
        view_mode: "canvas",
        props: {
          icon: "❖",
        },
      });
      setRawNodes((prev) => [...prev, diagramNode]);
      const created = await addTile(hostNode, diagramNode, true, place);
      showToast("Embedded new Canvas Diagram");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocMetric(
    hostNode: TrackrNode,
    opts?: Record<string, string>,
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    if (!workspace()) return null;
    try {
      const created = await addBlock(
        hostNode,
        "metric",
        {
          title: "Total Pages",
          metric: "count",
          accent: "accent",
          ...(opts ?? {}),
        },
        place,
      );
      if (!opts) setEditBlockModal(created);
      showToast("Added KPI metric card");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocQuery(
    hostNode: TrackrNode,
    opts?: Record<string, string>,
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    if (!workspace()) return null;
    try {
      const created = await addBlock(
        hostNode,
        "query",
        {
          title: "Saved Search",
          query: "",
          sort: "updated_desc",
          limit: "8",
          ...(opts ?? {}),
        },
        place,
      );
      if (!opts) setEditBlockModal(created);
      showToast("Added saved search widget");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocTasks(
    hostNode: TrackrNode,
    opts?: Record<string, string>,
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    if (!workspace()) return null;
    try {
      const created = await addBlock(
        hostNode,
        "tasks",
        {
          title: "Tasks",
          scope: "subtree",
          include_self: "true",
          group_by: "page",
          show_completed: "false",
          ...(opts ?? {}),
        },
        place,
      );
      if (!opts) setEditBlockModal(created);
      showToast("Added task rollup block");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocForm(
    hostNode: TrackrNode,
    opts?: Record<string, string>,
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    if (!workspace()) return null;
    try {
      const created = await addBlock(
        hostNode,
        "form",
        {
          title: "Form",
          target_kind: "collection",
          submit_label: "Add",
          reset_after: "true",
          ...(opts ?? {}),
        },
        place,
      );
      if (!opts) setEditBlockModal(created);
      showToast("Added inline form block");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  function handleRunButtonBlock(blk: PageBlock) {
    const cfg = parseFlatDcf(blk.config_dcf);
    const action = cfg.action || "create";
    if (action === "automation" && Number(cfg.automation_id || 0) > 0) {
      triggerAutomationById(Number(cfg.automation_id), blk.container_id);
      return;
    }
    if (reportIdOfButton(cfg) > 0) {
      void handleRunReportById(reportIdOfButton(cfg));
      return;
    }
    if (action === "daily") {
      void openDailyNote();
      return;
    }
    if (action === "open" && Number(cfg.target_node_id || 0) > 0) {
      const target = nodesById().get(Number(cfg.target_node_id));
      if (target) openNode(target);
      return;
    }
    const host = nodesById().get(blk.container_id) ?? currentPage();
    if (!host) return;
    setModalError("");
    setCreateModal({
      parentId: host.id,
      parentLabel: host.title,
      collectionModel: cfg.model || undefined,
    });
  }

  async function handleAddDocCollection(
    hostNode: TrackrNode,
    opts?: {
      title?: string;
      model?: string;
      viewType?: BaseViewStyle;
      scope?: "local" | "global" | "subtree";
    },
    place?: BlockPlace,
  ): Promise<PageBlock | null> {
    if (!workspace()) return null;
    const viewType: BaseViewStyle = opts?.viewType ?? "table";
    const VIEW_TITLES: Partial<Record<BaseViewStyle, string>> = {
      table: "Table",
      board: "Board",
      calendar: "Calendar",
      list: "List",
      cards: "Cards",
      timeline: "Timeline",
      chart: "Chart",
    };
    const viewName = VIEW_TITLES[viewType] ?? "Table";
    const defaultView: SavedBaseView = {
      id: "default",
      name: viewName,
      type: viewType,
      filters: [],
      sortField: "title",
      sortDir: "asc",
      ...(viewType === "board" ? { groupBy: "Status" } : {}),
      ...(viewType === "calendar" || viewType === "timeline" ? { dateField: "Date" } : {}),
      ...(viewType === "calendar" ? { calendarSpan: "month" as const } : {}),
    };
    const scope = opts?.scope ?? "local";
    const cfg: Record<string, string> = {
      title: opts?.title || (opts?.model ? opts.model : viewType === "table" ? "Collection" : viewName),
      views_json: JSON.stringify([defaultView]),
      active_view: "default",
      scope,
    };
    if (scope === "local") cfg.collection_tag = `doccol_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    if (opts?.model) {
      cfg.model = opts.model;
    } else if (viewType === "board") {
      cfg.fields_json = JSON.stringify([
        {
          name: "Status",
          type: "select",
          choices: ["To Do", "Doing", "Done"],
          choiceColors: { "To Do": "gray", Doing: "blue", Done: "green" },
        },
      ]);
    } else if (viewType === "calendar" || viewType === "timeline") {
      cfg.fields_json = JSON.stringify([{ name: "Date", type: "date" }]);
    }
    try {
      const created = await addBlock(hostNode, "collection", cfg, place);
      showToast(`Embedded "${cfg.title}" in ${hostNode.title}`);
      return created;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  return { handleAddDocCollection, handleAddDocPageLink, handleAddDocNode, handleCreateSubPageInNode, handleAddDocButton, handleAddDocCanvas, handleAddDocMetric, handleAddDocQuery, handleAddDocTasks, handleAddDocForm, handleRunButtonBlock };
}
