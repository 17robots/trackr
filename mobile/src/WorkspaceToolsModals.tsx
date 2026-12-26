import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheet } from "./BottomSheet";
import {
  IconAlertCircle,
  IconCalendar,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconDatabase,
  IconEdit,
  IconExternalLink,
  IconFile,
  IconFileText,
  IconFolder,
  IconGraph,
  IconLayers,
  IconLayoutGrid,
  IconLink,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconRestore,
  IconSearch,
  IconServer,
  IconSettings,
  IconShield,
  IconSliders,
  IconStar,
  IconTrash,
  IconX,
  IconZap,
} from "./Icons";
import {
  extractNoteBlocks,
  extractNoteHeadings,
  extractUnresolvedLinks,
  parseAliases,
} from "./obsidianUtils";
import {
  buildConflictFieldDiffs,
  fetchRecentEvents,
  loadMutationQueue,
  removeMutation,
  type ConflictFieldDiff,
  type EventRecord,
  type SyncConflict,
} from "./syncEngine";
export { buildConflictFieldDiffs, type ConflictFieldDiff };
import { useTheme, type ThemePalette } from "./theme";
import {
  automationNeedsInputs,
  formatRelativeDate,
  isBackingList,
  isCollectionPage,
  isTemplateNode,
  isTrashedNode,
  isVisiblePageBlock,
  parseAutomationBlock,
  type Automation,
  type PageBlock,
  type SavedServer,
  type TrackrNode,
} from "./types";

// ---------------------------------------------------------------------------
// 1. CommandPaletteModal
// ---------------------------------------------------------------------------

export interface CommandPaletteModalProps {
  visible: boolean;
  onClose: () => void;
  nodes: TrackrNode[];
  blocks?: PageBlock[];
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
  onPageSettings?: () => void;
  onAddBlock?: () => void;
  onOpenGraph?: () => void;
  onOpenBookmarks?: () => void;
  onOpenActivity?: () => void;
  onOpenVaultHealth?: () => void;
  onOpenAutomations?: () => void;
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

function scoreNodeWithAliases(
  query: string,
  node: TrackrNode,
  parentTitle: string,
): { score: number; matchedAlias?: string } {
  const title = node.title || "Untitled";
  const aliases = parseAliases(node.props);
  if (!query) {
    return { score: 1, matchedAlias: aliases[0] };
  }

  let bestScore = scoreTextMatch(
    query,
    title,
    `${parentTitle} ${(node.body_md || "").slice(0, 240)}`,
  );
  let matchedAlias: string | undefined;

  for (const alias of aliases) {
    const al = alias.toLowerCase();
    let aliasScore = 0;
    if (al === query) aliasScore = 95;
    else if (al.startsWith(query)) aliasScore = 76;
    else if (al.includes(query)) aliasScore = 52;
    if (aliasScore > bestScore) {
      bestScore = aliasScore;
      matchedAlias = alias;
    } else if (aliasScore > 0 && !matchedAlias) {
      matchedAlias = alias;
    }
  }

  return { score: bestScore, matchedAlias };
}

export function CommandPaletteModal({
  visible,
  onClose,
  nodes,
  blocks = [],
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
  onPageSettings,
  onAddBlock,
  onOpenGraph,
  onOpenBookmarks,
  onOpenActivity,
  onOpenVaultHealth,
  onOpenAutomations,
  onOpenTrash,
  onOpenServerAdmin,
  onOpenAppSettings,
  onSwitchVault,
  onRunAutomation,
  isViewer = false,
}: CommandPaletteModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [paletteMode, setPaletteMode] = useState<"all" | "sections">(initialMode);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (visible) {
      setQuery("");
      setPaletteMode(initialMode);
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible, initialMode]);

  const activeNodes = useMemo(
    () => nodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n)),
    [nodes],
  );

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of activeNodes) map.set(n.id, n);
    return map;
  }, [activeNodes]);

  const resolvedActiveNode = useMemo<TrackrNode | null>(() => {
    if (activeNode) return activeNode;
    if (typeof activeNodeId === "number") return nodesById.get(activeNodeId) ?? null;
    return null;
  }, [activeNode, activeNodeId, nodesById]);

  const unresolvedLinks = useMemo(
    () => (visible ? extractUnresolvedLinks(activeNodes) : []),
    [visible, activeNodes],
  );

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
    onOpenBookmarks,
    onPageSettings,
    onAddBlock,
    onOpenGraph,
    onOpenActivity,
    onOpenVaultHealth,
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
    const rawQ = query.trim();
    const q = rawQ.toLowerCase();

    // 1. Section Jump mode (`#Heading` prefix OR `paletteMode === "sections"`)
    const isSectionJump = paletteMode === "sections" || rawQ.startsWith("#");
    if (isSectionJump) {
      if (!resolvedActiveNode) return [];
      const filterText = (rawQ.startsWith("#") ? rawQ.slice(1) : rawQ).trim().toLowerCase();
      const body = resolvedActiveNode.body_md || "";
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

      const candidatePages = activeNodes
        .map((node) => {
          const parentTitle = node.parent_id ? nodesById.get(node.parent_id)?.title || "" : "";
          const { score } = scoreNodeWithAliases(pageQ, node, parentTitle);
          return { node, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);

      const sectionRows: PaletteSectionItem[] = [];
      for (const { node, score: pageScore } of candidatePages) {
        const body = node.body_md || "";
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

    const matchedPages: PalettePageItem[] = activeNodes
      .map((node) => {
        const parentTitle = node.parent_id
          ? nodesById.get(node.parent_id)?.title || ""
          : "";
        const { score, matchedAlias } = scoreNodeWithAliases(q, node, parentTitle);
        return {
          kind: "page" as const,
          key: `page_${node.id}`,
          node,
          parentTitle,
          matchedAlias: q ? matchedAlias : undefined,
          score,
        };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (b.node.updated_at || "").localeCompare(a.node.updated_at || "");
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
      const hasExactPage = activeNodes.some(
        (n) =>
          (n.title || "").trim().toLowerCase() === q ||
          parseAliases(n.props).some((a) => a.toLowerCase() === q),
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
    query,
    paletteMode,
    resolvedActiveNode,
    actions,
    activeNodes,
    nodesById,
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
        />
        {query.length > 0 ? (
          <Pressable
            onPress={() => setQuery("")}
            hitSlop={8}
            style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
          >
            <IconX size={14} color={theme.textSoft} />
          </Pressable>
        ) : (
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
          >
            <IconX size={14} color={theme.textSoft} />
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

// ---------------------------------------------------------------------------
// 2. ActivityFeedModal
// ---------------------------------------------------------------------------

export interface ActivityFeedModalProps {
  visible: boolean;
  onClose: () => void;
  server: SavedServer | null;
  wsId: number | null;
  nodes: TrackrNode[];
  onOpenNode: (node: TrackrNode) => void;
}

function describeEvent(
  ev: EventRecord,
  nodesById: Map<number, TrackrNode>,
  theme: ThemePalette,
): {
  label: string;
  targetTitle: string;
  targetNode: TrackrNode | null;
  icon: React.ReactNode;
  tintBg: string;
} {
  let payload: Record<string, unknown> = {};
  if (ev.payload_json) {
    try {
      const parsed = JSON.parse(ev.payload_json) as unknown;
      if (parsed && typeof parsed === "object") {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      // ignore malformed payload json
    }
  }

  const nodeId =
    ev.node_id ??
    (typeof payload.node_id === "number" ? payload.node_id : null) ??
    (typeof payload.container_id === "number" ? payload.container_id : null);
  const foundNode = nodeId ? nodesById.get(nodeId) ?? null : null;
  const targetNode = foundNode && !isTrashedNode(foundNode) ? foundNode : null;

  const targetTitle =
    foundNode?.title ||
    (typeof payload.title === "string" && payload.title.trim()) ||
    (typeof payload.automation_name === "string" && payload.automation_name.trim()) ||
    (typeof payload.name === "string" && payload.name.trim()) ||
    (nodeId ? `Page #${nodeId}` : "Workspace");

  const t = (ev.event_type || "").toLowerCase();
  if (t.includes("trash")) {
    return {
      label: "Moved to trash",
      targetTitle,
      targetNode,
      icon: <IconTrash size={15} color={theme.err} />,
      tintBg: theme.errBg,
    };
  }
  if (t.includes("restore")) {
    return {
      label: "Restored from trash",
      targetTitle,
      targetNode,
      icon: <IconRestore size={15} color={theme.ok} />,
      tintBg: theme.okBg,
    };
  }
  if (t.includes("purge") || t.includes("delete")) {
    return {
      label: t.includes("block") ? "Block removed" : "Deleted",
      targetTitle,
      targetNode,
      icon: <IconTrash size={15} color={theme.err} />,
      tintBg: theme.errBg,
    };
  }
  if (t.includes("automation")) {
    return {
      label: "Automation ran",
      targetTitle,
      targetNode,
      icon: <IconZap size={15} color={theme.warn} />,
      tintBg: theme.warnBg,
    };
  }
  if (t.includes("block")) {
    return {
      label: t.includes("create") || t.includes("add") ? "Block added" : "Block updated",
      targetTitle,
      targetNode,
      icon: <IconLayoutGrid size={15} color={theme.accent} />,
      tintBg: theme.accentBg,
    };
  }
  if (t.includes("create")) {
    return {
      label: "Page created",
      targetTitle,
      targetNode,
      icon: <IconPlus size={15} color={theme.ok} />,
      tintBg: theme.okBg,
    };
  }
  if (t.includes("update") || t.includes("patch") || t.includes("edit")) {
    return {
      label: "Page updated",
      targetTitle,
      targetNode,
      icon: <IconEdit size={15} color={theme.accent} />,
      tintBg: theme.accentBg,
    };
  }

  const pretty = (ev.event_type || "event")
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
  return {
    label: pretty,
    targetTitle,
    targetNode,
    icon: <IconClock size={15} color={theme.textSoft} />,
    tintBg: theme.pillBg,
  };
}

export function ActivityFeedModal({
  visible,
  onClose,
  server,
  wsId,
  nodes,
  onOpenNode,
}: ActivityFeedModalProps) {
  const { theme } = useTheme();
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const load = useCallback(async () => {
    if (!server || !wsId) return;
    setLoading(true);
    setError("");
    try {
      const list = await fetchRecentEvents(server, wsId, 80);
      setEvents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load activity feed");
    } finally {
      setLoading(false);
    }
  }, [server, wsId]);

  useEffect(() => {
    if (visible) {
      void load();
    }
  }, [visible, load]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Activity Feed"
      heightFraction={0.82}
      avoidKeyboard={false}
      headerRight={
        <View style={styles.headerBtnGroup}>
          <Pressable
            onPress={() => void load()}
            disabled={loading}
            hitSlop={8}
            style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
          >
            {loading ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <IconRefresh size={15} color={theme.textSoft} />
            )}
          </Pressable>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
          >
            <IconX size={15} color={theme.textSoft} />
          </Pressable>
        </View>
      }
    >
      {error ? (
        <View style={[styles.banner, { backgroundColor: theme.errBg, borderColor: theme.err }]}>
          <IconAlertCircle size={15} color={theme.err} />
          <Text style={[styles.bannerText, { color: theme.err }]}>{error}</Text>
        </View>
      ) : null}

      <FlatList
        data={events}
        keyExtractor={(ev) => String(ev.seq)}
        contentContainerStyle={styles.listPad}
        ListEmptyComponent={
          loading ? (
            <View style={styles.emptyBox}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Loading recent activity...
              </Text>
            </View>
          ) : (
            <View style={styles.emptyBox}>
              <IconClock size={24} color={theme.textDim} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No activity recorded yet
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Page edits, block updates, and automation runs appear here.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => {
          const info = describeEvent(item, nodesById, theme);
          const clickable = Boolean(info.targetNode);
          return (
            <Pressable
              disabled={!clickable}
              onPress={() => {
                if (info.targetNode) {
                  onClose();
                  onOpenNode(info.targetNode);
                }
              }}
              style={({ pressed }) => [
                styles.activityRow,
                {
                  borderBottomColor: theme.rowSep,
                  backgroundColor: pressed && clickable ? theme.surfaceHover : "transparent",
                },
              ]}
            >
              <View style={[styles.paletteIconBox, { backgroundColor: info.tintBg }]}>
                {info.icon}
              </View>
              <View style={styles.flex1}>
                <View style={styles.rowTopLine}>
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {info.targetTitle}
                  </Text>
                  <Text style={[styles.timeText, { color: theme.textDim }]}>
                    {formatRelativeDate(item.created_at)}
                  </Text>
                </View>
                <View style={styles.rowMetaLine}>
                  <Text style={[styles.rowSub, { color: theme.textSoft }]} numberOfLines={1}>
                    {info.label}
                  </Text>
                  {item.actor ? (
                    <Text style={[styles.actorBadge, { color: theme.textMuted, backgroundColor: theme.pillBg }]}>
                      {item.actor}
                    </Text>
                  ) : null}
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// 3. VaultHealthModal
// ---------------------------------------------------------------------------

export interface VaultHealthModalProps {
  visible: boolean;
  onClose: () => void;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  onOpenNode: (node: TrackrNode) => void;
  onCreatePage: (title: string) => void | Promise<void>;
  isViewer?: boolean;
}

type HealthTab = "broken" | "orphans" | "empty" | "duplicates";

interface BrokenLinkEntry {
  key: string;
  target: string;
  count: number;
  sources: { node: TrackrNode; snippet: string }[];
}

interface DuplicateGroup {
  key: string;
  title: string;
  nodes: TrackrNode[];
}

const WIKILINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;
const IGNORED_LINK_EXT_RE = /\.(base|canvas|png|jpe?g|gif|webp|svg|pdf|mp3|wav|mp4|webm)$/i;

function makeSnippet(text: string, idx: number): string {
  const start = text.lastIndexOf("\n", idx) + 1;
  const endRaw = text.indexOf("\n", idx);
  const end = endRaw < 0 ? text.length : endRaw;
  const line = text.slice(start, end).trim();
  return line.length > 96 ? `${line.slice(0, 93)}...` : line;
}

export function VaultHealthModal({
  visible,
  onClose,
  allNodes,
  allBlocks,
  onOpenNode,
  onCreatePage,
  isViewer = false,
}: VaultHealthModalProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<HealthTab>("broken");
  const [query, setQuery] = useState("");
  const [creatingKey, setCreatingKey] = useState<string | null>(null);

  const analysis = useMemo(() => {
    // MOB-PERF-01: Skip full-vault regex scan when modal is closed
    if (!visible) {
      return {
        totalPages: 0,
        collectionsCount: 0,
        blocksCount: 0,
        brokenLinks: [] as BrokenLinkEntry[],
        orphans: [] as TrackrNode[],
        emptyPages: [] as TrackrNode[],
        duplicates: [] as DuplicateGroup[],
      };
    }
    const active = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n));
    const activeById = new Map<number, TrackrNode>();
    const titleIdx = new Map<string, TrackrNode>();
    const byNormTitle = new Map<string, TrackrNode[]>();

    for (const n of active) {
      activeById.set(n.id, n);
      const norm = (n.title || "").trim().toLowerCase();
      if (norm) {
        if (!titleIdx.has(norm)) titleIdx.set(norm, n);
        const list = byNormTitle.get(norm);
        if (list) list.push(n);
        else byNormTitle.set(norm, [n]);
      }
    }
    for (const n of active) {
      for (const alias of parseAliases(n.props)) {
        const key = alias.toLowerCase();
        if (key && !titleIdx.has(key)) titleIdx.set(key, n);
      }
    }

    const incomingCounts = new Map<number, number>();
    const brokenMap = new Map<string, BrokenLinkEntry>();

    const recordBroken = (target: string, src: TrackrNode, snippet: string) => {
      const key = target.toLowerCase();
      let entry = brokenMap.get(key);
      if (!entry) {
        entry = { key, target, count: 0, sources: [] };
        brokenMap.set(key, entry);
      }
      entry.count += 1;
      if (!entry.sources.some((s) => s.node.id === src.id)) {
        entry.sources.push({ node: src, snippet });
      }
    };

    const bumpIncoming = (fromId: number, toId: number) => {
      if (fromId === toId || !activeById.has(toId)) return;
      incomingCounts.set(toId, (incomingCounts.get(toId) ?? 0) + 1);
    };

    for (const n of active) {
      if (n.body_md) {
        WIKILINK_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = WIKILINK_RE.exec(n.body_md)) !== null) {
          const target = m[1].trim();
          if (!target || IGNORED_LINK_EXT_RE.test(target)) continue;
          const hit = titleIdx.get(target.toLowerCase());
          if (hit) {
            bumpIncoming(n.id, hit.id);
          } else {
            recordBroken(target, n, makeSnippet(n.body_md, m.index));
          }
        }
      }
      for (const [k, v] of Object.entries(n.props || {})) {
        if (k.startsWith("_") || v === null || v === undefined || typeof v === "boolean") continue;
        if (typeof v === "string") {
          WIKILINK_RE.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = WIKILINK_RE.exec(v)) !== null) {
            const target = m[1].trim();
            if (!target || IGNORED_LINK_EXT_RE.test(target)) continue;
            const hit = titleIdx.get(target.toLowerCase());
            if (hit) {
              bumpIncoming(n.id, hit.id);
            } else {
              recordBroken(target, n, `${k}: ${v}`);
            }
          }
        } else if (typeof v === "number" && Number.isInteger(v) && v > 0 && k !== "year" && k !== "end-year") {
          if (activeById.has(v)) bumpIncoming(n.id, v);
        }
      }
    }

    const blocksByContainer = new Map<number, number>();
    for (const b of allBlocks) {
      if (isVisiblePageBlock(b)) {
        blocksByContainer.set(b.container_id, (blocksByContainer.get(b.container_id) ?? 0) + 1);
      }
    }

    const collections = active.filter((n) => isCollectionPage(n));
    const brokenLinks = Array.from(brokenMap.values()).sort(
      (a, b) => b.count - a.count || a.target.localeCompare(b.target),
    );
    const orphans = active
      .filter(
        (n) =>
          !isCollectionPage(n) &&
          !n.parent_id &&
          (incomingCounts.get(n.id) ?? 0) === 0,
      )
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));

    const emptyPages = active
      .filter(
        (n) =>
          !isCollectionPage(n) &&
          !n.body_omitted &&
          (n.body_md || "").trim().length === 0 &&
          (blocksByContainer.get(n.id) ?? 0) === 0,
      )
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));

    const duplicates: DuplicateGroup[] = [];
    for (const [key, list] of byNormTitle.entries()) {
      if (list.length > 1) {
        duplicates.push({
          key,
          title: list[0].title || "Untitled",
          nodes: list,
        });
      }
    }
    duplicates.sort((a, b) => b.nodes.length - a.nodes.length || a.title.localeCompare(b.title));

    return {
      totalPages: active.length,
      collectionsCount: collections.length,
      blocksCount: allBlocks.length,
      brokenLinks,
      orphans,
      emptyPages,
      duplicates,
    };
  }, [visible, allNodes, allBlocks]);

  const q = query.trim().toLowerCase();

  const filteredBroken = useMemo(
    () =>
      analysis.brokenLinks.filter(
        (b) =>
          !q ||
          b.target.toLowerCase().includes(q) ||
          b.sources.some((s) => (s.node.title || "").toLowerCase().includes(q)),
      ),
    [analysis.brokenLinks, q],
  );

  const filteredOrphans = useMemo(
    () =>
      analysis.orphans.filter((n) => !q || (n.title || "").toLowerCase().includes(q)),
    [analysis.orphans, q],
  );

  const filteredEmpty = useMemo(
    () =>
      analysis.emptyPages.filter((n) => !q || (n.title || "").toLowerCase().includes(q)),
    [analysis.emptyPages, q],
  );

  const filteredDuplicates = useMemo(
    () =>
      analysis.duplicates.filter((g) => !q || g.title.toLowerCase().includes(q)),
    [analysis.duplicates, q],
  );

  const handleCreateBroken = useCallback(
    async (entry: BrokenLinkEntry) => {
      if (creatingKey) return;
      setCreatingKey(entry.key);
      try {
        await onCreatePage(entry.target);
      } finally {
        setCreatingKey(null);
      }
    },
    [creatingKey, onCreatePage],
  );

  const metrics = [
    { label: "Pages", value: analysis.totalPages, tone: theme.text },
    { label: "Collections", value: analysis.collectionsCount, tone: theme.accent },
    { label: "Blocks", value: analysis.blocksCount, tone: theme.textSoft },
    {
      label: "Broken",
      value: analysis.brokenLinks.length,
      tone: analysis.brokenLinks.length > 0 ? theme.err : theme.ok,
    },
    {
      label: "Orphans",
      value: analysis.orphans.length,
      tone: analysis.orphans.length > 0 ? theme.warn : theme.ok,
    },
    {
      label: "Empty",
      value: analysis.emptyPages.length,
      tone: analysis.emptyPages.length > 0 ? theme.warn : theme.ok,
    },
    {
      label: "Duplicates",
      value: analysis.duplicates.length,
      tone: analysis.duplicates.length > 0 ? theme.err : theme.ok,
    },
  ];

  const tabs: { id: HealthTab; label: string; count: number }[] = [
    { id: "broken", label: "Broken Links", count: analysis.brokenLinks.length },
    { id: "orphans", label: "Orphans", count: analysis.orphans.length },
    { id: "empty", label: "Empty", count: analysis.emptyPages.length },
    { id: "duplicates", label: "Duplicates", count: analysis.duplicates.length },
  ];

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Vault Health"
      heightFraction={0.88}
      avoidKeyboard
      headerRight={
        <Pressable
          onPress={onClose}
          hitSlop={8}
          style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
        >
          <IconX size={15} color={theme.textSoft} />
        </Pressable>
      }
    >
      {/* Metrics Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[styles.metricsScroll, { borderBottomColor: theme.border }]}
        contentContainerStyle={styles.metricsRow}
      >
        {metrics.map((m) => (
          <View
            key={m.label}
            style={[
              styles.metricCard,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.metricValue, { color: m.tone }]}>{m.value}</Text>
            <Text style={[styles.metricLabel, { color: theme.textMuted }]}>{m.label}</Text>
          </View>
        ))}
      </ScrollView>

      {/* Tabs */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[styles.tabScroll, { borderBottomColor: theme.border }]}
        contentContainerStyle={styles.tabRow}
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => setTab(t.id)}
              style={[
                styles.tabPill,
                {
                  backgroundColor: active ? theme.accentBg : theme.pillBg,
                  borderColor: active ? theme.accentBorder : "transparent",
                },
              ]}
            >
              <Text
                style={[
                  styles.tabPillText,
                  { color: active ? theme.accent : theme.textSoft },
                ]}
              >
                {t.label}
              </Text>
              <Text
                style={[
                  styles.tabCount,
                  { color: active ? theme.accent : theme.textMuted },
                ]}
              >
                {t.count}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Filter input */}
      <View style={[styles.inlineFilterWrap, { borderBottomColor: theme.border }]}>
        <IconSearch size={15} color={theme.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filter results..."
          placeholderTextColor={theme.textDim}
          style={[styles.inlineFilterInput, { color: theme.text }]}
        />
        {query.length > 0 ? (
          <Pressable onPress={() => setQuery("")} hitSlop={8}>
            <IconX size={14} color={theme.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {/* Tab content */}
      {tab === "broken" ? (
        <FlatList
          data={filteredBroken}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No broken wikilinks
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Every [[wikilink]] resolves to an existing page or alias.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const busy = creatingKey === item.key;
            return (
              <View
                style={[
                  styles.healthCard,
                  { backgroundColor: theme.bgCard, borderColor: theme.border },
                ]}
              >
                <View style={styles.healthCardHead}>
                  <View style={styles.healthTitleWrap}>
                    <IconLink size={15} color={theme.err} />
                    <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                      [[{item.target}]]
                    </Text>
                    <Text
                      style={[
                        styles.smallBadge,
                        { color: theme.err, backgroundColor: theme.errBg },
                      ]}
                    >
                      {item.count}x
                    </Text>
                  </View>
                  {!isViewer && (
                    <Pressable
                      onPress={() => void handleCreateBroken(item)}
                      disabled={Boolean(creatingKey)}
                      style={({ pressed }) => [
                        styles.createStubBtn,
                        {
                          backgroundColor: pressed ? theme.accent : theme.accentBg,
                          borderColor: theme.accentBorder,
                        },
                      ]}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color={theme.accent} />
                      ) : (
                        <>
                          <IconPlus size={13} color={theme.accent} />
                          <Text style={[styles.createStubText, { color: theme.accent }]}>
                            Create page
                          </Text>
                        </>
                      )}
                    </Pressable>
                  )}
                </View>
                <View style={styles.sourcesList}>
                  {item.sources.slice(0, 4).map((src) => (
                    <Pressable
                      key={src.node.id}
                      onPress={() => {
                        onClose();
                        onOpenNode(src.node);
                      }}
                      style={({ pressed }) => [
                        styles.sourceRow,
                        { backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated },
                      ]}
                    >
                      <IconFileText size={13} color={theme.textMuted} />
                      <View style={styles.flex1}>
                        <Text style={[styles.sourceTitle, { color: theme.textSoft }]} numberOfLines={1}>
                          {src.node.title || "Untitled"}
                        </Text>
                        {src.snippet ? (
                          <Text style={[styles.sourceSnippet, { color: theme.textMuted }]} numberOfLines={1}>
                            {src.snippet}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  ))}
                  {item.sources.length > 4 ? (
                    <Text style={[styles.moreText, { color: theme.textDim }]}>
                      +{item.sources.length - 4} more referencing pages
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          }}
        />
      ) : tab === "orphans" ? (
        <FlatList
          data={filteredOrphans}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No orphan pages
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                All top-level pages have incoming links or live under a parent page.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                onClose();
                onOpenNode(item);
              }}
              style={({ pressed }) => [
                styles.simpleHealthRow,
                {
                  borderBottomColor: theme.rowSep,
                  backgroundColor: pressed ? theme.surfaceHover : "transparent",
                },
              ]}
            >
              <IconFile size={15} color={theme.warn} />
              <View style={styles.flex1}>
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                  No parent · No incoming links · {formatRelativeDate(item.updated_at)}
                </Text>
              </View>
            </Pressable>
          )}
        />
      ) : tab === "empty" ? (
        <FlatList
          data={filteredEmpty}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No empty pages
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Every loaded page contains text or blocks.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                onClose();
                onOpenNode(item);
              }}
              style={({ pressed }) => [
                styles.simpleHealthRow,
                {
                  borderBottomColor: theme.rowSep,
                  backgroundColor: pressed ? theme.surfaceHover : "transparent",
                },
              ]}
            >
              <IconFileText size={15} color={theme.textMuted} />
              <View style={styles.flex1}>
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                  Empty body · Updated {formatRelativeDate(item.updated_at)}
                </Text>
              </View>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={filteredDuplicates}
          keyExtractor={(item) => item.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No duplicate titles
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Every active page has a unique title.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View
              style={[
                styles.healthCard,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <View style={styles.healthCardHead}>
                <View style={styles.healthTitleWrap}>
                  <IconFolder size={15} color={theme.err} />
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.smallBadge,
                    { color: theme.err, backgroundColor: theme.errBg },
                  ]}
                >
                  {item.nodes.length} pages
                </Text>
              </View>
              <View style={styles.sourcesList}>
                {item.nodes.map((n) => (
                  <Pressable
                    key={n.id}
                    onPress={() => {
                      onClose();
                      onOpenNode(n);
                    }}
                    style={({ pressed }) => [
                      styles.sourceRow,
                      { backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated },
                    ]}
                  >
                    <IconFileText size={13} color={theme.textSoft} />
                    <Text style={[styles.sourceTitle, { color: theme.textSoft, flex: 1 }]} numberOfLines={1}>
                      Page #{n.id}
                    </Text>
                    <Text style={[styles.timeText, { color: theme.textDim }]}>
                      {formatRelativeDate(n.updated_at)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        />
      )}
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// 4. ConflictDiffModal
// ---------------------------------------------------------------------------

export interface ConflictDiffModalProps {
  visible: boolean;
  conflict: SyncConflict | null;
  queueCount?: number;
  onClose: () => void;
  onResolve: (choice: "local" | "remote" | "both", conflict: SyncConflict) => void | Promise<void>;
  onMutationRevUpdated?: (mutationId: string, nextRev: number) => void;
}

interface DiffLine {
  kind: "same" | "local" | "remote";
  text: string;
}

function computeLineDiff(remoteText: string, localText: string): DiffLine[] {
  const a = remoteText.split(/\r?\n/);
  const b = localText.split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  // Guard LCS memory for very large files: fall back to simple prefix/suffix diff
  if (n * m > 120_000) {
    let start = 0;
    while (start < n && start < m && a[start] === b[start]) start += 1;
    let endA = n - 1;
    let endB = m - 1;
    while (endA >= start && endB >= start && a[endA] === b[endB]) {
      endA -= 1;
      endB -= 1;
    }
    const out: DiffLine[] = [];
    for (let i = 0; i < start; i++) out.push({ kind: "same", text: a[i] });
    for (let i = start; i <= endA; i++) out.push({ kind: "remote", text: a[i] });
    for (let i = start; i <= endB; i++) out.push({ kind: "local", text: b[i] });
    for (let i = endA + 1; i < n; i++) out.push({ kind: "same", text: a[i] });
    return out;
  }

  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "remote", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "local", text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ kind: "remote", text: a[i++] });
  }
  while (j < m) {
    out.push({ kind: "local", text: b[j++] });
  }
  return out;
}

export function ConflictDiffModal({
  visible,
  conflict,
  queueCount = 1,
  onClose,
  onResolve,
  onMutationRevUpdated,
}: ConflictDiffModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [viewMode, setViewMode] = useState<"unified" | "side">("unified");
  const [busyChoice, setBusyChoice] = useState<"local" | "remote" | "both" | null>(null);
  const [resolveError, setResolveError] = useState("");
  const mountedRef = useRef(true);
  // Tracks the latest live mutation rev if an earlier Keep Mine / Merge failed offline
  // (which coalesces and increments rev in the queue), so a subsequent resolution can
  // cleanly delete the bumped entry instead of deadlocking on a stale rev.
  const bumpedMutationRevRef = useRef<{ id: string; rev: number } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setResolveError("");
    bumpedMutationRevRef.current = null;
  }, [visible, conflict?.mutationId, conflict?.nodeId]);

  const fieldDiffs = useMemo(() => {
    if (!conflict) return [];
    return buildConflictFieldDiffs(conflict);
  }, [conflict]);

  const hasBodyDiff = useMemo(() => {
    if (!conflict) return false;
    return (conflict.localBody || "") !== (conflict.remoteBody || "");
  }, [conflict]);

  const diffLines = useMemo(() => {
    if (!conflict) return [];
    return computeLineDiff(conflict.remoteBody || "", conflict.localBody || "");
  }, [conflict]);

  const stats = useMemo(() => {
    let localAdded = 0;
    let remoteRemoved = 0;
    for (const l of diffLines) {
      if (l.kind === "local") localAdded += 1;
      else if (l.kind === "remote") remoteRemoved += 1;
    }
    return { localAdded, remoteRemoved };
  }, [diffLines]);

  const handleChoice = useCallback(
    async (choice: "local" | "remote" | "both") => {
      if (!conflict || busyChoice) return;
      setBusyChoice(choice);
      setResolveError("");
      try {
        await onResolve(choice, conflict);
        // If a prior offline Keep Mine / Merge bumped the mutation's rev, the parent's
        // removeMutation(id, staleRev) was a no-op; clean up the exact bumped rev now.
        const bumped = bumpedMutationRevRef.current;
        if (conflict.mutationId && bumped && bumped.id === conflict.mutationId) {
          await removeMutation(bumped.id, bumped.rev);
          bumpedMutationRevRef.current = null;
        }
      } catch (err) {
        if (conflict.mutationId) {
          try {
            const liveQueue = await loadMutationQueue();
            const liveMut = liveQueue.find((m) => m.id === conflict.mutationId);
            if (liveMut) {
              bumpedMutationRevRef.current = { id: liveMut.id, rev: liveMut.rev };
              onMutationRevUpdated?.(liveMut.id, liveMut.rev);
            }
          } catch {
            // ignore queue inspection error
          }
        }
        if (mountedRef.current) {
          const msg = err instanceof Error ? err.message : String(err);
          setResolveError(
            msg || "Could not save conflict resolution. Retry when online or choose Keep server's.",
          );
        }
      } finally {
        if (mountedRef.current) setBusyChoice(null);
      }
    },
    [conflict, busyChoice, onResolve, onMutationRevUpdated],
  );

  if (!visible || !conflict) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.conflictRoot}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.backdrop }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.conflictCard,
            {
              backgroundColor: theme.surface,
              borderColor: theme.borderStrong,
              marginTop: Math.max(24, insets.top + 12),
              marginBottom: Math.max(20, insets.bottom + 12),
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.conflictHeader, { borderBottomColor: theme.border }]}>
            <View style={[styles.paletteIconBox, { backgroundColor: theme.warnBg }]}>
              <IconAlertCircle size={17} color={theme.warn} />
            </View>
            <View style={styles.flex1}>
              <Text style={[styles.conflictTitle, { color: theme.text }]} numberOfLines={1}>
                Sync Conflict{queueCount > 1 ? ` (1 of ${queueCount})` : ""}:{" "}
                {conflict.title || "Untitled"}
              </Text>
              <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={2}>
                Server changed {formatRelativeDate(conflict.remoteUpdatedAt)}
                {conflict.conflictFields && conflict.conflictFields.length > 0
                  ? ` · ${conflict.conflictFields.join(", ")}`
                  : " while edited offline"}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
            >
              <IconX size={15} color={theme.textSoft} />
            </Pressable>
          </View>

          {/* Explicit non-body field diffs (title, models, view, parent, properties) */}
          {fieldDiffs.length > 0 && (
            <ScrollView
              style={{
                maxHeight: hasBodyDiff ? 160 : 280,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.border,
              }}
              contentContainerStyle={{ padding: 12, gap: 8 }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "700",
                  letterSpacing: 0.5,
                  color: theme.textMuted,
                }}
              >
                CONFLICTING FIELDS ({fieldDiffs.length})
              </Text>
              {fieldDiffs.map((fd) => (
                <View
                  key={fd.key}
                  style={{
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bg,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: theme.border,
                      backgroundColor: theme.bgElevated,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "700", color: theme.text }}>
                      {fd.label}
                    </Text>
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 6,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      backgroundColor: theme.okBg,
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.ok }}>
                      + Mine:
                    </Text>
                    <Text style={{ flex: 1, fontSize: 12, color: theme.text }}>
                      {fd.localValue}
                    </Text>
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 6,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      backgroundColor: theme.errBg,
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.err }}>
                      - Server:
                    </Text>
                    <Text style={{ flex: 1, fontSize: 12, color: theme.text }}>
                      {fd.remoteValue}
                    </Text>
                  </View>
                </View>
              ))}
            </ScrollView>
          )}

          {/* Mode toggle + stats */}
          {hasBodyDiff ? (
          <>
          <View style={[styles.diffToolbar, { borderBottomColor: theme.border }]}>
            <View style={[styles.segmentGroup, { backgroundColor: theme.pillBg }]}>
              <Pressable
                onPress={() => setViewMode("unified")}
                style={[
                  styles.segmentBtn,
                  viewMode === "unified" && { backgroundColor: theme.bgElevated },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: viewMode === "unified" ? theme.text : theme.textMuted },
                  ]}
                >
                  Unified Diff
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setViewMode("side")}
                style={[
                  styles.segmentBtn,
                  viewMode === "side" && { backgroundColor: theme.bgElevated },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: viewMode === "side" ? theme.text : theme.textMuted },
                  ]}
                >
                  Side-by-Side
                </Text>
              </Pressable>
            </View>

            <View style={styles.diffStatPills}>
              <Text style={[styles.diffStatText, { color: theme.ok, backgroundColor: theme.okBg }]}>
                +{stats.localAdded} mine
              </Text>
              <Text style={[styles.diffStatText, { color: theme.err, backgroundColor: theme.errBg }]}>
                -{stats.remoteRemoved} server
              </Text>
            </View>
          </View>

          {/* Diff content */}
          {viewMode === "unified" ? (
            <ScrollView style={styles.diffScroll} contentContainerStyle={styles.diffBodyPad}>
              {diffLines.map((line, idx) => {
                const bg =
                  line.kind === "local"
                    ? theme.okBg
                    : line.kind === "remote"
                      ? theme.errBg
                      : "transparent";
                const prefix = line.kind === "local" ? "+" : line.kind === "remote" ? "-" : " ";
                const prefixColor =
                  line.kind === "local"
                    ? theme.ok
                    : line.kind === "remote"
                      ? theme.err
                      : theme.textDim;
                return (
                  <View key={idx} style={[styles.diffLineRow, { backgroundColor: bg }]}>
                    <Text style={[styles.diffPrefix, { color: prefixColor }]}>{prefix}</Text>
                    <Text style={[styles.diffLineText, { color: theme.text }]}>
                      {line.text || " "}
                    </Text>
                  </View>
                );
              })}
            </ScrollView>
          ) : (
            <ScrollView style={styles.diffScroll} contentContainerStyle={styles.sideContainer}>
              <View
                style={[
                  styles.sidePane,
                  { backgroundColor: theme.bgCode, borderColor: theme.ok },
                ]}
              >
                <Text style={[styles.sidePaneLabel, { color: theme.ok }]}>
                  YOUR LOCAL CHANGES
                </Text>
                <Text style={[styles.diffLineText, { color: theme.text }]}>
                  {conflict.localBody || "(empty)"}
                </Text>
              </View>
              <View
                style={[
                  styles.sidePane,
                  { backgroundColor: theme.bgCode, borderColor: theme.err },
                ]}
              >
                <Text style={[styles.sidePaneLabel, { color: theme.err }]}>
                  SERVER VERSION
                </Text>
                <Text style={[styles.diffLineText, { color: theme.text }]}>
                  {conflict.remoteBody || "(empty)"}
                </Text>
              </View>
            </ScrollView>
          )}
          </>
          ) : (
            <View style={{ paddingHorizontal: 14, paddingVertical: 14 }}>
              <Text style={{ fontSize: 12.5, color: theme.textMuted, lineHeight: 18 }}>
                Page body text is identical — the conflict is only in the fields shown above.
              </Text>
            </View>
          )}

          {/* Resolution error banner */}
          {resolveError ? (
            <View
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                backgroundColor: theme.errBg,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.err,
              }}
            >
              <Text style={{ fontSize: 12, color: theme.err, lineHeight: 17 }}>
                {resolveError}
              </Text>
            </View>
          ) : null}

          {/* 3 Resolution actions */}
          <View style={[styles.conflictFooter, { borderTopColor: theme.border }]}>
            <Pressable
              disabled={Boolean(busyChoice)}
              onPress={() => void handleChoice("local")}
              style={({ pressed }) => [
                styles.resolveBtn,
                {
                  backgroundColor: pressed ? theme.accent : theme.accentBg,
                  borderColor: theme.accentBorder,
                },
              ]}
            >
              {busyChoice === "local" ? (
                <ActivityIndicator size="small" color={theme.accent} />
              ) : (
                <Text style={[styles.resolveBtnText, { color: theme.accent }]}>Keep mine</Text>
              )}
            </Pressable>

            <Pressable
              disabled={Boolean(busyChoice)}
              onPress={() => void handleChoice("remote")}
              style={({ pressed }) => [
                styles.resolveBtn,
                {
                  backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated,
                  borderColor: theme.borderStrong,
                },
              ]}
            >
              {busyChoice === "remote" ? (
                <ActivityIndicator size="small" color={theme.textSoft} />
              ) : (
                <Text style={[styles.resolveBtnText, { color: theme.text }]}>Keep server's</Text>
              )}
            </Pressable>

            <Pressable
              disabled={Boolean(busyChoice)}
              onPress={() => void handleChoice("both")}
              style={({ pressed }) => [
                styles.resolveBtn,
                {
                  backgroundColor: pressed ? theme.ok : theme.okBg,
                  borderColor: theme.ok,
                },
              ]}
            >
              {busyChoice === "both" ? (
                <ActivityIndicator size="small" color={theme.ok} />
              ) : (
                <Text style={[styles.resolveBtnText, { color: theme.ok }]}>
                  Save both (append)
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 5. WorkspaceAutomationsModal (Workspace-wide Automations overview)
// ---------------------------------------------------------------------------

export interface WorkspaceAutomationsModalProps {
  visible: boolean;
  onClose: () => void;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  runningAutomationKey?: string | null;
  onRunAutomation: (automationId: number) => void;
  onToggleAutomation: (block: PageBlock, enabled: boolean) => void;
  onOpenPageAutomations: (node: TrackrNode) => void;
  isViewer?: boolean;
}

export function WorkspaceAutomationsModal({
  visible,
  onClose,
  allNodes,
  allBlocks,
  runningAutomationKey,
  onRunAutomation,
  onToggleAutomation,
  onOpenPageAutomations,
  isViewer = false,
}: WorkspaceAutomationsModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");

  const closeThen = (fn: () => void) => {
    onClose();
    fn();
  };

  const nodesById = useMemo(() => {
    const m = new Map<number, TrackrNode>();
    if (!visible) return m;
    for (const n of allNodes) m.set(n.id, n);
    return m;
  }, [visible, allNodes]);

  const items = useMemo(() => {
    if (!visible) return [];
    const q = query.trim().toLowerCase();
    const out: Array<{ block: PageBlock; auto: Automation; host: TrackrNode | null }> = [];
    for (const b of allBlocks) {
      if (b.kind !== "automation") continue;
      const auto = parseAutomationBlock(b);
      if (!auto) continue;
      const host = nodesById.get(b.container_id) ?? null;
      if (
        q &&
        !auto.name.toLowerCase().includes(q) &&
        !auto.trigger.kind.toLowerCase().includes(q) &&
        !(host?.title || "").toLowerCase().includes(q)
      ) {
        continue;
      }
      out.push({ block: b, auto, host });
    }
    return out;
  }, [visible, allBlocks, nodesById, query]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Workspace Automations (${items.length})`}
      heightFraction={0.82}
    >
      <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            height: 36,
            paddingHorizontal: 10,
            borderRadius: 8,
            borderWidth: 1,
            backgroundColor: theme.bgInput,
            borderColor: theme.border,
          }}
        >
          <IconSearch size={14} color={theme.textMuted} />
          <TextInput
            style={{ flex: 1, fontSize: 13.5, color: theme.text }}
            value={query}
            onChangeText={setQuery}
            placeholder="Filter automations..."
            placeholderTextColor={theme.textDim}
          />
        </View>
      </View>
      <FlatList
        data={items}
        keyExtractor={(it) => String(it.block.id)}
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 24, gap: 8 }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <IconZap size={22} color={theme.textDim} />
            <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
              No automations in this workspace
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Open any page&apos;s Settings → Automations tab to create automations, connections, or secrets.
            </Text>
          </View>
        }
        renderItem={({ item: { block, auto, host } }) => {
          const running = runningAutomationKey === `${auto.id}:0`;
          return (
            <View
              style={{
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.bgCard,
                padding: 12,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 14.5, fontWeight: "700", color: theme.text }} numberOfLines={1}>
                    {auto.name}
                  </Text>
                  <Text style={{ fontSize: 12, color: theme.textMuted }} numberOfLines={1}>
                    {auto.trigger.kind}
                    {host ? ` · on ${host.title || "Untitled"}` : ""}
                  </Text>
                </View>
                {!isViewer && (
                  <Switch
                    value={auto.enabled}
                    onValueChange={(next) => onToggleAutomation(block, next)}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  />
                )}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {!isViewer && (
                  <Pressable
                    disabled={!auto.enabled || running}
                    onPress={() => {
                      const needsSheet =
                        automationNeedsInputs(auto) ||
                        auto.inputs.length > 0 ||
                        Boolean(auto.trigger?.secret);
                      if (needsSheet) {
                        closeThen(() => onRunAutomation(auto.id));
                      } else {
                        onRunAutomation(auto.id);
                      }
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: auto.enabled ? theme.accentBorder : theme.border,
                      backgroundColor: auto.enabled ? theme.accentBg : theme.bgInput,
                    }}
                  >
                    {running ? (
                      <ActivityIndicator size={11} color={theme.accent} />
                    ) : (
                      <IconPlay size={11} color={auto.enabled ? theme.accent : theme.textDim} filled />
                    )}
                    <Text style={{ fontSize: 12, fontWeight: "600", color: auto.enabled ? theme.accent : theme.textDim }}>
                      Run now
                    </Text>
                  </Pressable>
                )}
                {host && (
                  <Pressable
                    onPress={() => closeThen(() => onOpenPageAutomations(host))}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: theme.border,
                      backgroundColor: theme.bgInput,
                    }}
                  >
                    <IconEdit size={11} color={theme.textSoft} />
                    <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textSoft }}>
                      {isViewer ? "View" : "Configure"}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          );
        }}
      />
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// 6. BookmarksModal (Bookmark Folders & Typed Bookmarks)
// ---------------------------------------------------------------------------

export type BookmarkItemKind = "node" | "heading" | "block" | "search" | "folder";

export interface BookmarkItem {
  id: string;
  kind: BookmarkItemKind;
  title: string;
  nodeId?: number;
  subpath?: string;
  query?: string;
  folderId?: string | null;
  collapsed?: boolean;
}

export type LegacyOrTypedBookmark = string | number | BookmarkItem;

/**
 * Normalizes mixed legacy string/number node-ID bookmarks and structured `BookmarkItem`
 * records into a clean, deduplicated `BookmarkItem[]` list.
 */
export function normalizeBookmarks(
  input: ReadonlyArray<LegacyOrTypedBookmark> | undefined,
  nodesById?: ReadonlyMap<number, TrackrNode>,
): BookmarkItem[] {
  if (!Array.isArray(input)) return [];
  const out: BookmarkItem[] = [];
  const seenIds = new Set<string>();

  for (const raw of input) {
    if (typeof raw === "number" || typeof raw === "string") {
      const numId = typeof raw === "number" ? raw : Number(String(raw).trim());
      if (!Number.isFinite(numId) || numId <= 0) continue;
      const id = `bm_node_${numId}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const node = nodesById?.get(numId);
      out.push({
        id,
        kind: "node",
        title: node?.title || `Page #${numId}`,
        nodeId: numId,
        folderId: null,
      });
      continue;
    }

    if (!raw || typeof raw !== "object" || typeof raw.id !== "string") continue;
    if (seenIds.has(raw.id)) continue;
    const validKind: BookmarkItemKind =
      raw.kind === "node" ||
      raw.kind === "heading" ||
      raw.kind === "block" ||
      raw.kind === "search" ||
      raw.kind === "folder"
        ? raw.kind
        : "node";
    seenIds.add(raw.id);
    const resolvedTitle =
      raw.title?.trim() ||
      (raw.nodeId !== undefined ? nodesById?.get(raw.nodeId)?.title : "") ||
      (raw.query ? `search: ${raw.query}` : "Bookmark");
    out.push({
      id: raw.id,
      kind: validKind,
      title: resolvedTitle,
      nodeId: raw.nodeId,
      subpath: raw.subpath,
      query: raw.query,
      folderId: validKind === "folder" ? null : (raw.folderId ?? null),
      collapsed: validKind === "folder" ? Boolean(raw.collapsed) : undefined,
    });
  }

  return out;
}

function makeBookmarkId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface BookmarksModalProps {
  visible: boolean;
  onClose: () => void;
  bookmarks?: ReadonlyArray<LegacyOrTypedBookmark>;
  onChangeBookmarks?: (next: BookmarkItem[]) => void;
  nodes: TrackrNode[];
  activeNode?: TrackrNode | null;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenBookmarkHeading?: (nodeId: number, subpath: string) => void;
  onOpenBookmarkSearch?: (query: string) => void;
  isViewer?: boolean;
}

export function BookmarksModal({
  visible,
  onClose,
  bookmarks,
  onChangeBookmarks,
  nodes,
  activeNode = null,
  onOpenNode,
  onOpenBookmarkHeading,
  onOpenBookmarkSearch,
  isViewer = false,
}: BookmarksModalProps) {
  const { theme } = useTheme();
  const [localItems, setLocalItems] = useState<BookmarkItem[]>([]);
  const [addPanel, setAddPanel] = useState<"none" | "folder" | "search" | "section">("none");
  const [folderDraft, setFolderDraft] = useState("");
  const [searchQueryDraft, setSearchQueryDraft] = useState("");
  const [searchTitleDraft, setSearchTitleDraft] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [movingItemId, setMovingItemId] = useState<string | null>(null);

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of nodes) {
      if (!isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n)) {
        map.set(n.id, n);
      }
    }
    return map;
  }, [nodes]);

  const normalizedExternal = useMemo(
    () => normalizeBookmarks(bookmarks, nodesById),
    [bookmarks, nodesById],
  );

  const items = onChangeBookmarks ? normalizedExternal : localItems;

  useEffect(() => {
    if (visible && !onChangeBookmarks) {
      setLocalItems(normalizedExternal);
    }
    if (!visible) {
      setAddPanel("none");
      setRenamingFolderId(null);
      setMovingItemId(null);
    }
  }, [visible, onChangeBookmarks, normalizedExternal]);

  const commit = useCallback(
    (updater: (prev: BookmarkItem[]) => BookmarkItem[]) => {
      const next = updater(items);
      if (onChangeBookmarks) {
        onChangeBookmarks(next);
      } else {
        setLocalItems(next);
      }
    },
    [items, onChangeBookmarks],
  );

  const folders = useMemo(
    () => items.filter((b) => b.kind === "folder"),
    [items],
  );

  const folderIdsSet = useMemo(
    () => new Set(folders.map((f) => f.id)),
    [folders],
  );

  const rootBookmarks = useMemo(
    () =>
      items.filter(
        (b) => b.kind !== "folder" && (!b.folderId || !folderIdsSet.has(b.folderId)),
      ),
    [items, folderIdsSet],
  );

  const bookmarksByFolder = useMemo(() => {
    const map = new Map<string, BookmarkItem[]>();
    for (const f of folders) map.set(f.id, []);
    for (const b of items) {
      if (b.kind !== "folder" && b.folderId && map.has(b.folderId)) {
        map.get(b.folderId)!.push(b);
      }
    }
    return map;
  }, [items, folders]);

  const activeSections = useMemo(() => {
    if (!visible || !activeNode) return { headings: [], blocks: [] };
    const body = activeNode.body_md || "";
    return {
      headings: extractNoteHeadings(body),
      blocks: extractNoteBlocks(body),
    };
  }, [visible, activeNode]);

  const activePageAlreadyBookmarked = useMemo(
    () =>
      Boolean(
        activeNode &&
          items.some((b) => b.kind === "node" && b.nodeId === activeNode.id),
      ),
    [activeNode, items],
  );

  const handleAddFolder = () => {
    const name = folderDraft.trim();
    if (!name) return;
    commit((prev) => [
      ...prev,
      { id: makeBookmarkId("bm_dir"), kind: "folder", title: name, folderId: null, collapsed: false },
    ]);
    setFolderDraft("");
    setAddPanel("none");
  };

  const handleRenameFolder = (folderId: string) => {
    const nextName = renameDraft.trim();
    if (!nextName) {
      setRenamingFolderId(null);
      return;
    }
    commit((prev) =>
      prev.map((b) => (b.id === folderId ? { ...b, title: nextName } : b)),
    );
    setRenamingFolderId(null);
    setRenameDraft("");
  };

  const handleDeleteFolder = (folderId: string) => {
    commit((prev) =>
      prev
        .filter((b) => b.id !== folderId)
        .map((b) => (b.folderId === folderId ? { ...b, folderId: null } : b)),
    );
  };

  const handleToggleFolderCollapse = (folderId: string) => {
    commit((prev) =>
      prev.map((b) => (b.id === folderId ? { ...b, collapsed: !b.collapsed } : b)),
    );
  };

  const handleBookmarkActivePage = () => {
    if (!activeNode || activePageAlreadyBookmarked) return;
    commit((prev) => [
      ...prev,
      {
        id: makeBookmarkId("bm_node"),
        kind: "node",
        title: activeNode.title || "Untitled",
        nodeId: activeNode.id,
        folderId: null,
      },
    ]);
  };

  const handleBookmarkSection = (kind: "heading" | "block", label: string, subpath: string) => {
    if (!activeNode) return;
    const dup = items.some(
      (b) => b.kind === kind && b.nodeId === activeNode.id && b.subpath === subpath,
    );
    if (dup) {
      setAddPanel("none");
      return;
    }
    commit((prev) => [
      ...prev,
      {
        id: makeBookmarkId(kind === "block" ? "bm_blk" : "bm_hdg"),
        kind,
        title: `${activeNode.title || "Untitled"}${subpath}`,
        nodeId: activeNode.id,
        subpath,
        query: label,
        folderId: null,
      },
    ]);
    setAddPanel("none");
  };

  const handleBookmarkSearch = () => {
    const q = searchQueryDraft.trim();
    if (!q) return;
    const title = searchTitleDraft.trim() || `search: ${q}`;
    commit((prev) => [
      ...prev,
      {
        id: makeBookmarkId("bm_srch"),
        kind: "search",
        title,
        query: q,
        folderId: null,
      },
    ]);
    setSearchQueryDraft("");
    setSearchTitleDraft("");
    setAddPanel("none");
  };

  const handleMoveBookmark = (itemId: string, targetFolderId: string | null) => {
    commit((prev) =>
      prev.map((b) => (b.id === itemId ? { ...b, folderId: targetFolderId } : b)),
    );
    setMovingItemId(null);
  };

  const handleDeleteBookmark = (itemId: string) => {
    commit((prev) => prev.filter((b) => b.id !== itemId));
    if (movingItemId === itemId) setMovingItemId(null);
  };

  const handleOpenBookmark = (bm: BookmarkItem) => {
    if (bm.kind === "search") {
      if (bm.query) {
        onClose();
        onOpenBookmarkSearch?.(bm.query);
      }
      return;
    }
    if ((bm.kind === "heading" || bm.kind === "block") && bm.nodeId !== undefined) {
      onClose();
      if (onOpenBookmarkHeading && bm.subpath) {
        onOpenBookmarkHeading(bm.nodeId, bm.subpath);
      } else {
        const target = nodesById.get(bm.nodeId);
        if (target) onOpenNode?.(target);
      }
      return;
    }
    if (bm.kind === "node" && bm.nodeId !== undefined) {
      const target = nodesById.get(bm.nodeId);
      if (target) {
        onClose();
        onOpenNode?.(target);
      }
    }
  };

  const renderBookmarkRow = (bm: BookmarkItem, indented = false) => {
    const isMoving = movingItemId === bm.id;
    const targetNode = bm.nodeId !== undefined ? nodesById.get(bm.nodeId) : undefined;
    const subtitle =
      bm.kind === "search"
        ? `search: ${bm.query || ""}`
        : bm.kind === "heading"
          ? `${targetNode?.title || "Page"}${bm.subpath || ""}`
          : bm.kind === "block"
            ? `${targetNode?.title || "Page"}${bm.subpath || ""}`
            : targetNode
              ? "Page"
              : "Missing page";

    const badge =
      bm.kind === "search"
        ? "Search"
        : bm.kind === "heading"
          ? "#Heading"
          : bm.kind === "block"
            ? "^Block"
            : null;

    return (
      <View key={bm.id} style={{ marginLeft: indented ? 14 : 0 }}>
        <Pressable
          onPress={() => handleOpenBookmark(bm)}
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
                backgroundColor:
                  bm.kind === "search"
                    ? theme.accentBg
                    : bm.kind === "heading" || bm.kind === "block"
                      ? theme.warnBg
                      : theme.pillBg,
              },
            ]}
          >
            {bm.kind === "search" ? (
              <IconSearch size={14} color={theme.accent} />
            ) : bm.kind === "heading" ? (
              <Text style={{ fontSize: 12, fontWeight: "700", color: theme.warn }}>#</Text>
            ) : bm.kind === "block" ? (
              <Text style={{ fontSize: 12, fontWeight: "700", color: theme.warn }}>^</Text>
            ) : (
              <IconStar size={14} color={theme.warn} filled />
            )}
          </View>
          <View style={styles.flex1}>
            <View style={styles.pageTitleAliasRow}>
              <Text
                style={[styles.rowTitle, { color: theme.text, flexShrink: 1 }]}
                numberOfLines={1}
              >
                {bm.title}
              </Text>
              {badge ? (
                <Text
                  style={[
                    styles.aliasPill,
                    { color: theme.textMuted, backgroundColor: theme.pillBg },
                  ]}
                >
                  {badge}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
          {!isViewer ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {folders.length > 0 ? (
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    setMovingItemId(isMoving ? null : bm.id);
                  }}
                  hitSlop={6}
                  style={[
                    styles.iconBtnSmall,
                    { backgroundColor: isMoving ? theme.accentBg : theme.pillBg },
                  ]}
                >
                  <IconFolder size={13} color={isMoving ? theme.accent : theme.textSoft} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  handleDeleteBookmark(bm.id);
                }}
                hitSlop={6}
                style={[styles.iconBtnSmall, { backgroundColor: theme.errBg }]}
              >
                <IconTrash size={13} color={theme.err} />
              </Pressable>
            </View>
          ) : null}
        </Pressable>

        {isMoving ? (
          <View
            style={[
              styles.movePickerBox,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.movePickerLabel, { color: theme.textMuted }]}>
              Move to folder:
            </Text>
            <View style={styles.movePickerChips}>
              <Pressable
                onPress={() => handleMoveBookmark(bm.id, null)}
                style={[
                  styles.paletteModeChip,
                  {
                    backgroundColor: !bm.folderId ? theme.accentBg : theme.pillBg,
                    borderColor: !bm.folderId ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.paletteModeChipText,
                    { color: !bm.folderId ? theme.accent : theme.textSoft },
                  ]}
                >
                  Root
                </Text>
              </Pressable>
              {folders.map((f) => {
                const active = bm.folderId === f.id;
                return (
                  <Pressable
                    key={f.id}
                    onPress={() => handleMoveBookmark(bm.id, f.id)}
                    style={[
                      styles.paletteModeChip,
                      {
                        backgroundColor: active ? theme.accentBg : theme.pillBg,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.paletteModeChipText,
                        { color: active ? theme.accent : theme.textSoft },
                      ]}
                      numberOfLines={1}
                    >
                      {f.title}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Bookmarks"
      heightFraction={0.82}
      avoidKeyboard
      headerRight={
        <Pressable
          onPress={onClose}
          hitSlop={8}
          style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
        >
          <IconX size={15} color={theme.textSoft} />
        </Pressable>
      }
    >
      {!isViewer ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.tabScroll, { borderBottomColor: theme.border }]}
          contentContainerStyle={styles.tabRow}
        >
          <Pressable
            onPress={() => setAddPanel(addPanel === "folder" ? "none" : "folder")}
            style={[
              styles.tabPill,
              {
                backgroundColor: addPanel === "folder" ? theme.accentBg : theme.pillBg,
                borderColor: addPanel === "folder" ? theme.accentBorder : "transparent",
              },
            ]}
          >
            <IconFolder size={13} color={addPanel === "folder" ? theme.accent : theme.textSoft} />
            <Text
              style={[
                styles.tabPillText,
                { color: addPanel === "folder" ? theme.accent : theme.textSoft },
              ]}
            >
              + Folder
            </Text>
          </Pressable>

          {activeNode ? (
            <Pressable
              disabled={activePageAlreadyBookmarked}
              onPress={handleBookmarkActivePage}
              style={[
                styles.tabPill,
                {
                  backgroundColor: activePageAlreadyBookmarked ? theme.okBg : theme.pillBg,
                  borderColor: activePageAlreadyBookmarked ? theme.ok : "transparent",
                },
              ]}
            >
              <IconStar
                size={13}
                color={activePageAlreadyBookmarked ? theme.ok : theme.warn}
                filled={activePageAlreadyBookmarked}
              />
              <Text
                style={[
                  styles.tabPillText,
                  { color: activePageAlreadyBookmarked ? theme.ok : theme.textSoft },
                ]}
              >
                {activePageAlreadyBookmarked ? "Page Bookmarked" : "+ This Page"}
              </Text>
            </Pressable>
          ) : null}

          {activeNode && (activeSections.headings.length > 0 || activeSections.blocks.length > 0) ? (
            <Pressable
              onPress={() => setAddPanel(addPanel === "section" ? "none" : "section")}
              style={[
                styles.tabPill,
                {
                  backgroundColor: addPanel === "section" ? theme.accentBg : theme.pillBg,
                  borderColor: addPanel === "section" ? theme.accentBorder : "transparent",
                },
              ]}
            >
              <Text
                style={[
                  styles.tabPillText,
                  { color: addPanel === "section" ? theme.accent : theme.textSoft },
                ]}
              >
                + Heading / Block
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setAddPanel(addPanel === "search" ? "none" : "search")}
            style={[
              styles.tabPill,
              {
                backgroundColor: addPanel === "search" ? theme.accentBg : theme.pillBg,
                borderColor: addPanel === "search" ? theme.accentBorder : "transparent",
              },
            ]}
          >
            <IconSearch size={13} color={addPanel === "search" ? theme.accent : theme.textSoft} />
            <Text
              style={[
                styles.tabPillText,
                { color: addPanel === "search" ? theme.accent : theme.textSoft },
              ]}
            >
              + Search
            </Text>
          </Pressable>
        </ScrollView>
      ) : null}

      {/* Inline Add Folder Form */}
      {addPanel === "folder" ? (
        <View style={[styles.bookmarkFormCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
          <TextInput
            value={folderDraft}
            onChangeText={setFolderDraft}
            onSubmitEditing={handleAddFolder}
            placeholder="New folder name..."
            placeholderTextColor={theme.textDim}
            autoFocus
            style={[styles.bookmarkFormInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
          />
          <Pressable
            onPress={handleAddFolder}
            style={[styles.createStubBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
          >
            <Text style={[styles.createStubText, { color: theme.accent }]}>Create</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Inline Add Search Bookmark Form */}
      {addPanel === "search" ? (
        <View style={[styles.bookmarkFormCardCol, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
          <TextInput
            value={searchQueryDraft}
            onChangeText={setSearchQueryDraft}
            placeholder="Search query (e.g. #work status:open)..."
            placeholderTextColor={theme.textDim}
            autoFocus
            autoCapitalize="none"
            style={[styles.bookmarkFormInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput
              value={searchTitleDraft}
              onChangeText={setSearchTitleDraft}
              onSubmitEditing={handleBookmarkSearch}
              placeholder="Optional label..."
              placeholderTextColor={theme.textDim}
              style={[styles.bookmarkFormInput, { flex: 1, color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
            />
            <Pressable
              onPress={handleBookmarkSearch}
              style={[styles.createStubBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
            >
              <Text style={[styles.createStubText, { color: theme.accent }]}>Save</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Inline Add Heading / Block Picker */}
      {addPanel === "section" && activeNode ? (
        <View style={[styles.bookmarkFormCardCol, { backgroundColor: theme.bgElevated, borderColor: theme.border, maxHeight: 200 }]}>
          <Text style={[styles.movePickerLabel, { color: theme.textMuted }]}>
            Pick a heading or block in {activeNode.title || "current note"}:
          </Text>
          <ScrollView keyboardShouldPersistTaps="handled">
            {activeSections.headings.map((h) => (
              <Pressable
                key={`bmh_${h.lineIndex}`}
                onPress={() => handleBookmarkSection("heading", h.text, `#${h.text}`)}
                style={[styles.sourceRow, { backgroundColor: theme.bgCard, marginBottom: 4 }]}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                  H{h.level}
                </Text>
                <Text style={[styles.sourceTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {h.text}
                </Text>
                <IconPlus size={13} color={theme.accent} />
              </Pressable>
            ))}
            {activeSections.blocks.map((b) => (
              <Pressable
                key={`bmb_${b.lineIndex}_${b.id}`}
                onPress={() => handleBookmarkSection("block", b.text, `#^${b.id}`)}
                style={[styles.sourceRow, { backgroundColor: theme.bgCard, marginBottom: 4 }]}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.warn }}>
                  ^{b.id}
                </Text>
                <Text style={[styles.sourceTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {b.text}
                </Text>
                <IconPlus size={13} color={theme.accent} />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <ScrollView contentContainerStyle={styles.listPad} keyboardShouldPersistTaps="handled">
        {folders.length === 0 && rootBookmarks.length === 0 ? (
          <View style={styles.emptyBox}>
            <IconStar size={24} color={theme.textDim} />
            <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
              No bookmarks yet
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Organize favorite pages, headings, ^blocks, and saved searches into folders.
            </Text>
          </View>
        ) : (
          <>
            {folders.map((folder) => {
              const children = bookmarksByFolder.get(folder.id) ?? [];
              const isRenaming = renamingFolderId === folder.id;
              return (
                <View
                  key={folder.id}
                  style={[
                    styles.bookmarkFolderCard,
                    { backgroundColor: theme.bgCard, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.bookmarkFolderHeader}>
                    <Pressable
                      onPress={() => handleToggleFolderCollapse(folder.id)}
                      style={styles.bookmarkFolderTitleBtn}
                    >
                      {folder.collapsed ? (
                        <IconChevronRight size={14} color={theme.textMuted} />
                      ) : (
                        <IconChevronDown size={14} color={theme.textMuted} />
                      )}
                      <IconFolder size={15} color={theme.accent} />
                      {isRenaming ? (
                        <TextInput
                          value={renameDraft}
                          onChangeText={setRenameDraft}
                          onSubmitEditing={() => handleRenameFolder(folder.id)}
                          autoFocus
                          style={[
                            styles.bookmarkRenameInput,
                            { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border },
                          ]}
                        />
                      ) : (
                        <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                          {folder.title}
                        </Text>
                      )}
                      <Text style={[styles.sectionCount, { color: theme.textDim }]}>
                        {children.length}
                      </Text>
                    </Pressable>

                    {!isViewer ? (
                      <View style={{ flexDirection: "row", gap: 5 }}>
                        {isRenaming ? (
                          <Pressable
                            onPress={() => handleRenameFolder(folder.id)}
                            style={[styles.iconBtnSmall, { backgroundColor: theme.okBg }]}
                          >
                            <IconCheck size={13} color={theme.ok} />
                          </Pressable>
                        ) : (
                          <Pressable
                            onPress={() => {
                              setRenamingFolderId(folder.id);
                              setRenameDraft(folder.title);
                            }}
                            style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
                          >
                            <IconEdit size={13} color={theme.textSoft} />
                          </Pressable>
                        )}
                        <Pressable
                          onPress={() => handleDeleteFolder(folder.id)}
                          style={[styles.iconBtnSmall, { backgroundColor: theme.errBg }]}
                        >
                          <IconTrash size={13} color={theme.err} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>

                  {!folder.collapsed ? (
                    children.length > 0 ? (
                      <View style={{ marginTop: 4 }}>
                        {children.map((child) => renderBookmarkRow(child, true))}
                      </View>
                    ) : (
                      <Text style={[styles.emptyFolderHint, { color: theme.textDim }]}>
                        Empty folder — tap the folder icon on any bookmark to move it here.
                      </Text>
                    )
                  ) : null}
                </View>
              );
            })}

            {rootBookmarks.length > 0 ? (
              <View style={{ marginTop: folders.length > 0 ? 6 : 0 }}>
                {folders.length > 0 ? (
                  <View style={styles.sectionHeaderRow}>
                    <Text style={[styles.sectionHeaderText, { color: theme.textMuted }]}>
                      UNFILED BOOKMARKS
                    </Text>
                    <Text style={[styles.sectionCount, { color: theme.textDim }]}>
                      {rootBookmarks.length}
                    </Text>
                  </View>
                ) : null}
                {rootBookmarks.map((bm) => renderBookmarkRow(bm, false))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  paletteModeStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  paletteModeChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  paletteModeChipText: {
    fontSize: 12,
    fontWeight: "600",
  },
  paletteHintText: {
    fontSize: 11.5,
    marginLeft: "auto",
  },
  pageTitleAliasRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  aliasPill: {
    fontSize: 11,
    fontWeight: "600",
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    overflow: "hidden",
    maxWidth: 120,
  },
  createPillBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  createPillBadgeText: {
    fontSize: 11.5,
    fontWeight: "700",
  },
  bookmarkFormCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bookmarkFormCardCol: {
    gap: 8,
    marginHorizontal: 14,
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bookmarkFormInput: {
    flex: 1,
    fontSize: 13.5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bookmarkFolderCard: {
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 9,
    marginBottom: 8,
  },
  bookmarkFolderHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  bookmarkFolderTitleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingVertical: 3,
  },
  bookmarkRenameInput: {
    flex: 1,
    fontSize: 13.5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyFolderHint: {
    fontSize: 12,
    paddingLeft: 24,
    paddingVertical: 6,
  },
  movePickerBox: {
    marginBottom: 6,
    marginHorizontal: 6,
    padding: 8,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  movePickerLabel: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  movePickerChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  searchBarWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 4,
  },
  iconBtnSmall: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  headerBtnGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  listPad: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    paddingBottom: 24,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 12,
    paddingBottom: 6,
  },
  sectionHeaderText: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
  },
  sectionCount: {
    fontSize: 11,
    fontWeight: "600",
  },
  paletteRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
    marginBottom: 4,
  },
  paletteIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  rowSub: {
    fontSize: 12,
    marginTop: 1,
  },
  newTabBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 42,
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  emptySub: {
    fontSize: 12.5,
    textAlign: "center",
    lineHeight: 18,
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "500",
  },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingVertical: 11,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowTopLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowMetaLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 2,
  },
  timeText: {
    fontSize: 11.5,
  },
  actorBadge: {
    fontSize: 11,
    fontWeight: "600",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 5,
    overflow: "hidden",
  },
  metricsScroll: {
    maxHeight: 74,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  metricsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  metricCard: {
    minWidth: 74,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
  },
  metricValue: {
    fontSize: 16,
    fontWeight: "700",
  },
  metricLabel: {
    fontSize: 10.5,
    fontWeight: "600",
    marginTop: 1,
  },
  tabScroll: {
    maxHeight: 50,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  tabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  tabPillText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  tabCount: {
    fontSize: 11.5,
    fontWeight: "700",
  },
  inlineFilterWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inlineFilterInput: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 2,
  },
  healthCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    marginBottom: 10,
    gap: 9,
  },
  healthCardHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  healthTitleWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  smallBadge: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  createStubBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  createStubText: {
    fontSize: 12,
    fontWeight: "600",
  },
  sourcesList: {
    gap: 5,
  },
  sourceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 8,
  },
  sourceTitle: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  sourceSnippet: {
    fontSize: 11.5,
    marginTop: 1,
  },
  moreText: {
    fontSize: 11.5,
    paddingLeft: 4,
    paddingTop: 2,
  },
  simpleHealthRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  conflictRoot: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  conflictCard: {
    flex: 1,
    maxHeight: "88%",
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  conflictHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  conflictTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  diffToolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  segmentGroup: {
    flexDirection: "row",
    borderRadius: 8,
    padding: 2,
  },
  segmentBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: "600",
  },
  diffStatPills: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  diffStatText: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: "hidden",
  },
  diffScroll: {
    flex: 1,
  },
  diffBodyPad: {
    paddingVertical: 8,
  },
  diffLineRow: {
    flexDirection: "row",
    paddingHorizontal: 12,
    paddingVertical: 2.5,
  },
  diffPrefix: {
    width: 16,
    fontSize: 12.5,
    fontWeight: "700",
    fontFamily: "monospace",
  },
  diffLineText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    fontFamily: "monospace",
  },
  sideContainer: {
    padding: 12,
    gap: 12,
  },
  sidePane: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 6,
  },
  sidePaneLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  conflictFooter: {
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  resolveBtn: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  resolveBtnText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
});
