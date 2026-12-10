// Creating pages, canvases, items, containers and layout blocks: the instant
// New Page / Canvas / Item commands, quick create from collections, the Add
// Block modal, quick-insert presets, and turning an auto base into a real block.

import type { Accessor, Setter } from "solid-js";
import {
  COLLECTION_PRESETS,
  encodeFlatDcf,
  parseFlatDcf,
  type ContainerBlock,
  type PageTemplate,
  type PropValue,
  type SavedBaseView,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { emptyCanvasJson } from "../canvasDiagram";
import type { WorkspaceTab } from "../workspacePrefs";
import type { AddBlockKind, NewPageModalState, CreateModalState } from "./modalState";
import { cloneNodeLayoutBlocks, remapEmbedMarkersInBody } from "./templateCloning";
import { uniqueTitle, type NodesUpdate } from "./workspaceHelpers";
import { isCollectionPage, pageViewOf } from "../pageView";

export interface CreationDeps {
  activeLayoutHostNode: Accessor<TrackrNode | null>;
  workspace: Accessor<Workspace | null>;
  setModalError: Setter<string>;
  setNewPageModal: Setter<NewPageModalState | null>;
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  client: () => TrackrClient;
  setAllBlocks: Setter<ContainerBlock[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setNodes: (next: NodesUpdate) => void;
  nodes: Accessor<TrackrNode[]>;
  setGlobalError: Setter<string>;
  defaultPageTemplateId: Accessor<string>;
  pageTemplates: () => PageTemplate[];
  patchActiveTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  currentPage: Accessor<TrackrNode | null>;
  openNode: (n: TrackrNode) => void;
  setCreateModal: Setter<CreateModalState | null>;
  addBlockHostId: Accessor<number | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  addBlockTargetSectionId: Accessor<number | null>;
  setAddBlockTargetSectionId: Setter<number | null>;
  setAddBlockKind: Setter<AddBlockKind | null>;
  takeOptimisticId: () => number;
  markLocalMutation: () => void;
  isLayoutSurface: (n: TrackrNode) => boolean;
}

export function createCreationActions(deps: CreationDeps) {
  const {
    activeLayoutHostNode, workspace, setModalError, setNewPageModal, canvasBlocksForNode, client,
    setAllBlocks, allBlocks, showToast, setNodes, nodes, setGlobalError, defaultPageTemplateId,
    pageTemplates, patchActiveTab, currentPage, openNode, setCreateModal, addBlockHostId,
    nodesById, addBlockTargetSectionId, setAddBlockTargetSectionId, setAddBlockKind,
    takeOptimisticId, markLocalMutation, isLayoutSurface,
  } = deps;

  /**
   * Puts a tile for page on parent when parent is a layout page, the only kind of
   * page with a grid to hold one. True when it did.
   */
  async function tileOnLayoutParent(parent: TrackrNode, page: TrackrNode): Promise<boolean> {
    const ws = workspace();
    if (!ws || !isLayoutSurface(parent) || isCollectionPage(parent)) return false;
    const view = pageViewOf(page);
    const tileKind = view === "layout" || view === "collection" ? "container" : "doc";
    const nextRowY = canvasBlocksForNode(parent.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
    const tile = await client().upsertBlock(ws.id, parent.id, {
      kind: tileKind,
      config_dcf: encodeFlatDcf(
        tileKind === "container"
          ? { title: page.title, container_id: String(page.id) }
          : { title: page.title, node_id: String(page.id) },
      ),
      x: 0,
      y: nextRowY,
      w: 12,
      h: 2,
    });
    setAllBlocks((prev) => [...prev, tile]);
    return true;
  }

  /**
   * n: a new text page under parent (top level when null), from the default page
   * template, with a title no other page has so a link to it finds it. A layout
   * parent gets a tile for it (tiled); the caller opens it, and a text parent
   * links to it in its own text.
   */
  async function createChildPage(parent: TrackrNode | null): Promise<{ page: TrackrNode; tiled: boolean } | null> {
    const ws = workspace();
    if (!ws) return null;
    const defTplId = defaultPageTemplateId();
    const defTpl = defTplId ? (pageTemplates().find((t) => t.id === defTplId) ?? null) : null;
    const title = uniqueTitle(defTpl ? defTpl.name : `Untitled ${new Date().toLocaleDateString()}`, nodes());
    const initProps: Record<string, PropValue> = {};
    if (defTpl?.icon) initProps.icon = defTpl.icon;
    try {
      const page = await client().createNode(ws.id, {
        title,
        kind: "doc",
        parent_id: parent?.id ?? null,
        body_md: defTpl?.body_md ?? "",
        props: initProps,
      });
      setNodes((prev) => [...prev, page]);
      const tiled = parent !== null && (await tileOnLayoutParent(parent, page));
      showToast(`Created "${title}"`);
      return { page, tiled };
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  // n from outside the page (Alt+N, the palette): the page on screen makes the child
  // page, so a text page links to it (NodePageView and GridCanvas listen for
  // trackr:new-child-page); with no page on screen, a new top-level page.
  function newChildPageOnScreen() {
    const ev = new CustomEvent("trackr:new-child-page", { cancelable: true });
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) return;
    void createChildPage(null).then((made) => {
      if (made) openNode(made.page);
    });
  }

  async function handleQuickInsertBlock(
    preset:
      | "tasks"
      | "notes"
      | "checklist"
      | "button_new"
      | "button_daily"
      | "section"
      | "container",
    sectionId?: number,
    host: TrackrNode | null = activeLayoutHostNode(),
  ) {
    const ws = workspace();
    const cur = host;
    if (!ws || !cur) return;
    if (preset === "container") {
      setModalError("");
      setNewPageModal({ parentId: cur.id, parentLabel: cur.title });
      return;
    }
    const secPatch: Record<string, string> = sectionId ? { section_id: String(sectionId) } : {};
    const maxY = canvasBlocksForNode(cur.id).reduce((m, b) => Math.max(m, b.y + Math.max(1, b.h)), 0);
    try {
      if (preset === "section") {
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "section",
          x: 0,
          y: maxY,
          w: 12,
          h: 2,
          config_dcf: encodeFlatDcf({ title: "Section", collapsed: "false" }),
        });
        setAllBlocks((prev) => [...prev, created]);
        showToast("Added collapsible section");
      } else if (preset === "tasks") {
        const tasksPreset = COLLECTION_PRESETS.find((p) => p.id === "tasks") ?? COLLECTION_PRESETS[1];
        const presetViews = tasksPreset.views ?? [];
        const cfg: Record<string, string> = {
          title: "Tasks",
          fields_json: JSON.stringify(tasksPreset.fields),
          ...(presetViews.length > 0
            ? { views_json: JSON.stringify(presetViews), active_view: presetViews[0].id }
            : {}),
          open_in: "center",
          ...secPatch,
        };
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "collection",
          x: 0,
          y: maxY,
          w: 12,
          h: 6,
          config_dcf: encodeFlatDcf(cfg),
        });
        setAllBlocks((prev) => [...prev, created]);
        showToast('Inserted "Tasks" collection');
      } else if (preset === "notes" || preset === "checklist") {
        const docNode = await client().createNode(ws.id, {
          title: preset === "checklist" ? "Checklist" : "Quick Notes",
          kind: "doc",
          parent_id: cur.id,
          body_md: preset === "checklist" ? "- [ ] First task\n- [ ] Second task\n" : "",
          models: [],
          props: {},
        });
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
          x: 0,
          y: maxY,
          w: 12,
          h: 4,
          config_dcf: encodeFlatDcf({
            title: docNode.title,
            node_id: String(docNode.id),
            ...secPatch,
          }),
        });
        setNodes((prev) => [...prev, docNode]);
        setAllBlocks((prev) => [...prev, created]);
        showToast(preset === "checklist" ? "Inserted Checklist block" : "Inserted Quick Note");
      } else if (preset === "button_new" || preset === "button_daily") {
        const cfg: Record<string, string> =
          preset === "button_daily"
            ? { label: "◷ Open Today's Note", action: "daily", ...secPatch }
            : { label: "+ New Item", action: "create", kind: "item", ...secPatch };
        const created = await client().upsertBlock(ws.id, cur.id, {
          kind: "button",
          x: 0,
          y: maxY,
          w: 4,
          h: 1,
          config_dcf: encodeFlatDcf(cfg),
        });
        setAllBlocks((prev) => [...prev, created]);
        showToast(`Inserted "${cfg.label}" button`);
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleMaterializeAutoBase(
    nextViews: SavedBaseView[],
    nextActiveId: string,
    host: TrackrNode | null = activeLayoutHostNode(),
  ) {
    const ws = workspace();
    const cur = host;
    if (!ws || !cur) return;
    const active = nextViews.find((v) => v.id === nextActiveId) ?? nextViews[0];
    const cfg = encodeFlatDcf({
      title: cur.title,
      scope: "local",
      view: active.type,
      active_view: active.id,
      views_json: JSON.stringify(nextViews),
    });
    try {
      const created = await client().upsertBlock(ws.id, cur.id, {
        kind: "collection",
        config_dcf: cfg,
        x: 0,
        y: 0,
        w: 12,
        h: 7,
      });
      setAllBlocks((prev) => [...prev, created]);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateDoc(
    title?: string,
    sectionId?: number,
    host: TrackrNode | null = activeLayoutHostNode(),
  ) {
    const ws = workspace();
    const cur = host;
    if (!ws || !cur) return;
    const defTplId = defaultPageTemplateId();
    const defTpl = defTplId ? (pageTemplates().find((t) => t.id === defTplId) ?? null) : null;
    const docTitle = title?.trim() || (defTpl ? defTpl.name : `Untitled ${new Date().toLocaleDateString()}`);
    const initProps: Record<string, PropValue> = {};
    if (defTpl?.icon) initProps.icon = defTpl.icon;
    try {
      const docNode = await client().createNode(ws.id, {
        title: docTitle,
        kind: "doc",
        parent_id: cur.id,
        body_md: defTpl?.body_md ?? "",
        props: initProps,
      });

      // Place it as a clean Notion page row right on the current Space canvas (or inside focused Section)!
      const nextRowY = canvasBlocksForNode(cur.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
      const docCfg: Record<string, string> = {
        title: docTitle,
        node_id: String(docNode.id),
      };
      if (sectionId) docCfg.section_id = String(sectionId);
      const docBlock = await client().upsertBlock(ws.id, cur.id, {
        kind: "doc",
        config_dcf: encodeFlatDcf(docCfg),
        x: 0,
        y: nextRowY,
        w: 12,
        h: 2,
      });
      setAllBlocks((prev) => [...prev, docBlock]);
      setNodes((prev) => [...prev, docNode]);

      patchActiveTab({
        containerId: docNode.id,
        containerTab: "layout",
        expandedBlockId: null,
      });
      showToast(`Created "${docTitle}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateCanvasDiagram(
    title?: string,
    sectionId?: number,
    host: TrackrNode | null = activeLayoutHostNode(),
  ) {
    const ws = workspace();
    const cur = host;
    if (!ws) return;
    const diagramTitle = title?.trim() || `Untitled Diagram`;
    try {
      const docNode = await client().createNode(ws.id, {
        title: diagramTitle,
        kind: "doc",
        parent_id: cur ? cur.id : null,
        body_md: emptyCanvasJson(),
        view_mode: "canvas",
        props: {
          source_format: "obsidian_canvas",
          icon: "❖",
        },
      });

      if (cur) {
        const nextRowY = canvasBlocksForNode(cur.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
        const docCfg: Record<string, string> = {
          title: diagramTitle,
          node_id: String(docNode.id),
        };
        if (sectionId) docCfg.section_id = String(sectionId);
        const docBlock = await client().upsertBlock(ws.id, cur.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf(docCfg),
          x: 0,
          y: nextRowY,
          w: 12,
          h: 2,
        });
        setAllBlocks((prev) => [...prev, docBlock]);
      }
      setNodes((prev) => [...prev, docNode]);

      patchActiveTab({
        containerId: docNode.id,
        containerTab: "layout",
        expandedBlockId: null,
      });
      showToast(`Created diagram "${diagramTitle}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateContainer(title: string) {
    const ws = workspace();
    if (!ws || !title.trim()) return;
    try {
      const created = await client().createNode(ws.id, {
        title: title.trim(),
        kind: "container",
        parent_id: currentPage()?.id ?? null,
      });
      setNodes((prev) => [...prev, created]);
      openNode(created);
      showToast(`Created page "${created.title}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function instantCreateItem(title?: string, host: TrackrNode | null = currentPage()) {
    const cur = host;
    if (!cur) return;
    if (title?.trim()) {
      await handleQuickCreate({ title: title.trim(), kind: "item" });
      return;
    }
    setModalError("");
    setCreateModal({
      parentId: cur.id,
      parentLabel: cur.title,
      defaultKind: "item",
    });
  }

  async function handleAddBlock(input: {
    kind: string;
    title: string;
    config_dcf: string;
    w: number;
    h: number;
    existingContainerId?: number;
  }) {
    const ws = workspace();
    const hostId = addBlockHostId();
    const cur = (hostId !== null ? nodesById().get(hostId) : null) ?? activeLayoutHostNode();
    if (!ws || !cur) return;

    let finalCfg = input.config_dcf;

    if (input.kind === "doc") {
      const docNode = await client().createNode(ws.id, {
        title: input.title || "Notes",
        kind: "doc",
        parent_id: cur.id,
        body_md: "",
      });
      setNodes((prev) => [...prev, docNode]);
      const parsed = parseFlatDcf(finalCfg);
      parsed.node_id = String(docNode.id);
      finalCfg = encodeFlatDcf(parsed);
    } else if (input.kind === "container" && !input.existingContainerId) {
      const subNode = await client().createNode(ws.id, {
        title: input.title || "New Page",
        kind: "container",
        parent_id: cur.id,
      });
      setNodes((prev) => [...prev, subNode]);
      const parsed = parseFlatDcf(finalCfg);
      parsed.container_id = String(subNode.id);
      finalCfg = encodeFlatDcf(parsed);
    }

    const targetSecId = addBlockTargetSectionId();
    if (targetSecId) {
      const parsed = parseFlatDcf(finalCfg);
      parsed.section_id = String(targetSecId);
      finalCfg = encodeFlatDcf(parsed);
      setAddBlockTargetSectionId(null);
    }

    const nextRowY = canvasBlocksForNode(cur.id).reduce((acc, b) => Math.max(acc, b.y + 1), 0);
    const created = await client().upsertBlock(ws.id, cur.id, {
      kind: input.kind,
      config_dcf: finalCfg,
      x: 0,
      y: nextRowY,
      w: 12,
      h: input.h,
    });
    setAllBlocks((prev) => [...prev, created]);
    setAddBlockKind(null);
  }

  async function handleQuickCreate(opts: {
    title: string;
    kind: "container" | "doc" | "item";
    parentId?: number;
    model?: string;
    models?: string[];
    body_md?: string;
    props?: Record<string, PropValue>;
    templateNodeId?: number;
  }) {
    const ws = workspace();
    const cur = currentPage();
    if (!ws || !cur || !opts.title.trim()) return;
    const cleanTitle = opts.title.trim();
    const targetParent = opts.parentId ?? cur.id;
    const finalModels =
      opts.models && opts.models.length > 0 ? opts.models : opts.model ? [opts.model] : [];
    const finalProps = opts.props ?? {};
    const tempId = takeOptimisticId();
    const optimistic: TrackrNode = {
      id: tempId,
      workspace_id: ws.id,
      parent_id: targetParent,
      kind: opts.kind,
      title: cleanTitle,
      body_md: opts.body_md ?? "",
      view_mode: "",
      updated_at: new Date().toISOString(),
      models: finalModels,
      props: finalProps,
    };
    // Optimistic frame-0 insertion!
    setNodes((prev) => [...prev, optimistic]);
    markLocalMutation();
    try {
      let created = await client().createNode(ws.id, {
        title: cleanTitle,
        kind: opts.kind,
        parent_id: targetParent,
        models: finalModels,
        body_md: opts.body_md ?? "",
        props: finalProps,
      });
      let extraNodes: TrackrNode[] = [];
      if (opts.templateNodeId) {
        const cloned = await cloneNodeLayoutBlocks({
          client: client(),
          workspaceId: ws.id,
          sourceNodeId: opts.templateNodeId,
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
      setNodes((prev) => [
        ...prev.map((n) => (n.id === tempId ? created : n)),
        ...extraNodes,
      ]);
      showToast(`Added "${created.title}"`);
    } catch (e) {
      setNodes((prev) => prev.filter((n) => n.id !== tempId));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return { createChildPage, newChildPageOnScreen, tileOnLayoutParent, instantCreateDoc, instantCreateCanvasDiagram, instantCreateItem, instantCreateContainer, handleQuickCreate, handleAddBlock, handleQuickInsertBlock, handleMaterializeAutoBase };
}
