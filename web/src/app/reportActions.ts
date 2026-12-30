// Page reports: the report lists for settings and the automation editor,
// saving and deleting reports, running one by id, and promoting a collection
// block to its own page.

import { createMemo, type Accessor, type Setter } from "solid-js";
import type { PageBlock, ModelForm, TrackrClient, TrackrNode, Workspace } from "../api";
import type { ReportOption } from "../AutomationsView";
import {
  encodeReportConfig,
  isReportBlock,
  parseReportBlock,
  REPORT_KIND_META,
  type ReportDef,
} from "../reports";
import type { AutoModalState } from "./modalState";

export interface ReportDeps {
  settingsHostNode: Accessor<TrackrNode | null>;
  allBlocks: Accessor<PageBlock[]>;
  autoModal: Accessor<AutoModalState | null>;
  currentPageId: () => number | null;
  nodesById: Accessor<Map<number, TrackrNode>>;
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  reloadWorkspaceData: () => Promise<void>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  setAllBlocks: Setter<PageBlock[]>;
  currentPage: Accessor<TrackrNode | null>;
  nodes: Accessor<TrackrNode[]>;
  setRunReportModal: Setter<{ output: ReportDef; container: TrackrNode; } | null>;
  formsForScope: (scopeNodeId: number | null) => Record<string, ModelForm>;
  /** Blocks to Trash as one undo step (app/deletion.ts). */
  deleteBlocks: (blockIds: number[], label: string, toast: string) => Promise<boolean>;
}

export function createReportActions(deps: ReportDeps) {
  const {
    settingsHostNode, allBlocks, autoModal, currentPageId, nodesById, workspace, client,
    reloadWorkspaceData, showToast, setGlobalError, setAllBlocks, currentPage, nodes,
    setRunReportModal, formsForScope,
  } = deps;

  const hostReports = createMemo((): ReportDef[] => {
    const cid = settingsHostNode()?.id ?? null;
    if (cid === null) return [];
    return allBlocks()
      .filter((b) => b.container_id === cid)
      .map(parseReportBlock)
      .filter((x): x is ReportDef => x !== null);
  });

  /** Reports a generate_report step can render: the editing container's first, then the rest by name. */
  const automationReports = createMemo((): ReportOption[] => {
    const here = autoModal()?.initial?.containerId ?? autoModal()?.containerId ?? currentPageId();
    return allBlocks()
      .map(parseReportBlock)
      .filter((r): r is ReportDef => r !== null)
      .map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        kindLabel: REPORT_KIND_META[r.kind].shortLabel,
        params: r.docSpec.params,
        containerId: r.containerId,
        containerTitle: nodesById().get(r.containerId)?.title ?? "?",
      }))
      .sort((a, b) => Number(b.containerId === here) - Number(a.containerId === here) || a.name.localeCompare(b.name));
  });

  async function handlePromoteCollectionBlock(b: PageBlock) {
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

  async function savePageReport(
    def: Omit<ReportDef, "id" | "containerId">,
    existingId?: number,
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur) return;
    const block = { kind: "report", config_dcf: encodeReportConfig(def) };
    // A new report is made by core add_block (no row: nothing is placed).
    const saved = existingId
      ? await client().saveBlock(ws.id, cur.id, { id: existingId, ...block })
      : (await client().addBlock(ws.id, cur.id, block)).block;
    if (existingId) {
      setAllBlocks((prev) => prev.map((b) => (b.id === saved.id ? saved : b)));
    } else {
      setAllBlocks((prev) => [...prev, saved]);
    }
    showToast(`Saved report "${def.name}"`);
  }

  // To Trash as one undo step, as any block.
  async function deletePageReport(out: ReportDef) {
    await deps.deleteBlocks([out.id], `Delete report "${out.name}"`, `Deleted report "${out.name}"`);
  }

  async function handleRunReportById(reportId: number) {
    const blk = allBlocks().find((b) => b.id === reportId && isReportBlock(b));
    const out = blk ? parseReportBlock(blk) : null;
    if (!out) {
      showToast("That report no longer exists");
      return;
    }
    const container = nodesById().get(out.containerId) ?? currentPage();
    if (!container) return;
    const [{ executeDocumentReport }, { hydrateReportNodes }] = await Promise.all([
      import("../reportRunner"),
      import("../reportStudio/evaluate"),
    ]);
    if (out.docSpec.params.length > 0 || out.kind === "pdf") {
      setRunReportModal({ output: out, container });
      return;
    }
    const ws = workspace();
    const forms = formsForScope(container.id);
    const hydratedNodes = await hydrateReportNodes(
      out.docSpec,
      container,
      nodes(),
      allBlocks(),
      ws
        ? async (ids) => {
            const res = await client().getNodeBodies(ws.id, ids);
            const map = new Map<number, string>();
            for (const item of res.bodies) map.set(item.id, item.body_md);
            return map;
          }
        : null,
      forms,
    );
    showToast(executeDocumentReport(out, container, hydratedNodes, allBlocks(), undefined, forms).detail);
  }

  return {
    hostReports, automationReports, handlePromoteCollectionBlock, savePageReport,
    deletePageReport, handleRunReportById,
  };
}
