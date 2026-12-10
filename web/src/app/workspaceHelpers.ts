import {
  isTemplateNode,
  parseFlatDcf,
  type ContainerBlock,
  type TrackrNode,
} from "../api";
import type { WorkspaceTab } from "../workspacePrefs";
import { isCollectionPage, isHub, pageIcon, pageViewOf, VIEW_LABELS } from "../pageView";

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
      block: ContainerBlock;
    }
  | {
      kind: "node";
      key: string;
      icon: string;
      label: string;
      meta: string;
      node: TrackrNode;
    };

export function saveJsonIds(key: string, ids: number[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}


export function isSidebarContainer(n: TrackrNode): boolean {
  return isHub(n);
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

export function sortNodesBySidebarOrder(list: TrackrNode[], ord: number[]): TrackrNode[] {
  if (ord.length === 0) return list;
  const rank = new Map(ord.map((id, i) => [id, i]));
  return [...list].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.id - b.id;
  });
}

export function descendantIdSet(rootId: number, all: TrackrNode[]): Set<number> {
  const out = new Set<number>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of all) {
      if (n.parent_id !== null && out.has(n.parent_id) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
    }
  }
  return out;
}

export function computeTabDisplayInfo(
  t: WorkspaceTab,
  nodes: TrackrNode[],
  allBlocks: ContainerBlock[],
): { icon: string; title: string } {
  if (t.containerTab === "empty") {
    return { icon: "◇", title: "New tab" };
  }
  if (t.containerTab === "health") {
    return { icon: "✚", title: "Vault Health" };
  }
  if (t.containerTab === "graph") {
    const focusNode =
      t.graphFocusNodeId != null ? nodes.find((n) => n.id === t.graphFocusNodeId) : undefined;
    return {
      icon: "◈",
      title: focusNode ? `Graph · ${focusNode.title}` : "Knowledge Graph",
    };
  }
  const cont = nodes.find((n) => n.id === t.containerId);
  // A text page's expanded block is an embed inside its text, so the tab keeps the page's name.
  if (t.expandedBlockId !== null && pageViewOf(cont) !== "text") {
    const blk = allBlocks.find((b) => b.id === t.expandedBlockId);
    if (blk) {
      const cfg = parseFlatDcf(blk.config_dcf);
      return {
        icon: blk.kind === "doc" ? "¶" : "⊞",
        title: cfg.title || cfg.label || blk.kind,
      };
    }
  }
  if (t.containerTab === "base") return { icon: "⊞", title: t.browseBaseModel || "Base" };
  if (t.containerTab === "automations") return { icon: "▷", title: "Automations" };
  if (t.containerTab === "settings") return { icon: "≡", title: cont?.title ?? "Settings" };
  return {
    icon: pageIcon(cont),
    title: cont?.title ?? "Page",
  };
}

export function buildTabSpecForNode(n: TrackrNode): Omit<WorkspaceTab, "id"> {
  return {
    containerId: n.id,
    containerTab: "layout",
    expandedBlockId: null,
    openNodeId: null,
    browseBaseModel: "",
  };
}

export function buildTabPickerCandidates(opts: {
  rawQuery: string;
  includeOpenTabs: boolean;
  tabs: WorkspaceTab[];
  activeTabId: string;
  splitTabId: string | null;
  nodes: TrackrNode[];
  allBlocks: ContainerBlock[];
  collections: { block: ContainerBlock; title: string; containerTitle: string }[];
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

  const visibleNodes = opts.nodes.filter(
    (n) =>
      !isTemplateNode(n),
  );
  const containers = visibleNodes
    .filter((n) => isSidebarContainer(n))
    .sort((a, b) => a.title.localeCompare(b.title));
  const cols = [...opts.collections].sort((a, b) => a.title.localeCompare(b.title));
  const docs = visibleNodes
    .filter((n) => !isSidebarContainer(n))
    .sort((a, b) => a.title.localeCompare(b.title));

  const matchCont = (n: TrackrNode) =>
    !q ||
    n.title.toLowerCase().includes(q) ||
    (isCollectionPage(n) ? "database collection" : "container").includes(q);
  const matchCol = (c: { title: string; containerTitle: string }) =>
    !q ||
    c.title.toLowerCase().includes(q) ||
    c.containerTitle.toLowerCase().includes(q) ||
    "collection".includes(q);
  const matchDoc = (n: TrackrNode) =>
    !q ||
    n.title.toLowerCase().includes(q) ||
    (n.models ?? []).some((m) => m.toLowerCase().includes(q)) ||
    n.kind.includes(q);

  const contLimit = q ? 8 : 7;
  const colLimit = q ? 8 : 7;
  const docLimit = q ? 8 : 6;

  let added = 0;
  for (const c of containers) {
    if (!matchCont(c)) continue;
    out.push({
      kind: "node",
      key: `node:${c.id}`,
      icon: nodeIconOf(c, isCollectionPage(c) ? "⊞" : "▣"),
      label: c.title,
      meta: isCollectionPage(c) ? "Database" : "Page",
      node: c,
    });
    if (++added >= contLimit) break;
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

  added = 0;
  for (const d of docs) {
    if (!matchDoc(d)) continue;
    out.push({
      kind: "node",
      key: `node:${d.id}`,
      icon: nodeIconOf(d, pageIcon(d)),
      label: d.title,
      meta: d.models[0] ?? VIEW_LABELS[pageViewOf(d)],
      node: d,
    });
    if (++added >= docLimit) break;
  }

  return out;
}

/**
 * The layout page that new blocks and tiles go to from a page: the page itself
 * when it shows as a layout, else the nearest layout page above it, since
 * text and canvas pages have no grid of their own.
 */
export function layoutHostFor(
  page: TrackrNode | null,
  byId: Map<number, TrackrNode>,
  isLayout: (n: TrackrNode) => boolean,
): TrackrNode | null {
  let cur = page;
  for (let guard = 0; cur && guard < 64; guard++) {
    if (isLayout(cur)) return cur;
    cur = cur.parent_id !== null ? (byId.get(cur.parent_id) ?? null) : null;
  }
  return null;
}
