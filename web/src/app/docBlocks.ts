// Blocks embedded in a page's body: collections, containers, linked pages,
// sub-pages, columns, sections, buttons and canvases, plus running a button.

import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  parseFlatDcf,
  type BaseViewStyle,
  type ContainerBlock,
  type SavedBaseView,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { emptyCanvasJson } from "../canvasDiagram";
import type { NewPageModalState, CreateModalState } from "./modalState";
import { isCollectionPage } from "../pageView";
import { PAGE_TILE } from "../pageTile";
import { reportIdOfButton } from "../reports";

export interface DocBlockDeps {
  workspace: Accessor<Workspace | null>;
  markLocalMutation: () => void;
  nodesById: Accessor<Map<number, TrackrNode>>;
  client: () => TrackrClient;
  setRawNodes: Setter<TrackrNode[]>;
  docBlocksForNode: (nodeId: number) => ContainerBlock[];
  setAllBlocks: Setter<ContainerBlock[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  setEditBlockModal: Setter<ContainerBlock | null>;
  triggerAutomationById: (autoId: number) => void;
  handleRunReportById: (reportId: number) => Promise<void>;
  openDailyNote: () => Promise<void>;
  openNode: (n: TrackrNode) => void;
  currentPage: Accessor<TrackrNode | null>;
  setModalError: Setter<string>;
  setNewPageModal: Setter<NewPageModalState | null>;
  setCreateModal: Setter<CreateModalState | null>;
}

export function createDocBlockActions(deps: DocBlockDeps) {
  const {
    workspace, markLocalMutation, nodesById, client, setRawNodes, docBlocksForNode,
    setAllBlocks, showToast, setGlobalError, setEditBlockModal, triggerAutomationById,
    handleRunReportById, openDailyNote, openNode, currentPage,
    setModalError, setNewPageModal, setCreateModal,
  } = deps;

  async function handleAddDocContainer(
    hostNode: TrackrNode,
    opts?: { containerId?: number; title?: string },
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      let targetContainer: TrackrNode | null = null;
      if (opts?.containerId) {
        targetContainer = nodesById().get(opts.containerId) ?? null;
      }
      if (!targetContainer) {
        const title = (opts?.title || "Sub-page").trim() || "Sub-page";
        const created = await client().createNode(ws.id, {
          title,
          kind: "container",
          parent_id: hostNode.id,
          view_mode: "layout",
        });
        targetContainer = created;
        setRawNodes((prev) => [...prev, created]);
      }
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: PAGE_TILE,
        config_dcf: encodeFlatDcf({
          title: targetContainer.title,
          node_id: String(targetContainer.id),
          inline: isCollectionPage(targetContainer) ? "true" : "false",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: isCollectionPage(targetContainer) ? 6 : 2,
      });
      setAllBlocks((prev) => [...prev, created]);
      showToast(`Embedded page "${targetContainer.title}"`);
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocNode(
    hostNode: TrackrNode,
    targetNode: TrackrNode,
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws || hostNode.id === targetNode.id) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: PAGE_TILE,
        config_dcf: encodeFlatDcf({
          title: targetNode.title,
          node_id: String(targetNode.id),
          inline: "true",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 5,
      });
      setAllBlocks((prev) => [...prev, created]);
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
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const pageTitle = (title || "Untitled Page").trim() || "Untitled Page";
      const createdNode = await client().createNode(ws.id, {
        title: pageTitle,
        kind: "doc",
        parent_id: hostNode.id,
        body_md: "",
      });
      setRawNodes((prev) => [...prev, createdNode]);

      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const createdBlk = await client().upsertBlock(ws.id, hostNode.id, {
        kind: PAGE_TILE,
        config_dcf: encodeFlatDcf({
          title: createdNode.title,
          node_id: String(createdNode.id),
          display: "compact",
          inline: "false",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 2,
      });
      setAllBlocks((prev) => [...prev, createdBlk]);
      showToast(`Created sub-page "${createdNode.title}"`);
      return createdBlk;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocColumns(hostNode: TrackrNode): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const cols = [
        { id: `c_${Date.now().toString(36)}_1`, title: "Column 1", body: "" },
        { id: `c_${Date.now().toString(36)}_2`, title: "Column 2", body: "" },
      ];
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "columns",
        config_dcf: encodeFlatDcf({ cols_json: JSON.stringify(cols) }),
        x: 0,
        y: nextY,
        w: 12,
        h: 4,
      });
      setAllBlocks((prev) => [...prev, created]);
      showToast("Added side-by-side columns");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocSection(
    hostNode: TrackrNode,
    title?: string,
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const secTitle = (title || "Section").trim() || "Section";
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "section",
        config_dcf: encodeFlatDcf({
          title: secTitle,
          body: "",
          collapsed: "false",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 4,
      });
      setAllBlocks((prev) => [...prev, created]);
      showToast(`Added section "${secTitle}"`);
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocButton(hostNode: TrackrNode): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "button",
        config_dcf: encodeFlatDcf({
          label: "New Item",
          action: "create",
          kind: "item",
        }),
        x: 0,
        y: nextY,
        w: 4,
        h: 1,
      });
      setAllBlocks((prev) => [...prev, created]);
      setEditBlockModal(created);
      showToast("Added action button");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function handleAddDocCanvas(hostNode: TrackrNode): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const diagramTitle = `Diagram`;
      const diagramNode = await client().createNode(ws.id, {
        title: diagramTitle,
        kind: "doc",
        parent_id: hostNode.id,
        body_md: emptyCanvasJson(),
        view_mode: "canvas",
        props: {
          source_format: "obsidian_canvas",
          icon: "❖",
        },
      });
      setRawNodes((prev) => [...prev, diagramNode]);
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: PAGE_TILE,
        config_dcf: encodeFlatDcf({
          title: diagramNode.title,
          node_id: String(diagramNode.id),
          inline: "true",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: 6,
      });
      setAllBlocks((prev) => [...prev, created]);
      showToast("Embedded new Canvas Diagram");
      return created;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  function handleRunButtonBlock(blk: ContainerBlock) {
    const cfg = parseFlatDcf(blk.config_dcf);
    const action = cfg.action || "create";
    if (action === "automation" && Number(cfg.automation_id || 0) > 0) {
      triggerAutomationById(Number(cfg.automation_id));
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
    if (cfg.kind === "container") {
      setNewPageModal({ parentId: host.id, parentLabel: host.title });
    } else {
      setCreateModal({
        parentId: host.id,
        parentLabel: host.title,
        defaultKind: cfg.kind === "doc" ? "doc" : "item",
        collectionModel: cfg.model || undefined,
      });
    }
  }

  async function handleAddDocCollection(
    hostNode: TrackrNode,
    opts?: {
      title?: string;
      model?: string;
      viewType?: BaseViewStyle;
      scope?: "local" | "global";
    },
  ): Promise<ContainerBlock | null> {
    const ws = workspace();
    if (!ws) return null;
    const existing = docBlocksForNode(hostNode.id);
    const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
    const viewType: BaseViewStyle = opts?.viewType ?? "table";
    const viewName =
      viewType === "board"
        ? "Board"
        : viewType === "calendar"
          ? "Calendar"
          : "Table";
    const defaultView: SavedBaseView = {
      id: "default",
      name: viewName,
      type: viewType,
      filters: [],
      sortField: "title",
      sortDir: "asc",
    };
    const isGlobal = opts?.scope === "global";
    const cfg: Record<string, string> = {
      title: opts?.title || (opts?.model ? opts.model : "Collection"),
      views_json: JSON.stringify([defaultView]),
      active_view: "default",
    };
    if (isGlobal) {
      cfg.scope = "global";
      if (opts?.model) cfg.model = opts.model;
    } else {
      cfg.scope = "local";
      cfg.collection_tag = `doccol_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      if (opts?.model) cfg.model = opts.model;
    }
    try {
      markLocalMutation();
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: isGlobal ? "hoist" : "collection",
        config_dcf: encodeFlatDcf(cfg),
        x: 0,
        y: nextY,
        w: 12,
        h: 6,
      });
      setAllBlocks((prev) => [...prev, created]);
      showToast(`Embedded "${cfg.title}" in ${hostNode.title}`);
      return created;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  return { handleAddDocCollection, handleAddDocContainer, handleAddDocNode, handleCreateSubPageInNode, handleAddDocColumns, handleAddDocSection, handleAddDocButton, handleAddDocCanvas, handleRunButtonBlock };
}
