// Container reports: the report lists for settings and the automation editor,
// saving and deleting reports, running one by id, and promoting a collection
// block to its own page.

import { createMemo, type Accessor, type Setter } from "solid-js";
import type { ContainerBlock, ModelForm, TrackrClient, TrackrNode, Workspace } from "../api";
import type { ReportOption } from "../AutomationsView";
import {
  encodeReportConfig,
  isReportBlock,
  parseReportBlock,
  REPORT_KIND_META,
  type ContainerReportDef,
} from "../reports";
import type { AutoModalState } from "./modalState";

export interface ReportDeps {
  settingsHostNode: Accessor<TrackrNode | null>;
  allBlocks: Accessor<ContainerBlock[]>;
  autoModal: Accessor<AutoModalState | null>;
  activeContainerId: () => number | null;
  nodesById: Accessor<Map<number, TrackrNode>>;
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  reloadWorkspaceData: () => Promise<void>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  setAllBlocks: Setter<ContainerBlock[]>;
  activeContainer: Accessor<TrackrNode | null>;
  nodes: Accessor<TrackrNode[]>;
  setRunReportModal: Setter<{ output: ContainerReportDef; container: TrackrNode; } | null>;
  formsForScope: (scopeNodeId: number | null) => Record<string, ModelForm>;
}

export function createReportActions(deps: ReportDeps) {
  const {
    settingsHostNode, allBlocks, autoModal, activeContainerId, nodesById, workspace, client,
    reloadWorkspaceData, showToast, setGlobalError, setAllBlocks, activeContainer, nodes,
    setRunReportModal, formsForScope,
  } = deps;

  const containerReports = createMemo((): ContainerReportDef[] => {
    const cid = settingsHostNode()?.id ?? null;
    if (cid === null) return [];
    return allBlocks()
      .filter((b) => b.container_id === cid)
      .map(parseReportBlock)
      .filter((x): x is ContainerReportDef => x !== null);
  });

  /** Reports a generate_report step can render: the editing container's first, then the rest by name. */
  const automationReports = createMemo((): ReportOption[] => {
    const here = autoModal()?.initial?.containerId ?? autoModal()?.containerId ?? activeContainerId();
    return allBlocks()
      .map(parseReportBlock)
      .filter((r): r is ContainerReportDef => r !== null)
      .map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        kindLabel: REPORT_KIND_META[r.kind].shortLabel,
        params: r.docSpec?.params ?? [],
        containerId: r.containerId,
        containerTitle: nodesById().get(r.containerId)?.title ?? "?",
      }))
      .sort((a, b) => Number(b.containerId === here) - Number(a.containerId === here) || a.name.localeCompare(b.name));
  });

  async function handlePromoteCollectionBlock(b: ContainerBlock) {
    const ws = workspace();
    if (!ws) return;
    try {
      const page = await client().promoteBlock(ws.id, b.id);
      await reloadWorkspaceData();
      showToast(`"${page.title}" is now its own page`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function saveContainerReport(
    def: Omit<ContainerReportDef, "id" | "containerId">,
    existingId?: number,
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const saved = await client().upsertBlock(ws.id, cur.id, {
      id: existingId,
      kind: "report",
      config_dcf: encodeReportConfig(def),
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    });
    if (existingId) {
      setAllBlocks((prev) => prev.map((b) => (b.id === saved.id ? saved : b)));
    } else {
      setAllBlocks((prev) => [...prev, saved]);
    }
    showToast(`Saved report "${def.name}"`);
  }

  async function deleteContainerReport(out: ContainerReportDef) {
    const ws = workspace();
    if (!ws) return;
    await client().deleteBlock(ws.id, out.containerId, out.id);
    setAllBlocks((prev) => prev.filter((b) => b.id !== out.id));
    showToast(`Deleted report "${out.name}"`);
  }

  async function handleRunReportById(reportId: number) {
    const blk = allBlocks().find((b) => b.id === reportId && isReportBlock(b));
    const out = blk ? parseReportBlock(blk) : null;
    if (!out) {
      showToast("That report no longer exists");
      return;
    }
    const container = nodesById().get(out.containerId) ?? activeContainer();
    if (!container) return;
    const [{ executeDocumentReport }, { specForReport }] = await Promise.all([import("../reportRunner"), import("../reportStudio")]);
    if (specForReport(out, container, nodes()).params.length > 0) {
      setRunReportModal({ output: out, container });
      return;
    }
    showToast(executeDocumentReport(out, container, nodes(), allBlocks(), undefined, formsForScope(container.id)).detail);
  }

  return {
    containerReports, automationReports, handlePromoteCollectionBlock, saveContainerReport,
    deleteContainerReport, handleRunReportById,
  };
}
