import {
  getNodeByIdMap,
  isTemplateNode,
  parseFlatDcf,
  type PageBlock,
  type TrackrNode,
} from "../api";
import { loadVaultItem, saveVaultItem, type WorkspaceTab } from "../workspacePrefs";
import { isRow, pageIcon, pageViewOf, VIEW_LABELS } from "../pageView";
import { isPageTile } from "../pageTile";

// App's setNodes: a new active-node list, or an updater over the latest one.
export type NodesUpdate = TrackrNode[] | ((prev: TrackrNode[]) => TrackrNode[]);

export type PickerCandidate =
  | {
      kind: "tab";
      key: string;
      icon: string;
      label: string;
      meta: string;
      tab: WorkspaceTab;
    }
  | {
      kind: "collection";
      key: string;
      icon: string;
      label: string;
      meta: string;
      block: PageBlock;
    }
  | {
      kind: "node";
      key: string;
      icon: string;
      label: string;
      meta: string;
      node: TrackrNode;
    };

/** Ids kept in the open vault's browser storage under base. */
export function loadJsonIds(base: string): number[] {
  try {
    const raw = loadVaultItem(base);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is number => typeof x === "number") : [];
  } catch {
    return [];
  }
}

export function saveJsonIds(base: string, ids: number[]): void {
  saveVaultItem(base, JSON.stringify(ids));
}

/** base, or base with the first free number after it, so no live page has the same title. */
export function uniqueTitle(base: string, nodes: readonly { title: string }[]): string {
  const taken = new Set(nodes.map((n) => n.title.trim().toLowerCase()));
  if (!taken.has(base.trim().toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const next = `${base} ${i}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

export function nodeIconOf(n: TrackrNode | undefined, fallback: string): string {
  const raw = n?.props?.icon;
  return typeof raw === "string" && raw.trim() ? raw.trim() : fallback;
}

export function buildSidebarOrderRank(ord: number[]): Map<number, number> {
  const rank = new Map<number, number>();
  for (let i = 0; i < ord.length; i++) rank.set(ord[i], i);
  return rank;
}

export function sortNodesBySidebarOrder(
  list: TrackrNode[],
  ord: number[] | ReadonlyMap<number, number>,
): TrackrNode[] {
  const rank = ord instanceof Map ? ord : buildSidebarOrderRank(ord as number[]);
  if (rank.size === 0) return list;
  return [...list].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.id - b.id;
  });
}

export function computeTabDisplayInfo(
  t: WorkspaceTab,
  nodes: TrackrNode[],
  allBlocks: PageBlock[],
): { icon: string; title: string } {
  if (t.containerTab === "empty") {
    return { icon: "◇", title: "New tab" };
  }
  if (t.containerTab === "health") {
    return { icon: "✚", title: "Vault Health" };
  }
  const byId = getNodeByIdMap(nodes);
  if (t.containerTab === "graph") {
    const focusNode =
      t.graphFocusNodeId != null ? byId.get(t.graphFocusNodeId) : undefined;
    return {
      icon: "◈",
      title: focusNode ? `Graph · ${focusNode.title}` : "Knowledge Graph",
    };
  }
  const cont = t.containerId != null ? byId.get(t.containerId) : undefined;
  // A text page's expanded block is an embed inside its text, so the tab keeps the page's name.
  if (t.expandedBlockId !== null && pageViewOf(cont) !== "text") {
    const blk = allBlocks.find((b) => b.id === t.expandedBlockId);
    if (blk) {
      const cfg = parseFlatDcf(blk.config_dcf);
      return {
        icon: isPageTile(blk) ? "¶" : "⊞",
        title: cfg.title || cfg.label || blk.kind,
      };
    }
  }
  if (t.containerTab === "automations") return { icon: "▷", title: "Automations" };
  return {
    icon: pageIcon(cont),
    title: cont?.title ?? "Page",
  };
}

export function buildTabSpecForNode(n: TrackrNode): Omit<WorkspaceTab, "id"> {
  return {
    containerId: n.id,
    containerTab: "page",
    expandedBlockId: null,
    openNodeId: null,
  };
}

export function buildTabPickerCandidates(opts: {
  rawQuery: string;
  includeOpenTabs: boolean;
  tabs: WorkspaceTab[];
  activeTabId: string;
  splitTabId: string | null;
  nodes: TrackrNode[];
  allBlocks: PageBlock[];
  collections: { block: PageBlock; title: string; containerTitle: string }[];
}): PickerCandidate[] {
  const q = opts.rawQuery.trim().toLowerCase();
  const out: PickerCandidate[] = [];

  if (opts.includeOpenTabs) {
    for (const ot of opts.tabs) {
      if (ot.id === opts.activeTabId) continue;
      const info = computeTabDisplayInfo(ot, opts.nodes, opts.allBlocks);
      if (!q || info.title.toLowerCase().includes(q) || "open tab".includes(q)) {
        out.push({
          kind: "tab",
          key: `tab:${ot.id}`,
          icon: info.icon,
          label: info.title,
          meta: ot.id === opts.splitTabId ? "Current split" : "Open tab",
          tab: ot,
        });
      }
    }
  }

  // Pages in the sidebar tree come before collection rows.
  const pages = opts.nodes
    .filter((n) => !isTemplateNode(n))
    .sort((a, b) => Number(isRow(a)) - Number(isRow(b)) || a.title.localeCompare(b.title));
  const cols = [...opts.collections].sort((a, b) => a.title.localeCompare(b.title));

  const matchCol = (c: { title: string; containerTitle: string }) =>
    !q ||
    c.title.toLowerCase().includes(q) ||
    c.containerTitle.toLowerCase().includes(q) ||
    "collection".includes(q);
  const matchPage = (n: TrackrNode) =>
    !q ||
    n.title.toLowerCase().includes(q) ||
    (n.models ?? []).some((m) => m.toLowerCase().includes(q)) ||
    VIEW_LABELS[pageViewOf(n)].toLowerCase().includes(q);

  const pageLimit = q ? 12 : 10;
  const colLimit = q ? 8 : 7;

  let added = 0;
  for (const d of pages) {
    if (!matchPage(d)) continue;
    out.push({
      kind: "node",
      key: `node:${d.id}`,
      icon: nodeIconOf(d, pageIcon(d)),
      label: d.title,
      meta: d.models[0] ?? VIEW_LABELS[pageViewOf(d)],
      node: d,
    });
    if (++added >= pageLimit) break;
  }

  added = 0;
  for (const col of cols) {
    if (!matchCol(col)) continue;
    out.push({
      kind: "collection",
      key: `col:${col.block.id}`,
      icon: "⊞",
      label: col.title,
      meta: col.containerTitle,
      block: col.block,
    });
    if (++added >= colLimit) break;
  }

  return out;
}
