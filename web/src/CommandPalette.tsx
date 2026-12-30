import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import {
  buildBreadcrumb,
  formatModelDisplayName,
  formatTemplateDisplayName,
  isTemplateNode,
  isTextTemplate,
  isTrashedNode,
  splitModelName,
  type PageBlock,
  type PageTemplate,
  type Model,
  type TrackrNode,
} from "./api";
import { extractDocumentHeadings } from "./markdownHelpers";
import type { AddBlockKind, AddBlockScope } from "./app/modalState";
import { runsByHand, type Automation } from "./automations/runtime";
import { isCanvasPageNode } from "./canvasDiagram";
import { backdropCloser, useDialogA11y } from "./modals/backdropCloser";
import { isCollectionPage } from "./pageView";
import { COMMAND_SHORTCUTS } from "./shortcuts";
import { hotkeyHint } from "./hotkeys";
import {
  loadFocusModeEnabled,
  loadReadableLineLength,
  loadSpellcheckEnabled,
  loadTypewriterScrollEnabled,
  saveFocusModeEnabled,
  saveReadableLineLength,
  saveSpellcheckEnabled,
  saveTypewriterScrollEnabled,
} from "./workspacePrefs";
import { extractUnresolvedLinks } from "./vaultGraph";
import type { EditorCommand } from "./editor/editorCommands";
import { renderUiIcon } from "./Icons";
import { createPointerHoverGuard } from "./pointerHoverGuard";
import {
  fuzzyMatch,
  loadRecentCommandIds,
  orderCommandsWithMru,
  recordRecentCommandId,
  shouldToggleCommandPaletteModeOnTab,
} from "./paletteHelpers";
import {
  entryContainsTerm,
  entryMatchesStructuredFilters,
  getSearchIndex,
  parseSearchQuery,
} from "./searchEngine";

export { fuzzyMatch, loadRecentCommandIds, orderCommandsWithMru, recordRecentCommandId };

export type PaletteMode = "open" | "commands";
type QuickOpenFilter = "all" | "pages" | "collections" | "canvas";

interface PaletteCollectionItem {
  block: PageBlock;
  containerTitle: string;
  title: string;
}

interface PaletteEntry {
  id: string;
  group: string;
  icon: string;
  label: string;
  hint?: string;
  badge?: string;
  snippet?: string;
  shortcut?: string;
  keywords?: string;
  bodyText?: string;
  parentName?: string;
  modelNames?: string[];
  isOpenInTab?: boolean;
  unresolved?: boolean;
  matchIndices?: number[];
  score?: number;
  danger?: boolean;
  skipRecent?: boolean;
  run: () => void;
  runNewTab?: () => void;
  runSplit?: () => void;
}

function nodeIcon(n: TrackrNode): string {
  if (isCanvasPageNode(n)) return "❖";
  if (isCollectionPage(n)) return "⊞";
  return n.body_md?.trim() ? "¶" : "○";
}

function buildBodySnippet(body: string, terms: string[]): string | undefined {
  if (!body || terms.length === 0) return undefined;
  const clean = body.replace(/\s+/g, " ").trim();
  const low = clean.toLowerCase();
  for (const t of terms) {
    if (t.length < 2) continue;
    const idx = low.indexOf(t);
    if (idx >= 0) {
      const start = Math.max(0, idx - 32);
      const end = Math.min(clean.length, idx + 76);
      return `${start > 0 ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
    }
  }
  return undefined;
}

function renderHighlightedLabel(label: string, indices?: number[]) {
  if (!indices || indices.length === 0) return label;
  const set = new Set(indices);
  const parts: { text: string; hit: boolean }[] = [];
  let buf = "";
  let curHit = set.has(0);
  for (let i = 0; i < label.length; i++) {
    const h = set.has(i);
    if (h !== curHit && buf) {
      parts.push({ text: buf, hit: curHit });
      buf = "";
      curHit = h;
    }
    buf += label[i];
  }
  if (buf) parts.push({ text: buf, hit: curHit });
  return (
    <For each={parts}>
      {(seg) => (seg.hit ? <mark class="cmd-match">{seg.text}</mark> : seg.text)}
    </For>
  );
}

const QUICK_OPEN_FILTERS: { id: QuickOpenFilter; label: string; icon: string }[] = [
  { id: "all", label: "All", icon: "◈" },
  { id: "pages", label: "Pages", icon: "¶" },
  { id: "collections", label: "Collections", icon: "⊞" },
  { id: "canvas", label: "Canvas", icon: "❖" },
];

export function CommandPaletteModal(props: {
  initialMode: PaletteMode;
  nodes: TrackrNode[];
  collections?: PaletteCollectionItem[];
  recentIds?: number[];
  pinnedIds?: number[];
  openNodeIds?: number[];
  models: Model[];
  automations: Automation[];
  hasActivePage: boolean;
  canAddDocBlocks?: boolean;
  sidebarCollapsed: boolean;
  rightSidebarOpen?: boolean;
  zenMode?: boolean;
  onToggleZenMode?: () => void;
  themes: { id: string; label: string }[];
  activeTheme: string;
  activeScale: string;
  onClose: () => void;
  onOpenNode: (n: TrackrNode) => void;
  onOpenNodeNewTab?: (n: TrackrNode) => void;
  onOpenNodeInSplit?: (n: TrackrNode) => void;
  onOpenNodeAtHeading?: (n: TrackrNode, heading: string, mode?: "current" | "newTab" | "split") => void;
  activeNode?: TrackrNode | null;
  pageTemplates?: PageTemplate[];
  openTasksCount?: number | (() => number);
  onOpenTasksModal?: () => void;
  unresolvedLinksCount?: number | (() => number);
  onOpenUnresolvedLinksModal?: () => void;
  onCreateStubFromCursor?: () => void;
  onOpenInsertTemplate?: () => void;
  onInsertTemplate?: (tpl: PageTemplate) => void;
  onExtractActiveNode?: () => void;
  onMergeActiveNode?: () => void;
  onOpenCollection?: (blk: PageBlock) => void;
  onOpenCollectionNewTab?: (blk: PageBlock) => void;
  onOpenCollectionInSplit?: (blk: PageBlock) => void;
  onEditModel: (m: Model) => void;
  onOpenModelBase: (name: string) => void;
  onGoToModels: () => void;
  activeNodeModels?: string[];
  onToggleActiveNodeModel?: (modelName: string) => void;
  /** Opens the active container's Automations page. */
  onOpenAutomations: () => void;
  onNewReport: () => void;
  onRunAutomation: (a: Automation) => void;
  onOpenIntakeForm: (a: Automation) => void;
  onInstantNewDoc: (title?: string, openMode?: "current" | "newTab" | "split") => void;
  onInstantNewCanvas?: (title?: string, openMode?: "current" | "newTab" | "split") => void;
  onInstantNewItem: (title?: string) => void;
  /** New child page of the page on screen (N), or a top-level page. */
  onNewChildPage: () => void;
  /** The New page dialog, under the current page. */
  onNewPage: () => void;
  onNewPageFromTemplate: () => void;
  onOpenPageSettings?: () => void;
  onStepTopLevelPage?: (delta: -1 | 1) => void;
  onSaveAsTemplate: () => void;
  onNewModel: (initialName?: string) => void;
  onNewAutomation: () => void;
  onAddBlockKind: (kind: AddBlockKind, scope?: AddBlockScope) => void;
  onToggleSidebar: () => void;
  onToggleRightSidebar?: () => void;
  onOpenShortcuts: () => void;
  onOpenSettings?: () => void;
  onNewBlankTab?: () => void;
  onCloseActiveTab?: () => void;
  onDuplicateCurrentTab?: () => void;
  onCloseOtherTabs?: () => void;
  onCloseTabsToRight?: () => void;
  onSwapSplitPanes?: () => void;
  onReopenClosedTab?: () => void;
  onCopyActivePageLink?: () => void;
  onToggleFocusSplitPane?: () => void;
  onExportBlueprint: () => void;
  onOpenImport?: (source: "obsidian" | "notion") => void;
  onSelectTheme: (id: string) => void;
  onSelectScale: (id: string) => void;
  onOpenNewItem?: () => void;
  onOpenDailyNote?: () => void;
  onOpenWeeklyNote?: () => void;
  onOpenMonthlyNote?: () => void;
  onOpenYesterdayDailyNote?: () => void;
  onOpenTomorrowDailyNote?: () => void;
  onStepDailyNote?: (dir: -1 | 1) => void;
  onOpenRandomNote?: () => void;
  onRevealActiveNodeInSidebar?: () => void;
  onRunEditorCommand?: (cmd: EditorCommand) => void;
  onRunPageCommand?: (cmd: EditorCommand) => void;
  canInsertDateTime?: boolean;
  canOpenPageHistory?: boolean;
  canToggleOutline?: boolean;
  canToggleWidth?: boolean;
  canAddProperty?: boolean;
  onCopyActiveWikilink?: () => void;
  onCopyActiveMarkdown?: () => void;
  onToggleSplitView?: () => void;
  activeNodeTitle?: string;
  activeNodePinned?: boolean;
  activeNodeHidden?: boolean;
  onMoveActiveNode?: () => void;
  onRenameActiveNode?: () => void;
  onDuplicateActiveNode?: () => void;
  onTogglePinActiveNode?: () => void;
  onToggleHideActiveNode?: () => void;
  onDeleteActiveNode?: () => void;
  vimMode?: boolean;
  onToggleVimMode?: () => void;
  readableLineLength?: boolean;
  onToggleReadableLineLength?: () => void;
  onOpenGlobalSearch?: (initialQuery?: string) => void;
  onOpenGlobalReplace?: () => void;
  onOpenPropertiesExplorer?: () => void;
  onTogglePinCurrentTab?: () => void;
  currentTabPinned?: boolean;
  onOpenCurrentInNewWindow?: () => void;
  onSaveSearch?: (query: string) => void;
  onOpenGraph?: () => void;
  onOpenLocalGraph?: () => void;
  onOpenLocalGraphInSplit?: () => void;
  onOpenVaultHealth?: () => void;
  onOpenActivityFeed?: () => void;
  trashCount?: number;
  onOpenTrash?: () => void;
  onEmptyTrash?: () => void;
  onNavBack?: () => void;
  onNavForward?: () => void;
  initialQuery?: string;
  onSearchServer?: (query: string) => Promise<TrackrNode[]>;
}) {
  const [mode, setMode] = createSignal<PaletteMode>(props.initialMode);
  const [query, setQuery] = createSignal(props.initialQuery ?? "");
  const [openFilter, setOpenFilter] = createSignal<QuickOpenFilter>("all");
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [serverHits, setServerHits] = createSignal<TrackrNode[]>([]);
  const [serverQueryKey, setServerQueryKey] = createSignal("");
  const [recentCmdIds, setRecentCmdIds] = createSignal<string[]>(loadRecentCommandIds());

  let searchTimer: number | undefined;
  let searchSeq = 0;
  onCleanup(() => {
    if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  });

  createEffect(
    () => ({ q: query().trim(), m: mode() }),
    ({ q, m }) => {
      if (searchTimer !== undefined) {
        window.clearTimeout(searchTimer);
        searchTimer = undefined;
      }
      if (!props.onSearchServer || m !== "open" || q.length < 2 || /\b(in|model|is):/i.test(q)) {
        setServerHits([]);
        setServerQueryKey("");
        return;
      }
      const seq = ++searchSeq;
      searchTimer = window.setTimeout(() => {
        void props
          .onSearchServer?.(q)
          .then((hits) => {
            if (seq === searchSeq) {
              setServerHits(hits);
              setServerQueryKey(q);
            }
          })
          .catch(() => {
            if (seq === searchSeq) {
              setServerHits([]);
              setServerQueryKey("");
            }
          });
      }, 130);
    },
  );

  const nodesById = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of props.nodes) m.set(n.id, n);
    return m;
  });

  const openNodeIdSet = createMemo(() => new Set(props.openNodeIds ?? []));

  const visibleNodes = createMemo(() =>
    props.nodes.filter((n) => !isTrashedNode(n)),
  );

  const [unresolvedLinks, setUnresolvedLinks] = createSignal<ReturnType<typeof extractUnresolvedLinks>>([]);
  createEffect(
    () => ({ isOpenMode: mode() !== "commands", nodesRef: props.nodes }),
    ({ isOpenMode, nodesRef }) => {
      if (!isOpenMode) {
        setUnresolvedLinks([]);
        return;
      }
      let cancelled = false;
      const compute = () => {
        if (!cancelled) setUnresolvedLinks(extractUnresolvedLinks(nodesRef));
      };
      const win = window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof win.requestIdleCallback === "function") {
        const id = win.requestIdleCallback(compute, { timeout: 120 });
        onCleanup(() => {
          cancelled = true;
          win.cancelIdleCallback?.(id);
        });
      } else {
        const id = window.setTimeout(compute, 16);
        onCleanup(() => {
          cancelled = true;
          window.clearTimeout(id);
        });
      }
    },
  );

  const filterCounts = createMemo(() => {
    const nodes = visibleNodes();
    let pages = 0;
    let collectionPages = 0;
    let canvas = 0;
    for (const n of nodes) {
      if (isCanvasPageNode(n)) canvas++;
      else if (isCollectionPage(n)) collectionPages++;
      else pages++;
    }
    const collections = (props.collections ?? []).length;
    return {
      all: nodes.length + collections,
      pages,
      collections: collections + collectionPages,
      canvas,
    };
  });

  const openEntries = (): PaletteEntry[] => {
    const rawQ = query().trim();
    const byId = nodesById();
    const recentRank = new Map((props.recentIds ?? []).map((id, i) => [id, i]));
    const pinnedSet = new Set(props.pinnedIds ?? []);
    const openSet = openNodeIdSet();
    const nodesList = visibleNodes();
    const cols = props.collections ?? [];
    const scope = openFilter();

    const matchesScopeNode = (n: TrackrNode): boolean => {
      if (scope === "all") return true;
      if (scope === "canvas") return isCanvasPageNode(n);
      if (scope === "collections") return isCollectionPage(n);
      return !isCanvasPageNode(n) && !isCollectionPage(n);
    };

    const allowCollections = scope === "all" || scope === "collections";

    const toCollectionEntry = (
      c: PaletteCollectionItem,
      extra?: Partial<PaletteEntry>,
    ): PaletteEntry => {
      const crumb = buildBreadcrumb(c.block.container_id, byId) || c.containerTitle;
      return {
        id: `col:${c.block.id}`,
        group: "Collections",
        icon: "⊞",
        label: c.title,
        hint: crumb,
        keywords: `${c.title} ${crumb} collection base table board cards`,
        parentName: crumb.toLowerCase(),
        run: () => props.onOpenCollection?.(c.block),
        runNewTab: props.onOpenCollectionNewTab
          ? () => props.onOpenCollectionNewTab!(c.block)
          : undefined,
        runSplit: props.onOpenCollectionInSplit
          ? () => props.onOpenCollectionInSplit!(c.block)
          : undefined,
        ...extra,
      };
    };

    const toEntry = (
      n: TrackrNode,
      groupOverride?: string,
      extra?: Partial<PaletteEntry>,
    ): PaletteEntry => {
      const crumb = buildBreadcrumb(n.parent_id, byId);
      const propPairs = Object.entries(n.props ?? {})
        .filter(([k]) => !k.startsWith("_"))
        .map(([k, v]) => `${k}:${String(v)} ${String(v)}`)
        .join(" ");
      const nodeModels = n.models ?? [];
      const isTpl = isTemplateNode(n);
      const defaultGroup = isTpl
        ? "Templates"
        : isCanvasPageNode(n)
          ? "Canvas"
          : isCollectionPage(n)
            ? "Collection pages"
            : "Pages";
      return {
        id: `node:${n.id}`,
        group: groupOverride ?? defaultGroup,
        icon: nodeIcon(n),
        label: n.title,
        hint: crumb || "",
        badge: isTpl ? "Template" : nodeModels[0] ? formatModelDisplayName(nodeModels[0]) : undefined,
        keywords: `${n.title} ${isTpl ? "template" : ""} ${nodeModels.join(" ")} ${crumb} ${propPairs}`,
        bodyText: n.body_md ?? "",
        parentName: crumb ? crumb.toLowerCase() : undefined,
        modelNames: nodeModels.map((m) => m.toLowerCase()),
        isOpenInTab: openSet.has(n.id),
        run: () => props.onOpenNode(n),
        runNewTab: props.onOpenNodeNewTab ? () => props.onOpenNodeNewTab!(n) : undefined,
        runSplit: props.onOpenNodeInSplit ? () => props.onOpenNodeInSplit!(n) : undefined,
        ...extra,
      };
    };

    if (!rawQ) {
      const scopedNodes = nodesList.filter(matchesScopeNode);
      const pinned = scopedNodes
        .filter((n) => pinnedSet.has(n.id))
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, 6)
        .map((n) => toEntry(n, "Pinned"));
      const used = new Set(pinned.map((e) => e.id));

      const recents = scopedNodes
        .filter((n) => recentRank.has(n.id) && !used.has(`node:${n.id}`))
        .sort((a, b) => (recentRank.get(a.id) ?? 999) - (recentRank.get(b.id) ?? 999))
        .slice(0, 6)
        .map((n) => toEntry(n, "Recent"));
      for (const r of recents) used.add(r.id);

      const colEntries = allowCollections
        ? [...cols]
            .sort((a, b) => a.title.localeCompare(b.title))
            .slice(0, scope === "collections" ? 20 : 6)
            .map((c) => toCollectionEntry(c))
        : [];

      const restNodes = scopedNodes
        .filter((n) => !used.has(`node:${n.id}`))
        .sort((a, b) => {
          const timeCmp = (b.updated_at || "").localeCompare(a.updated_at || "");
          if (timeCmp !== 0) return timeCmp;
          return a.title.localeCompare(b.title);
        })
        .slice(0, scope === "all" ? 10 : 20)
        .map((n) =>
          toEntry(
            n,
            scope === "all"
              ? "Pages"
              : scope === "collections"
                ? "Collection pages"
                : scope === "canvas"
                  ? "Canvas"
                  : "Pages",
          ),
        );

      const trashCount = props.trashCount ?? 0;
      const workspacePlaces: PaletteEntry[] =
        scope === "all" && props.onOpenTrash
          ? [
              {
                id: "place:trash",
                group: "Workspace",
                icon: "⊘",
                label: "Trash",
                hint: trashCount > 0 ? `${trashCount} page${trashCount === 1 ? "" : "s"}` : "empty",
                keywords: "trash deleted bin restore permanently remove orphans",
                run: () => props.onOpenTrash?.(),
              },
            ]
          : [];

      const phantomEntries: PaletteEntry[] =
        scope === "all" || scope === "pages"
          ? unresolvedLinks()
              .slice(0, 4)
              .map((u) => ({
                id: `unresolved:${u.target.toLowerCase()}`,
                group: "Unresolved links",
                icon: "◌",
                label: u.target,
                hint: `${u.count} ${u.count === 1 ? "ref" : "refs"}`,
                badge: "+ Create",
                unresolved: true,
                run: () => props.onInstantNewDoc(u.target, "current"),
                runNewTab: () => props.onInstantNewDoc(u.target, "newTab"),
                runSplit: () => props.onInstantNewDoc(u.target, "split"),
              }))
          : [];

      return [...pinned, ...recents, ...colEntries, ...restNodes, ...phantomEntries, ...workspacePlaces];
    }

    // Quick Switcher `Page#Heading` jump (non-empty page query before `#`, no leading space before `#`)
    const pageHeadingMatch =
      props.onOpenNodeAtHeading && rawQ.match(/^([^#]+?)#(.*)$/);
    if (pageHeadingMatch && !/\s$/.test(pageHeadingMatch[1])) {
      const pageQ = pageHeadingMatch[1].trim();
      const headQ = pageHeadingMatch[2].trim();
      const matchedPages: { node: TrackrNode; score: number }[] = [];
      for (const n of nodesList) {
        if (!matchesScopeNode(n) || !n.body_md || isCanvasPageNode(n)) continue;
        const m = fuzzyMatch(pageQ, n.title || "Untitled");
        if (m) matchedPages.push({ node: n, score: m.score });
      }
      matchedPages.sort((a, b) => b.score - a.score);

      const headingEntries: PaletteEntry[] = [];
      for (const { node: n, score: pScore } of matchedPages.slice(0, 15)) {
        const headings = extractDocumentHeadings(n.body_md);
        for (const h of headings) {
          const hm = headQ ? fuzzyMatch(headQ, h.text) : { score: 100, indices: [] };
          if (!hm) continue;
          const crumb = buildBreadcrumb(n.parent_id, byId);
          headingEntries.push({
            id: `heading:${n.id}:${h.lineIdx}`,
            group: "Headings",
            icon: `H${h.level}`,
            label: `${n.title} › ${h.text}`,
            hint: crumb || undefined,
            score: pScore + hm.score,
            run: () => props.onOpenNodeAtHeading!(n, h.text, "current"),
            runNewTab: () => props.onOpenNodeAtHeading!(n, h.text, "newTab"),
            runSplit: () => props.onOpenNodeAtHeading!(n, h.text, "split"),
          });
        }
      }
      headingEntries.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      return headingEntries.slice(0, 28);
    }

    const parsed = parseSearchQuery(rawQ, false);
    const inFilter = parsed.inFilter;
    const modelFilter = parsed.modelFilter;
    const isFilter = parsed.isFilter;
    const terms = parsed.terms;
    const joinedTerms = terms.join(" ");
    const hasStructured =
      parsed.tags.length > 0 ||
      Boolean(inFilter) ||
      Boolean(modelFilter) ||
      Boolean(isFilter) ||
      parsed.propFilters.length > 0;

    const scoredEntries: PaletteEntry[] = [];
    const seenNodeIds = new Set<number>();

    // In-page `#Heading` jump when starting with `#` (works alongside `#tag` page matches)
    if (rawQ.startsWith("#") && props.activeNode?.body_md && props.onOpenNodeAtHeading) {
      const headQ = rawQ.slice(1).trim();
      const activeNode = props.activeNode;
      const headings = extractDocumentHeadings(activeNode.body_md);
      for (const h of headings) {
        const hm = headQ ? fuzzyMatch(headQ, h.text) : { score: 200, indices: [] };
        if (!hm) continue;
        scoredEntries.push({
          id: `cur-heading:${activeNode.id}:${h.lineIdx}`,
          group: `Headings in ${activeNode.title || "Current Page"}`,
          icon: `H${h.level}`,
          label: h.text,
          hint: `Line ${h.lineIdx + 1}`,
          matchIndices: hm.indices,
          score: hm.score + 500,
          run: () => props.onOpenNodeAtHeading!(activeNode, h.text, "current"),
          runNewTab: () => props.onOpenNodeAtHeading!(activeNode, h.text, "newTab"),
          runSplit: () => props.onOpenNodeAtHeading!(activeNode, h.text, "split"),
        });
      }
    }

    // Built-in workspace destinations (e.g., Trash) searchable via Ctrl+O
    if (scope === "all" && props.onOpenTrash && !hasStructured) {
      const trashCount = props.trashCount ?? 0;
      const trashTitleHit = joinedTerms ? fuzzyMatch(joinedTerms, "Trash") : null;
      const trashHay = "trash deleted bin restore permanently remove orphans";
      const trashKwOk = terms.length > 0 && terms.every((t) => trashHay.includes(t));
      if (trashTitleHit || trashKwOk) {
        scoredEntries.push({
          id: "place:trash",
          group: "Workspace",
          icon: "⊘",
          label: "Trash",
          hint: trashCount > 0 ? `${trashCount} page${trashCount === 1 ? "" : "s"}` : "empty",
          keywords: trashHay,
          score: trashTitleHit ? trashTitleHit.score + 120 : 210,
          matchIndices: trashTitleHit?.indices,
          run: () => props.onOpenTrash?.(),
        });
      }
    }

    if (allowCollections && !modelFilter && parsed.tags.length === 0 && parsed.propFilters.length === 0 && (!isFilter || "collection".startsWith(isFilter) || "base".startsWith(isFilter))) {
      for (const c of cols) {
        const ce = toCollectionEntry(c);
        if (inFilter && !(ce.parentName && ce.parentName.includes(inFilter))) continue;
        const titleHit = joinedTerms ? fuzzyMatch(joinedTerms, ce.label) : { score: 200, indices: [] };
        const hay = `${ce.label} ${ce.hint ?? ""} ${ce.keywords ?? ""}`.toLowerCase();
        const kwOk = terms.every((t) => hay.includes(t));
        if (!titleHit && !kwOk) continue;
        const score = (titleHit ? titleHit.score + 80 : 220);
        scoredEntries.push({
          ...ce,
          score,
          matchIndices: titleHit?.indices,
        });
      }
    }

    // Ultra-fast cached search index: O(N) scan with zero per-keystroke allocations;
    // only build full PaletteEntry + snippet for top hits.
    const sIndex = getSearchIndex(props.nodes);
    const matchedIdxEntries: Array<{
      entry: (typeof sIndex.entries)[number];
      score: number;
      matchIndices?: number[];
      titleMatched: boolean;
    }> = [];

    for (let i = 0; i < sIndex.entries.length; i++) {
      const idxEntry = sIndex.entries[i];
      const n = idxEntry.node;
      if (!matchesScopeNode(n)) continue;
      if (isFilter === "pinned" || ("pinned".startsWith(isFilter) && isFilter.length > 0 && !("page".startsWith(isFilter) || "text".startsWith(isFilter) || "collection".startsWith(isFilter) || "canvas".startsWith(isFilter)))) {
        if (!pinnedSet.has(n.id)) continue;
      } else if (!entryMatchesStructuredFilters(idxEntry, parsed)) {
        continue;
      }

      let titleHit = joinedTerms ? fuzzyMatch(joinedTerms, n.title) : { score: 200, indices: [] };
      let aliasMatched = false;
      if (joinedTerms && !titleHit) {
        const rawAliases = n.props?.aliases ?? n.props?.alias ?? n.props?.Aliases ?? n.props?.Alias;
        if (rawAliases) {
          for (const al of String(rawAliases).split(/[,\n;|]+/)) {
            const ah = fuzzyMatch(joinedTerms, al.trim());
            if (ah) {
              titleHit = { score: Math.max(10, ah.score - 10), indices: [] };
              aliasMatched = true;
              break;
            }
          }
        }
      }
      let allTermsInHay = true;
      for (let t = 0; t < terms.length; t++) {
        if (!entryContainsTerm(idxEntry, terms[t])) {
          allTermsInHay = false;
          break;
        }
      }
      if (!titleHit && !allTermsInHay) continue;

      let score = titleHit ? titleHit.score : 160;
      if (joinedTerms && !aliasMatched) {
        if (idxEntry.titleLow === joinedTerms) score += 260;
        else if (idxEntry.titleLow.startsWith(joinedTerms)) score += 140;
      }
      if (pinnedSet.has(n.id)) score += 60;
      const rRank = recentRank.get(n.id);
      if (rRank !== undefined) score += Math.max(0, 45 - rRank * 4);
      if (openSet.has(n.id)) score += 25;

      matchedIdxEntries.push({
        entry: idxEntry,
        score,
        matchIndices: titleHit?.indices,
        titleMatched: Boolean(titleHit),
      });
    }

    matchedIdxEntries.sort(
      (a, b) => b.score - a.score || a.entry.node.title.localeCompare(b.entry.node.title),
    );
    const topIdxEntries = matchedIdxEntries.slice(0, 24);
    for (const m of topIdxEntries) {
      const n = m.entry.node;
      const e = toEntry(n);
      const snippet =
        n.body_md && terms.length > 0 && !m.titleMatched
          ? buildBodySnippet(n.body_md, terms)
          : undefined;
      seenNodeIds.add(n.id);
      scoredEntries.push({
        ...e,
        score: m.score,
        matchIndices: m.matchIndices,
        snippet,
      });
    }

    // Matching phantom / unresolved `[[links]]` (create & navigate immediately on select)
    if (!hasStructured && (scope === "all" || scope === "pages") && joinedTerms) {
      const phantoms = unresolvedLinks();
      let phantomAdded = 0;
      for (const u of phantoms) {
        const hit = fuzzyMatch(joinedTerms, u.target);
        if (!hit) continue;
        scoredEntries.push({
          id: `unresolved:${u.target.toLowerCase()}`,
          group: "Unresolved links",
          icon: "◌",
          label: u.target,
          hint: `${u.count} ${u.count === 1 ? "ref" : "refs"}`,
          badge: "+ Create",
          unresolved: true,
          matchIndices: hit.indices,
          score: Math.max(10, hit.score - 25),
          run: () => props.onInstantNewDoc(u.target, "current"),
          runNewTab: () => props.onInstantNewDoc(u.target, "newTab"),
          runSplit: () => props.onInstantNewDoc(u.target, "split"),
        });
        phantomAdded++;
        if (phantomAdded >= 8) break;
      }
    }

    scoredEntries.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.label.localeCompare(b.label));
    const matched = scoredEntries.slice(0, 22);

    // Merge SQLite FTS5 BM25 server results for deep-body / stemmed hits
    if (!hasStructured && scope !== "collections" && serverQueryKey() === rawQ && serverHits().length > 0) {
      for (const hit of serverHits()) {
        if (seenNodeIds.has(hit.id)) continue;
        if (isTrashedNode(hit)) {
          continue;
        }
        const liveNode = byId.get(hit.id) ?? hit;
        if (!matchesScopeNode(liveNode)) continue;
        const e = toEntry(liveNode, "Full-Text Matches");
        const snippet = buildBodySnippet(liveNode.body_md ?? "", terms);
        seenNodeIds.add(liveNode.id);
        matched.push(snippet ? { ...e, snippet } : e);
        if (matched.length >= 28) break;
      }
    }

    if (inFilter || modelFilter || isFilter || scope === "collections") return matched;

    const exactExists = matched.some((m) => m.label.toLowerCase() === rawQ.toLowerCase());
    if (!exactExists) {
      matched.push(
        {
          id: `create:page:${rawQ}`,
          group: "Create",
          icon: "¶",
          label: `New Page "${rawQ}"`,
          shortcut: hotkeyHint("newPage"),
          run: () => props.onInstantNewDoc(rawQ, "current"),
          runNewTab: () => props.onInstantNewDoc(rawQ, "newTab"),
          runSplit: () => props.onInstantNewDoc(rawQ, "split"),
        },
        ...(props.onInstantNewCanvas
          ? [
              {
                id: `create:canvas:${rawQ}`,
                group: "Create",
                icon: "❖",
                label: `New Canvas "${rawQ}"`,
                run: () => props.onInstantNewCanvas?.(rawQ, "current"),
                runNewTab: () => props.onInstantNewCanvas?.(rawQ, "newTab"),
                runSplit: () => props.onInstantNewCanvas?.(rawQ, "split"),
              },
            ]
          : []),
      );
    }
    return matched;
  };

  const [deferredOpenTasksCount, setDeferredOpenTasksCount] = createSignal<number | null>(null);
  const [deferredUnresolvedCount, setDeferredUnresolvedCount] = createSignal<number | null>(null);

  createEffect(
    () => ({
      isCmd: mode() === "commands",
      hasTasks: Boolean(props.onOpenTasksModal),
      hasUnresolved: Boolean(props.onOpenUnresolvedLinksModal),
      nodesRef: props.nodes,
    }),
    ({ isCmd, hasTasks, hasUnresolved }) => {
      if (!isCmd || (!hasTasks && !hasUnresolved)) return;
      let cancelled = false;
      const compute = () => {
        if (cancelled) return;
        if (hasTasks && props.openTasksCount !== undefined) {
          const v =
            typeof props.openTasksCount === "function"
              ? props.openTasksCount()
              : props.openTasksCount;
          setDeferredOpenTasksCount(v);
        }
        if (hasUnresolved && props.unresolvedLinksCount !== undefined) {
          const v =
            typeof props.unresolvedLinksCount === "function"
              ? props.unresolvedLinksCount()
              : props.unresolvedLinksCount;
          setDeferredUnresolvedCount(v);
        }
      };
      const win = window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof win.requestIdleCallback === "function") {
        const id = win.requestIdleCallback(compute, { timeout: 150 });
        onCleanup(() => {
          cancelled = true;
          win.cancelIdleCallback?.(id);
        });
      } else {
        const id = window.setTimeout(compute, 16);
        onCleanup(() => {
          cancelled = true;
          window.clearTimeout(id);
        });
      }
    },
  );

  const allCommands = createMemo<Array<{ entry: PaletteEntry; hay: string }>>(() => {
    if (mode() !== "commands") return [];
    const cmds: PaletteEntry[] = [];
    if (props.onOpenNewItem) {
      cmds.push({
        id: "cmd:new-item-modal",
        group: "Create",
        icon: "+",
        label: "New page or item…",
        shortcut: hotkeyHint("newPage"),
        keywords: "new create page item task note add location",
        run: props.onOpenNewItem,
      });
    }
    if (props.onMoveActiveNode) {
      cmds.push({
        id: "cmd:move-to-collection",
        group: "Actions",
        icon: "⊞",
        label: "Move current page…",
        hint: props.activeNodeTitle || undefined,
        shortcut: hotkeyHint("movePage"),
        keywords: "move assign file parent folder collection base table organize current page note active",
        run: props.onMoveActiveNode,
      });
    }
    if (props.onRenameActiveNode) {
      cmds.push({
        id: "cmd:rename-page",
        group: "Actions",
        icon: "pencil",
        label: "Rename current page",
        hint: props.activeNodeTitle || undefined,
        shortcut: COMMAND_SHORTCUTS.renamePage,
        keywords: "rename title edit name current file note page active",
        run: props.onRenameActiveNode,
      });
    }
    if (props.onDuplicateActiveNode) {
      cmds.push({
        id: "cmd:duplicate-page",
        group: "Actions",
        icon: "⧉",
        label: "Duplicate current page",
        hint: props.activeNodeTitle || undefined,
        keywords: "duplicate copy clone make copy current file note page active",
        run: props.onDuplicateActiveNode,
      });
    }
    if (props.onTogglePinActiveNode) {
      cmds.push({
        id: "cmd:pin-page",
        group: "Actions",
        icon: "★",
        label: props.activeNodePinned ? "Unpin current page" : "Pin current page",
        hint: props.activeNodeTitle || undefined,
        shortcut: COMMAND_SHORTCUTS.togglePin,
        keywords: "pin unpin star favorite bookmark sidebar current file note page active",
        run: props.onTogglePinActiveNode,
      });
    }
    if (props.onToggleHideActiveNode) {
      cmds.push({
        id: "cmd:hide-page",
        group: "Actions",
        icon: "◌",
        label: props.activeNodeHidden ? "Show current page in sidebar" : "Hide current page from sidebar",
        hint: props.activeNodeTitle || undefined,
        keywords: "hide unhide show sidebar hidden visibility current file note page active",
        run: props.onToggleHideActiveNode,
      });
    }
    if (props.onDeleteActiveNode) {
      cmds.push({
        id: "cmd:delete-page",
        group: "Actions",
        icon: "trash",
        label: "Delete current page",
        hint: props.activeNodeTitle || undefined,
        shortcut: COMMAND_SHORTCUTS.deletePage,
        keywords: "delete remove trash current file note page active",
        danger: true,
        skipRecent: true,
        run: props.onDeleteActiveNode,
      });
    }
    if (props.onOpenDailyNote) {
      cmds.push({
        id: "cmd:daily",
        group: "Actions",
        icon: "◷",
        label: "Open Today's Daily Note",
        shortcut: hotkeyHint("dailyNote"),
        keywords: "today daily journal periodic note",
        run: props.onOpenDailyNote,
      });
    }
    if (props.onOpenWeeklyNote) {
      cmds.push({
        id: "cmd:weekly",
        group: "Actions",
        icon: "◷",
        label: "Open This Week's Weekly Note",
        keywords: "weekly note review periodic iso week",
        run: props.onOpenWeeklyNote,
      });
    }
    if (props.onOpenMonthlyNote) {
      cmds.push({
        id: "cmd:monthly",
        group: "Actions",
        icon: "◷",
        label: "Open This Month's Monthly Note",
        keywords: "monthly note review periodic month",
        run: props.onOpenMonthlyNote,
      });
    }
    if (props.onOpenYesterdayDailyNote) {
      cmds.push({
        id: "cmd:daily-yesterday",
        group: "Actions",
        icon: "◷",
        label: "Open Yesterday's Daily Note",
        keywords: "yesterday daily journal previous day",
        run: props.onOpenYesterdayDailyNote,
      });
    }
    if (props.onOpenTomorrowDailyNote) {
      cmds.push({
        id: "cmd:daily-tomorrow",
        group: "Actions",
        icon: "◷",
        label: "Open Tomorrow's Daily Note",
        keywords: "tomorrow daily journal next day",
        run: props.onOpenTomorrowDailyNote,
      });
    }
    if (props.onStepDailyNote) {
      const stepDaily = props.onStepDailyNote;
      cmds.push(
        {
          id: "cmd:daily-prev",
          group: "Navigation",
          icon: "←",
          label: "Open Previous Periodic Note",
          keywords: "previous earlier daily weekly monthly periodic note journal step back",
          run: () => stepDaily(-1),
        },
        {
          id: "cmd:daily-next",
          group: "Navigation",
          icon: "→",
          label: "Open Next Periodic Note",
          keywords: "next later daily weekly monthly periodic note journal step forward",
          run: () => stepDaily(1),
        },
      );
    }
    if (props.onRevealActiveNodeInSidebar) {
      cmds.push({
        id: "cmd:reveal-sidebar",
        group: "Navigation",
        icon: "◎",
        label: "Reveal current page in sidebar",
        hint: props.activeNodeTitle || undefined,
        keywords: "reveal locate show find active file note page sidebar explorer tree",
        run: props.onRevealActiveNodeInSidebar,
      });
    }
    if (props.onOpenRandomNote) {
      cmds.push({
        id: "cmd:random-note",
        group: "Navigation",
        icon: "⚄",
        label: "Open Random Note",
        keywords: "random note shuffle surprise serendipity explore",
        run: props.onOpenRandomNote,
      });
    }
    if (props.onRunEditorCommand) {
      const runEd = props.onRunEditorCommand;
      cmds.push(
        {
          id: "cmd:mode-toggle",
          group: "Editor",
          icon: "◐",
          label: "Toggle Reading / Live Preview Mode",
          shortcut: COMMAND_SHORTCUTS.toggleReadingMode,
          keywords: "reading preview edit live mode toggle markdown view",
          run: () => runEd("mode:toggle"),
        },
        {
          id: "cmd:mode-live",
          group: "Editor",
          icon: "¶",
          label: "Switch to Live Preview Mode",
          keywords: "live preview edit markdown mode",
          run: () => runEd("mode:live"),
        },
        {
          id: "cmd:mode-source",
          group: "Editor",
          icon: "⌘",
          label: "Switch to Source Mode",
          keywords: "source raw markdown mode editor",
          run: () => runEd("mode:source"),
        },
        {
          id: "cmd:mode-preview",
          group: "Editor",
          icon: "◉",
          label: "Switch to Reading Mode",
          keywords: "reading preview read only view mode",
          run: () => runEd("mode:preview"),
        },
        {
          id: "cmd:fold-more",
          group: "Editor",
          icon: "▸",
          label: "Fold More",
          keywords: "fold more collapse deeper level heading list outline section",
          run: () => runEd("fold:more"),
        },
        {
          id: "cmd:fold-less",
          group: "Editor",
          icon: "▾",
          label: "Fold Less",
          keywords: "fold less unfold expand shallower level heading list outline section",
          run: () => runEd("fold:less"),
        },
        {
          id: "cmd:fold-all",
          group: "Editor",
          icon: "▸",
          label: "Fold All",
          keywords: "fold collapse all headings lists sections outline",
          run: () => runEd("fold:all"),
        },
        {
          id: "cmd:unfold-all",
          group: "Editor",
          icon: "▾",
          label: "Unfold All",
          keywords: "unfold expand all headings lists sections outline",
          run: () => runEd("unfold:all"),
        },
        {
          id: "cmd:fold-toggle-current",
          group: "Editor",
          icon: "▸",
          label: "Toggle Fold on Current Heading / List",
          keywords: "fold unfold toggle collapse expand current heading list section",
          run: () => runEd("fold:toggle-current"),
        },
        {
          id: "cmd:follow-link",
          group: "Editor",
          icon: "↗",
          label: "Follow Link Under Cursor",
          shortcut: "Alt+↵",
          keywords: "follow open link wikilink url cursor caret navigate jump",
          run: () => runEd("link:follow"),
        },
        {
          id: "cmd:follow-link-tab",
          group: "Editor",
          icon: "⧉",
          label: "Open Link Under Cursor in New Tab",
          shortcut: "Alt+⇧↵",
          keywords: "follow open link wikilink url cursor new tab",
          run: () => runEd("link:follow-new-tab"),
        },
        {
          id: "cmd:follow-link-split",
          group: "Editor",
          icon: "◫",
          label: "Open Link Under Cursor in Split",
          keywords: "follow open link wikilink cursor split side pane",
          run: () => runEd("link:follow-split"),
        },
        ...(props.onCreateStubFromCursor
          ? [
              {
                id: "cmd:create-stub-cursor",
                group: "Editor",
                icon: "✦",
                label: "Create Stub Note from [[Link]] Under Cursor",
                keywords:
                  "create stub unresolved phantom missing wikilink link cursor convert note",
                run: props.onCreateStubFromCursor,
              },
            ]
          : []),
        ...(props.canInsertDateTime
          ? [
              {
                id: "cmd:insert-date",
                group: "Editor",
                icon: "◷",
                label: "Insert Current Date",
                keywords: "insert date today iso timestamp calendar",
                run: () => runEd("insert:date"),
              },
              {
                id: "cmd:insert-time",
                group: "Editor",
                icon: "◷",
                label: "Insert Current Time",
                keywords: "insert time clock now timestamp hour minute",
                run: () => runEd("insert:time"),
              },
            ]
          : []),
        {
          id: "cmd:next-task",
          group: "Editor",
          icon: "☐",
          label: "Jump to Next Open Task",
          hint: props.activeNodeTitle || undefined,
          keywords: "task checkbox todo open unchecked next jump checklist",
          run: () => runEd("jump:next-task"),
        },
      );
    }
    if (props.onOpenInsertTemplate) {
      cmds.push({
        id: "cmd:insert-template",
        group: "Editor",
        icon: "⊞",
        label: "Insert template…",
        hint: "Pick template & optional fields",
        keywords: "insert template snippet boilerplate fields adhoc properties merge",
        run: props.onOpenInsertTemplate,
      });
    }
    if (props.onExtractActiveNode) {
      cmds.push({
        id: "cmd:extract-to-page",
        group: "Editor",
        icon: "⧉",
        label: "Extract selection or heading to new page",
        hint: props.activeNodeTitle || undefined,
        keywords: "note composer extract split refactor selection heading new page wikilink transclude",
        run: props.onExtractActiveNode,
      });
    }
    if (props.onMergeActiveNode) {
      cmds.push({
        id: "cmd:merge-page",
        group: "Actions",
        icon: "⇶",
        label: "Merge current page into another page…",
        hint: props.activeNodeTitle || undefined,
        keywords: "note composer merge combine consolidate refactor page wikilinks",
        run: props.onMergeActiveNode,
      });
    }
    if (props.onOpenTasksModal) {
      const n = deferredOpenTasksCount();
      cmds.push({
        id: "cmd:open-tasks",
        group: "Workspace",
        icon: "☐",
        label: "Open Tasks Across Vault",
        hint: n === null ? undefined : n > 0 ? `${n} open` : "none",
        keywords: "tasks todos checkboxes open unchecked rollup vault checklist",
        run: props.onOpenTasksModal,
      });
    }
    if (props.onOpenUnresolvedLinksModal) {
      const n = deferredUnresolvedCount();
      cmds.push({
        id: "cmd:unresolved-links",
        group: "Workspace",
        icon: "⊘",
        label: "Unresolved [[Links]] Across Vault",
        hint: n === null ? undefined : n > 0 ? `${n} unresolved` : "none",
        keywords: "unresolved phantom missing broken wikilinks links stub batch create vault",
        run: props.onOpenUnresolvedLinksModal,
      });
    }
    if (props.onToggleSplitView) {
      cmds.push({
        id: "cmd:split",
        group: "Navigation",
        icon: "◫",
        label: "Toggle Split View",
        shortcut: hotkeyHint("splitView"),
        keywords: "split pane side by side",
        run: props.onToggleSplitView,
      });
    }
    if (props.onToggleFocusSplitPane) {
      cmds.push({
        id: "cmd:split-focus",
        group: "Navigation",
        icon: "⇄",
        label: "Switch Split Pane Focus",
        shortcut: COMMAND_SHORTCUTS.splitFocus,
        keywords: "split focus switch pane jump other side",
        run: props.onToggleFocusSplitPane,
      });
    }
    if (props.onSwapSplitPanes) {
      cmds.push({
        id: "cmd:swap-split",
        group: "Navigation",
        icon: "⇄",
        label: "Swap Split Panes",
        shortcut: COMMAND_SHORTCUTS.swapSplit,
        keywords: "swap flip left right split panes",
        run: props.onSwapSplitPanes,
      });
    }
    if (props.onNewBlankTab) {
      cmds.push({
        id: "cmd:new-tab",
        group: "Navigation",
        icon: "+",
        label: "New Blank Tab",
        shortcut: hotkeyHint("newTab"),
        keywords: "tab open new blank",
        run: props.onNewBlankTab,
      });
    }
    if (props.onDuplicateCurrentTab) {
      cmds.push({
        id: "cmd:dup-tab",
        group: "Navigation",
        icon: "⧉",
        label: "Duplicate Current Tab",
        keywords: "duplicate clone copy tab",
        run: props.onDuplicateCurrentTab,
      });
    }
    if (props.onCloseActiveTab) {
      cmds.push({
        id: "cmd:close-tab",
        group: "Navigation",
        icon: "×",
        label: "Close Active Tab",
        shortcut: hotkeyHint("closeTab"),
        keywords: "tab close remove",
        run: props.onCloseActiveTab,
      });
    }
    if (props.onCloseOtherTabs) {
      cmds.push({
        id: "cmd:close-other-tabs",
        group: "Navigation",
        icon: "×",
        label: "Close Other Tabs",
        keywords: "close other tabs keep current only",
        run: props.onCloseOtherTabs,
      });
    }
    if (props.onCloseTabsToRight) {
      cmds.push({
        id: "cmd:close-tabs-right",
        group: "Navigation",
        icon: "×",
        label: "Close Tabs to the Right",
        keywords: "close tabs right after current",
        run: props.onCloseTabsToRight,
      });
    }
    if (props.onReopenClosedTab) {
      cmds.push({
        id: "cmd:reopen-tab",
        group: "Navigation",
        icon: "↺",
        label: "Reopen Closed Tab",
        shortcut: hotkeyHint("reopenTab"),
        keywords: "tab reopen undo restore closed",
        run: props.onReopenClosedTab,
      });
    }
    if (props.onRunPageCommand) {
      const runPage = props.onRunPageCommand;
      if (props.canOpenPageHistory) {
        cmds.push({
          id: "cmd:page-history",
          group: "Actions",
          icon: "◷",
          label: "Open Page History",
          hint: props.activeNodeTitle || undefined,
          keywords: "history snapshots versions restore revisions rollback current page",
          run: () => runPage("page:history"),
        });
      }
      if (props.canToggleOutline) {
        cmds.push({
          id: "cmd:toggle-outline",
          group: "Navigation",
          icon: "≡",
          label: "Toggle Document Outline",
          keywords: "outline toc table of contents headings sidebar panel toggle",
          run: () => runPage("page:toggle-outline"),
        });
      }
      if (props.canToggleWidth) {
        cmds.push({
          id: "cmd:toggle-width",
          group: "View",
          icon: "↔",
          label: "Toggle Full Width",
          shortcut: "⇧W",
          keywords: "full width standard readable line length layout page",
          run: () => runPage("page:toggle-width"),
        });
      }
      cmds.push({
        id: "cmd:toggle-title",
        group: "View",
        icon: "¶",
        label: "Toggle Page Title",
        keywords: "hide show page title header heading clean minimal",
        run: () => runPage("page:toggle-title"),
      });
      cmds.push({
        id: "cmd:toggle-properties",
        group: "View",
        icon: "⊞",
        label: "Toggle Page Properties",
        shortcut: "P",
        keywords: "properties fields metadata frontmatter show hide collapse expand",
        run: () => runPage("page:toggle-props"),
      });
      if (props.canAddProperty) {
        cmds.push({
          id: "cmd:add-property",
          group: "Actions",
          icon: "+",
          label: "Add Property to Current Page",
          hint: props.activeNodeTitle || undefined,
          keywords: "add property field metadata frontmatter adhoc custom current page",
          run: () => runPage("page:add-prop"),
        });
      }
    }
    if (props.onCopyActiveWikilink) {
      cmds.push({
        id: "cmd:copy-wikilink",
        group: "Actions",
        icon: "⟦",
        label: "Copy [[Wikilink]] to Current Page",
        hint: props.activeNodeTitle ? `[[${props.activeNodeTitle}]]` : undefined,
        keywords: "copy wikilink internal link brackets reference clipboard current page",
        run: props.onCopyActiveWikilink,
      });
    }
    if (props.onCopyActiveMarkdown) {
      cmds.push({
        id: "cmd:copy-markdown",
        group: "Actions",
        icon: "¶",
        label: "Copy Current Page as Markdown",
        hint: props.activeNodeTitle || undefined,
        keywords: "copy markdown md plain text export clipboard current page",
        run: props.onCopyActiveMarkdown,
      });
    }
    if (props.onCopyActivePageLink) {
      cmds.push({
        id: "cmd:copy-link",
        group: "Actions",
        icon: "↗",
        label: "Copy Direct Link to Current Page",
        keywords: "copy url link share permalink hash bookmark",
        run: props.onCopyActivePageLink,
      });
    }
    if (props.hasActivePage) {
      cmds.push({
        id: "cmd:new-doc",
        group: "Create",
        icon: "¶",
        label: "New child page",
        keywords: "doc page note write sub child",
        run: props.onNewChildPage,
      });
      cmds.push({
        id: "cmd:new-item",
        group: "Create",
        icon: "•",
        label: "New child page with properties…",
        keywords: "entry task item form properties",
        run: () => props.onInstantNewItem(),
      });
    }
    cmds.push(
      {
        id: "cmd:new-page",
        group: "Create",
        icon: "+",
        label: "New page…",
        keywords: "page text canvas collection database folder create",
        run: props.onNewPage,
      },
      {
        id: "cmd:new-page-tpl",
        group: "Create",
        icon: "⊞",
        label: "New page from template…",
        keywords: "template blueprint page create",
        run: props.onNewPageFromTemplate,
      },
      ...(props.onInstantNewCanvas
        ? [
            {
              id: "cmd:new-canvas",
              group: "Create",
              icon: "❖",
              label: "New Canvas Diagram",
              keywords: "canvas diagram board flowchart mindmap graph map",
              run: () => props.onInstantNewCanvas?.(),
            },
          ]
        : []),
      {
        id: "cmd:new-model",
        group: "Create",
        icon: "❖",
        label: "New Model",
        keywords: "schema model type",
        run: () => props.onNewModel(),
      },
      {
        id: "cmd:new-auto",
        group: "Create",
        icon: "▷",
        label: "New Automation",
        keywords: "workflow trigger webhook",
        run: props.onNewAutomation,
      },
      {
        id: "cmd:new-report",
        group: "Create",
        icon: "Σ",
        label: "New Report",
        keywords: "report output document studio invoice pdf csv markdown export",
        run: props.onNewReport,
      },
    );

    if (props.hasActivePage) {
      if (props.canAddDocBlocks !== false) {
        const addBlock = (kind: AddBlockKind, label: string, icon: string, shortcut: string, keywords: string, scope?: AddBlockScope) => ({
          id: `cmd:add-block-${kind}${scope ? `-${scope}` : ""}`,
          group: "Create",
          icon,
          label,
          shortcut,
          keywords: `add block insert embed ${keywords}`,
          run: () => props.onAddBlockKind(kind, scope),
        });
        cmds.push(
          addBlock("collection", "Add a collection block", "⊞", COMMAND_SHORTCUTS.addCollection, "collection table board calendar base database"),
          addBlock("page", "Add a page block", "▣", COMMAND_SHORTCUTS.addPage, "page tile sub-page link"),
          addBlock("button", "Add a button block", "▷", COMMAND_SHORTCUTS.addButton, "button action automation"),
          addBlock("collection", "Add a collection of the pages under this one", "⇪", COMMAND_SHORTCUTS.addSubtreeCollection, "subtree nested roll up rows hoist", "subtree"),
        );
      }
      cmds.push(
        {
          id: "cmd:open-automations",
          group: "Workspace",
          icon: "▷",
          label: "Open Automations",
          hint: `${props.automations.length}`,
          keywords: "automations workflows triggers runs history secrets webhooks forms",
          run: props.onOpenAutomations,
        },
        {
          id: "cmd:save-tpl",
          group: "Workspace",
          icon: "⊞",
          label: "Save page as template",
          keywords: "template blueprint",
          run: props.onSaveAsTemplate,
        },
      );
      if (props.onOpenPageSettings) {
        cmds.push({
          id: "cmd:page-settings",
          group: "Workspace",
          icon: "settings",
          label: "Page settings",
          keywords: "settings properties models automations reports page",
          run: props.onOpenPageSettings,
        });
      }
    }
    if (props.onStepTopLevelPage) {
      const step = props.onStepTopLevelPage;
      cmds.push(
        {
          id: "cmd:prev-page",
          group: "Navigation",
          icon: "↑",
          label: "Previous top-level page",
          keywords: "previous page sidebar cycle",
          run: () => step(-1),
        },
        {
          id: "cmd:next-page",
          group: "Navigation",
          icon: "↓",
          label: "Next top-level page",
          keywords: "next page sidebar cycle",
          run: () => step(1),
        },
      );
    }

    cmds.push(
      {
        id: "cmd:models",
        group: "Workspace",
        icon: "❖",
        label: "Manage Models",
        hint: `${props.models.length}`,
        keywords: "models schemas",
        run: props.onGoToModels,
      },
      {
        id: "cmd:sidebar",
        group: "Workspace",
        icon: props.sidebarCollapsed ? "»" : "«",
        label: props.sidebarCollapsed ? "Show Left Sidebar" : "Hide Left Sidebar",
        shortcut: hotkeyHint("toggleSidebar"),
        keywords: "sidebar left explorer toggle",
        run: props.onToggleSidebar,
      },
      ...(props.onToggleRightSidebar
        ? [
            {
              id: "cmd:right-sidebar",
              group: "Workspace",
              icon: props.rightSidebarOpen ? "»" : "«",
              label: props.rightSidebarOpen ? "Hide Right Sidebar" : "Show Right Sidebar",
              shortcut: hotkeyHint("toggleRightSidebar"),
              keywords:
                "right sidebar inspector outline backlinks relations outgoing graph comments tags properties toggle",
              run: props.onToggleRightSidebar,
            },
          ]
        : []),
      ...(props.onToggleZenMode
        ? [
            {
              id: "cmd:zen-mode",
              group: "Workspace",
              icon: props.zenMode ? "⤢" : "◎",
              label: props.zenMode ? "Exit Focus / Zen Mode" : "Enter Focus / Zen Mode",
              shortcut: hotkeyHint("zenMode"),
              keywords:
                "focus zen mode distraction free fullscreen quiet minimal chrome writing",
              run: props.onToggleZenMode,
            },
          ]
        : []),
      ...(props.onOpenSettings
        ? [
            {
              id: "cmd:settings",
              group: "Workspace",
              icon: "settings",
              label: "Trackr Settings, Backups & Export",
              shortcut: hotkeyHint("appSettings"),
              keywords: "settings preferences backups snapshot zip export theme",
              run: props.onOpenSettings,
            },
          ]
        : []),
      ...(props.onOpenGlobalSearch
        ? [
            {
              id: "cmd:global-search",
              group: "Workspace",
              icon: "⌕",
              label: "Full-Text Search Workspace",
              shortcut: hotkeyHint("globalSearch"),
              keywords: "search find grep full text all notes",
              run: props.onOpenGlobalSearch,
            },
          ]
        : []),
      ...(props.onOpenGraph
        ? [
            {
              id: "cmd:graph",
              group: "Workspace",
              icon: "◈",
              label: "Knowledge Graph (Global)",
              shortcut: hotkeyHint("graph"),
              keywords: "graph network links map connections visual web global",
              run: props.onOpenGraph,
            },
          ]
        : []),
      ...(props.onOpenLocalGraph
        ? [
            {
              id: "cmd:local-graph",
              group: "Navigation",
              icon: "◈",
              label: "Open Local Graph",
              hint: props.activeNodeTitle || undefined,
              keywords: "local graph neighbors connections current page note",
              run: props.onOpenLocalGraph,
            },
          ]
        : []),
      ...(props.onOpenLocalGraphInSplit
        ? [
            {
              id: "cmd:local-graph-split",
              group: "Navigation",
              icon: "◫",
              label: "Open Local Graph in Split",
              hint: props.activeNodeTitle || undefined,
              keywords: "local graph split side pane neighbors connections current page",
              run: props.onOpenLocalGraphInSplit,
            },
          ]
        : []),
      ...(props.onOpenVaultHealth
        ? [
            {
              id: "cmd:vault-health",
              group: "Workspace",
              icon: "◌",
              label: "Vault Health & Missing Articles",
              keywords: "unresolved missing links orphans stubs progress health audit",
              run: props.onOpenVaultHealth,
            },
          ]
        : []),
      ...(props.onOpenActivityFeed
        ? [
            {
              id: "cmd:activity-feed",
              group: "Workspace",
              icon: "◷",
              label: "Activity Feed & Recent Edits",
              keywords: "activity history log events audit edits recent changes",
              run: props.onOpenActivityFeed,
            },
          ]
        : []),
      ...(props.onNavBack
        ? [
            {
              id: "cmd:nav-back",
              group: "Navigation",
              icon: "←",
              label: "Jump Back (History)",
              shortcut: COMMAND_SHORTCUTS.historyBack,
              keywords: "back previous history jump",
              run: props.onNavBack,
            },
          ]
        : []),
      ...(props.onNavForward
        ? [
            {
              id: "cmd:nav-forward",
              group: "Navigation",
              icon: "→",
              label: "Jump Forward (History)",
              shortcut: COMMAND_SHORTCUTS.historyForward,
              keywords: "forward next history jump",
              run: props.onNavForward,
            },
          ]
        : []),
      ...(props.onToggleVimMode
        ? [
            {
              id: "cmd:vim",
              group: "Workspace",
              icon: "keyboard",
              label: props.vimMode ? "Disable Vim Mode" : "Enable Vim Mode",
              hint: props.vimMode ? "ON" : "OFF",
              keywords: "vim vi modal editing keybindings editor",
              run: props.onToggleVimMode,
            },
          ]
        : []),
      {
        id: "cmd:spellcheck",
        group: "Workspace",
        icon: "✓",
        label: loadSpellcheckEnabled() ? "Disable Editor Spellcheck" : "Enable Editor Spellcheck",
        hint: loadSpellcheckEnabled() ? "ON" : "OFF",
        keywords: "spellcheck spelling grammar autocorrect editor",
        run: () => saveSpellcheckEnabled(!loadSpellcheckEnabled()),
      },
      {
        id: "cmd:typewriter",
        group: "Workspace",
        icon: "≡",
        label: loadTypewriterScrollEnabled() ? "Disable Typewriter Scroll" : "Enable Typewriter Scroll",
        hint: loadTypewriterScrollEnabled() ? "ON" : "OFF",
        keywords: "typewriter scroll center writing focus editor",
        run: () => saveTypewriterScrollEnabled(!loadTypewriterScrollEnabled()),
      },
      {
        id: "cmd:readable-line-length",
        group: "View",
        icon: "↔",
        label: "Toggle Readable Line Length",
        hint: (props.readableLineLength ?? loadReadableLineLength()) ? "ON" : "OFF",
        keywords: "readable line length width narrow wide measure editor layout global",
        run: () => {
          if (props.onToggleReadableLineLength) props.onToggleReadableLineLength();
          else saveReadableLineLength(!loadReadableLineLength());
        },
      },
      {
        id: "cmd:focus-spotlight",
        group: "Workspace",
        icon: "◉",
        label: loadFocusModeEnabled()
          ? "Disable Focus Mode (Paragraph Spotlight)"
          : "Enable Focus Mode (Paragraph Spotlight)",
        hint: loadFocusModeEnabled() ? "ON" : "OFF",
        keywords: "focus mode spotlight dim active paragraph writing editor",
        run: () => saveFocusModeEnabled(!loadFocusModeEnabled()),
      },
      ...(props.onOpenGlobalReplace
        ? [
            {
              id: "cmd:vault-find-replace",
              group: "Workspace",
              icon: "⇄",
              label: "Find & Replace Across Vault",
              shortcut: hotkeyHint("vaultReplace"),
              keywords: "find replace refactor bulk rename text across vault",
              run: props.onOpenGlobalReplace,
            },
          ]
        : []),
      ...(props.onOpenPropertiesExplorer
        ? [
            {
              id: "cmd:all-properties",
              group: "Workspace",
              icon: "⊞",
              label: "Open All Properties Explorer",
              keywords: "properties keys inspector rename merge frontmatter metadata",
              run: props.onOpenPropertiesExplorer,
            },
          ]
        : []),
      ...(props.onTogglePinCurrentTab
        ? [
            {
              id: "cmd:pin-tab",
              group: "Tabs",
              icon: "📌",
              label: props.currentTabPinned ? "Unpin Current Tab" : "Pin Current Tab",
              keywords: "pin unpin tab protect lock dashboard",
              run: props.onTogglePinCurrentTab,
            },
          ]
        : []),
      ...(props.onOpenCurrentInNewWindow
        ? [
            {
              id: "cmd:popout-window",
              group: "Tabs",
              icon: "⬈",
              label: "Open Current Tab in New Window",
              shortcut: "⌘⇧N",
              keywords: "pop out window multi window new window",
              run: props.onOpenCurrentInNewWindow,
            },
          ]
        : []),
      ...(props.onOpenTrash
        ? [
            {
              id: "cmd:open-trash",
              group: "Workspace",
              icon: "⊘",
              label: "Open Trash",
              hint:
                (props.trashCount ?? 0) > 0
                  ? `${props.trashCount} page${props.trashCount === 1 ? "" : "s"}`
                  : "empty",
              keywords: "trash deleted bin restore orphans view",
              run: props.onOpenTrash,
            },
          ]
        : []),
      ...(props.onEmptyTrash
        ? [
            {
              id: "cmd:empty-trash",
              group: "Workspace",
              icon: "⊘",
              label: "Empty Trash",
              hint:
                (props.trashCount ?? 0) > 0
                  ? `${props.trashCount} page${props.trashCount === 1 ? "" : "s"}`
                  : "empty",
              keywords: "empty trash clear delete permanently purge bin",
              danger: true,
              skipRecent: true,
              run: props.onEmptyTrash,
            },
          ]
        : []),
      {
        id: "cmd:shortcuts",
        group: "Workspace",
        icon: "?",
        label: "Keyboard Shortcuts",
        shortcut: COMMAND_SHORTCUTS.shortcuts,
        keywords: "hotkeys help",
        run: props.onOpenShortcuts,
      },
      {
        id: "cmd:export",
        group: "Workspace",
        icon: "⇪",
        label: "Export workspace.dcf",
        keywords: "backup export dcf blueprint",
        run: props.onExportBlueprint,
      },
      ...(props.onOpenImport
        ? [
            {
              id: "cmd:import-obsidian",
              group: "Workspace",
              icon: "⇥",
              label: "Import Obsidian Vault / Folder…",
              keywords: "import obsidian markdown vault base canvas worldbuilding",
              run: () => props.onOpenImport?.("obsidian"),
            },
            {
              id: "cmd:import-notion",
              group: "Workspace",
              icon: "⇥",
              label: "Import Notion Export (Markdown & CSV)…",
              keywords: "import notion markdown csv database export",
              run: () => props.onOpenImport?.("notion"),
            },
          ]
        : []),
    );

    for (const a of props.automations) {
      if (!a.enabled) continue;
      if (a.trigger.kind === "form") {
        cmds.push({
          id: `auto:form:${a.id}`,
          group: "Automations",
          icon: "list",
          label: `Open form: ${a.name}`,
          keywords: `automation form ${a.name}`,
          run: () => props.onOpenIntakeForm(a),
        });
      }
      // Item triggers run on item events, not by hand (as on the Automations page).
      if (!runsByHand(a)) continue;
      cmds.push({
        id: `auto:${a.id}`,
        group: "Automations",
        icon: "play",
        label: `Run: ${a.name}`,
        keywords: `automation run ${a.name}`,
        run: () => props.onRunAutomation(a),
      });
    }

    for (const m of props.models) {
      const disp = formatModelDisplayName(m.name);
      const { namespace, shortName } = splitModelName(m.name);
      cmds.push({
        id: `model:edit:${m.name}`,
        group: "Models",
        icon: "pencil",
        label: `Edit Model: ${disp}`,
        hint: namespace ? `${namespace} · v${m.version}` : `v${m.version}`,
        keywords: `model edit schema ${m.name} ${namespace} ${shortName}`,
        run: () => props.onEditModel(m),
      });
    }

    if (props.hasActivePage && props.onToggleActiveNodeModel && props.models.length > 0) {
      const attached = new Set(props.activeNodeModels ?? []);
      for (const m of props.models) {
        const disp = formatModelDisplayName(m.name);
        const { namespace, shortName } = splitModelName(m.name);
        const isAttached = attached.has(m.name);
        cmds.push({
          id: `model:toggle:${m.name}`,
          group: "Models",
          icon: isAttached ? "−" : "+",
          label: isAttached ? `Detach Model: ${disp}` : `Attach Model: ${disp}`,
          hint: isAttached ? "Remove from page" : "Apply to page",
          keywords: `model ${isAttached ? "detach remove" : "attach add apply"} ${m.name} ${namespace} ${shortName}`,
          run: () => props.onToggleActiveNodeModel?.(m.name),
        });
      }
    }

    if (props.onInsertTemplate && (props.pageTemplates?.length ?? 0) > 0) {
      const insertTpl = props.onInsertTemplate;
      for (const tpl of props.pageTemplates!) {
        if ((tpl.view ?? "") === "canvas" || tpl.view === "collection") continue;
        if (!isTextTemplate(tpl)) continue;
        const disp = formatTemplateDisplayName(tpl);
        cmds.push({
          id: `tpl:insert:${tpl.id}`,
          group: "Templates",
          icon: "⊞",
          label: `Insert template: ${disp}`,
          hint: tpl.groupPath || "Template",
          keywords: `insert template snippet boilerplate fields ${disp} ${tpl.name}`,
          run: () => insertTpl(tpl),
        });
      }
    }

    for (const t of props.themes) {
      cmds.push({
        id: `theme:${t.id}`,
        group: "Appearance",
        icon: "◐",
        label: `Theme: ${t.label}`,
        hint: props.activeTheme === t.id ? "Active" : undefined,
        keywords: `theme dark light appearance ${t.label}`,
        run: () => props.onSelectTheme(t.id),
      });
    }

    return cmds.map((entry) => ({
      entry,
      hay: `${entry.label} ${entry.hint ?? ""} ${entry.group} ${entry.keywords ?? ""}`.toLowerCase(),
    }));
  });

  const commandEntries = (): PaletteEntry[] => {
    const all = allCommands();
    const q = query().trim().replace(/^>\s*/, "").toLowerCase();
    const recent = recentCmdIds();

    if (!q) {
      // Pin the last-used command(s) at the very top (even from Appearance / Templates),
      // then show the primary commands below.
      const ordered = orderCommandsWithMru(
        all.map((item) => item.entry),
        recent,
        false,
      );
      const recentSet = new Set(recent.slice(0, 4));
      return ordered
        .filter((c) => recentSet.has(c.id) || (c.group !== "Appearance" && c.group !== "Templates"))
        .slice(0, 20);
    }

    const terms = q.split(/\s+/).filter(Boolean);
    const matched: PaletteEntry[] = [];
    for (let i = 0; i < all.length; i++) {
      const { entry: c, hay } = all[i];
      const titleHit = fuzzyMatch(q, c.label);
      let allInHay = true;
      for (let t = 0; t < terms.length; t++) {
        if (!hay.includes(terms[t])) {
          allInHay = false;
          break;
        }
      }
      if (!titleHit && !allInHay) continue;
      matched.push({
        ...c,
        score: titleHit ? titleHit.score : 180,
        matchIndices: titleHit?.indices,
      });
    }
    return orderCommandsWithMru(matched, recent, true).slice(0, 22);
  };

  const filtered = createMemo(() => (mode() === "open" ? openEntries() : commandEntries()));

  const grouped = createMemo(() => {
    const list = filtered();
    const groups: { name: string; items: { cmd: PaletteEntry; flatIdx: number }[] }[] = [];
    const byName = new Map<string, { name: string; items: { cmd: PaletteEntry; flatIdx: number }[] }>();
    list.forEach((cmd, flatIdx) => {
      let g = byName.get(cmd.group);
      if (!g) {
        g = { name: cmd.group, items: [] };
        byName.set(cmd.group, g);
        groups.push(g);
      }
      g.items.push({ cmd, flatIdx });
    });
    return groups;
  });

  function runEntry(cmd: PaletteEntry, opts?: { newTab?: boolean; split?: boolean }) {
    if (mode() === "commands" && !cmd.skipRecent) {
      setRecentCmdIds(recordRecentCommandId(cmd.id));
    }
    props.onClose();
    if (opts?.newTab && cmd.runNewTab) {
      cmd.runNewTab();
    } else if (opts?.split && cmd.runSplit) {
      cmd.runSplit();
    } else {
      cmd.run();
    }
  }

  function scrollActiveIntoView() {
    queueMicrotask(() => {
      const active = document.querySelector(".cmd-results .cmd-item.active");
      if (active instanceof HTMLElement) {
        active.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    });
  }

  function handleKeyDown(e: KeyboardEvent) {
    const list = filtered();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
      return;
    }
    if (shouldToggleCommandPaletteModeOnTab(e, document.activeElement, inputRef)) {
      e.preventDefault();
      e.stopPropagation();
      togglePaletteMode();
      return;
    }
    if (mode() === "open" && e.altKey && !e.ctrlKey && !e.metaKey) {
      const num = Number(e.key);
      if (num >= 1 && num <= QUICK_OPEN_FILTERS.length) {
        e.preventDefault();
        setOpenFilter(QUICK_OPEN_FILTERS[num - 1].id);
        setActiveIdx(0);
        return;
      }
    }
    if (
      mode() === "open" &&
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      (e.key.toLowerCase() === "n" || e.code === "KeyN")
    ) {
      e.preventDefault();
      e.stopPropagation();
      const rawQ = query().trim();
      props.onClose();
      props.onInstantNewDoc(rawQ || undefined, "newTab");
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      lockPointerSelection();
      if (list.length > 0) {
        setActiveIdx((activeIdx() + 1) % list.length);
        scrollActiveIntoView();
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      lockPointerSelection();
      if (list.length > 0) {
        setActiveIdx((activeIdx() - 1 + list.length) % list.length);
        scrollActiveIntoView();
      }
      return;
    }
    if (e.key === "Enter") {
      if (e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      const target = list[activeIdx()] ?? list[0];
      if (target) {
        runEntry(target, {
          newTab: e.metaKey || e.ctrlKey,
          split: e.shiftKey && !(e.metaKey || e.ctrlKey),
        });
      }
    }
  }

  const quickTags = createMemo(() => getSearchIndex(props.nodes).topTags.slice(0, 6));
  const quickModels = createMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of props.models) {
      if (m.name && !seen.has(m.name)) {
        seen.add(m.name);
        out.push(m.name);
      }
      if (out.length >= 5) break;
    }
    return out;
  });

  function toggleQueryToken(token: string) {
    const cur = query().trim();
    const parts = cur ? cur.split(/\s+/) : [];
    const low = token.toLowerCase();
    const has = parts.some((p) => p.toLowerCase() === low);
    const next = has ? parts.filter((p) => p.toLowerCase() !== low) : [...parts, token];
    setQuery(next.join(" "));
    setActiveIdx(0);
  }

  let dialogRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;
  const hoverGuard = createPointerHoverGuard();

  function focusSearchInput() {
    inputRef?.focus();
    queueMicrotask(() => inputRef?.focus());
  }

  function togglePaletteMode() {
    setMode(mode() === "open" ? "commands" : "open");
    setActiveIdx(0);
    focusSearchInput();
  }

  function lockPointerSelection() {
    hoverGuard.lock();
  }

  function handleItemPointerMove(e: MouseEvent, flatIdx: number) {
    hoverGuard.onMove(e, () => {
      if (activeIdx() !== flatIdx) setActiveIdx(flatIdx);
    });
  }

  // Only toggle Open/Commands mode on plain Tab while the search input is actively
  // focused (or via Ctrl+Tab anywhere inside the modal). Shift+Tab and Tab from other
  // modal controls pass through to useDialogA11y so Save search, Full text, and filter
  // buttons remain fully keyboard-navigable.
  onSettled(() => {
    const onTabCapture = (e: KeyboardEvent) => {
      if (!dialogRef) return;
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals.length > 0 && modals[modals.length - 1] !== dialogRef) return;
      if (!shouldToggleCommandPaletteModeOnTab(e, document.activeElement, inputRef)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      togglePaletteMode();
    };
    window.addEventListener("keydown", onTabCapture, true);
    return () => window.removeEventListener("keydown", onTabCapture, true);
  });

  useDialogA11y(() => dialogRef);

  return (
    <div class="modal-backdrop cmd-backdrop" {...backdropCloser(() => props.onClose())}>
      <div
        ref={dialogRef}
        class="cmd-palette cmd-revamp"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div class="cmd-input-row">
          <span class="cmd-search-icon">{mode() === "commands" ? ">" : "⌕"}</span>
          <input
            class="cmd-input"
            ref={(el) => {
              inputRef = el;
              queueMicrotask(() => {
                el.focus();
                requestAnimationFrame(() => el.focus());
              });
            }}
            autofocus
            value={query()}
            onInput={(e) => {
              const v = e.currentTarget.value;
              lockPointerSelection();
              if (mode() === "open" && v.startsWith(">")) {
                setMode("commands");
                setQuery(v.slice(1).trimStart());
              } else {
                setQuery(v);
              }
              setActiveIdx(0);
            }}
            placeholder={
              mode() === "open"
                ? "Open page, Page#Heading, collection, or canvas… (in:, model:, #tag)"
                : "Type a command… (Enter repeats last command)"
            }
          />
          <button
            type="button"
            class="cmd-mode-pill"
            title="Switch between Quick Open and Commands (Tab in search or Ctrl+Tab)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              togglePaletteMode();
            }}
          >
            {mode() === "open"
              ? `Open · ${hotkeyHint("quickOpen")}`
              : `Commands · ${hotkeyHint("commandPalette")}`}
          </button>
        </div>

        {/* Revamped Quick Open Scope Filter Bar */}
        <Show when={mode() === "open"}>
          <div class="cmd-filter-bar" role="tablist" aria-label="Filter open results">
            <For each={QUICK_OPEN_FILTERS}>
              {(f, idx) => {
                const count = () => filterCounts()[f.id];
                return (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={openFilter() === f.id ? "true" : "false"}
                    class={openFilter() === f.id ? "cmd-filter-pill active" : "cmd-filter-pill"}
                    title={`Filter by ${f.label} (Alt+${idx() + 1})`}
                    onClick={() => {
                      setOpenFilter(f.id);
                      setActiveIdx(0);
                    }}
                  >
                    <span class="cmd-filter-icon">{f.icon}</span>
                    <span>{f.label}</span>
                    <span class="cmd-filter-count">{count()}</span>
                  </button>
                );
              }}
            </For>
            <Show when={props.onSaveSearch && query().trim().length > 0}>
              <button
                type="button"
                class="cmd-quick-chip"
                title="Pin this search query to the sidebar"
                onClick={() => props.onSaveSearch?.(query().trim())}
              >
                <span>☆ Save</span>
              </button>
            </Show>
            <Show when={props.onOpenGlobalSearch}>
              <button
                type="button"
                class="cmd-quick-chip"
                style="margin-left: auto"
                title={`Search inside all page bodies & jump to headings (${hotkeyHint("globalSearch")})`}
                onClick={() => {
                  const q = query().trim();
                  props.onClose();
                  props.onOpenGlobalSearch?.(q);
                }}
              >
                <span>Full text ↗</span>
              </button>
            </Show>
          </div>
          <Show when={quickTags().length > 0 || quickModels().length > 0}>
            <div
              class="cmd-filter-bar cmd-quick-chips"
              style="padding-top: 0; gap: 5px; overflow-x: auto; flex-wrap: nowrap"
              aria-label="Quick tag and model filters"
            >
              <For each={quickModels()}>
                {(mName) => {
                  const tok = `model:${mName}`;
                  const active = () =>
                    query()
                      .toLowerCase()
                      .split(/\s+/)
                      .includes(tok.toLowerCase());
                  return (
                    <button
                      type="button"
                      class={active() ? "cmd-quick-chip active" : "cmd-quick-chip"}
                      style="flex-shrink: 0"
                      onClick={() => toggleQueryToken(tok)}
                    >
                      <span>❖ {mName}</span>
                    </button>
                  );
                }}
              </For>
              <For each={quickTags()}>
                {(tag) => {
                  const tok = `#${tag}`;
                  const active = () =>
                    query()
                      .toLowerCase()
                      .split(/\s+/)
                      .includes(tok.toLowerCase());
                  return (
                    <button
                      type="button"
                      class={active() ? "cmd-quick-chip active" : "cmd-quick-chip"}
                      style="flex-shrink: 0"
                      onClick={() => toggleQueryToken(tok)}
                    >
                      <span>{tok}</span>
                    </button>
                  );
                }}
              </For>
            </div>
          </Show>
        </Show>

        <div class="cmd-results">
          <Show
            when={filtered().length > 0}
            fallback={
              <div class="muted" style="padding: 24px; text-align: center; font-size: 13px">
                {mode() === "open"
                  ? "No matching pages, collections, or canvases."
                  : "No matching commands."}
              </div>
            }
          >
            <For each={grouped()}>
              {(g) => (
                <div class="cmd-group">
                  <div class="cmd-group-label">{g.name}</div>
                  <For each={g.items}>
                    {(entry) => (
                      <div
                        class={`cmd-item${activeIdx() === entry.flatIdx ? " active" : ""}${entry.cmd.danger ? " danger" : ""}${entry.cmd.unresolved ? " is-unresolved" : ""}`}
                        role="option"
                        aria-selected={activeIdx() === entry.flatIdx ? "true" : "false"}
                        onMouseMove={(e) => handleItemPointerMove(e, entry.flatIdx)}
                        onClick={(e) =>
                          runEntry(entry.cmd, {
                            newTab: e.metaKey || e.ctrlKey,
                            split: e.shiftKey && !(e.metaKey || e.ctrlKey),
                          })
                        }
                      >
                        <span class="cmd-item-icon">{renderUiIcon(entry.cmd.icon, 14)}</span>
                        <span class="cmd-item-main">
                          <span class="cmd-item-title-row">
                            <span class="cmd-item-label">
                              {renderHighlightedLabel(entry.cmd.label, entry.cmd.matchIndices)}
                            </span>
                            <Show when={entry.cmd.isOpenInTab}>
                              <span class="cmd-open-dot" title="Already open in a tab">
                                ●
                              </span>
                            </Show>
                          </span>
                          <Show when={entry.cmd.snippet}>
                            {(sn) => <span class="cmd-item-snippet">{sn()}</span>}
                          </Show>
                        </span>

                        <span class="cmd-item-meta">
                          <Show when={entry.cmd.badge}>
                            {(b) => (
                              <span
                                class={
                                  b() === "Last used"
                                    ? "cmd-item-badge recent"
                                    : "cmd-item-badge"
                                }
                              >
                                {b()}
                              </span>
                            )}
                          </Show>
                          <Show when={entry.cmd.hint}>
                            <span class="cmd-item-hint">{entry.cmd.hint}</span>
                          </Show>
                          <Show when={entry.cmd.shortcut}>
                            <kbd class="kbd">{entry.cmd.shortcut}</kbd>
                          </Show>
                          <Show when={mode() === "open" && (entry.cmd.runNewTab || entry.cmd.runSplit)}>
                            <span class="cmd-item-actions">
                              <Show when={entry.cmd.runNewTab}>
                                <button
                                  type="button"
                                  class="cmd-quick-act"
                                  title="Open in new tab (Ctrl+Enter)"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    runEntry(entry.cmd, { newTab: true });
                                  }}
                                >
                                  +
                                </button>
                              </Show>
                              <Show when={entry.cmd.runSplit}>
                                <button
                                  type="button"
                                  class="cmd-quick-act"
                                  title="Open in split view (Shift+Enter)"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    runEntry(entry.cmd, { split: true });
                                  }}
                                >
                                  ◫
                                </button>
                              </Show>
                            </span>
                          </Show>
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </For>
          </Show>
        </div>

        <div class="cmd-footer">
          <Show
            when={mode() === "open"}
            fallback={
              <>
                <span>↵ Run</span>
                <span>Tab Quick Open</span>
                <span>↑↓ Navigate</span>
                <span class="cmd-footer-right">
                  {hotkeyHint("commandPalette")} Commands · {hotkeyHint("quickOpen")} Open
                </span>
              </>
            }
          >
            <span>↵ Open</span>
            <span>⌘↵ New tab</span>
            <span>⇧↵ Split</span>
            <span>{hotkeyHint("newPage")} Create</span>
            <span>Alt+1–4 Filter</span>
            <span class="cmd-footer-right">Tab Commands</span>
          </Show>
        </div>
      </div>
    </div>
  );
}
