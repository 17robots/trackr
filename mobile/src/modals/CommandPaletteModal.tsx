import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as ReactNative from "react-native";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { BottomSheet } from "../BottomSheet";
import { IconCalendar, IconCheckSquare, IconClock, IconDatabase, IconExternalLink, IconFileText, IconGraph, IconLayers, IconLayoutGrid, IconLink, IconPlus, IconSearch, IconServer, IconSettings, IconShield, IconSliders, IconStar, IconTrash, IconX, IconZap } from "../Icons";
import { extractNoteBlocks, extractNoteHeadings, extractUnresolvedLinks, parseAliases, type UnresolvedLinkEntry } from "../markdownUtils";
import { resolveEffectiveNodeBody } from "../nodeBodyStore";
import { useTheme } from "../theme";
import { formatModelDisplayName, formatRelativeDate, isBackingList, isCollectionPage, isTemplateNode, isTrashedNode, parseAutomationBlock, type Automation, type Model, type PageBlock, type TrackrNode } from "../types";
import { styles } from "./workspaceToolsStyles";

// ---------------------------------------------------------------------------
// 1. CommandPaletteModal
// ---------------------------------------------------------------------------

export interface CommandPaletteModalProps {
  visible: boolean;
  onClose: () => void;
  nodes: TrackrNode[];
  blocks?: PageBlock[];
  models?: Model[];
  automations?: Automation[];
  activeNodeId?: number | null;
  activeNode?: TrackrNode | null;
  initialMode?: "all" | "sections";
  vaultTitle?: string;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onSelectNode?: (nodeId: number) => void;
  onOpenNodeHeading?: (nodeId: number, heading: string) => void;
  onNewPage: () => void;
  onCreatePage?: (title: string) => void;
  onCreateFromLink?: (title: string) => void;
  onFullTextSearch?: (query: string) => void;
  onDailyNote?: () => void;
  onOpenTasks?: () => void;
  onPageSettings?: () => void;
  onAddBlock?: () => void;
  onOpenGraph?: () => void;
  onOpenBookmarks?: () => void;
  onOpenActivity?: () => void;
  onOpenVaultHealth?: () => void;
  onOpenAutomations?: () => void;
  onOpenModelsManager?: (opts?: { openNew?: boolean; editModelName?: string }) => void;
  onOpenTrash?: () => void;
  onOpenServerAdmin?: () => void;
  onOpenAppSettings?: () => void;
  onSwitchVault?: () => void;
  onRunAutomation?: (automation: Automation) => void;
  isViewer?: boolean;
}

interface PaletteActionItem {
  kind: "action";
  key: string;
  label: string;
  subtitle?: string;
  keywords: string;
  icon: (color: string) => React.ReactNode;
  onPress: () => void;
}

interface PalettePageItem {
  kind: "page";
  key: string;
  node: TrackrNode;
  parentTitle: string;
  matchedAlias?: string;
  score: number;
}

interface PaletteUnresolvedItem {
  kind: "unresolved";
  key: string;
  title: string;
  count: number;
  sources: string[];
  score: number;
}

interface PaletteSectionItem {
  kind: "section";
  key: string;
  node: TrackrNode;
  heading: string;
  subpath: string;
  level: number;
  isBlock: boolean;
  score: number;
}

interface PaletteHeaderItem {
  kind: "header";
  key: string;
  title: string;
  count: number;
}

type PaletteRow =
  | PaletteHeaderItem
  | PaletteActionItem
  | PalettePageItem
  | PaletteUnresolvedItem
  | PaletteSectionItem;

function scoreTextMatch(query: string, title: string, secondary?: string): number {
  if (!query) return 1;
  const t = title.toLowerCase();
  if (t === query) return 100;
  if (t.startsWith(query)) return 80;
  if (t.includes(query)) return 55;
  if (secondary) {
    const s = secondary.toLowerCase();
    if (s.includes(query)) return 25;
  }
  return 0;
}

interface IndexedSearchNode {
  node: TrackrNode;
  parentTitle: string;
  titleLower: string;
  aliases: string[];
  aliasesLower: string[];
  secondaryLower: string;
  updatedAt: string;
}

function scoreIndexedNode(
  query: string,
  entry: IndexedSearchNode,
): { score: number; matchedAlias?: string } {
  if (!query) {
    return { score: 1, matchedAlias: entry.aliases[0] };
  }

  let bestScore = 0;
  if (entry.titleLower === query) bestScore = 100;
  else if (entry.titleLower.startsWith(query)) bestScore = 80;
  else if (entry.titleLower.includes(query)) bestScore = 55;
  else if (entry.secondaryLower.includes(query)) bestScore = 25;

  let matchedAlias: string | undefined;
  for (let i = 0; i < entry.aliasesLower.length; i++) {
    const al = entry.aliasesLower[i];
    let aliasScore = 0;
    if (al === query) aliasScore = 95;
    else if (al.startsWith(query)) aliasScore = 76;
    else if (al.includes(query)) aliasScore = 52;
    if (aliasScore > bestScore) {
      bestScore = aliasScore;
      matchedAlias = entry.aliases[i];
    } else if (aliasScore > 0 && !matchedAlias) {
      matchedAlias = entry.aliases[i];
    }
  }

  return { score: bestScore, matchedAlias };
}

export function CommandPaletteModal({
  visible,
  onClose,
  nodes,
  blocks = [],
  models = [],
  automations,
  activeNodeId,
  activeNode,
  initialMode = "all",
  vaultTitle,
  onOpenNode,
  onSelectNode,
  onOpenNodeHeading,
  onNewPage,
  onCreatePage,
  onCreateFromLink,
  onFullTextSearch,
  onDailyNote,
  onOpenTasks,
  onPageSettings,
  onAddBlock,
  onOpenGraph,
  onOpenBookmarks,
  onOpenActivity,
  onOpenVaultHealth,
  onOpenAutomations,
  onOpenModelsManager,
  onOpenTrash,
  onOpenServerAdmin,
  onOpenAppSettings,
  onSwitchVault,
  onRunAutomation,
  isViewer = false,
}: CommandPaletteModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [paletteMode, setPaletteMode] = useState<"all" | "sections">(initialMode);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (visible) {
      setQuery("");
      setDebouncedQuery("");
      setPaletteMode(initialMode);
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible, initialMode]);

  const activeNodes = useMemo(
    () => nodes.filter((n) => !isTrashedNode(n) && !isBackingList(n)),
    [nodes],
  );
  const nonTemplateNodes = useMemo(
    () => activeNodes.filter((n) => !isTemplateNode(n)),
    [activeNodes],
  );

  // Lightly debounce search scoring on large vaults so keystrokes stay fluid
  useEffect(() => {
    if (!query || activeNodes.length <= 150) {
      setDebouncedQuery(query);
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
    }, 60);
    return () => clearTimeout(timer);
  }, [query, activeNodes.length]);

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of activeNodes) map.set(n.id, n);
    return map;
  }, [activeNodes]);

  const searchIndex = useMemo<IndexedSearchNode[]>(() => {
    return activeNodes.map((node) => {
      const parentTitle = node.parent_id ? nodesById.get(node.parent_id)?.title || "" : "";
      const aliases = parseAliases(node.props);
      const snippet = resolveEffectiveNodeBody(node).slice(0, 240);
      return {
        node,
        parentTitle,
        titleLower: (node.title || "Untitled").toLowerCase(),
        aliases,
        aliasesLower: aliases.map((a) => a.toLowerCase()),
        secondaryLower: `${parentTitle} ${snippet}`.toLowerCase(),
        updatedAt: node.updated_at || "",
      };
    });
  }, [activeNodes, nodesById, visible]);

  const resolvedActiveNode = useMemo<TrackrNode | null>(() => {
    if (activeNode) return activeNode;
    if (typeof activeNodeId === "number") return nodesById.get(activeNodeId) ?? null;
    return null;
  }, [activeNode, activeNodeId, nodesById]);

  // Defer vault-wide unresolved link scan until after BottomSheet open animation completes
  const [unresolvedLinks, setUnresolvedLinks] = useState<UnresolvedLinkEntry[]>([]);
  useEffect(() => {
    if (!visible) {
      setUnresolvedLinks([]);
      return undefined;
    }
    let cancelled = false;
    const im = (
      ReactNative as {
        InteractionManager?: {
          runAfterInteractions: (cb: () => void) => { cancel?: () => void };
        };
      }
    ).InteractionManager;
    const resolveNodesForLinks = () =>
      nonTemplateNodes.map((n) => {
        const eff = resolveEffectiveNodeBody(n);
        return eff === (n.body_md || "") ? n : { ...n, body_md: eff };
      });
    if (im && typeof im.runAfterInteractions === "function") {
      const task = im.runAfterInteractions(() => {
        if (cancelled) return;
        setUnresolvedLinks(extractUnresolvedLinks(resolveNodesForLinks()));
      });
      return () => {
        cancelled = true;
        task?.cancel?.();
      };
    }
    const timer = setTimeout(() => {
      if (cancelled) return;
      setUnresolvedLinks(extractUnresolvedLinks(resolveNodesForLinks()));
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, nonTemplateNodes]);

  const openNodeSafe = useCallback(
    (node: TrackrNode, inNewTab = false) => {
      onClose();
      if (onOpenNode) onOpenNode(node, inNewTab);
      else onSelectNode?.(node.id);
    },
    [onClose, onOpenNode, onSelectNode],
  );

  const openHeadingSafe = useCallback(
    (node: TrackrNode, headingOrSubpath: string) => {
      onClose();
      if (onOpenNodeHeading) {
        onOpenNodeHeading(node.id, headingOrSubpath);
      } else if (onOpenNode) {
        onOpenNode(node, false);
      } else {
        onSelectNode?.(node.id);
      }
    },
    [onClose, onOpenNodeHeading, onOpenNode, onSelectNode],
  );

  const createFromLinkSafe = useCallback(
    (title: string) => {
      onClose();
      if (onCreateFromLink) {
        onCreateFromLink(title);
      } else if (onCreatePage) {
        onCreatePage(title);
      }
    },
    [onClose, onCreateFromLink, onCreatePage],
  );

  const manualAutomations = useMemo(() => {
    const source =
      automations ??
      blocks
        .map((b) => parseAutomationBlock(b))
        .filter((a): a is Automation => a !== null);
    return source.filter((a) => a.enabled && a.trigger.kind === "manual");
  }, [automations, blocks]);

  const actions = useMemo<PaletteActionItem[]>(() => {
    const wrap = (fn: () => void) => () => {
      onClose();
      fn();
    };
    const list: PaletteActionItem[] = [];
    if (!isViewer) {
      list.push({
        kind: "action",
        key: "act_new_page",
        label: "New page",
        subtitle: "Create a blank page in this workspace",
        keywords: "create add note document new page",
        icon: (c) => <IconPlus size={16} color={c} />,
        onPress: wrap(onNewPage),
      });
      if (onDailyNote) {
        list.push({
          kind: "action",
          key: "act_daily",
          label: "Daily note",
          subtitle: "Open or create today's journal note",
          keywords: "today journal calendar daily note",
          icon: (c) => <IconCalendar size={16} color={c} />,
          onPress: wrap(onDailyNote),
        });
      }
    }

    if (onOpenTasks) {
      list.push({
        kind: "action",
        key: "act_open_tasks",
        label: "Open Tasks",
        subtitle: "Cross-vault checklists & due task rows",
        keywords: "tasks todo checklist overdue due open tasks",
        icon: (c) => <IconCheckSquare size={16} color={c} />,
        onPress: wrap(onOpenTasks),
      });
    }
    if (onOpenBookmarks) {
      list.push({
        kind: "action",
        key: "act_bookmarks",
        label: "Bookmarks & Folders",
        subtitle: "Saved pages, headings, blocks & searches",
        keywords: "bookmarks stars favorites folders saved searches",
        icon: (c) => <IconStar size={16} color={c} />,
        onPress: wrap(onOpenBookmarks),
      });
    }
    if (onPageSettings) {
      list.push({
        kind: "action",
        key: "act_page_settings",
        label: "Page settings",
        subtitle: "Properties, view mode, permissions & sharing",
        keywords: "properties metadata view mode share page settings",
        icon: (c) => <IconSliders size={16} color={c} />,
        onPress: wrap(onPageSettings),
      });
    }
    if (!isViewer && onAddBlock) {
      list.push({
        kind: "action",
        key: "act_add_block",
        label: "Add block",
        subtitle: "Insert collection, metric, query, or button",
        keywords: "insert collection table metric query button block",
        icon: (c) => <IconLayoutGrid size={16} color={c} />,
        onPress: wrap(onAddBlock),
      });
    }
    if (onOpenGraph) {
      list.push({
        kind: "action",
        key: "act_graph",
        label: "Knowledge Graph",
        subtitle: "Visualize page connections & wikilinks",
        keywords: "graph links network map knowledge",
        icon: (c) => <IconGraph size={16} color={c} />,
        onPress: wrap(onOpenGraph),
      });
    }
    if (onOpenActivity) {
      list.push({
        kind: "action",
        key: "act_activity",
        label: "Activity Feed",
        subtitle: "Recent workspace edits, blocks & runs",
        keywords: "events log history recent changes activity feed",
        icon: (c) => <IconClock size={16} color={c} />,
        onPress: wrap(onOpenActivity),
      });
    }
    if (onOpenVaultHealth) {
      list.push({
        kind: "action",
        key: "act_health",
        label: "Vault Health",
        subtitle: "Broken wikilinks, orphans, empty & duplicates",
        keywords: "audit broken links orphans duplicates empty health",
        icon: (c) => <IconShield size={16} color={c} />,
        onPress: wrap(onOpenVaultHealth),
      });
    }
    if (onOpenModelsManager) {
      list.push({
        kind: "action",
        key: "act_manage_models",
        label: "Manage Models",
        subtitle:
          models.length > 0
            ? `${models.length} workspace-global ${models.length === 1 ? "schema" : "schemas"}`
            : "Browse, create & edit workspace-global schemas",
        keywords: "models schemas fields properties namespace work personal",
        icon: (c) => <IconLayers size={16} color={c} />,
        onPress: wrap(() => onOpenModelsManager()),
      });
      if (!isViewer) {
        list.push({
          kind: "action",
          key: "act_new_model",
          label: "New Model",
          subtitle: "Define a workspace-global schema (e.g. task, work/task)",
          keywords: "create add new model schema fields",
          icon: (c) => <IconPlus size={16} color={c} />,
          onPress: wrap(() => onOpenModelsManager({ openNew: true })),
        });
      }
      for (const m of models) {
        const display = formatModelDisplayName(m.name);
        list.push({
          kind: "action",
          key: `act_model_${m.id}`,
          label: `Model: ${display}`,
          subtitle: `Edit ${m.name} schema`,
          keywords: `model schema ${m.name} ${display}`,
          icon: (c) => <IconLayers size={16} color={c} />,
          onPress: wrap(() => onOpenModelsManager({ editModelName: m.name })),
        });
      }
    }
    if (onOpenAutomations) {
      list.push({
        kind: "action",
        key: "act_automations",
        label: "Workspace Automations",
        subtitle: "Manage, toggle & run all workspace automations",
        keywords: "automations workflows triggers schedules secrets",
        icon: (c) => <IconZap size={16} color={c} />,
        onPress: wrap(onOpenAutomations),
      });
    }
    if (onOpenTrash) {
      list.push({
        kind: "action",
        key: "act_trash",
        label: "Trash",
        subtitle: "Restore or permanently delete items",
        keywords: "deleted bin restore purge trash",
        icon: (c) => <IconTrash size={16} color={c} />,
        onPress: wrap(onOpenTrash),
      });
    }
    if (onOpenServerAdmin) {
      list.push({
        kind: "action",
        key: "act_server_admin",
        label: "Server & Accounts Admin",
        subtitle: "Account, vaults, members, invites & backups",
        keywords: "admin users invites api keys sessions backups server",
        icon: (c) => <IconServer size={16} color={c} />,
        onPress: wrap(onOpenServerAdmin),
      });
    }
    if (onOpenAppSettings) {
      list.push({
        kind: "action",
        key: "act_app_settings",
        label: "App Settings",
        subtitle: "Theme, offline cache & server connection",
        keywords: "preferences theme dark light cache settings",
        icon: (c) => <IconSettings size={16} color={c} />,
        onPress: wrap(onOpenAppSettings),
      });
    }
    if (onSwitchVault) {
      list.push({
        kind: "action",
        key: "act_switch_vault",
        label: "Switch Vault",
        subtitle: vaultTitle ? `Current: ${vaultTitle}` : "Change active vault or server",
        keywords: "vault workspace server switch change",
        icon: (c) => <IconLayers size={16} color={c} />,
        onPress: wrap(onSwitchVault),
      });
    }

    if (!isViewer && onRunAutomation) {
      for (const auto of manualAutomations) {
        list.push({
          kind: "action",
          key: `act_auto_${auto.id}`,
          label: `Run: ${auto.name}`,
          subtitle: auto.description || "Manual automation",
          keywords: `run automation ${auto.name} ${auto.description}`,
          icon: (c) => <IconZap size={16} color={c} />,
          onPress: wrap(() => onRunAutomation(auto)),
        });
      }
    }

    return list;
  }, [
    isViewer,
    onClose,
    onNewPage,
    onDailyNote,
    onOpenTasks,
    onOpenBookmarks,
    onPageSettings,
    onAddBlock,
    onOpenGraph,
    onOpenActivity,
    onOpenVaultHealth,
    onOpenModelsManager,
    models,
    onOpenAutomations,
    onOpenTrash,
    onOpenServerAdmin,
    onOpenAppSettings,
    onSwitchVault,
    onRunAutomation,
    vaultTitle,
    manualAutomations,
  ]);

  const rows = useMemo<PaletteRow[]>(() => {
    const rawQ = debouncedQuery.trim();
    const q = rawQ.toLowerCase();

    // 1. Section Jump mode (`#Heading` or `@Heading` prefix OR `paletteMode === "sections"`)
    const isSectionPrefix = rawQ.startsWith("#") || rawQ.startsWith("@");
    const isSectionJump = paletteMode === "sections" || isSectionPrefix;
    if (isSectionJump) {
      if (!resolvedActiveNode) return [];
      const filterText = (isSectionPrefix ? rawQ.slice(1) : rawQ).trim().toLowerCase();
      const body = resolveEffectiveNodeBody(resolvedActiveNode);
      const headings = extractNoteHeadings(body);
      const blocksInNote = extractNoteBlocks(body);

      const sectionRows: PaletteSectionItem[] = [];
      for (const h of headings) {
        const sc = filterText ? scoreTextMatch(filterText, h.text) : 1;
        if (sc > 0) {
          sectionRows.push({
            kind: "section",
            key: `sec_h_${resolvedActiveNode.id}_${h.lineIndex}`,
            node: resolvedActiveNode,
            heading: h.text,
            subpath: `#${h.text}`,
            level: h.level,
            isBlock: false,
            score: sc,
          });
        }
      }
      for (const b of blocksInNote) {
        const cleanFilter = filterText.startsWith("^") ? filterText.slice(1) : filterText;
        const sc = cleanFilter ? scoreTextMatch(cleanFilter, b.id, b.text) : 1;
        if (sc > 0) {
          sectionRows.push({
            kind: "section",
            key: `sec_b_${resolvedActiveNode.id}_${b.lineIndex}_${b.id}`,
            node: resolvedActiveNode,
            heading: b.text,
            subpath: `#^${b.id}`,
            level: 0,
            isBlock: true,
            score: sc,
          });
        }
      }

      if (filterText) {
        sectionRows.sort((a, b) => b.score - a.score);
      }

      const out: PaletteRow[] = [];
      if (sectionRows.length > 0) {
        out.push({
          kind: "header",
          key: "hdr_sections",
          title: `SECTIONS IN ${resolvedActiveNode.title || "CURRENT NOTE"}`.toUpperCase(),
          count: sectionRows.length,
        });
        out.push(...sectionRows);
      }
      return out;
    }

    // 2. Cross-page `Page#Heading` / `Page#^block` navigation
    const hashIdx = rawQ.indexOf("#");
    if (hashIdx > 0) {
      const pageQ = rawQ.slice(0, hashIdx).trim().toLowerCase();
      const headingQ = rawQ.slice(hashIdx + 1).trim().toLowerCase();
      const blockMode = headingQ.startsWith("^");
      const cleanSubQ = blockMode ? headingQ.slice(1) : headingQ;

      const candidatePages = searchIndex
        .map((entry) => {
          const { score } = scoreIndexedNode(pageQ, entry);
          return { node: entry.node, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);

      const sectionRows: PaletteSectionItem[] = [];
      for (const { node, score: pageScore } of candidatePages) {
        const body = resolveEffectiveNodeBody(node);
        if (!blockMode) {
          for (const h of extractNoteHeadings(body)) {
            const hScore = cleanSubQ ? scoreTextMatch(cleanSubQ, h.text) : 1;
            if (hScore > 0) {
              sectionRows.push({
                kind: "section",
                key: `xsec_h_${node.id}_${h.lineIndex}`,
                node,
                heading: h.text,
                subpath: `#${h.text}`,
                level: h.level,
                isBlock: false,
                score: pageScore + hScore,
              });
            }
          }
        }
        if (blockMode || cleanSubQ.length > 0) {
          for (const b of extractNoteBlocks(body)) {
            const bScore = cleanSubQ ? scoreTextMatch(cleanSubQ, b.id, b.text) : 1;
            if (bScore > 0) {
              sectionRows.push({
                kind: "section",
                key: `xsec_b_${node.id}_${b.lineIndex}_${b.id}`,
                node,
                heading: b.text,
                subpath: `#^${b.id}`,
                level: 0,
                isBlock: true,
                score: pageScore + bScore,
              });
            }
          }
        }
      }

      sectionRows.sort((a, b) => b.score - a.score);
      const out: PaletteRow[] = [];
      if (sectionRows.length > 0) {
        out.push({
          kind: "header",
          key: "hdr_page_headings",
          title: "PAGE HEADINGS & BLOCKS",
          count: Math.min(40, sectionRows.length),
        });
        out.push(...sectionRows.slice(0, 40));
      }
      return out;
    }

    // 3. Standard mode: Pages (with alias matching), Unresolved [[links]], Quick actions, Actions
    const matchedActions = actions
      .map((a) => ({
        item: a,
        score: scoreTextMatch(q, a.label, `${a.subtitle ?? ""} ${a.keywords}`),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);

    const matchedPages: PalettePageItem[] = searchIndex
      .filter((entry) => q.length > 0 || !isTemplateNode(entry.node))
      .map((entry) => {
        const { score, matchedAlias } = scoreIndexedNode(q, entry);
        return {
          kind: "page" as const,
          key: `page_${entry.node.id}`,
          node: entry.node,
          parentTitle: entry.parentTitle,
          matchedAlias: q ? matchedAlias : undefined,
          score,
          _updatedAt: entry.updatedAt,
        };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a._updatedAt > b._updatedAt ? -1 : a._updatedAt < b._updatedAt ? 1 : 0;
      })
      .slice(0, q ? 50 : 25);

    const matchedUnresolved: PaletteUnresolvedItem[] =
      !rawQ.startsWith("model:") && unresolvedLinks.length > 0
        ? unresolvedLinks
            .map((entry) => ({
              kind: "unresolved" as const,
              key: `unres_${entry.title.toLowerCase()}`,
              title: entry.title,
              count: entry.count,
              sources: entry.sources,
              score: q
                ? scoreTextMatch(q, entry.title, entry.sources.join(" "))
                : 1,
            }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score || b.count - a.count)
            .slice(0, q ? 12 : 6)
        : [];

    const out: PaletteRow[] = [];
    if (matchedPages.length > 0 && q.length > 0) {
      out.push({ kind: "header", key: "hdr_pages", title: "PAGES", count: matchedPages.length });
      out.push(...matchedPages);
    }
    if (matchedUnresolved.length > 0 && q.length > 0) {
      out.push({
        kind: "header",
        key: "hdr_unresolved",
        title: "UNRESOLVED LINKS",
        count: matchedUnresolved.length,
      });
      out.push(...matchedUnresolved);
    }
    if (rawQ.length > 0) {
      const quickItems: PaletteActionItem[] = [];
      const hasExactPage = searchIndex.some(
        (entry) =>
          entry.titleLower === q ||
          entry.aliasesLower.some((a) => a === q),
      );
      const createHandler = onCreateFromLink ?? onCreatePage;
      if (
        !isViewer &&
        createHandler &&
        !hasExactPage &&
        !rawQ.startsWith("#") &&
        !rawQ.startsWith("model:")
      ) {
        quickItems.push({
          kind: "action",
          key: "act_create_query_page",
          label: `Create page "${rawQ}"`,
          subtitle: "Create and open immediately",
          keywords: rawQ,
          icon: (c) => <IconPlus size={16} color={c} />,
          onPress: () => {
            onClose();
            createHandler(rawQ);
          },
        });
      }
      if (onFullTextSearch) {
        quickItems.push({
          kind: "action",
          key: "act_fts_search",
          label: `Full-text search "${rawQ}"`,
          subtitle: "Search note bodies, #tags & models",
          keywords: rawQ,
          icon: (c) => <IconSearch size={16} color={c} />,
          onPress: () => {
            onClose();
            onFullTextSearch(rawQ);
          },
        });
      }
      if (quickItems.length > 0) {
        out.push({
          kind: "header",
          key: "hdr_quick",
          title: "QUICK ACTIONS",
          count: quickItems.length,
        });
        out.push(...quickItems);
      }
    }
    if (matchedActions.length > 0) {
      out.push({
        kind: "header",
        key: "hdr_actions",
        title: "ACTIONS & AUTOMATIONS",
        count: matchedActions.length,
      });
      out.push(...matchedActions);
    }
    if (matchedPages.length > 0 && q.length === 0) {
      out.push({ kind: "header", key: "hdr_pages", title: "RECENT PAGES", count: matchedPages.length });
      out.push(...matchedPages);
    }
    if (matchedUnresolved.length > 0 && q.length === 0) {
      out.push({
        kind: "header",
        key: "hdr_unresolved",
        title: "UNRESOLVED LINKS",
        count: matchedUnresolved.length,
      });
      out.push(...matchedUnresolved);
    }
    return out;
  }, [
    debouncedQuery,
    paletteMode,
    resolvedActiveNode,
    actions,
    searchIndex,
    unresolvedLinks,
    isViewer,
    onCreateFromLink,
    onCreatePage,
    onFullTextSearch,
    onClose,
  ]);

  const handleSubmit = useCallback(() => {
    const first = rows.find((r) => r.kind !== "header");
    if (!first) return;
    if (first.kind === "action") {
      first.onPress();
    } else if (first.kind === "page") {
      openNodeSafe(first.node, false);
    } else if (first.kind === "section") {
      openHeadingSafe(first.node, first.subpath);
    } else if (first.kind === "unresolved") {
      if (!isViewer) createFromLinkSafe(first.title);
    }
  }, [rows, openNodeSafe, openHeadingSafe, createFromLinkSafe, isViewer]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      heightFraction={0.84}
      avoidKeyboard
    >
      <View style={[styles.searchBarWrap, { borderBottomColor: theme.border }]}>
        <IconSearch size={17} color={theme.textMuted} />
        <TextInput
          ref={inputRef}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={handleSubmit}
          placeholder={
            paletteMode === "sections"
              ? "Jump to heading or ^block in this note..."
              : "Jump to page, Page#Heading, #section, or action..."
          }
          placeholderTextColor={theme.textDim}
          returnKeyType="go"
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.searchInput, { color: theme.text }]}
          keyboardAppearance={theme.mode}
        />
        {query.length > 0 ? (
          <Pressable
            onPress={() => setQuery("")}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Clear query"
            style={({ pressed }) => [
              styles.iconBtnSmall,
              { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
            ]}
          >
            <IconX size={15} color={theme.textSoft} />
          </Pressable>
        ) : (
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close command palette"
            style={({ pressed }) => [
              styles.iconBtnSmall,
              { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
            ]}
          >
            <IconX size={15} color={theme.textSoft} />
          </Pressable>
        )}
      </View>

      {resolvedActiveNode ? (
        <View style={[styles.paletteModeStrip, { borderBottomColor: theme.border }]}>
          <Pressable
            onPress={() => setPaletteMode("all")}
            style={[
              styles.paletteModeChip,
              {
                backgroundColor:
                  paletteMode === "all" && !query.trim().startsWith("#")
                    ? theme.accentBg
                    : theme.pillBg,
                borderColor:
                  paletteMode === "all" && !query.trim().startsWith("#")
                    ? theme.accentBorder
                    : "transparent",
              },
            ]}
          >
            <Text
              style={[
                styles.paletteModeChipText,
                {
                  color:
                    paletteMode === "all" && !query.trim().startsWith("#")
                      ? theme.accent
                      : theme.textSoft,
                },
              ]}
            >
              Quick Switcher
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setPaletteMode("sections")}
            style={[
              styles.paletteModeChip,
              {
                backgroundColor:
                  paletteMode === "sections" || query.trim().startsWith("#")
                    ? theme.accentBg
                    : theme.pillBg,
                borderColor:
                  paletteMode === "sections" || query.trim().startsWith("#")
                    ? theme.accentBorder
                    : "transparent",
              },
            ]}
          >
            <Text
              style={[
                styles.paletteModeChipText,
                {
                  color:
                    paletteMode === "sections" || query.trim().startsWith("#")
                      ? theme.accent
                      : theme.textSoft,
                },
              ]}
            >
              # Sections
            </Text>
          </Pressable>
          <Text style={[styles.paletteHintText, { color: theme.textDim }]} numberOfLines={1}>
            Tip: Page#Heading
          </Text>
        </View>
      ) : null}

      <FlatList
        data={rows}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listPad}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <IconSearch size={24} color={theme.textDim} />
            <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
              {paletteMode === "sections" || query.trim().startsWith("#")
                ? "No matching headings or blocks"
                : "No matching pages or actions"}
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              {paletteMode === "sections" || query.trim().startsWith("#")
                ? "Add Markdown # headings or ^block-ids to jump straight to sections."
                : "Try a different keyword, alias, Page#Heading, or clear the search filter."}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          if (item.kind === "header") {
            return (
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionHeaderText, { color: theme.textMuted }]}>
                  {item.title}
                </Text>
                <Text style={[styles.sectionCount, { color: theme.textDim }]}>
                  {item.count}
                </Text>
              </View>
            );
          }

          if (item.kind === "action") {
            const isAuto = item.key.startsWith("act_auto_");
            return (
              <Pressable
                onPress={item.onPress}
                style={({ pressed }) => [
                  styles.paletteRow,
                  {
                    backgroundColor: pressed ? theme.surfaceHover : "transparent",
                    borderColor: theme.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.paletteIconBox,
                    {
                      backgroundColor: isAuto ? theme.warnBg : theme.accentBg,
                    },
                  ]}
                >
                  {item.icon(isAuto ? theme.warn : theme.accent)}
                </View>
                <View style={styles.flex1}>
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {item.label}
                  </Text>
                  {item.subtitle ? (
                    <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                      {item.subtitle}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          }

          if (item.kind === "section") {
            const indent = item.isBlock ? 0 : Math.max(0, item.level - 1) * 10;
            const badgeText = item.isBlock ? "^blk" : `H${item.level}`;
            return (
              <Pressable
                onPress={() => openHeadingSafe(item.node, item.subpath)}
                style={({ pressed }) => [
                  styles.paletteRow,
                  {
                    paddingLeft: 10 + indent,
                    backgroundColor: pressed ? theme.surfaceHover : "transparent",
                    borderColor: theme.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.paletteIconBox,
                    { backgroundColor: item.isBlock ? theme.warnBg : theme.accentBg },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: item.isBlock ? theme.warn : theme.accent,
                    }}
                  >
                    {badgeText}
                  </Text>
                </View>
                <View style={styles.flex1}>
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {item.heading}
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                    {item.node.title || "Untitled"} {item.subpath}
                  </Text>
                </View>
              </Pressable>
            );
          }

          if (item.kind === "unresolved") {
            const canCreate = !isViewer && Boolean(onCreateFromLink || onCreatePage);
            return (
              <Pressable
                disabled={!canCreate}
                onPress={() => createFromLinkSafe(item.title)}
                style={({ pressed }) => [
                  styles.paletteRow,
                  {
                    backgroundColor: pressed && canCreate ? theme.surfaceHover : "transparent",
                    borderColor: theme.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.paletteIconBox,
                    { backgroundColor: theme.pillBg },
                  ]}
                >
                  <IconLink size={15} color={theme.textMuted} />
                </View>
                <View style={styles.flex1}>
                  <Text style={[styles.rowTitle, { color: theme.textSoft }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textDim }]} numberOfLines={1}>
                    {item.count} {item.count === 1 ? "link" : "links"} · {item.sources.slice(0, 2).join(", ")}
                  </Text>
                </View>
                {canCreate ? (
                  <View
                    style={[
                      styles.createPillBadge,
                      { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                    ]}
                  >
                    <Text style={[styles.createPillBadgeText, { color: theme.accent }]}>
                      + Create
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          }

          const isCurrent = activeNodeId === item.node.id;
          const isCol = isCollectionPage(item.node);
          return (
            <Pressable
              onPress={() => openNodeSafe(item.node, false)}
              style={({ pressed }) => [
                styles.paletteRow,
                {
                  backgroundColor: pressed
                    ? theme.surfaceHover
                    : isCurrent
                      ? theme.accentBg
                      : "transparent",
                  borderColor: theme.border,
                },
              ]}
            >
              <View
                style={[
                  styles.paletteIconBox,
                  { backgroundColor: theme.pillBg },
                ]}
              >
                {isCol ? (
                  <IconDatabase size={15} color={theme.accent} />
                ) : (
                  <IconFileText size={15} color={theme.textSoft} />
                )}
              </View>
              <View style={styles.flex1}>
                <View style={styles.pageTitleAliasRow}>
                  <Text
                    style={[styles.rowTitle, { color: theme.text, flexShrink: 1 }]}
                    numberOfLines={1}
                  >
                    {item.node.title || "Untitled"}
                  </Text>
                  {isTemplateNode(item.node) ? (
                    <Text
                      style={[
                        styles.aliasPill,
                        { color: theme.accent, backgroundColor: theme.accentBg },
                      ]}
                      numberOfLines={1}
                    >
                      Template
                    </Text>
                  ) : null}
                  {item.matchedAlias ? (
                    <Text
                      style={[
                        styles.aliasPill,
                        { color: theme.textMuted, backgroundColor: theme.pillBg },
                      ]}
                      numberOfLines={1}
                    >
                      {item.matchedAlias}
                    </Text>
                  ) : null}
                </View>
                <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                  {[
                    item.parentTitle ? item.parentTitle : null,
                    isCol ? "Collection" : null,
                    item.node.updated_at ? formatRelativeDate(item.node.updated_at) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "Page"}
                </Text>
              </View>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  openNodeSafe(item.node, true);
                }}
                hitSlop={8}
                accessibilityLabel="Open in new tab"
                style={({ pressed }) => [
                  styles.newTabBtn,
                  {
                    backgroundColor: pressed ? theme.accentBg : theme.pillBg,
                    borderColor: theme.border,
                  },
                ]}
              >
                <IconExternalLink size={14} color={theme.textSoft} />
              </Pressable>
            </Pressable>
          );
        }}
      />
    </BottomSheet>
  );
}

