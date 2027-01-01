import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Polyline, Svg } from "react-native-svg";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { CollectionView } from "./CollectionView";
import { stripAllEmbedMarkers } from "./docBlocks";
import {
  appendMarkdownTask,
  evaluateMetricWidget,
  evaluateQueryWidget,
  evaluateTasksWidget,
  expandQuickAddTaskShortcuts,
  toggleMarkdownTaskLine,
  type RolledUpTask,
} from "./filterEval";
import {
  IconCalendar,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDatabase,
  IconDownload,
  IconExternalLink,
  IconFileText,
  IconLayout,
  IconLink,
  IconMoreHorizontal,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSettings,
  IconTrash,
  IconX,
} from "./Icons";
import { MarkdownView } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  automationInputDefaults,
  canUserEditRow,
  encodeFlatDcf,
  isBackingList,
  isCollectionBlock,
  isCollectionPage,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  pageTileDisplay,
  pageTileTargetId,
  parseAutomationBlock,
  parseCollectionFields,
  parseCsvStrings,
  parseFlatDcf,
  pillColorsForValue,
  resolvePagePolicy,
  todayIso,
  withTileDisplay,
  type Automation,
  type Model,
  type ModelForm,
  type PageBlock,
  type PropValue,
  type SavedServer,
  type TrackrNode,
} from "./types";

// ============================================================================
// 1. Button Block Widget (matching desktop .doc-inline-btn)
// ============================================================================

export interface ButtonBlockWidgetProps {
  block: PageBlock;
  running?: boolean;
  compactRow?: boolean;
  onPress: (block: PageBlock) => void;
  onEditBlock?: (block: PageBlock) => void;
}

export function ButtonBlockWidget({
  block,
  running = false,
  compactRow = false,
  onPress,
  onEditBlock,
}: ButtonBlockWidgetProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const [flashed, setFlashed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const action = (cfg.action || "create").trim();
  const hasReport = Number(cfg.report_id || 0) > 0;
  const label = (cfg.label || "Action").trim() || "Action";

  const handlePress = () => {
    if (running) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setFlashed(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setFlashed(false), 850);
    onPress(block);
  };

  const renderIcon = () => {
    if (running) {
      return <ActivityIndicator size={13} color={theme.accent} />;
    }
    if (flashed) {
      return <IconCheck size={14} color={theme.ok} strokeWidth={2.4} />;
    }
    if (action === "automation") {
      return <IconPlay size={13} color={theme.accent} filled />;
    }
    if (hasReport) {
      return <IconDownload size={14} color={theme.accent} />;
    }
    if (action === "daily") {
      return <IconCalendar size={14} color={theme.accent} />;
    }
    if (action === "open") {
      return <IconExternalLink size={14} color={theme.accent} />;
    }
    return <IconPlus size={14} color={theme.accent} strokeWidth={2.2} />;
  };

  return (
    <Pressable
      disabled={running}
      style={({ pressed }) => [
        styles.inlineBtn,
        compactRow && styles.inlineBtnCompact,
        {
          backgroundColor: flashed ? theme.okBg : theme.bgElevated,
          borderColor: flashed ? theme.ok : theme.borderStrong,
          opacity: pressed ? 0.78 : 1,
        },
      ]}
      onPress={handlePress}
      onLongPress={
        onEditBlock
          ? () => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onEditBlock(block);
            }
          : undefined
      }
    >
      {renderIcon()}
      <Text
        style={[
          styles.inlineBtnTxt,
          { color: flashed ? theme.ok : theme.text },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

// ============================================================================
// 2. Metric KPI Card (matching web/src/dashboard/MetricBlock.tsx)
// ============================================================================

function metricAccentColor(accentKey: string, defaultAccent: string, mode: "dark" | "light"): string {
  const k = (accentKey || "accent").trim().toLowerCase();
  const isLight = mode === "light";
  if (k === "green" || k === "ok" || k === "emerald") return isLight ? "#0f7b6c" : "#4dab7a";
  if (k === "amber" || k === "yellow" || k === "orange") return isLight ? "#c4683b" : "#e09f5a";
  if (k === "rose" || k === "red" || k === "pink") return isLight ? "#d93848" : "#f07178";
  if (k === "violet" || k === "purple") return isLight ? "#6d28d9" : "#b392f0";
  return defaultAccent;
}

export interface MetricBlockCardProps {
  block: PageBlock;
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  hostNodeId?: number;
  currentUsername?: string;
  onOpenNode: (node: TrackrNode) => void;
  onEditBlock?: (block: PageBlock) => void;
}

export function MetricBlockCard({
  block,
  allNodes,
  allBlocks,
  hostNodeId,
  currentUsername,
  onOpenNode,
  onEditBlock,
}: MetricBlockCardProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const [drillOpen, setDrillOpen] = useState(false);

  const res = useMemo(
    () => evaluateMetricWidget(allNodes, cfg, { allBlocks, hostNodeId, currentUsername }),
    [allNodes, cfg, allBlocks, hostNodeId, currentUsername],
  );
  const accentColor = metricAccentColor(cfg.accent || "accent", theme.accent, theme.mode);
  const title = (cfg.title || "Summary").trim();

  const sparklinePoints = useMemo(() => {
    const pts = res.trend?.points;
    if (!pts || pts.length < 2) return "";
    const w = 96;
    const h = 24;
    const pad = 2;
    const vals = pts.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    return pts
      .map((p, idx) => {
        const x = pad + (idx / (pts.length - 1)) * (w - pad * 2);
        const y = h - pad - ((p.value - min) / span) * (h - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [res.trend]);

  const scopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (cfg.model) parts.push(cfg.model);
    else if (cfg.collection_tag) parts.push(cfg.collection_tag);
    if (cfg.filter_field) {
      parts.push(
        cfg.filter_value
          ? `${cfg.filter_field} ${cfg.filter_op || "="} ${cfg.filter_value}`
          : `${cfg.filter_field} ${cfg.filter_op || ""}`.trim(),
      );
    }
    return parts.join(" · ") || "All pages";
  }, [cfg]);

  return (
    <View
      style={[
        styles.metricCard,
        { backgroundColor: theme.bgCard, borderColor: theme.border },
      ]}
    >
      <View style={[styles.metricAccentBar, { backgroundColor: accentColor }]} />

      <Pressable
        style={styles.metricBody}
        onPress={() => {
          void Haptics.selectionAsync();
          setDrillOpen((v) => !v);
        }}
      >
        <View style={styles.metricTopRow}>
          <Text style={[styles.metricTitle, { color: theme.textSoft }]} numberOfLines={1}>
            {title}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {onEditBlock && (
              <Pressable
                hitSlop={8}
                onPress={(e) => {
                  e.stopPropagation();
                  void Haptics.selectionAsync();
                  onEditBlock(block);
                }}
              >
                <IconSettings size={13} color={theme.textDim} />
              </Pressable>
            )}
            {drillOpen ? (
              <IconChevronDown size={13} color={theme.textDim} />
            ) : (
              <IconChevronRight size={13} color={theme.textDim} />
            )}
          </View>
        </View>

        <View style={styles.metricValRow}>
          <Text style={[styles.metricValue, { color: theme.text }]} numberOfLines={1}>
            {res.formatted}
          </Text>
          {res.targetFormatted ? (
            <Text style={[styles.metricTargetTxt, { color: theme.textMuted }]} numberOfLines={1}>
              / {res.targetFormatted} ({res.percent ?? 0}%)
            </Text>
          ) : null}
          {cfg.subtitle ? (
            <Text style={[styles.metricSub, { color: theme.textMuted }]} numberOfLines={1}>
              {cfg.subtitle}
            </Text>
          ) : null}
        </View>

        {res.trend && (
          <View style={styles.metricTrendRow}>
            {sparklinePoints ? (
              <Svg width={96} height={24}>
                <Polyline
                  points={sparklinePoints}
                  fill="none"
                  stroke={accentColor}
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            ) : null}
            <Text
              style={[
                styles.metricDeltaTxt,
                {
                  color:
                    res.trend.delta > 0
                      ? theme.ok
                      : res.trend.delta < 0
                        ? theme.err
                        : theme.textMuted,
                },
              ]}
            >
              {res.trend.delta > 0 ? "▲" : res.trend.delta < 0 ? "▼" : "•"}{" "}
              {res.trend.delta > 0 ? `+${res.trend.delta}` : String(res.trend.delta)}
              {res.trend.deltaPct !== null ? ` (${res.trend.deltaPct > 0 ? "+" : ""}${res.trend.deltaPct}%)` : ""}{" "}
              · {res.trend.window}
            </Text>
          </View>
        )}

        {res.percent !== null && (
          <View style={[styles.metricBarTrack, { backgroundColor: theme.pillBg }]}>
            <View
              style={[
                styles.metricBarFill,
                {
                  width: `${Math.max(0, Math.min(100, res.percent))}%`,
                  backgroundColor: accentColor,
                },
              ]}
            />
          </View>
        )}

        <View style={styles.metricFoot}>
          <Text style={[styles.metricScope, { color: theme.textMuted }]} numberOfLines={1}>
            {scopeLabel}
          </Text>
          <Text style={[styles.metricCount, { color: theme.textDim }]}>
            {res.count} {res.count === 1 ? "page" : "pages"}
          </Text>
        </View>
      </Pressable>

      {drillOpen && (
        <View style={[styles.metricDrill, { borderTopColor: theme.rowSep }]}>
          {res.items.length === 0 ? (
            <Text style={[styles.drillEmpty, { color: theme.textMuted }]}>
              No matching pages
            </Text>
          ) : (
            res.items.slice(0, 12).map((n) => (
              <Pressable
                key={n.id}
                style={({ pressed }) => [
                  styles.drillRow,
                  pressed && { backgroundColor: theme.surfaceHover },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenNode(n);
                }}
              >
                {isCollectionPage(n) ? (
                  <IconDatabase size={13} color={theme.accent} />
                ) : (
                  <IconFileText size={13} color={theme.textMuted} />
                )}
                <Text style={[styles.drillTitle, { color: theme.text }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
                <IconChevronRight size={12} color={theme.textDim} />
              </Pressable>
            ))
          )}
        </View>
      )}
    </View>
  );
}

// ============================================================================
// 3. Query Search Widget Card (matching web/src/dashboard/QueryBlock.tsx)
// ============================================================================

export interface QueryBlockCardProps {
  block: PageBlock;
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  hostNodeId?: number;
  currentUsername?: string;
  onOpenNode: (node: TrackrNode) => void;
  onEditBlock?: (block: PageBlock) => void;
}

export function QueryBlockCard({
  block,
  allNodes,
  allBlocks,
  hostNodeId,
  currentUsername,
  onOpenNode,
  onEditBlock,
}: QueryBlockCardProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const [liveFilter, setLiveFilter] = useState("");

  const res = useMemo(
    () => evaluateQueryWidget(allNodes, cfg, liveFilter, { allBlocks, hostNodeId, currentUsername }),
    [allNodes, cfg, liveFilter, allBlocks, hostNodeId, currentUsername],
  );
  const title = (cfg.title || "Saved Search").trim();

  return (
    <View
      style={[
        styles.queryCard,
        { backgroundColor: theme.bgCard, borderColor: theme.border },
      ]}
    >
      <View style={styles.queryHead}>
        <View style={styles.queryHeadLeft}>
          <IconSearch size={14} color={theme.accent} />
          <Text style={[styles.queryTitle, { color: theme.text }]} numberOfLines={1}>
            {title}
          </Text>
          <View style={[styles.queryBadge, { backgroundColor: theme.pillBg }]}>
            <Text style={[styles.queryBadgeTxt, { color: theme.textMuted }]}>
              {res.totalMatches}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {cfg.query ? (
            <View
              style={[
                styles.queryChip,
                { backgroundColor: theme.bgElevated, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.queryChipTxt, { color: theme.textSoft }]} numberOfLines={1}>
                {cfg.query}
              </Text>
            </View>
          ) : null}
          {onEditBlock && (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onEditBlock(block);
              }}
            >
              <IconSettings size={13} color={theme.textDim} />
            </Pressable>
          )}
        </View>
      </View>

      <View
        style={[
          styles.queryFilterBox,
          { backgroundColor: theme.bgInput, borderColor: theme.border },
        ]}
      >
        <IconSearch size={13} color={theme.textMuted} />
        <TextInput
          style={[styles.queryFilterInput, { color: theme.text }]}
          value={liveFilter}
          onChangeText={setLiveFilter}
          placeholder="Filter..."
          placeholderTextColor={theme.textMuted}
          keyboardAppearance={theme.mode}
        />
        {liveFilter ? (
          <Pressable hitSlop={8} onPress={() => setLiveFilter("")}>
            <IconX size={13} color={theme.textMuted} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.queryList}>
        {res.items.length === 0 ? (
          <Text style={[styles.queryEmpty, { color: theme.textMuted }]}>
            No matching pages across this workspace.
          </Text>
        ) : (
          res.items.map((n, idx) => {
            const rawStatus = n.props?.status ?? n.props?.priority ?? n.props?.stage;
            const statusVal =
              rawStatus !== undefined && rawStatus !== "" && typeof rawStatus !== "boolean"
                ? String(rawStatus)
                : "";
            const pill = statusVal ? pillColorsForValue(statusVal, theme.mode) : null;
            const shortDate = (n.updated_at || "").slice(0, 10);

            return (
              <Pressable
                key={n.id}
                style={({ pressed }) => [
                  styles.queryRow,
                  idx > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.rowSep,
                  },
                  pressed && { backgroundColor: theme.surfaceHover },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenNode(n);
                }}
              >
                {isCollectionPage(n) ? (
                  <IconDatabase size={14} color={theme.accent} />
                ) : (
                  <IconFileText size={14} color={theme.textMuted} />
                )}
                <Text style={[styles.queryRowTitle, { color: theme.text }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
                {statusVal && pill ? (
                  <View
                    style={[
                      styles.miniPill,
                      { backgroundColor: pill.bg, borderColor: pill.border },
                    ]}
                  >
                    <Text style={[styles.miniPillTxt, { color: pill.fg }]} numberOfLines={1}>
                      {statusVal}
                    </Text>
                  </View>
                ) : null}
                {shortDate ? (
                  <Text style={[styles.queryRowDate, { color: theme.textDim }]}>
                    {shortDate}
                  </Text>
                ) : null}
              </Pressable>
            );
          })
        )}
      </View>
    </View>
  );
}

// ============================================================================
// 4. Page Tile Block (matching web/src/canvas/blockRenderers.tsx:218-424)
// ============================================================================

export interface PageTileBlockProps {
  block: PageBlock;
  allNodes: TrackrNode[];
  nodesById: Map<number, TrackrNode>;
  allBlocks: PageBlock[];
  server: SavedServer;
  workspaceId?: number | null;
  availableModels?: Model[];
  formsByModel?: Record<string, ModelForm>;
  currentUsername?: string;
  isViewer?: boolean;
  isVaultOwner?: boolean;
  readOnly?: boolean;
  runningAutomationKey?: string | null;
  resolveModelFormForBlock: (blk: PageBlock) => ModelForm | null;
  rowsForBlock: (blk: PageBlock) => TrackrNode[];
  hasLoadedCollectionRows: (blockId: number) => boolean;
  onLoadCollectionRows: (blockId: number) => void;
  onEnsureNodeBody: (nodeId: number) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onUpdateRowProps: (row: TrackrNode, patch: Record<string, PropValue | null>) => void;
  onBulkUpdateRowProps?: (rowIds: number[], propsPatch: Record<string, PropValue | null>) => void;
  onBulkMoveRows?: (rowIds: number[], targetParentId: number | null) => void;
  onBulkTrashRows?: (rowIds: number[]) => void;
  onSaveSchemaAsModel?: (name: string, dcfSchema: string) => Promise<void> | void;
  onPromoteBlock?: (block: PageBlock) => void;
  onRunRowAutomation?: (automationId: number, rowNode: TrackrNode) => void;
  onRunBulkAutomation?: (automationId: number, rowIds: number[]) => void;
  onAddCollectionItem: (block?: PageBlock | null, initialProps?: Record<string, PropValue>) => void;
  onUpdateBlock: (block: PageBlock) => Promise<void> | void;
  onEditBlock?: (block: PageBlock) => void;
  onTrashBlock: (block: PageBlock) => void;
  onTrashNode: (node: TrackrNode) => void;
}

export function PageTileBlock({
  block,
  allNodes,
  nodesById,
  allBlocks,
  server,
  workspaceId,
  availableModels,
  formsByModel,
  currentUsername,
  isViewer,
  isVaultOwner,
  readOnly = false,
  runningAutomationKey,
  resolveModelFormForBlock,
  rowsForBlock,
  hasLoadedCollectionRows,
  onLoadCollectionRows,
  onEnsureNodeBody,
  onOpenNode,
  onOpenNodeNewTab,
  onOpenWikilink,
  onUpdateRowProps,
  onBulkUpdateRowProps,
  onBulkMoveRows,
  onBulkTrashRows,
  onSaveSchemaAsModel,
  onPromoteBlock,
  onRunRowAutomation,
  onRunBulkAutomation,
  onAddCollectionItem,
  onUpdateBlock,
  onEditBlock,
  onTrashBlock,
  onTrashNode,
}: PageTileBlockProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const [menuOpen, setMenuOpen] = useState(false);

  const effectiveIsViewer = useMemo(() => {
    if (typeof isViewer === "boolean") return isViewer;
    if (!server?.activeVault) return false;
    const v = server.vaults?.find((x) => x.name === server.activeVault);
    return v?.role === "viewer";
  }, [isViewer, server]);

  const effectiveIsVaultOwner = useMemo(() => {
    if (typeof isVaultOwner === "boolean") return isVaultOwner;
    if (server.mode === "single") return true;
    const v = server.vaults?.find((x) => x.name === server.activeVault);
    return !v?.role || v.role === "owner" || v.role === "admin";
  }, [isVaultOwner, server]);

  const canEditTile = !readOnly && !effectiveIsViewer;

  const targetId = pageTileTargetId(cfg);
  const target = targetId > 0 ? nodesById.get(targetId) ?? null : null;
  const display = pageTileDisplay(cfg);

  const canTrashTarget = useMemo(() => {
    if (!target || !canEditTile) return false;
    const { policy } = resolvePagePolicy(target.id, allNodes);
    return canUserEditRow(policy, target, {
      isVaultOwner: effectiveIsVaultOwner,
      username: currentUsername || server.username || "",
    }).allowed;
  }, [target, canEditTile, allNodes, effectiveIsVaultOwner, currentUsername, server.username]);

  const targetIsCollection = Boolean(target && isCollectionPage(target));
  const linkedDbBlock = useMemo(() => {
    if (!target || !targetIsCollection || display === "link") return null;
    return (
      allBlocks.find((b) => b.container_id === target.id && isCollectionBlock(b)) ?? null
    );
  }, [target, targetIsCollection, display, allBlocks]);

  // Trigger collection rows load for embedded collection tiles
  useEffect(() => {
    if (linkedDbBlock && !hasLoadedCollectionRows(linkedDbBlock.id)) {
      onLoadCollectionRows(linkedDbBlock.id);
    }
  }, [linkedDbBlock?.id, hasLoadedCollectionRows, onLoadCollectionRows]);

  // Lazily fetch target page body for inline card/seamless page tiles
  useEffect(() => {
    if (target && !targetIsCollection && display !== "link" && target.body_omitted) {
      onEnsureNodeBody(target.id);
    }
  }, [target?.id, target?.body_omitted, targetIsCollection, display, onEnsureNodeBody]);

  const title = target?.title || cfg.title || "Page";

  const childCount = useMemo(() => {
    if (!target) return 0;
    let count = 0;
    for (const n of allNodes) {
      if (
        n.parent_id === target.id &&
        !isTrashedNode(n) &&
        !isTemplateNode(n) &&
        !isBackingList(n)
      ) {
        count += 1;
      }
    }
    return count;
  }, [allNodes, target]);

  const cleanBody = useMemo(
    () => (target?.body_md ? stripAllEmbedMarkers(target.body_md) : ""),
    [target?.body_md],
  );

  const wordCount = useMemo(() => {
    const trimmed = cleanBody.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [cleanBody]);

  const propChips = useMemo(() => {
    if (!target) return [];
    const out: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(target.props ?? {})) {
      if (isInternalPropKey(k) || v === null || v === undefined || v === "") continue;
      out.push([k, String(v)]);
      if (out.length >= 6) break;
    }
    return out;
  }, [target]);

  const metaText =
    childCount > 0
      ? `${childCount} ${childCount === 1 ? "page" : "pages"}`
      : wordCount > 0
        ? `${wordCount} ${wordCount === 1 ? "word" : "words"}`
        : "";

  const menuDeferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (menuDeferTimerRef.current) clearTimeout(menuDeferTimerRef.current);
    },
    [],
  );

  const closeMenuThen = (fn: () => void) => {
    setMenuOpen(false);
    if (menuDeferTimerRef.current) clearTimeout(menuDeferTimerRef.current);
    menuDeferTimerRef.current = setTimeout(() => {
      menuDeferTimerRef.current = null;
      fn();
    }, 260);
  };

  const toggleDisplayMode = (next: "" | "card") => {
    if (!canEditTile) return;
    void Haptics.selectionAsync();
    const nextCfg = withTileDisplay(block, next);
    void onUpdateBlock({ ...block, config_dcf: encodeFlatDcf(nextCfg) });
  };

  const renderTileMenuSheet = () => (
    <BottomSheet
      visible={menuOpen}
      onClose={() => setMenuOpen(false)}
      title={title}
    >
      <View style={styles.sheetList}>
        {target && (
          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setMenuOpen(false);
              onOpenNode(target);
            }}
          >
            <IconChevronRight size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Open page</Text>
          </Pressable>
        )}

        {target && (
          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setMenuOpen(false);
              onOpenNodeNewTab(target);
            }}
          >
            <IconExternalLink size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Open in new tab</Text>
          </Pressable>
        )}

        {target && canEditTile && (
          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setMenuOpen(false);
              toggleDisplayMode(display === "link" ? "card" : "");
            }}
          >
            {display === "link" ? (
              <IconLayout size={16} color={theme.textSoft} />
            ) : (
              <IconLink size={16} color={theme.textSoft} />
            )}
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
              {display === "link" ? "Show as card" : "Show as link"}
            </Text>
          </Pressable>
        )}

        {onEditBlock && canEditTile && (
          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              closeMenuThen(() => onEditBlock(block));
            }}
          >
            <IconSettings size={16} color={theme.accent} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Block settings</Text>
          </Pressable>
        )}

        {canEditTile && (
          <>
            <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />

            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                closeMenuThen(() => {
                  Alert.alert("Remove tile", `Remove "${title}" tile from this page?`, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Remove",
                      style: "destructive",
                      onPress: () => onTrashBlock(block),
                    },
                  ]);
                });
              }}
            >
              <IconTrash size={16} color={theme.err} />
              <Text style={[styles.sheetRowTxt, { color: theme.err }]}>Remove from page</Text>
            </Pressable>

            {target && canTrashTarget && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  closeMenuThen(() => {
                    Alert.alert("Move to Trash", `Move "${target.title || "Untitled"}" to Trash?`, [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Move to Trash",
                        style: "destructive",
                        onPress: () => onTrashNode(target),
                      },
                    ]);
                  });
                }}
              >
                <IconTrash size={16} color={theme.err} />
                <Text style={[styles.sheetRowTxt, { color: theme.err }]}>Move page to Trash</Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    </BottomSheet>
  );

  // Case A: Embedded Collection Page Tile (card or seamless) -> Live inline CollectionView!
  if (linkedDbBlock && target) {
    return (
      <>
        <CollectionView
          title={target.title || cfg.title || "Collection"}
          block={linkedDbBlock}
          rows={rowsForBlock(linkedDbBlock)}
          allNodes={allNodes}
          allBlocks={allBlocks}
          availableModels={availableModels}
          modelForm={resolveModelFormForBlock(linkedDbBlock)}
          formsByModel={formsByModel}
          server={server}
          workspaceId={workspaceId}
          currentUsername={currentUsername}
          isVaultOwner={effectiveIsVaultOwner}
          isViewer={effectiveIsViewer}
          compact={display !== "seamless"}
          runningAutomationKey={runningAutomationKey}
          onHeaderPress={() => onOpenNode(target)}
          onExpandCollection={() => onOpenNode(target)}
          headerRight={
            <Pressable
              hitSlop={8}
              style={styles.tileDotsBtn}
              onPress={() => {
                void Haptics.selectionAsync();
                setMenuOpen(true);
              }}
            >
              <IconMoreHorizontal size={16} color={theme.textMuted} />
            </Pressable>
          }
          onOpenRow={onOpenNode}
          onOpenRowNewTab={onOpenNodeNewTab}
          onUpdateRowProps={onUpdateRowProps}
          onBulkUpdateRowProps={onBulkUpdateRowProps}
          onBulkMoveRows={onBulkMoveRows}
          onBulkTrashRows={onBulkTrashRows}
          onSaveSchemaAsModel={onSaveSchemaAsModel}
          onPromoteBlock={onPromoteBlock}
          onRunRowAutomation={onRunRowAutomation}
          onRunBulkAutomation={onRunBulkAutomation}
          onUpdateBlock={onUpdateBlock}
          onEditBlock={canEditTile ? onEditBlock : undefined}
          onTrashRow={onTrashNode}
          onEnsureNodeBody={onEnsureNodeBody}
          rowsForBlock={rowsForBlock}
          hasLoadedCollectionRows={hasLoadedCollectionRows}
          onLoadCollectionRows={onLoadCollectionRows}
          resolveModelFormForBlock={resolveModelFormForBlock}
          onAddItem={onAddCollectionItem}
        />
        {renderTileMenuSheet()}
      </>
    );
  }

  // Case B: Inline Page Card / Seamless Page Tile
  if (display !== "link" && target) {
    const isSeamless = display === "seamless";
    return (
      <>
        <View
          style={[
            styles.inlinePageCard,
            !isSeamless && {
              backgroundColor: theme.bgCard,
              borderColor: theme.border,
              borderWidth: 1,
              borderRadius: 11,
              padding: 12,
            },
          ]}
        >
          <View style={styles.inlinePageHead}>
            <Pressable
              style={styles.inlinePageTitleTap}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenNode(target);
              }}
            >
              {targetIsCollection ? (
                <IconDatabase size={14} color={theme.accent} />
              ) : (
                <IconFileText size={14} color={theme.textMuted} />
              )}
              <Text style={[styles.inlinePageTitle, { color: theme.text }]} numberOfLines={1}>
                {title}
              </Text>
              {metaText ? (
                <Text style={[styles.inlinePageMeta, { color: theme.textDim }]}>
                  {metaText}
                </Text>
              ) : null}
            </Pressable>

            <View style={styles.inlinePageHeadActions}>
              {canEditTile && (
                <Pressable
                  hitSlop={6}
                  style={[styles.tileGhostPill, { borderColor: theme.border }]}
                  onPress={() => toggleDisplayMode("")}
                >
                  <Text style={[styles.tileGhostPillTxt, { color: theme.textMuted }]}>As link</Text>
                </Pressable>
              )}
              <Pressable
                hitSlop={6}
                style={styles.tileDotsBtn}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenNode(target);
                }}
              >
                <IconExternalLink size={14} color={theme.textMuted} />
              </Pressable>
              <Pressable
                hitSlop={6}
                style={styles.tileDotsBtn}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setMenuOpen(true);
                }}
              >
                <IconMoreHorizontal size={16} color={theme.textMuted} />
              </Pressable>
            </View>
          </View>

          {propChips.length > 0 && (
            <View style={styles.tilePropChips}>
              {propChips.map(([k, v]) => {
                const c = pillColorsForValue(v, theme.mode);
                return (
                  <View
                    key={k}
                    style={[
                      styles.tilePropChip,
                      { backgroundColor: c.bg, borderColor: c.border },
                    ]}
                  >
                    <Text style={[styles.tilePropKey, { color: theme.textMuted }]}>{k}: </Text>
                    <Text style={[styles.tilePropVal, { color: c.fg }]} numberOfLines={1}>
                      {v}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          <View style={styles.inlinePageBody}>
            {target.body_omitted ? (
              <View style={styles.tileLoadingRow}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.tileLoadingTxt, { color: theme.textMuted }]}>
                  Loading page...
                </Text>
              </View>
            ) : cleanBody ? (
              <MarkdownView
                text={cleanBody}
                server={server}
                onOpenWikilink={onOpenWikilink}
              />
            ) : (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenNode(target);
                }}
              >
                <Text style={[styles.tileEmptyTxt, { color: theme.textDim }]}>
                  Empty page — tap to open
                </Text>
              </Pressable>
            )}
          </View>
        </View>
        {renderTileMenuSheet()}
      </>
    );
  }

  // Case C: Inline page link row (clean row, no heavy outer box)
  return (
    <>
      <View style={[styles.linkTileRow, { borderBottomColor: theme.rowSep }]}>
        <Pressable
          style={({ pressed }) => [
            styles.linkTileTap,
            pressed && { backgroundColor: theme.surfaceHover },
          ]}
          onPress={() => {
            if (!target) return;
            void Haptics.selectionAsync();
            onOpenNode(target);
          }}
        >
          {targetIsCollection ? (
            <IconDatabase size={15} color={theme.accent} />
          ) : (
            <IconFileText size={15} color={theme.textMuted} />
          )}
          <Text style={[styles.linkTileTitle, { color: theme.text }]} numberOfLines={1}>
            {title}
          </Text>
          {metaText ? (
            <Text style={[styles.linkTileMeta, { color: theme.textDim }]}>{metaText}</Text>
          ) : null}
        </Pressable>

        {(target || canEditTile) && (
          <Pressable
            hitSlop={8}
            style={styles.tileDotsBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              setMenuOpen(true);
            }}
          >
            <IconMoreHorizontal size={16} color={theme.textMuted} />
          </Pressable>
        )}
      </View>
      {renderTileMenuSheet()}
    </>
  );
}

// ============================================================================
// 5. Automation Inputs Bottom Sheet
// ============================================================================

export interface AutomationInputsSheetProps {
  automation: Automation | null;
  itemCount?: number;
  running: boolean;
  onClose: () => void;
  onSubmit: (inputs: Record<string, string>, token?: string) => void;
}

export function AutomationInputsSheet({
  automation,
  itemCount,
  running,
  onClose,
  onSubmit,
}: AutomationInputsSheetProps) {
  const { theme } = useTheme();
  const [values, setValues] = useState<Record<string, string>>({});
  const [token, setToken] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!automation) return;
    setValues(automationInputDefaults(automation));
    setToken("");
    setErr("");
  }, [automation?.id]);

  const needsToken = Boolean(
    automation &&
      (automation.trigger.kind === "form" || automation.trigger.kind === "webhook") &&
      automation.trigger.secret,
  );

  const handleRun = () => {
    if (!automation) return;
    for (const inp of automation.inputs) {
      if (inp.required && !(values[inp.id] ?? "").trim()) {
        setErr(`Please enter "${inp.label || inp.id}".`);
        return;
      }
    }
    if (needsToken && !token.trim()) {
      setErr("Enter the trigger token.");
      return;
    }
    setErr("");
    onSubmit(values, needsToken ? token.trim() : undefined);
  };

  return (
    <BottomSheet
      visible={automation !== null}
      onClose={onClose}
      title={automation?.name || "Run automation"}
      maxHeightFraction={0.84}
      headerRight={
        <Pressable
          disabled={running}
          style={[styles.runSubmitBtn, { backgroundColor: theme.accent }]}
          onPress={handleRun}
        >
          {running ? (
            <ActivityIndicator size="small" color={theme.accentText} />
          ) : (
            <>
              <IconPlay size={12} color={theme.accentText} filled />
              <Text style={[styles.runSubmitTxt, { color: theme.accentText }]}>Run</Text>
            </>
          )}
        </Pressable>
      }
    >
      {automation && (
        <ScrollView
          contentContainerStyle={styles.autoSheetScroll}
          keyboardShouldPersistTaps="handled"
        >
          {(itemCount ?? 0) > 1 ? (
            <View
              style={{
                alignSelf: "flex-start",
                paddingHorizontal: 9,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: theme.accentBg,
                borderWidth: 1,
                borderColor: theme.accentBorder,
                marginBottom: 4,
              }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                Applies to {itemCount} selected items
              </Text>
            </View>
          ) : null}
          {automation.description ? (
            <Text style={[styles.autoDesc, { color: theme.textMuted }]}>
              {automation.description}
            </Text>
          ) : null}

          {automation.inputs.map((inp) => {
            const val = values[inp.id] ?? "";
            const labelText = inp.label || inp.id;
            return (
              <View key={inp.id} style={styles.autoFieldWrap}>
                <Text style={[styles.autoFieldLabel, { color: theme.textSoft }]}>
                  {labelText}
                  {inp.required ? " *" : ""}
                </Text>

                {inp.type === "select" && inp.choices && inp.choices.length > 0 ? (
                  <View style={styles.autoChoicesWrap}>
                    {inp.choices.map((ch) => {
                      const active = val === ch;
                      return (
                        <Pressable
                          key={ch}
                          style={[
                            styles.autoChoiceChip,
                            {
                              borderColor: active ? theme.accentBorder : theme.border,
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setValues((prev) => ({ ...prev, [inp.id]: ch }));
                          }}
                        >
                          <Text
                            style={[
                              styles.autoChoiceTxt,
                              { color: active ? theme.accent : theme.textSoft },
                            ]}
                          >
                            {ch}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  <TextInput
                    style={[
                      styles.autoInput,
                      inp.type === "textarea" && styles.autoTextarea,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                    value={val}
                    onChangeText={(t) => setValues((prev) => ({ ...prev, [inp.id]: t }))}
                    placeholder={inp.type === "date" ? "YYYY-MM-DD" : `Enter ${labelText}...`}
                    placeholderTextColor={theme.textMuted}
                    keyboardType={inp.type === "number" ? "numeric" : "default"}
                    multiline={inp.type === "textarea"}
                    textAlignVertical={inp.type === "textarea" ? "top" : "center"}
                    keyboardAppearance={theme.mode}
                  />
                )}
              </View>
            );
          })}

          {needsToken && (
            <View style={styles.autoFieldWrap}>
              <Text style={[styles.autoFieldLabel, { color: theme.textSoft }]}>Token *</Text>
              <TextInput
                style={[
                  styles.autoInput,
                  {
                    backgroundColor: theme.bgInput,
                    borderColor: theme.border,
                    color: theme.text,
                  },
                ]}
                value={token}
                onChangeText={setToken}
                placeholder="Trigger secret token"
                placeholderTextColor={theme.textMuted}
                secureTextEntry
                autoCapitalize="none"
                keyboardAppearance={theme.mode}
              />
            </View>
          )}

          {err ? (
            <Text style={[styles.autoErr, { color: theme.err }]}>{err}</Text>
          ) : null}
        </ScrollView>
      )}
    </BottomSheet>
  );
}

// ============================================================================
// 5. Task Rollup Widget Card (matching web/src/dashboard/TasksBlock.tsx)
// ============================================================================

export interface TasksBlockCardProps {
  block: PageBlock;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  hostNode: TrackrNode;
  currentUsername?: string;
  readOnly?: boolean;
  onOpenNode: (node: TrackrNode) => void;
  onSaveBody: (nodeId: number, bodyMd: string) => Promise<void>;
  onEditBlock?: (block: PageBlock) => void;
}

export function TasksBlockCard({
  block,
  allNodes,
  allBlocks,
  hostNode,
  currentUsername,
  readOnly = false,
  onOpenNode,
  onSaveBody,
  onEditBlock,
}: TasksBlockCardProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const [liveFilter, setLiveFilter] = useState("");
  const [showCompleted, setShowCompleted] = useState(cfg.show_completed === "true");
  const [newTask, setNewTask] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setShowCompleted(cfg.show_completed === "true");
  }, [cfg.show_completed]);

  const res = useMemo(
    () =>
      evaluateTasksWidget(allNodes, cfg, {
        allBlocks,
        hostNodeId: hostNode.id,
        currentUsername,
        extraQuery: liveFilter,
        showCompletedOverride: showCompleted,
      }),
    [allNodes, cfg, allBlocks, hostNode.id, currentUsername, liveFilter, showCompleted],
  );

  const title = (cfg.title || "Tasks").trim();
  const allowQuickAdd = !readOnly && cfg.quick_add !== "false";

  const handleToggle = async (t: RolledUpTask) => {
    if (readOnly) return;
    const next = toggleMarkdownTaskLine(t.node.body_md || "", t.lineIdx);
    if (next === null) return;
    void Haptics.selectionAsync();
    try {
      await onSaveBody(t.node.id, next);
    } catch {
      // Handled by parent
    }
  };

  const handleQuickAdd = async () => {
    const clean = newTask.trim();
    if (!clean || busy || readOnly) return;
    const targetId = Number(cfg.quick_add_node_id || 0) || hostNode.id;
    const target = allNodes.find((n) => n.id === targetId) ?? hostNode;
    const expanded = expandQuickAddTaskShortcuts(clean);
    const nextBody = appendMarkdownTask(target.body_md || "", expanded);
    setBusy(true);
    try {
      await onSaveBody(target.id, nextBody);
      setNewTask("");
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.queryCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
      <View style={styles.queryHead}>
        <View style={styles.queryHeadLeft}>
          <IconCheck size={14} color={theme.accent} strokeWidth={2.4} />
          <Text style={[styles.queryTitle, { color: theme.text }]} numberOfLines={1}>
            {title}
          </Text>
          <View style={[styles.queryBadge, { backgroundColor: theme.pillBg }]}>
            <Text style={[styles.queryBadgeTxt, { color: theme.textMuted }]}>
              {res.openCount} open
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            style={[
              styles.tileGhostPill,
              {
                borderColor: showCompleted ? theme.accent : theme.border,
                backgroundColor: showCompleted ? theme.bgElevated : "transparent",
              },
            ]}
            onPress={() => setShowCompleted((v) => !v)}
          >
            <Text style={[styles.tileGhostPillTxt, { color: showCompleted ? theme.accent : theme.textMuted }]}>
              Done ({res.completedCount})
            </Text>
          </Pressable>
          {onEditBlock && (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onEditBlock(block);
              }}
            >
              <IconSettings size={13} color={theme.textDim} />
            </Pressable>
          )}
        </View>
      </View>

      {allowQuickAdd && (
        <View style={[styles.tasksQuickAddRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
          <TextInput
            style={[styles.queryFilterInput, { color: theme.text }]}
            value={newTask}
            onChangeText={setNewTask}
            placeholder="Add task (@today !high #tag)..."
            placeholderTextColor={theme.textMuted}
            returnKeyType="done"
            onSubmitEditing={() => void handleQuickAdd()}
            keyboardAppearance={theme.mode}
          />
          <Pressable
            disabled={busy || !newTask.trim()}
            style={({ pressed }) => [
              styles.tasksQuickAddBtn,
              {
                backgroundColor: newTask.trim() ? theme.accent : theme.pillBg,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
            onPress={() => void handleQuickAdd()}
          >
            <IconPlus
              size={13}
              color={newTask.trim() ? theme.accentText : theme.textMuted}
              strokeWidth={2.4}
            />
          </Pressable>
        </View>
      )}

      {res.tasks.length > 6 || liveFilter ? (
        <View style={[styles.queryFilterBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
          <IconSearch size={13} color={theme.textMuted} />
          <TextInput
            style={[styles.queryFilterInput, { color: theme.text }]}
            value={liveFilter}
            onChangeText={setLiveFilter}
            placeholder="Filter tasks (@today !high #tag)..."
            placeholderTextColor={theme.textMuted}
            keyboardAppearance={theme.mode}
          />
          {liveFilter ? (
            <Pressable hitSlop={8} onPress={() => setLiveFilter("")}>
              <IconX size={13} color={theme.textMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.queryList}>
        {res.tasks.length === 0 ? (
          <Text style={[styles.queryEmpty, { color: theme.textMuted }]}>
            {res.openCount === 0 && res.completedCount > 0
              ? "All tasks complete!"
              : "No tasks in scope yet."}
          </Text>
        ) : (
          res.tasks.slice(0, 40).map((t, idx) => (
            <View
              key={`${t.node.id}:${t.lineIdx}`}
              style={[
                styles.taskRow,
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.rowSep },
              ]}
            >
              <Pressable
                hitSlop={8}
                style={[
                  styles.taskCheckbox,
                  {
                    borderColor: t.checked ? theme.accent : theme.borderStrong,
                    backgroundColor: t.checked ? theme.accent : "transparent",
                  },
                ]}
                onPress={() => void handleToggle(t)}
              >
                {t.checked ? <IconCheck size={11} color={theme.accentText} strokeWidth={2.8} /> : null}
              </Pressable>
              <Pressable style={styles.taskRowBody} onPress={() => onOpenNode(t.node)}>
                <Text
                  style={[
                    styles.taskRowText,
                    { color: t.checked ? theme.textMuted : theme.text },
                    t.checked && styles.taskRowTextDone,
                  ]}
                  numberOfLines={2}
                >
                  {t.displayText}
                </Text>
                <View style={styles.taskMetaRow}>
                  <Text style={[styles.taskSourceTxt, { color: theme.textDim }]} numberOfLines={1}>
                    {t.node.title || "Untitled"}
                  </Text>
                  {t.dueDate ? (
                    <Text style={[styles.taskMetaPill, { color: theme.accent, borderColor: theme.border }]}>
                      @{t.dueDate}
                    </Text>
                  ) : null}
                  {t.priority ? (
                    <Text style={[styles.taskMetaPill, { color: theme.err, borderColor: theme.border }]}>
                      !{t.priority}
                    </Text>
                  ) : null}
                  {t.tags.slice(0, 2).map((tg) => (
                    <Text key={tg} style={[styles.taskMetaPill, { color: theme.textSoft, borderColor: theme.border }]}>
                      #{tg}
                    </Text>
                  ))}
                </View>
              </Pressable>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

// ============================================================================
// 6. Embedded Inline Form Widget Card (matching web/src/dashboard/FormBlock.tsx)
// ============================================================================

export interface FormBlockCardProps {
  block: PageBlock;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  hostNode: TrackrNode;
  server: SavedServer;
  workspaceId: number;
  formsByModel: Record<string, ModelForm>;
  readOnly?: boolean;
  onSubmitted?: () => void;
  onNotify?: (msg: string) => void;
  onEditBlock?: (block: PageBlock) => void;
}

export function FormBlockCard({
  block,
  allNodes,
  allBlocks,
  hostNode,
  server,
  workspaceId,
  formsByModel,
  readOnly = false,
  onSubmitted,
  onNotify,
  onEditBlock,
}: FormBlockCardProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const mode = (cfg.target_kind || cfg.mode || "collection").trim();
  const title = (cfg.title || "Quick Form").trim();
  const submitLabel = (cfg.submit_label || (mode === "automation" ? "Run" : "Submit")).trim();
  const showNotes = cfg.include_body === "true" || cfg.show_notes === "true";

  const targetColBlock = useMemo(() => {
    const id = Number(cfg.collection_block_id || cfg.target_collection || 0);
    return id > 0 ? allBlocks.find((b) => b.id === id) ?? null : null;
  }, [allBlocks, cfg.collection_block_id, cfg.target_collection]);

  const targetAuto = useMemo(() => {
    const id = Number(cfg.automation_id || 0);
    if (id <= 0) return null;
    const b = allBlocks.find((x) => x.id === id);
    return b ? parseAutomationBlock(b) : null;
  }, [allBlocks, cfg.automation_id]);

  const fields = useMemo(() => {
    if (mode === "automation") {
      return (targetAuto?.inputs ?? []).map((inp) => ({
        name: inp.id,
        label: inp.label || inp.id,
        type: inp.type || "text",
        choices: inp.choices ?? [],
        defaultValue: inp.default || "",
      }));
    }
    if (!targetColBlock) return [];
    const colCfg = parseFlatDcf(targetColBlock.config_dcf);
    const localFields = parseCollectionFields(colCfg);
    const modelName = (colCfg.model || "").trim();
    const modelForm = modelName ? formsByModel[modelName] : undefined;
    const merged: Array<{ name: string; label: string; type: string; choices: string[]; defaultValue: string }> = [];
    const seen = new Set<string>();
    for (const mf of modelForm?.fields ?? []) {
      seen.add(mf.name);
      merged.push({
        name: mf.name,
        label: mf.name,
        type: mf.widget,
        choices: mf.choices ?? [],
        defaultValue: mf.default || "",
      });
    }
    for (const lf of localFields) {
      if (seen.has(lf.name)) continue;
      seen.add(lf.name);
      merged.push({
        name: lf.name,
        label: lf.name,
        type: lf.type,
        choices: lf.choices ?? [],
        defaultValue: lf.defaultValue ?? "",
      });
    }
    const subset = parseCsvStrings(cfg.include_fields || cfg.fields);
    if (subset.length > 0) {
      const want = new Set(subset.map((s) => s.toLowerCase()));
      return merged.filter((f) => want.has(f.name.toLowerCase()));
    }
    return merged.slice(0, 8);
  }, [mode, targetAuto, targetColBlock, formsByModel, cfg.include_fields, cfg.fields]);

  const parsedDefaults = useMemo(() => {
    const out: Record<string, string> = {};
    if (cfg.default_props) {
      try {
        const parsed = JSON.parse(cfg.default_props) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) {
          if (v !== undefined && v !== null) out[k] = String(v);
        }
      } catch {
        // ignore invalid json
      }
    }
    return out;
  }, [cfg.default_props]);

  const resolveDefault = (raw: string): string => {
    const t = raw.trim();
    if (/^today$/i.test(t) || /\{\{\s*today\s*\}\}/i.test(t)) return todayIso();
    if (/\{\{\s*(?:self|page)\.id\s*\}\}/i.test(t)) return String(hostNode.id);
    if (/\{\{\s*(?:self|page)\s*\}\}/i.test(t)) return hostNode.title || String(hostNode.id);
    return raw;
  };

  const buildInitialValues = () => {
    const init: Record<string, string> = {};
    for (const f of fields) {
      const raw = parsedDefaults[f.name] ?? f.defaultValue ?? "";
      init[f.name] = resolveDefault(raw);
    }
    return init;
  };

  const [itemTitle, setItemTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [values, setValues] = useState<Record<string, string>>(buildInitialValues);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setValues(buildInitialValues());
  }, [block.id, block.config_dcf]);

  const handleSubmit = async () => {
    if (submitting || readOnly) return;
    setErr("");
    if (mode === "automation") {
      if (!targetAuto) {
        setErr("No automation configured.");
        return;
      }
      setSubmitting(true);
      try {
        await trackrApi.runAutomation(server, workspaceId, targetAuto.id, {
          inputs: values,
        });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onNotify?.(`Ran "${targetAuto.name}"`);
        onSubmitted?.();
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Could not run automation");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!targetColBlock) {
      setErr("No target collection configured.");
      return;
    }
    const cleanTitle = itemTitle.trim();
    if (!cleanTitle) {
      setErr("Please enter a title.");
      return;
    }
    const colCfg = parseFlatDcf(targetColBlock.config_dcf);
    const props: Record<string, PropValue> = {};
    for (const [k, raw] of Object.entries(parsedDefaults)) {
      const resolved = resolveDefault(raw);
      if (resolved !== "") props[k] = resolved;
    }
    for (const f of fields) {
      const v = (values[f.name] ?? "").trim();
      if (v === "") continue;
      if (f.type === "checkbox") props[f.name] = v === "true";
      else if (f.type === "number") {
        const n = Number(v);
        props[f.name] = Number.isFinite(n) ? n : v;
      } else {
        props[f.name] = v;
      }
    }
    if (colCfg.collection_tag) props._collection = colCfg.collection_tag;
    const model = (colCfg.model || "").trim();

    setSubmitting(true);
    try {
      await trackrApi.createPage(server, workspaceId, {
        title: cleanTitle,
        parent_id: targetColBlock.container_id,
        body_md: showNotes ? notes.trim() : "",
        models: model ? [model] : [],
        props,
        collection_block: targetColBlock.id,
      });
      setItemTitle("");
      setNotes("");
      setValues(buildInitialValues());
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.(`Added "${cleanTitle}"`);
      onSubmitted?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not submit form");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={[styles.queryCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
      <View style={styles.queryHead}>
        <View style={styles.queryHeadLeft}>
          <IconPlus size={14} color={theme.accent} strokeWidth={2.4} />
          <Text style={[styles.queryTitle, { color: theme.text }]} numberOfLines={1}>
            {title}
          </Text>
        </View>
        {onEditBlock && (
          <Pressable
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              onEditBlock(block);
            }}
          >
            <IconSettings size={13} color={theme.textDim} />
          </Pressable>
        )}
      </View>

      {mode === "collection" && (
        <View style={styles.autoFieldWrap}>
          <Text style={[styles.autoFieldLabel, { color: theme.textSoft }]}>Title</Text>
          <TextInput
            style={[
              styles.autoInput,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            value={itemTitle}
            onChangeText={setItemTitle}
            placeholder="New item title..."
            placeholderTextColor={theme.textMuted}
            editable={!readOnly}
            keyboardAppearance={theme.mode}
          />
        </View>
      )}

      {fields.map((f) => (
        <View key={f.name} style={styles.autoFieldWrap}>
          <Text style={[styles.autoFieldLabel, { color: theme.textSoft }]}>{f.label}</Text>
          {f.type === "checkbox" ? (
            <Pressable
              style={[
                styles.autoChoiceChip,
                {
                  alignSelf: "flex-start",
                  borderColor: values[f.name] === "true" ? theme.accent : theme.border,
                  backgroundColor: values[f.name] === "true" ? theme.bgElevated : theme.bgInput,
                },
              ]}
              onPress={() =>
                !readOnly &&
                setValues((prev) => ({
                  ...prev,
                  [f.name]: prev[f.name] === "true" ? "false" : "true",
                }))
              }
            >
              <Text style={[styles.autoChoiceTxt, { color: theme.text }]}>
                {values[f.name] === "true" ? "Checked" : "Unchecked"}
              </Text>
            </Pressable>
          ) : f.choices.length > 0 ? (
            <View style={styles.autoChoicesWrap}>
              {f.choices.map((c) => {
                const active = values[f.name] === c;
                return (
                  <Pressable
                    key={c}
                    style={[
                      styles.autoChoiceChip,
                      {
                        borderColor: active ? theme.accent : theme.border,
                        backgroundColor: active ? theme.bgElevated : theme.bgInput,
                      },
                    ]}
                    onPress={() => !readOnly && setValues((prev) => ({ ...prev, [f.name]: active ? "" : c }))}
                  >
                    <Text style={[styles.autoChoiceTxt, { color: active ? theme.accent : theme.text }]}>{c}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <TextInput
              style={[
                styles.autoInput,
                f.type === "textarea" && styles.autoTextarea,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
              value={values[f.name] ?? ""}
              onChangeText={(txt) => setValues((prev) => ({ ...prev, [f.name]: txt }))}
              placeholder={f.type === "date" ? "YYYY-MM-DD" : f.label}
              placeholderTextColor={theme.textMuted}
              multiline={f.type === "textarea"}
              keyboardType={f.type === "number" ? "numeric" : "default"}
              editable={!readOnly}
              keyboardAppearance={theme.mode}
            />
          )}
        </View>
      ))}

      {mode === "collection" && showNotes && (
        <View style={styles.autoFieldWrap}>
          <Text style={[styles.autoFieldLabel, { color: theme.textSoft }]}>Notes</Text>
          <TextInput
            style={[
              styles.autoInput,
              styles.autoTextarea,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            value={notes}
            onChangeText={setNotes}
            placeholder="Optional notes or checklist..."
            placeholderTextColor={theme.textMuted}
            multiline
            editable={!readOnly}
            keyboardAppearance={theme.mode}
          />
        </View>
      )}

      {err ? <Text style={[styles.autoErr, { color: theme.err }]}>{err}</Text> : null}

      <Pressable
        disabled={submitting || readOnly}
        style={({ pressed }) => [
          styles.formSubmitBtn,
          {
            backgroundColor: readOnly ? theme.pillBg : theme.accent,
            opacity: submitting ? 0.7 : pressed && !readOnly ? 0.82 : 1,
          },
        ]}
        onPress={() => void handleSubmit()}
      >
        {submitting ? (
          <ActivityIndicator size={14} color={readOnly ? theme.textMuted : theme.accentText} />
        ) : (
          <Text
            style={[
              styles.formSubmitTxt,
              { color: readOnly ? theme.textMuted : theme.accentText },
            ]}
          >
            {submitLabel}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Button Block
  inlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 38,
  },
  inlineBtnCompact: {
    alignSelf: "stretch",
    width: "100%",
  },
  inlineBtnTxt: {
    fontSize: 13.5,
    fontWeight: "600",
    flexShrink: 1,
  },

  // Metric Card
  metricCard: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  metricAccentBar: {
    height: 3,
    width: "100%",
  },
  metricBody: {
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 6,
  },
  metricTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  metricTitle: {
    fontSize: 12.5,
    fontWeight: "600",
    flex: 1,
  },
  metricValRow: {
    gap: 2,
  },
  metricValue: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.6,
    fontVariant: ["tabular-nums"],
  },
  metricSub: {
    fontSize: 12,
  },
  metricTargetTxt: {
    fontSize: 12.5,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  metricTrendRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 2,
  },
  metricDeltaTxt: {
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  tasksQuickAddRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingLeft: 10,
    paddingRight: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  tasksQuickAddBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  taskRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    paddingVertical: 8,
    paddingHorizontal: 2,
  },
  taskCheckbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  taskRowBody: {
    flex: 1,
    gap: 3,
  },
  taskRowText: {
    fontSize: 14,
    lineHeight: 19,
  },
  taskRowTextDone: {
    textDecorationLine: "line-through",
  },
  taskMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 5,
  },
  taskSourceTxt: {
    fontSize: 11.5,
    maxWidth: 140,
  },
  taskMetaPill: {
    fontSize: 11,
    fontWeight: "600",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
  },
  formSubmitBtn: {
    height: 38,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  formSubmitTxt: {
    fontSize: 14,
    fontWeight: "600",
  },
  metricBarTrack: {
    height: 5,
    borderRadius: 999,
    overflow: "hidden",
    marginTop: 2,
  },
  metricBarFill: {
    height: "100%",
    borderRadius: 999,
  },
  metricFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 2,
  },
  metricScope: {
    fontSize: 11.5,
    flex: 1,
  },
  metricCount: {
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  metricDrill: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  drillEmpty: {
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  drillRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 6,
  },
  drillTitle: {
    fontSize: 13.5,
    fontWeight: "500",
    flex: 1,
  },

  // Query Card
  queryCard: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    gap: 8,
  },
  queryHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  queryHeadLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  queryTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    flexShrink: 1,
  },
  queryBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  queryBadgeTxt: {
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  queryChip: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
    maxWidth: 150,
  },
  queryChipTxt: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  queryFilterBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 1,
  },
  queryFilterInput: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  queryList: {},
  queryEmpty: {
    fontSize: 12.5,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  queryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 4,
  },
  queryRowTitle: {
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
  },
  queryRowDate: {
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  miniPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: 1,
    maxWidth: 96,
  },
  miniPillTxt: {
    fontSize: 11,
    fontWeight: "600",
  },

  // Page Tile
  linkTileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 3,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  linkTileTap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 7,
  },
  linkTileTitle: {
    fontSize: 14.5,
    fontWeight: "500",
    flexShrink: 1,
    textDecorationLine: "underline",
    textDecorationColor: "rgba(148, 163, 184, 0.35)",
  },
  linkTileMeta: {
    fontSize: 12,
    marginLeft: 2,
  },
  tileDotsBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  inlinePageCard: {
    gap: 8,
  },
  inlinePageHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  inlinePageTitleTap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  inlinePageTitle: {
    fontSize: 15,
    fontWeight: "600",
    flexShrink: 1,
  },
  inlinePageMeta: {
    fontSize: 11.5,
  },
  inlinePageHeadActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  tileGhostPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  tileGhostPillTxt: {
    fontSize: 11,
    fontWeight: "500",
  },
  tilePropChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  tilePropChip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 5,
    borderWidth: 1,
    maxWidth: "100%",
  },
  tilePropKey: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  tilePropVal: {
    fontSize: 11.5,
    fontWeight: "600",
    flexShrink: 1,
  },
  inlinePageBody: {
    paddingTop: 2,
  },
  tileLoadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
  },
  tileLoadingTxt: {
    fontSize: 12.5,
  },
  tileEmptyTxt: {
    fontSize: 13,
    fontStyle: "italic",
    paddingVertical: 4,
  },

  // Bottom sheet menus
  sheetList: {
    padding: 10,
    gap: 2,
  },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 9,
  },
  sheetRowTxt: {
    fontSize: 14.5,
    fontWeight: "500",
    flex: 1,
  },
  sheetSep: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 6,
  },

  // Automation Inputs Sheet
  runSubmitBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 8,
  },
  runSubmitTxt: {
    fontSize: 13,
    fontWeight: "600",
  },
  autoSheetScroll: {
    padding: 16,
    gap: 14,
  },
  autoDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  autoFieldWrap: {
    gap: 6,
  },
  autoFieldLabel: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  autoInput: {
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 11,
    fontSize: 14.5,
  },
  autoTextarea: {
    height: 92,
    paddingVertical: 9,
  },
  autoChoicesWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  autoChoiceChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  autoChoiceTxt: {
    fontSize: 13.5,
    fontWeight: "500",
  },
  autoErr: {
    fontSize: 13,
    fontWeight: "500",
  },
});
