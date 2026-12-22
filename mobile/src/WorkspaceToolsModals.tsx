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
  IconTrash,
  IconX,
  IconZap,
} from "./Icons";
import {
  fetchRecentEvents,
  loadMutationQueue,
  removeMutation,
  type EventRecord,
  type SyncConflict,
} from "./syncEngine";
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
  vaultTitle?: string;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onNewPage: () => void;
  onCreatePage?: (title: string) => void;
  onFullTextSearch?: (query: string) => void;
  onDailyNote: () => void;
  onPageSettings?: () => void;
  onAddBlock?: () => void;
  onOpenGraph?: () => void;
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
  score: number;
}

interface PaletteHeaderItem {
  kind: "header";
  key: string;
  title: string;
  count: number;
}

type PaletteRow = PaletteHeaderItem | PaletteActionItem | PalettePageItem;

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

export function CommandPaletteModal({
  visible,
  onClose,
  nodes,
  blocks = [],
  automations,
  activeNodeId,
  vaultTitle,
  onOpenNode,
  onNewPage,
  onCreatePage,
  onFullTextSearch,
  onDailyNote,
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
  isViewer = false,
}: CommandPaletteModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (visible) {
      setQuery("");
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible]);

  const activeNodes = useMemo(
    () => nodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n)),
    [nodes],
  );

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of activeNodes) map.set(n.id, n);
    return map;
  }, [activeNodes]);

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
      list.push(
        {
          kind: "action",
          key: "act_new_page",
          label: "New page",
          subtitle: "Create a blank page in this workspace",
          keywords: "create add note document new page",
          icon: (c) => <IconPlus size={16} color={c} />,
          onPress: wrap(onNewPage),
        },
        {
          kind: "action",
          key: "act_daily",
          label: "Daily note",
          subtitle: "Open or create today's journal note",
          keywords: "today journal calendar daily note",
          icon: (c) => <IconCalendar size={16} color={c} />,
          onPress: wrap(onDailyNote),
        },
      );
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
    const q = query.trim().toLowerCase();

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
        const title = node.title || "Untitled";
        const parentTitle = node.parent_id
          ? nodesById.get(node.parent_id)?.title || ""
          : "";
        const score = q
          ? scoreTextMatch(q, title, `${parentTitle} ${(node.body_md || "").slice(0, 240)}`)
          : 1;
        return {
          kind: "page" as const,
          key: `page_${node.id}`,
          node,
          parentTitle,
          score,
        };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (b.node.updated_at || "").localeCompare(a.node.updated_at || "");
      })
      .slice(0, q ? 50 : 25);

    const rawQ = query.trim();
    const out: PaletteRow[] = [];
    if (matchedPages.length > 0 && q.length > 0) {
      out.push({ kind: "header", key: "hdr_pages", title: "PAGES", count: matchedPages.length });
      out.push(...matchedPages);
    }
    if (rawQ.length > 0) {
      const quickItems: PaletteActionItem[] = [];
      const hasExactPage = activeNodes.some((n) => (n.title || "").trim().toLowerCase() === q);
      if (
        !isViewer &&
        onCreatePage &&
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
            onCreatePage(rawQ);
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
    return out;
  }, [query, actions, activeNodes, nodesById, isViewer, onCreatePage, onFullTextSearch, onClose]);

  const handleSubmit = useCallback(() => {
    const first = rows.find((r) => r.kind !== "header");
    if (!first) return;
    if (first.kind === "action") {
      first.onPress();
    } else if (first.kind === "page") {
      onClose();
      onOpenNode(first.node, false);
    }
  }, [rows, onClose, onOpenNode]);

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
          placeholder="Jump to page or run action..."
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

      <FlatList
        data={rows}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listPad}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <IconSearch size={24} color={theme.textDim} />
            <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
              No matching pages or actions
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Try a different keyword or clear the search filter.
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

          const isCurrent = activeNodeId === item.node.id;
          const isCol = isCollectionPage(item.node);
          return (
            <Pressable
              onPress={() => {
                onClose();
                onOpenNode(item.node, false);
              }}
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
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {item.node.title || "Untitled"}
                </Text>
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
                  onClose();
                  onOpenNode(item.node, true);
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

function parseAliases(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      // fall back to csv
    }
  }
  return trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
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
      for (const alias of parseAliases(n.props?.aliases)) {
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
              <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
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

          {/* Mode toggle + stats */}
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

const styles = StyleSheet.create({
  flex1: { flex: 1 },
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
