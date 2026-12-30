// Small one-shot actions the palette, keys and menus call: the daily note, the
// first page of an empty vault, bulk import, the blueprint, page links and
// stepping through top-level pages.

import type { Accessor, Setter } from "solid-js";
import {
  isSidebarHidden,
  isTemplateNode,
  isTrashedNode,
  parseFlatDcf,
  type CollectionFieldSpec,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { writeClipboardText } from "../clipboardText";
import { shiftIsoDay, todayIso } from "../dates";
import { buildNodeHash, loadDailyNotesEnabled } from "../workspacePrefs";
import { isRow } from "../pageView";
import { PAGE_TILE } from "../pageTile";
import type { ImportedEntry } from "../reports";
import type { WorkspaceTab } from "../workspacePrefs";
import type { NodesUpdate } from "./workspaceHelpers";
import type { AddBlock } from "./blockAdd";
import {
  markFreshNamedPage,
  mergeResolvedOptimisticNode,
  registerOptimisticCreate,
} from "./optimisticNodes";
import {
  buildPeriodicNoteDraft,
  findPeriodicNotes,
  resolvePeriodicStepTarget,
  type PeriodicCadence,
} from "./periodicNotes";

export interface QuickActionDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  nodes: Accessor<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setNodes: (next: NodesUpdate) => void;
  allBlocks: Accessor<PageBlock[]>;
  /** Adds a block to a page (core add_block, app/blockAdd.ts). */
  addBlock: AddBlock;
  rootPages: Accessor<TrackrNode[]>;
  focusedTab: () => WorkspaceTab | null;
  currentPageId: Accessor<number | null>;
  setCurrentPageId: (id: number) => void;
  settingsHostNode: Accessor<TrackrNode | null>;
  owningCollectionsForNode: (node: TrackrNode) => PageBlock[];
  upsertCollectionField: (block: PageBlock, spec: CollectionFieldSpec) => Promise<void>;
  reopenClosedTab: () => boolean;
  recordRecent: (id: number) => void;
  setVaultOpen: Setter<boolean>;
  setBlueprintModal: Setter<string | null>;
  openNode: (n: TrackrNode) => void;
  takeOptimisticId?: () => number;
  reconcileOptimisticNodeId?: (oldId: number, newId: number) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
}

/** Returns all active daily note pages (`YYYY-MM-DD`) sorted chronologically ascending. */
export function findDailyNotes(allNodes: TrackrNode[]): TrackrNode[] {
  return findPeriodicNotes(allNodes, "daily");
}

/**
 * Resolves the target ISO date when stepping to the previous (`-1`) or next (`1`) daily note.
 * Preserved for callers/tests; delegates to `resolvePeriodicStepTarget`.
 */
export function resolveDailyStepTarget(
  allNodes: TrackrNode[],
  activeNode: TrackrNode | null | undefined,
  dir: -1 | 1,
  today = todayIso(),
): { node: TrackrNode | null; iso: string } {
  const step = resolvePeriodicStepTarget(allNodes, activeNode, dir, today);
  return { node: step.node, iso: step.key };
}

/** Picks a random visible, active note from the vault (avoiding `excludeId` when >1 exists). */
export function pickRandomNote(
  allNodes: TrackrNode[],
  excludeId?: number | null,
  rng: () => number = Math.random,
): TrackrNode | null {
  const pool = allNodes.filter(
    (n) => !isTemplateNode(n) && !isTrashedNode(n) && !isSidebarHidden(n),
  );
  if (pool.length === 0) return null;
  const filtered =
    excludeId != null && pool.length > 1
      ? pool.filter((n) => n.id !== excludeId)
      : pool;
  const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * filtered.length);
  return filtered[idx] ?? filtered[0] ?? null;
}

export function createQuickActions(deps: QuickActionDeps) {
  const {
    workspace, client, nodes, nodesById, setNodes, allBlocks, addBlock, rootPages, focusedTab,
    currentPageId, setCurrentPageId, settingsHostNode, owningCollectionsForNode,
    upsertCollectionField, reopenClosedTab, recordRecent, setVaultOpen, setBlueprintModal,
    openNode, takeOptimisticId, reconcileOptimisticNodeId, showToast, setGlobalError,
  } = deps;

  async function openPeriodicNote(cadence: PeriodicCadence, targetKey?: string) {
    const ws = workspace();
    if (!ws) return;
    const draft = buildPeriodicNoteDraft(cadence, targetKey, nodes());
    const existingNote = nodes().find(
      (n) => !isTemplateNode(n) && !isTrashedNode(n) && n.title.trim() === draft.key,
    );
    if (existingNote) {
      openNode(existingNote);
      showToast(`Opened ${draft.label} · ${draft.key}`);
      return;
    }
    try {
      let parentPage = nodes().find(
        (n) =>
          !isRow(n) &&
          !isTemplateNode(n) &&
          !isTrashedNode(n) &&
          draft.parentMatches.includes(n.title.trim().toLowerCase()),
      );
      if (parentPage && takeOptimisticId && reconcileOptimisticNodeId) {
        const hostParent = parentPage;
        const tempId = takeOptimisticId();
        const optimistic: TrackrNode = {
          id: tempId,
          workspace_id: ws.id,
          parent_id: hostParent.id,
          kind: "page",
          title: draft.key,
          body_md: draft.body_md,
          view_mode: "",
          updated_at: new Date().toISOString(),
          models: draft.models,
          props: draft.props,
        };
        markFreshNamedPage(tempId);
        setNodes((prev) => [...prev, optimistic]);
        openNode(optimistic);
        const tplSuffix = draft.usedTemplate ? ` (from "${draft.usedTemplate}")` : "";
        showToast(`Created ${draft.label} · ${draft.key}${tplSuffix}`);
        const createPromise = client()
          .createNode(ws.id, {
            title: draft.key,
            parent_id: hostParent.id,
            body_md: draft.body_md,
            models: draft.models,
            props: draft.props,
          })
          .then((created) => {
            setNodes((prev) =>
              prev.map((n) => (n.id === tempId ? mergeResolvedOptimisticNode(n, optimistic, created) : n)),
            );
            reconcileOptimisticNodeId(tempId, created.id);
            void addBlock(hostParent, PAGE_TILE, { title: draft.key, node_id: String(created.id) }, {});
            return created.id;
          })
          .catch((e) => {
            setNodes((prev) => prev.filter((n) => n.id !== tempId));
            setGlobalError(e instanceof Error ? e.message : String(e));
            return null;
          });
        registerOptimisticCreate(tempId, createPromise);
        return;
      }
      if (!parentPage) {
        const created = await client().createNode(ws.id, {
          title: draft.defaultParentTitle,
          parent_id: null,
          body_md: "",
          models: [],
          props: { icon: "◷" },
        });
        parentPage = created;
        setNodes((prev) => [...prev, created]);
      }
      const created = await client().createNode(ws.id, {
        title: draft.key,
        parent_id: parentPage.id,
        body_md: draft.body_md,
        models: draft.models,
        props: draft.props,
      });
      markFreshNamedPage(created.id);
      setNodes((prev) => [...prev, created]);
      openNode(created);
      void addBlock(parentPage, PAGE_TILE, { title: draft.key, node_id: String(created.id) }, {});
      const tplSuffix = draft.usedTemplate ? ` (from "${draft.usedTemplate}")` : "";
      showToast(`Created ${draft.label} · ${draft.key}${tplSuffix}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function openDailyNote(targetIso?: string) {
    if (!loadDailyNotesEnabled()) {
      showToast("Daily Notes are disabled in Settings");
      return;
    }
    await openPeriodicNote("daily", targetIso);
  }

  async function openWeeklyNote(targetKey?: string) {
    if (!loadDailyNotesEnabled()) {
      showToast("Daily Notes are disabled in Settings");
      return;
    }
    await openPeriodicNote("weekly", targetKey);
  }

  async function openMonthlyNote(targetKey?: string) {
    if (!loadDailyNotesEnabled()) {
      showToast("Daily Notes are disabled in Settings");
      return;
    }
    await openPeriodicNote("monthly", targetKey);
  }

  async function openYesterdayDailyNote() {
    await openDailyNote(shiftIsoDay(todayIso(), -1).iso);
  }

  async function openTomorrowDailyNote() {
    await openDailyNote(shiftIsoDay(todayIso(), 1).iso);
  }

  async function stepDailyNote(dir: -1 | 1) {
    const ft = focusedTab();
    const activeId = ft && ft.containerId > 0 ? ft.containerId : currentPageId();
    const active = activeId != null ? (nodesById().get(activeId) ?? null) : null;
    const step = resolvePeriodicStepTarget(nodes(), active, dir);
    if (step.node) {
      openNode(step.node);
      const label =
        step.cadence === "weekly"
          ? "Weekly Note"
          : step.cadence === "monthly"
            ? "Monthly Note"
            : "Daily Note";
      showToast(`Opened ${label} · ${step.key}`);
      return;
    }
    await openPeriodicNote(step.cadence, step.key);
  }

  function openRandomNote() {
    const ft = focusedTab();
    const curId = ft && ft.containerId > 0 ? ft.containerId : currentPageId();
    const picked = pickRandomNote(nodes(), curId);
    if (!picked) {
      showToast("No notes available to open");
      return;
    }
    openNode(picked);
    showToast(`Opened random note · ${picked.title || "Untitled"}`);
  }

  // A vault with no pages starts with one top-level text page.
  async function createFirstPage() {
    const ws = workspace();
    if (!ws) return;
    try {
      const created = await client().createNode(ws.id, { title: "Untitled", parent_id: null, body_md: "" });
      setNodes((prev) => [...prev, created]);
      setCurrentPageId(created.id);
      recordRecent(created.id);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleBulkImport(
    entries: ImportedEntry[],
    opts: { targetModel?: string; targetCollectionTag?: string },
  ) {
    const ws = workspace();
    const cur = settingsHostNode();
    if (!ws || !cur || entries.length === 0) return;
    // Rows of the chosen collection get its tag, model and defaults the one
    // way every row does (core create_page with collection_block).
    const tag = (opts.targetCollectionTag ?? "").trim();
    const col = tag
      ? allBlocks().find((b) => b.kind === "collection" && (parseFlatDcf(b.config_dcf).collection_tag || "").trim() === tag)
      : undefined;
    const createdList: TrackrNode[] = [];
    for (const entry of entries) {
      const created = await client().createNode(ws.id, {
        title: entry.title,
        parent_id: col ? col.container_id : cur.id,
        models: opts.targetModel ? [opts.targetModel] : [],
        props: { ...entry.props, ...(tag && !col ? { _collection: tag } : {}) },
        body_md: entry.body_md,
        ...(col ? { collection_block: col.id } : {}),
      });
      createdList.push(created);
    }
    setNodes((prev) => [...prev, ...createdList]);
    showToast(`Imported ${createdList.length} ${createdList.length === 1 ? "entry" : "entries"}`);
  }

  async function openBlueprint() {
    const ws = workspace();
    if (!ws) return;
    setVaultOpen(false);
    try {
      setBlueprintModal(await client().getBlueprint(ws.id));
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleAddCollectionPropertyFromPage(node: TrackrNode, spec: CollectionFieldSpec) {
    const colBlock = owningCollectionsForNode(node)[0];
    if (colBlock) {
      void upsertCollectionField(colBlock, spec);
      showToast(`Added property "${spec.name}"`);
    }
  }

  function handleReopenClosedTab() {
    if (reopenClosedTab()) {
      showToast("Reopened closed tab");
    }
  }

  function copyNodeDirectLink(nodeId: number) {
    const target = nodesById().get(nodeId);
    const url = `${window.location.origin}${window.location.pathname}${buildNodeHash(nodeId)}`;
    void writeClipboardText(url).then((ok) => {
      if (!ok) {
        showToast("Couldn't copy the link: the browser blocked clipboard access");
        return;
      }
      showToast(target ? `Copied link to "${target.title}"` : "Copied page link");
    });
  }

  // Previous / next top-level page, from the palette.
  function stepTopLevelPage(delta: -1 | 1) {
    const list = rootPages();
    if (list.length <= 1) return;
    const curId = focusedTab()?.containerId ?? currentPageId();
    const idx = list.findIndex((c) => c.id === curId);
    const next = list[(idx + delta + list.length) % list.length];
    if (next) openNode(next);
  }

  return {
    openPeriodicNote, openDailyNote, openWeeklyNote, openMonthlyNote,
    openYesterdayDailyNote, openTomorrowDailyNote, stepDailyNote,
    openRandomNote, createFirstPage, handleBulkImport, openBlueprint,
    handleAddCollectionPropertyFromPage, handleReopenClosedTab, copyNodeDirectLink,
    stepTopLevelPage,
  };
}
