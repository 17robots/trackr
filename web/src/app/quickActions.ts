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
import { parseIsoDay, shiftIsoDay, todayIso } from "../dates";
import { buildNodeHash } from "../workspacePrefs";
import { isRow } from "../pageView";
import { PAGE_TILE } from "../pageTile";
import type { ImportedEntry } from "../reports";
import type { WorkspaceTab } from "../workspacePrefs";
import type { NodesUpdate } from "./workspaceHelpers";
import type { AddBlock } from "./blockAdd";
import { markFreshNamedPage } from "./optimisticNodes";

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
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
}

const DAILY_NOTE_TITLE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns all active daily note pages (`YYYY-MM-DD`) sorted chronologically ascending. */
export function findDailyNotes(allNodes: TrackrNode[]): TrackrNode[] {
  return allNodes
    .filter(
      (n) =>
        !isTemplateNode(n) &&
        !isTrashedNode(n) &&
        DAILY_NOTE_TITLE_RE.test(n.title.trim()),
    )
    .sort((a, b) => a.title.trim().localeCompare(b.title.trim()));
}

/**
 * Resolves the target ISO date when stepping to the previous (`-1`) or next (`1`) daily note.
 * - If currently viewing a daily note: steps to the adjacent existing daily note in that
 *   direction, or falls back to the adjacent calendar day (`date ± 1`) when at the edge.
 * - If not viewing a daily note: jumps to the nearest existing daily note on or before
 *   today (`-1`), or today (`+1`), falling back to `today ± 1`.
 */
export function resolveDailyStepTarget(
  allNodes: TrackrNode[],
  activeNode: TrackrNode | null | undefined,
  dir: -1 | 1,
  today = todayIso(),
): { node: TrackrNode | null; iso: string } {
  const daily = findDailyNotes(allNodes);
  const activeIso =
    activeNode && DAILY_NOTE_TITLE_RE.test(activeNode.title.trim())
      ? activeNode.title.trim()
      : null;

  if (activeIso) {
    if (dir < 0) {
      for (let i = daily.length - 1; i >= 0; i--) {
        if (daily[i].title.trim() < activeIso) {
          return { node: daily[i], iso: daily[i].title.trim() };
        }
      }
      return { node: null, iso: shiftIsoDay(activeIso, -1).iso };
    }
    for (let i = 0; i < daily.length; i++) {
      if (daily[i].title.trim() > activeIso) {
        return { node: daily[i], iso: daily[i].title.trim() };
      }
    }
    return { node: null, iso: shiftIsoDay(activeIso, 1).iso };
  }

  if (dir < 0) {
    for (let i = daily.length - 1; i >= 0; i--) {
      if (daily[i].title.trim() < today) {
        return { node: daily[i], iso: daily[i].title.trim() };
      }
    }
    return { node: null, iso: shiftIsoDay(today, -1).iso };
  }
  for (let i = 0; i < daily.length; i++) {
    if (daily[i].title.trim() > today) {
      return { node: daily[i], iso: daily[i].title.trim() };
    }
  }
  return { node: null, iso: shiftIsoDay(today, 1).iso };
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
    openNode, showToast, setGlobalError,
  } = deps;

  async function openDailyNote(targetIso?: string) {
    const ws = workspace();
    if (!ws) return;
    const dayIso = targetIso && DAILY_NOTE_TITLE_RE.test(targetIso) ? targetIso : todayIso();
    const existingNote = nodes().find(
      (n) => !isTemplateNode(n) && !isTrashedNode(n) && n.title.trim() === dayIso,
    );
    if (existingNote) {
      openNode(existingNote);
      showToast(`Opened Daily Note · ${dayIso}`);
      return;
    }
    try {
      let dailyPage = nodes().find(
        (n) =>
          !isRow(n) &&
          !isTemplateNode(n) &&
          !isTrashedNode(n) &&
          (n.title.toLowerCase() === "daily notes" || n.title.toLowerCase() === "journal"),
      );
      if (!dailyPage) {
        const created = await client().createNode(ws.id, {
          title: "Daily Notes",
          parent_id: null,
          body_md: "",
          models: [],
          props: { icon: "◷" },
        });
        dailyPage = created;
        setNodes((prev) => [...prev, created]);
      }
      const dateObj = parseIsoDay(dayIso) ?? new Date();
      const weekday = dateObj.toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
      const created = await client().createNode(ws.id, {
        title: dayIso,
        parent_id: dailyPage.id,
        body_md: `# ${weekday}\n\n## Focus\n- [ ] \n\n## Notes\n`,
        models: [],
        props: { date: dayIso },
      });
      markFreshNamedPage(created.id);
      setNodes((prev) => [...prev, created]);
      // Its tile goes at the end of the daily page's text (core add_block).
      await addBlock(dailyPage, PAGE_TILE, { title: dayIso, node_id: String(created.id) }, {});
      openNode(created);
      showToast(`Created Daily Note · ${dayIso}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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
    const step = resolveDailyStepTarget(nodes(), active, dir);
    if (step.node) {
      openNode(step.node);
      showToast(`Opened Daily Note · ${step.iso}`);
      return;
    }
    await openDailyNote(step.iso);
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
    openDailyNote, openYesterdayDailyNote, openTomorrowDailyNote, stepDailyNote,
    openRandomNote, createFirstPage, handleBulkImport, openBlueprint,
    handleAddCollectionPropertyFromPage, handleReopenClosedTab, copyNodeDirectLink,
    stepTopLevelPage,
  };
}
