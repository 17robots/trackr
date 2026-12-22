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
import { BottomSheet } from "./BottomSheet";
import { CollectionView } from "./CollectionView";
import { stripAllEmbedMarkers } from "./docBlocks";
import { evaluateMetricWidget, evaluateQueryWidget } from "./filterEval";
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
  parseFlatDcf,
  pillColorsForValue,
  resolvePagePolicy,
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
// 1. Button Block Widget (matching desktop .notion-inline-btn)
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
  onOpenNode: (node: TrackrNode) => void;
  onEditBlock?: (block: PageBlock) => void;
}

export function MetricBlockCard({ block, allNodes, onOpenNode, onEditBlock }: MetricBlockCardProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const [drillOpen, setDrillOpen] = useState(false);

  const res = useMemo(() => evaluateMetricWidget(allNodes, cfg), [allNodes, cfg]);
  const accentColor = metricAccentColor(cfg.accent || "accent", theme.accent, theme.mode);
  const title = (cfg.title || "KPI Metric").trim();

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
          {cfg.subtitle ? (
            <Text style={[styles.metricSub, { color: theme.textMuted }]} numberOfLines={1}>
              {cfg.subtitle}
            </Text>
          ) : null}
        </View>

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
  onOpenNode: (node: TrackrNode) => void;
  onEditBlock?: (block: PageBlock) => void;
}

export function QueryBlockCard({ block, allNodes, onOpenNode, onEditBlock }: QueryBlockCardProps) {
  const { theme } = useTheme();
  const cfg = useMemo(() => parseFlatDcf(block.config_dcf), [block.config_dcf]);
  const [liveFilter, setLiveFilter] = useState("");

  const res = useMemo(
    () => evaluateQueryWidget(allNodes, cfg, liveFilter),
    [allNodes, cfg, liveFilter],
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

  // Case C: Notion-style inline page link row (clean row, no heavy outer box)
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
          {itemCount && itemCount > 1 ? (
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
    borderRadius: 11,
    borderWidth: 1,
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
    borderRadius: 11,
    borderWidth: 1,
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
