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
import { parseIntegrationBlock, type ContainerIntegrationDef } from "../integrations";
import type { ContainerModalState, CreateModalState } from "./modalState";

export interface DocBlockDeps {
  workspace: Accessor<Workspace | null>;
  markLocalMutation: () => void;
  nodesById: Accessor<Map<number, TrackrNode>>;
  client: () => TrackrClient;
  setRawNodes: Setter<TrackrNode[]>;
  rawNodes: Accessor<TrackrNode[]>;
  docBlocksForNode: (nodeId: number) => ContainerBlock[];
  setAllBlocks: Setter<ContainerBlock[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  setEditBlockModal: Setter<ContainerBlock | null>;
  triggerAutomationById: (autoId: number) => void;
  handleRunOutputById: (outputId: number) => Promise<void>;
  openDailyNote: () => Promise<void>;
  handleSyncIntegration: (integ: ContainerIntegrationDef) => Promise<void>;
  openNode: (n: TrackrNode) => void;
  activeContainer: Accessor<TrackrNode | null>;
  setModalError: Setter<string>;
  setContainerModal: Setter<ContainerModalState | null>;
  setCreateModal: Setter<CreateModalState | null>;
}

export function createDocBlockActions(deps: DocBlockDeps) {
  const {
    workspace, markLocalMutation, nodesById, client, setRawNodes, rawNodes, docBlocksForNode,
    setAllBlocks, allBlocks, showToast, setGlobalError, setEditBlockModal, triggerAutomationById,
    handleRunOutputById, openDailyNote, handleSyncIntegration, openNode, activeContainer,
    setModalError, setContainerModal, setCreateModal,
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
        const title = (opts?.title || "Sub-container").trim() || "Sub-container";
        targetContainer = await client().createNode(ws.id, {
          title,
          kind: "container",
          parent_id: hostNode.id,
          view_mode: "grid",
        });
        setRawNodes([...rawNodes(), targetContainer]);
      }
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "container",
        config_dcf: encodeFlatDcf({
          title: targetContainer.title,
          container_id: String(targetContainer.id),
          inline: targetContainer.view_mode === "database" ? "true" : "false",
        }),
        x: 0,
        y: nextY,
        w: 12,
        h: targetContainer.view_mode === "database" ? 6 : 2,
      });
      setAllBlocks([...allBlocks(), created]);
      showToast(`Embedded container "${targetContainer.title}"`);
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
        kind: "node",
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
      setAllBlocks([...allBlocks(), created]);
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
      setRawNodes([...rawNodes(), createdNode]);

      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const createdBlk = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "node",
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
      setAllBlocks([...allBlocks(), createdBlk]);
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
      setAllBlocks([...allBlocks(), created]);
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
      setAllBlocks([...allBlocks(), created]);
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
      setAllBlocks([...allBlocks(), created]);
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
        props: {
          source_format: "obsidian_canvas",
          page_view: "canvas",
          icon: "❖",
        },
      });
      setRawNodes([...rawNodes(), diagramNode]);
      const existing = docBlocksForNode(hostNode.id);
      const nextY = existing.reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
      const created = await client().upsertBlock(ws.id, hostNode.id, {
        kind: "node",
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
      setAllBlocks([...allBlocks(), created]);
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
    if (action === "output" && Number(cfg.output_id || 0) > 0) {
      void handleRunOutputById(Number(cfg.output_id));
      return;
    }
    if (action === "daily") {
      void openDailyNote();
      return;
    }
    if (action === "integration" && Number(cfg.integration_id || 0) > 0) {
      const integ = allBlocks()
        .map(parseIntegrationBlock)
        .find((x) => x && x.id === Number(cfg.integration_id));
      if (integ) void handleSyncIntegration(integ);
      return;
    }
    if (action === "open" && Number(cfg.target_node_id || 0) > 0) {
      const target = nodesById().get(Number(cfg.target_node_id));
      if (target) openNode(target);
      return;
    }
    const host = nodesById().get(blk.container_id) ?? activeContainer();
    if (!host) return;
    setModalError("");
    if (cfg.kind === "container") {
      setContainerModal({ parentId: host.id, parentLabel: host.title });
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
      setAllBlocks([...allBlocks(), created]);
      showToast(`Embedded "${cfg.title}" in ${hostNode.title}`);
      return created;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  return { handleAddDocCollection, handleAddDocContainer, handleAddDocNode, handleCreateSubPageInNode, handleAddDocColumns, handleAddDocSection, handleAddDocButton, handleAddDocCanvas, handleRunButtonBlock };
}
