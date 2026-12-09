// Container layout templates: saving a container's blocks as a template,
// deleting one, and copying a template's blocks into a container.

import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  encodeTemplateConfig,
  parseFlatDcf,
  type ContainerBlock,
  type ContainerTemplate,
  type TemplateBlockSpec,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { isStandaloneHub } from "../pageView";
import { instantiateTemplateSpecsToContainer } from "./templateCloning";
import type { NodesUpdate } from "./workspaceHelpers";

export interface ContainerTemplateDeps {
  activeContainer: Accessor<TrackrNode | null>;
  workspace: Accessor<Workspace | null>;
  rootContainers: Accessor<TrackrNode[]>;
  nodes: Accessor<TrackrNode[]>;
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  client: () => TrackrClient;
  setAllBlocks: Setter<ContainerBlock[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  allBlocks: Accessor<ContainerBlock[]>;
  refreshContainerBlocks: (wsId: number, containerId: number) => Promise<void>;
  templates: Accessor<ContainerTemplate[]>;
  setNodes: (next: NodesUpdate) => void;
}

export function createContainerTemplateActions(deps: ContainerTemplateDeps) {
  const {
    activeContainer, workspace, rootContainers, nodes, canvasBlocksForNode, client, setAllBlocks,
    showToast, allBlocks, refreshContainerBlocks, templates, setNodes,
  } = deps;

  async function saveCurrentContainerAsTemplate(
    name: string,
    description = "",
    source: TrackrNode | null = activeContainer(),
  ) {
    const ws = workspace();
    const cur = source;
    const hostContainer =
      rootContainers()[0] ?? cur ?? nodes().find((n) => isStandaloneHub(n));
    if (!ws || !cur || !hostContainer) return;
    const cleanName = name.trim() || `${cur.title} Template`;
    const specs: TemplateBlockSpec[] = canvasBlocksForNode(cur.id).map((b) => {
      const cfg = parseFlatDcf(b.config_dcf);
      if (b.kind === "doc") {
        const nid = Number(cfg.node_id || 0);
        const docNode = nid > 0 ? nodes().find((n) => n.id === nid) : undefined;
        const stripped = { ...cfg };
        delete stripped.node_id;
        return {
          source_id: b.id,
          kind: b.kind,
          config_dcf: encodeFlatDcf(stripped),
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          doc_title: docNode?.title || cfg.title || "Notes",
          doc_body: docNode?.body_md ?? "",
        };
      }
      if (b.kind === "container") {
        const stripped = { ...cfg };
        delete stripped.container_id;
        return {
          source_id: b.id,
          kind: b.kind,
          config_dcf: encodeFlatDcf(stripped),
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
        };
      }
      return {
        source_id: b.id,
        kind: b.kind,
        config_dcf: b.config_dcf,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
      };
    });
    const saved = await client().upsertBlock(ws.id, hostContainer.id, {
      kind: "template",
      config_dcf: encodeTemplateConfig({
        name: cleanName,
        description: description.trim(),
        blocks: specs,
      }),
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    setAllBlocks((prev) => [...prev, saved]);
    showToast(`Saved template "${cleanName}" (${specs.length} blocks)`);
  }

  async function deleteTemplate(tpl: ContainerTemplate) {
    const ws = workspace();
    const blk = allBlocks().find((b) => b.id === tpl.id);
    if (!ws || !blk) return;
    setAllBlocks((prev) => prev.filter((b) => b.id !== tpl.id));
    try {
      await client().deleteBlock(ws.id, blk.container_id, blk.id);
      showToast(`Deleted template "${tpl.name}"`);
    } catch {
      await refreshContainerBlocks(ws.id, blk.container_id);
    }
  }

  async function instantiateTemplateIntoContainer(containerId: number, templateId: number) {
    const ws = workspace();
    const tpl = templates().find((t) => t.id === templateId);
    if (!ws || !tpl) return;
    const cloned = await instantiateTemplateSpecsToContainer({
      client: client(),
      workspaceId: ws.id,
      targetNodeId: containerId,
      specs: tpl.blocks,
    });
    if (cloned.createdNodes.length > 0) setNodes((prev) => [...prev, ...cloned.createdNodes]);
    if (cloned.createdBlocks.length > 0) setAllBlocks((prev) => [...prev, ...cloned.createdBlocks]);
  }

  return {
    saveCurrentContainerAsTemplate, deleteTemplate, instantiateTemplateIntoContainer,
  };
}
