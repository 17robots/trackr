// Small one-shot actions the palette, keys and menus call: the daily note, the
// first page of an empty vault, bulk import, the blueprint, page links and
// stepping through top-level pages.

import type { Accessor, Setter } from "solid-js";
import {
  isTemplateNode,
  parseFlatDcf,
  type CollectionFieldSpec,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { writeClipboardText } from "../clipboardText";
import { todayIso } from "../dates";
import { buildNodeHash } from "../paletteHelpers";
import { isRow } from "../pageView";
import { PAGE_TILE } from "../pageTile";
import type { ImportedEntry } from "../reports";
import type { WorkspaceTab } from "../workspacePrefs";
import type { NodesUpdate } from "./workspaceHelpers";
import type { AddBlock } from "./blockAdd";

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

export function createQuickActions(deps: QuickActionDeps) {
  const {
    workspace, client, nodes, nodesById, setNodes, allBlocks, addBlock, rootPages, focusedTab,
    currentPageId, setCurrentPageId, settingsHostNode, owningCollectionsForNode,
    upsertCollectionField, reopenClosedTab, recordRecent, setVaultOpen, setBlueprintModal,
    openNode, showToast, setGlobalError,
  } = deps;

  async function openDailyNote() {
    const ws = workspace();
    if (!ws) return;
    const today = todayIso();
    const existingNote = nodes().find(
      (n) => !isTemplateNode(n) && n.title.trim() === today,
    );
    if (existingNote) {
      openNode(existingNote);
      showToast(`Opened Daily Note · ${today}`);
      return;
    }
    try {
      let dailyPage = nodes().find(
        (n) =>
          !isRow(n) &&
          !isTemplateNode(n) &&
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
      const weekday = new Date().toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
      const created = await client().createNode(ws.id, {
        title: today,
        parent_id: dailyPage.id,
        body_md: `# ${weekday}\n\n## Focus\n- [ ] \n\n## Notes\n`,
        models: [],
        props: { date: today },
      });
      setNodes((prev) => [...prev, created]);
      // Its tile goes at the end of the daily page's text (core add_block).
      await addBlock(dailyPage, PAGE_TILE, { title: today, node_id: String(created.id) }, {});
      openNode(created);
      showToast(`Created Daily Note · ${today}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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
    openDailyNote, createFirstPage, handleBulkImport, openBlueprint,
    handleAddCollectionPropertyFromPage, handleReopenClosedTab, copyNodeDirectLink,
    stepTopLevelPage,
  };
}
