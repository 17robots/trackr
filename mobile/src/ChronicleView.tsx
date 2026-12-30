import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import {
  CHRONICLE_ERA_PALETTE,
  detectDefaultChronicleAxis,
  extractChronicleExcerpt,
  findNearestCluster,
  layoutChronicleViewport,
  prepareChronicleData,
  type ChronicleCluster,
  type ChronicleItem,
  type ChronicleOrientation,
  type ChronicleScale,
} from "./chronicleEngine";
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconExternalLink,
  IconMinus,
  IconPlus,
  IconSearch,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import {
  isInternalPropKey,
  pillColorsForValue,
  type SavedBaseView,
  type TrackrNode,
} from "./types";

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 20;
const HORIZ_STAGE_H = 456;
const HORIZ_SPINE_Y = 228;
const VERT_STAGE_H = 500;
const VERT_SPINE_X = 76;
const WINDOW_OVERSCAN_PX = 420;

/** Auto-defaults Chronicle orientation to vertical on phone widths (<= 640px) unless explicitly saved. */
export function resolveDefaultChronicleOrientation(
  savedOrientation: ChronicleOrientation | undefined,
  viewportWidth: number,
): ChronicleOrientation {
  if (savedOrientation === "horizontal" || savedOrientation === "vertical") {
    return savedOrientation;
  }
  return viewportWidth <= 640 ? "vertical" : "horizontal";
}

/** Computes a true fit-to-span zoom level so all milestones fit comfortably inside the viewport. */
export function computeChronicleFitZoom(
  items: ReadonlyArray<{ px: number }>,
  currentZoom: number,
  viewportSpan: number,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
): number {
  if (items.length < 2) return 1;
  const spanPx = items[items.length - 1].px - items[0].px;
  if (spanPx <= 1 || currentZoom <= 0) return 1;
  const baseSpanAt1 = spanPx / currentZoom;
  const targetSpan = Math.max(200, viewportSpan - 120);
  return Math.max(minZoom, Math.min(maxZoom, +(targetSpan / baseSpanAt1).toFixed(3)));
}

/** Filters Chronicle items by title, date label, era, visible property columns, and body text. */
export function filterChronicleSearchItems(
  items: readonly ChronicleItem[],
  query: string,
  visiblePropNames: readonly string[],
  limit = 14,
): ChronicleItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, Math.min(12, limit));
  const out: ChronicleItem[] = [];
  for (const it of items) {
    const title = (it.node.title || "").toLowerCase();
    let matched =
      title.includes(q) ||
      it.dateLabel.toLowerCase().includes(q) ||
      it.era.toLowerCase().includes(q);
    if (!matched && it.node.props) {
      for (const col of visiblePropNames) {
        const v = it.node.props[col];
        if (v !== undefined && v !== null && String(v).toLowerCase().includes(q)) {
          matched = true;
          break;
        }
      }
    }
    if (!matched && it.node.body_md && it.node.body_md.toLowerCase().includes(q)) {
      matched = true;
    }
    if (matched) {
      out.push(it);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export interface ChronicleFieldDef {
  name: string;
  kind: "select" | "checkbox" | "date" | "number" | "text";
  choices: string[];
}

export interface ChronicleViewProps {
  rows: TrackrNode[];
  fields: ChronicleFieldDef[];
  activeSavedView: SavedBaseView | null;
  primaryDateField: string;
  onOpenRow: (node: TrackrNode) => void;
  onPatchActiveView?: (patch: Partial<SavedBaseView>) => void;
  renderRowActionPills?: (node: TrackrNode) => React.ReactNode;
}

export function ChronicleView({
  rows,
  fields,
  activeSavedView,
  primaryDateField,
  onOpenRow,
  onPatchActiveView,
  renderRowActionPills,
}: ChronicleViewProps) {
  const { theme } = useTheme();
  const { width: winWidth } = useWindowDimensions();

  // Discover ALL usable property keys across schema fields AND actual row props
  const allPropNames = useMemo(() => {
    const set = new Set<string>();
    for (const f of fields) {
      if (f.name && !isInternalPropKey(f.name)) set.add(f.name);
    }
    for (const r of rows) {
      if (!r.props) continue;
      for (const k of Object.keys(r.props)) {
        if (!isInternalPropKey(k)) set.add(k);
      }
    }
    return Array.from(set);
  }, [fields, rows]);

  const smartDefaultAxis = useMemo(
    () => detectDefaultChronicleAxis(allPropNames, primaryDateField),
    [allPropNames, primaryDateField],
  );

  const [stageWidth, setStageWidth] = useState<number>(winWidth || 360);
  const [localOrientation, setLocalOrientation] = useState<ChronicleOrientation | null>(null);
  const [localScale, setLocalScale] = useState<ChronicleScale | null>(null);
  const [localShowExcerpt, setLocalShowExcerpt] = useState<boolean | null>(null);

  useEffect(() => {
    setLocalOrientation(null);
    setLocalScale(null);
    setLocalShowExcerpt(null);
  }, [activeSavedView?.id]);

  // Mirror saved view settings (with responsive phone default <= 640px -> vertical)
  const axisField =
    activeSavedView?.chronicleDateField !== undefined && activeSavedView.chronicleDateField !== ""
      ? activeSavedView.chronicleDateField
      : activeSavedView?.startDateField || smartDefaultAxis;
  const labelField = activeSavedView?.chronicleLabelField ?? "";
  const eraField = activeSavedView?.chronicleEraField ?? "";
  const summaryField = activeSavedView?.chronicleSummaryField ?? "";
  const orientation: ChronicleOrientation =
    localOrientation ??
    resolveDefaultChronicleOrientation(activeSavedView?.chronicleOrientation, stageWidth);
  const scale: ChronicleScale =
    localScale ?? activeSavedView?.chronicleScale ?? "proportional";
  const showExcerpt =
    localShowExcerpt !== null ? localShowExcerpt : activeSavedView?.showExcerpt !== false;

  const isHorizontal = orientation === "horizontal";
  const stageHeight = isHorizontal ? HORIZ_STAGE_H : VERT_STAGE_H;
  const viewportSpan = isHorizontal ? stageWidth : stageHeight;

  const toggleOrientation = () => {
    void Haptics.selectionAsync();
    const next: ChronicleOrientation = orientation === "horizontal" ? "vertical" : "horizontal";
    if (onPatchActiveView) {
      setLocalOrientation(null);
      onPatchActiveView({ chronicleOrientation: next });
    } else {
      setLocalOrientation(next);
    }
  };

  const toggleScale = () => {
    void Haptics.selectionAsync();
    const next: ChronicleScale = scale === "proportional" ? "even" : "proportional";
    if (onPatchActiveView) {
      setLocalScale(null);
      onPatchActiveView({ chronicleScale: next });
    } else {
      setLocalScale(next);
    }
  };

  const toggleExcerpt = () => {
    void Haptics.selectionAsync();
    const next = !showExcerpt;
    if (onPatchActiveView) {
      setLocalShowExcerpt(null);
      onPatchActiveView({ showExcerpt: next });
    } else {
      setLocalShowExcerpt(next);
    }
  };

  const [zoom, setZoom] = useState<number>(1);
  const [windowAnchorPx, setWindowAnchorPx] = useState<number>(0);
  const [focusedNodeId, setFocusedNodeId] = useState<number | null>(null);
  const [expandedStackNodeId, setExpandedStackNodeId] = useState<number | null>(null);
  const [stackSheetClusterId, setStackSheetClusterId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [showUnscheduled, setShowUnscheduled] = useState<boolean>(false);

  const scrollerRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const scrollPosRef = useRef<number>(0);
  const suppressSyncRef = useRef<boolean>(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didInitialCenterRef = useRef<boolean>(false);

  // Stage 1: parse dates/years/fantasy eras & sort chronologically
  const prepared = useMemo(
    () =>
      prepareChronicleData({
        nodes: rows,
        dateField: axisField || undefined,
        labelField: labelField || undefined,
        eraField: eraField || undefined,
        summaryField: summaryField || undefined,
        scale,
      }),
    [rows, axisField, labelField, eraField, summaryField, scale],
  );

  const visibleWinMin = Math.max(0, windowAnchorPx - WINDOW_OVERSCAN_PX);
  const visibleWinMax = windowAnchorPx + viewportSpan + WINDOW_OVERSCAN_PX;

  // Stage 2: pixel coordinates, proximity clusters, era bands, and windowed graduated ticks
  const layout = useMemo(
    () =>
      layoutChronicleViewport(prepared, {
        orientation,
        zoom,
        viewportSpan,
        winMinPx: visibleWinMin,
        winMaxPx: visibleWinMax,
        eagerExcerpts: false,
      }),
    [prepared, orientation, zoom, viewportSpan, visibleWinMin, visibleWinMax],
  );

  const itemByNodeId = useMemo(() => {
    const map = new Map<number, ChronicleItem>();
    for (const it of layout.items) map.set(it.node.id, it);
    return map;
  }, [layout.items]);

  const clusterByNodeId = useMemo(() => {
    const map = new Map<number, ChronicleCluster>();
    for (const c of layout.clusters) {
      for (const it of c.items) map.set(it.node.id, c);
    }
    return map;
  }, [layout.clusters]);

  // Deterministic era accent palette
  const eraColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const band of layout.eraBands) {
      if (!map.has(band.label)) {
        map.set(
          band.label,
          CHRONICLE_ERA_PALETTE[band.colorIndex % CHRONICLE_ERA_PALETTE.length],
        );
      }
    }
    return map;
  }, [layout.eraBands]);

  const eraAccentColor = (era: string, fallbackIdx = 0): string => {
    if (!era) return theme.accent;
    return (
      eraColorMap.get(era) ??
      CHRONICLE_ERA_PALETTE[fallbackIdx % CHRONICLE_ERA_PALETTE.length]
    );
  };

  // Virtualized clusters & era bands in viewport window
  const visibleClusters = useMemo(() => {
    const all = layout.clusters;
    if (all.length <= 28) return all;
    return all.filter(
      (c) =>
        (c.px >= visibleWinMin && c.px <= visibleWinMax) ||
        c.id === stackSheetClusterId ||
        (focusedNodeId !== null && c.items.some((it) => it.node.id === focusedNodeId)) ||
        (expandedStackNodeId !== null && c.items.some((it) => it.node.id === expandedStackNodeId)),
    );
  }, [
    layout.clusters,
    visibleWinMin,
    visibleWinMax,
    stackSheetClusterId,
    focusedNodeId,
    expandedStackNodeId,
  ]);

  const visibleEraBands = useMemo(() => {
    const all = layout.eraBands;
    if (all.length <= 16) return all;
    return all.filter((b) => b.endPx >= visibleWinMin && b.startPx <= visibleWinMax);
  }, [layout.eraBands, visibleWinMin, visibleWinMax]);

  const activeItem = useMemo<ChronicleItem | null>(() => {
    if (focusedNodeId !== null) {
      const hit = itemByNodeId.get(focusedNodeId);
      if (hit) return hit;
    }
    return layout.items[0] ?? null;
  }, [focusedNodeId, itemByNodeId, layout.items]);

  const spotlightCols = useMemo(() => {
    const skip = new Set<string>([axisField, labelField, eraField, summaryField].filter(Boolean));
    const hidden = new Set<string>(activeSavedView?.hiddenCols ?? []);
    const order = activeSavedView?.colOrder ?? [];
    const ordered =
      order.length > 0
        ? [
            ...order
              .map((name) => fields.find((f) => f.name === name))
              .filter((f): f is ChronicleFieldDef => Boolean(f)),
            ...fields.filter((f) => !order.includes(f.name)),
          ]
        : fields;
    return ordered
      .filter((f) => !skip.has(f.name) && !hidden.has(f.name) && !isInternalPropKey(f.name))
      .slice(0, 4);
  }, [
    fields,
    axisField,
    labelField,
    eraField,
    summaryField,
    activeSavedView?.hiddenCols,
    activeSavedView?.colOrder,
  ]);

  const visibleSearchCols = useMemo(() => {
    const hidden = new Set<string>(activeSavedView?.hiddenCols ?? []);
    return allPropNames.filter((name) => !hidden.has(name));
  }, [allPropNames, activeSavedView?.hiddenCols]);

  const searchMatches = useMemo(
    () => filterChronicleSearchItems(layout.items, searchQuery, visibleSearchCols, 14),
    [searchQuery, layout.items, visibleSearchCols],
  );

  // Unique eras for top chapter jump pills
  const eraJumps = useMemo(() => {
    const seen = new Map<string, { label: string; px: number; color: string; firstNodeId: number }>();
    for (const band of layout.eraBands) {
      if (seen.has(band.label)) continue;
      const firstIt = layout.items.find((it) => it.era === band.label);
      if (!firstIt) continue;
      seen.set(band.label, {
        label: band.label,
        px: firstIt.px,
        color: eraAccentColor(band.label, band.colorIndex),
        firstNodeId: firstIt.node.id,
      });
    }
    return Array.from(seen.values());
  }, [layout.eraBands, layout.items, eraColorMap]);

  const centerOnPx = (px: number, animated = true) => {
    const target = Math.max(0, px - viewportSpan * 0.5);
    scrollPosRef.current = target;
    setWindowAnchorPx(target);
    suppressSyncRef.current = true;
    if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = setTimeout(() => {
      suppressSyncRef.current = false;
    }, animated ? 320 : 80);
    if (isHorizontal) {
      scrollerRef.current?.scrollTo({ x: target, animated });
    } else {
      scrollerRef.current?.scrollTo({ y: target, animated });
    }
  };

  const selectAndFocusNode = (nodeId: number, animated = true, expandIfStacked = true) => {
    const item = itemByNodeId.get(nodeId);
    const cluster = clusterByNodeId.get(nodeId);
    if (!item || !cluster) return;
    setFocusedNodeId(nodeId);
    if (cluster.items.length > 1 && expandIfStacked) {
      setExpandedStackNodeId(nodeId);
    } else if (cluster.items.length === 1) {
      setExpandedStackNodeId(null);
    }
    setStackSheetClusterId(null);
    centerOnPx(cluster.px, animated);
  };

  // Center on first milestone on initial load or when axis/orientation changes
  useEffect(() => {
    didInitialCenterRef.current = false;
  }, [axisField, orientation, scale]);

  useEffect(() => {
    if (didInitialCenterRef.current || layout.items.length === 0) return;
    didInitialCenterRef.current = true;
    const first = layout.items[0];
    setFocusedNodeId(first.node.id);
    const timer = setTimeout(() => {
      centerOnPx(first.px, false);
    }, 30);
    return () => clearTimeout(timer);
  }, [layout.items, viewportSpan]);

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
    };
  }, []);

  const lastScrollSyncPxRef = useRef<number>(-9999);
  const lastScrollSyncTsRef = useRef<number>(0);

  const handleStageScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const pos = isHorizontal ? e.nativeEvent.contentOffset.x : e.nativeEvent.contentOffset.y;
    scrollPosRef.current = pos;
    const quantizedPos = Math.round(pos / 48) * 48;
    if (Math.abs(quantizedPos - windowAnchorPx) >= 144) {
      setWindowAnchorPx(quantizedPos);
    }
    if (suppressSyncRef.current) return;
    const now = Date.now();
    if (
      Math.abs(quantizedPos - lastScrollSyncPxRef.current) < 48 &&
      now - lastScrollSyncTsRef.current < 80
    ) {
      return;
    }
    lastScrollSyncPxRef.current = quantizedPos;
    lastScrollSyncTsRef.current = now;
    const centerPx = pos + viewportSpan * 0.5;
    const nearest = findNearestCluster(layout.clusters, centerPx);
    if (!nearest) return;
    if (nearest.items.length === 1) {
      const id = nearest.items[0].node.id;
      if (focusedNodeId !== id) {
        setFocusedNodeId(id);
        setExpandedStackNodeId(null);
      }
    } else if (
      expandedStackNodeId === null ||
      !nearest.items.some((it) => it.node.id === expandedStackNodeId)
    ) {
      const id = nearest.items[0].node.id;
      if (focusedNodeId !== id) setFocusedNodeId(id);
    }
  };

  const applyZoomAnchored = (nextRawZoom: number) => {
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextRawZoom));
    if (Math.abs(nextZoom - zoom) < 0.005) return;
    void Haptics.selectionAsync();
    const curStartPad = layout.startPad;
    const centerPx = scrollPosRef.current + viewportSpan * 0.5;
    const ratio = nextZoom / zoom;
    const newCenterPx = curStartPad + (centerPx - curStartPad) * ratio;
    setZoom(nextZoom);
    requestAnimationFrame(() => {
      centerOnPx(newCenterPx, false);
    });
  };

  const resetZoomFit = () => {
    void Haptics.selectionAsync();
    const fitZ = computeChronicleFitZoom(layout.items, zoom, viewportSpan, MIN_ZOOM, MAX_ZOOM);
    setZoom(fitZ);
    if (layout.items.length >= 2) {
      const firstEntry = prepared.entries[layout.items[0].index];
      const lastEntry = prepared.entries[layout.items[layout.items.length - 1].index];
      const firstOff = isHorizontal ? (firstEntry?.baseOffsetH ?? 0) : (firstEntry?.baseOffsetV ?? 0);
      const lastOff = isHorizontal ? (lastEntry?.baseOffsetH ?? 0) : (lastEntry?.baseOffsetV ?? 0);
      const midPx = layout.startPad + ((firstOff + lastOff) / 2) * fitZ;
      requestAnimationFrame(() => {
        centerOnPx(midPx, false);
      });
    } else if (layout.items[0]) {
      const target = layout.items[0];
      requestAnimationFrame(() => {
        const nextPx =
          layout.startPad +
          (isHorizontal
            ? (prepared.entries[target.index]?.baseOffsetH ?? 0)
            : (prepared.entries[target.index]?.baseOffsetV ?? 0)) *
            fitZ;
        centerOnPx(nextPx, true);
      });
    }
  };

  const stepMilestone = (dir: -1 | 1) => {
    if (layout.items.length === 0) return;
    void Haptics.selectionAsync();
    const curIdx = activeItem?.index ?? 0;
    const nextIdx = Math.max(0, Math.min(layout.items.length - 1, curIdx + dir));
    const target = layout.items[nextIdx];
    if (target) selectAndFocusNode(target.node.id, true, true);
  };

  const cycleInsideStack = (cluster: ChronicleCluster, dir: -1 | 1) => {
    if (cluster.items.length <= 1) return;
    void Haptics.selectionAsync();
    const curIdx = Math.max(
      0,
      cluster.items.findIndex((it) => it.node.id === (expandedStackNodeId ?? focusedNodeId)),
    );
    const nextIdx = (curIdx + dir + cluster.items.length) % cluster.items.length;
    const nextItem = cluster.items[nextIdx];
    setFocusedNodeId(nextItem.node.id);
    setExpandedStackNodeId(nextItem.node.id);
  };

  const isClusterSpotlighted = (c: ChronicleCluster): boolean => {
    if (c.items.length === 1) return c.items[0].node.id === (activeItem?.node.id ?? null);
    return expandedStackNodeId !== null && c.items.some((it) => it.node.id === expandedStackNodeId);
  };

  const spotlightItemForCluster = (c: ChronicleCluster): ChronicleItem => {
    if (c.items.length === 1) return c.items[0];
    return c.items.find((it) => it.node.id === expandedStackNodeId) ?? c.items[0];
  };

  const stackSheetCluster = useMemo(
    () =>
      stackSheetClusterId
        ? layout.clusters.find((c) => c.id === stackSheetClusterId) ?? null
        : null,
    [stackSheetClusterId, layout.clusters],
  );

  const renderCardProps = (node: TrackrNode) => {
    if (spotlightCols.length === 0) return null;
    const rowsToRender = spotlightCols
      .map((col) => {
        const raw = node.props?.[col.name];
        if (raw === undefined || raw === null || raw === "") return null;
        const val =
          typeof raw === "boolean"
            ? raw
              ? "Yes"
              : "No"
            : String(raw)
                .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
                .replace(/\[\[([^\]]+)\]\]/g, "$1")
                .trim();
        if (!val) return null;
        return { col, val };
      })
      .filter((x): x is { col: ChronicleFieldDef; val: string } => Boolean(x));
    if (rowsToRender.length === 0) return null;
    return (
      <View style={[styles.cardProps, { borderTopColor: theme.rowSep }]}>
        {rowsToRender.map(({ col, val }) => {
          const pill =
            col.kind === "select"
              ? pillColorsForValue(val, theme.mode)
              : { bg: theme.bgElevated, fg: theme.text, border: theme.border };
          return (
            <View key={col.name} style={styles.propRow}>
              <Text style={[styles.propKey, { color: theme.textDim }]} numberOfLines={1}>
                {col.name}
              </Text>
              <View
                style={[
                  styles.propBadge,
                  { backgroundColor: pill.bg, borderColor: pill.border },
                ]}
              >
                <Text style={[styles.propVal, { color: pill.fg }]} numberOfLines={1}>
                  {val}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    );
  };

  const renderClusterCard = (cluster: ChronicleCluster, accent: string, cardMaxW: number) => {
    const isStack = cluster.items.length > 1;
    const spotlight = isClusterSpotlighted(cluster);
    const currentItem = spotlightItemForCluster(cluster);
    const stackIndex = Math.max(
      0,
      cluster.items.findIndex((it) => it.node.id === currentItem.node.id),
    );

    // Minimized Layered Stack Deck
    if (isStack && !spotlight) {
      return (
        <Pressable
          style={[styles.stackDeckWrap, { width: Math.min(cardMaxW, 184) }]}
          onPress={() => {
            void Haptics.selectionAsync();
            setStackSheetClusterId(cluster.id);
            centerOnPx(cluster.px, true);
          }}
        >
          <View
            style={[
              styles.stackLayer,
              styles.stackLayer2,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
          />
          <View
            style={[
              styles.stackLayer,
              styles.stackLayer1,
              { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong },
            ]}
          />
          <View
            style={[
              styles.stackFront,
              { backgroundColor: theme.bgCard, borderColor: `${accent}88` },
            ]}
          >
            <View style={styles.stackHead}>
              <View style={[styles.stackPill, { backgroundColor: `${accent}22` }]}>
                <Text style={[styles.stackPillTxt, { color: accent }]}>
                  {cluster.items.length} stacked
                </Text>
              </View>
              {cluster.era ? (
                <Text style={[styles.cardEraTxt, { color: accent }]} numberOfLines={1}>
                  {cluster.era}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.stackTitle, { color: theme.text }]} numberOfLines={2}>
              {cluster.items[0].node.title || "Untitled"}
            </Text>
            <Text style={[styles.stackMore, { color: theme.textDim }]} numberOfLines={1}>
              +{cluster.items.length - 1} more · tap or zoom in
            </Text>
          </View>
        </Pressable>
      );
    }

    const excerpt =
      spotlight && showExcerpt
        ? extractChronicleExcerpt(currentItem.node, summaryField || undefined, 130)
        : "";

    return (
      <Pressable
        style={[
          styles.docCard,
          {
            width: spotlight ? cardMaxW : Math.min(cardMaxW, 168),
            backgroundColor: theme.bgCard,
            borderColor: spotlight ? accent : theme.border,
            borderWidth: spotlight ? 1.5 : 1,
          },
        ]}
        onPress={() => {
          void Haptics.selectionAsync();
          if (spotlight) {
            onOpenRow(currentItem.node);
          } else {
            selectAndFocusNode(currentItem.node.id, true, true);
          }
        }}
      >
        {isStack && spotlight && (
          <View style={[styles.stackBar, { borderBottomColor: theme.rowSep }]}>
            <Text style={[styles.stackBarTxt, { color: accent }]}>
              Stack {stackIndex + 1}/{cluster.items.length}
            </Text>
            <View style={{ flexDirection: "row", gap: 4 }}>
              <Pressable
                style={[styles.miniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                hitSlop={8}
                onPress={() => cycleInsideStack(cluster, -1)}
              >
                <IconChevronLeft size={11} color={theme.text} />
              </Pressable>
              <Pressable
                style={[styles.miniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                hitSlop={8}
                onPress={() => cycleInsideStack(cluster, 1)}
              >
                <IconChevronRight size={11} color={theme.text} />
              </Pressable>
              <Pressable
                style={[styles.miniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                hitSlop={8}
                onPress={() => setStackSheetClusterId(cluster.id)}
              >
                <IconChevronDown size={11} color={theme.text} />
              </Pressable>
              <Pressable
                style={[styles.miniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                hitSlop={8}
                onPress={() => {
                  setExpandedStackNodeId(null);
                  setStackSheetClusterId(null);
                }}
              >
                <IconX size={11} color={theme.textMuted} />
              </Pressable>
            </View>
          </View>
        )}

        {currentItem.era ? (
          <Text style={[styles.cardEraTxt, { color: accent }]} numberOfLines={1}>
            {currentItem.era}
          </Text>
        ) : null}

        <Text
          style={[
            styles.cardTitle,
            { color: theme.text, fontSize: spotlight ? 13.5 : 12.5 },
          ]}
          numberOfLines={spotlight ? 2 : 2}
        >
          {currentItem.node.title || "Untitled"}
        </Text>

        {spotlight && excerpt ? (
          <Text style={[styles.cardExcerpt, { color: theme.textMuted }]} numberOfLines={2}>
            {excerpt}
          </Text>
        ) : null}

        {spotlight && renderCardProps(currentItem.node)}
        {spotlight && renderRowActionPills?.(currentItem.node)}

        {spotlight && (
          <View style={[styles.cardFooter, { borderTopColor: theme.rowSep }]}>
            <Pressable
              style={[
                styles.openPageBtn,
                { backgroundColor: `${accent}20`, borderColor: `${accent}55` },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenRow(currentItem.node);
              }}
            >
              <Text style={[styles.openPageTxt, { color: accent }]}>Open Page</Text>
              <IconExternalLink size={11} color={accent} />
            </Pressable>
          </View>
        )}
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: theme.bgCard, borderColor: theme.border },
      ]}
    >
      {/* Clean, minimal top strip — layout, spacing & axis live in Edit View */}
      <View style={[styles.toolbarRow, { borderBottomColor: theme.border }]}>
        <View
          style={[
            styles.searchInputWrap,
            {
              flex: 1,
              minWidth: 0,
              backgroundColor: theme.bgElevated,
              borderColor: searchOpen || searchQuery ? theme.accent : theme.border,
            },
          ]}
        >
          <IconSearch size={13} color={theme.textDim} />
          <TextInput
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChangeText={(txt) => {
              setSearchQuery(txt);
              setSearchOpen(true);
            }}
            placeholder="Jump to event…"
            placeholderTextColor={theme.textDim}
            style={[styles.searchInput, { color: theme.text }]}
            autoCorrect={false}
            keyboardAppearance={theme.mode}
          />
          {(searchQuery.length > 0 || searchOpen) && (
            <Pressable
              hitSlop={8}
              onPress={() => {
                setSearchQuery("");
                setSearchOpen(false);
              }}
            >
              <IconX size={13} color={theme.textMuted} />
            </Pressable>
          )}
        </View>

        {layout.unscheduled.length > 0 && (
          <Pressable
            style={[
              styles.unplacedBtn,
              {
                backgroundColor: showUnscheduled ? theme.accentBg : theme.bgElevated,
                borderColor: showUnscheduled ? theme.accent : theme.border,
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setShowUnscheduled((v) => !v);
            }}
          >
            <Text
              style={[
                styles.unplacedBtnTxt,
                { color: showUnscheduled ? theme.accent : theme.textMuted },
              ]}
            >
              {layout.unscheduled.length} unplaced
            </Text>
          </Pressable>
        )}

        {layout.items.length > 0 && (
          <View style={styles.stepperGroup}>
            <Pressable
              style={[
                styles.iconSqBtn,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                  opacity: (activeItem?.index ?? 0) <= 0 ? 0.4 : 1,
                },
              ]}
              disabled={(activeItem?.index ?? 0) <= 0}
              onPress={() => stepMilestone(-1)}
            >
              <IconChevronLeft size={13} color={theme.text} />
            </Pressable>
            <Text style={[styles.stepCounter, { color: theme.textMuted }]}>
              {(activeItem?.index ?? 0) + 1}/{layout.items.length}
            </Text>
            <Pressable
              style={[
                styles.iconSqBtn,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                  opacity: (activeItem?.index ?? 0) >= layout.items.length - 1 ? 0.4 : 1,
                },
              ]}
              disabled={(activeItem?.index ?? 0) >= layout.items.length - 1}
              onPress={() => stepMilestone(1)}
            >
              <IconChevronRight size={13} color={theme.text} />
            </Pressable>
          </View>
        )}
      </View>

      {/* View Controls Row: Orientation, Scale, Excerpt toggles persisted via onPatchActiveView */}
      <View
        style={[
          styles.toolbarRow,
          { borderBottomColor: theme.border, paddingVertical: 5, justifyContent: "space-between" },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Pressable
            onPress={toggleOrientation}
            style={[
              styles.unplacedBtn,
              {
                backgroundColor: theme.bgElevated,
                borderColor: theme.border,
              },
            ]}
          >
            <Text style={[styles.unplacedBtnTxt, { color: theme.textSoft }]}>
              {isHorizontal ? "↔ Horizontal" : "↕ Vertical"}
            </Text>
          </Pressable>
          <Pressable
            onPress={toggleScale}
            style={[
              styles.unplacedBtn,
              {
                backgroundColor: theme.bgElevated,
                borderColor: theme.border,
              },
            ]}
          >
            <Text style={[styles.unplacedBtnTxt, { color: theme.textSoft }]}>
              {scale === "proportional" ? "Scale: Proportional" : "Scale: Even"}
            </Text>
          </Pressable>
          <Pressable
            onPress={toggleExcerpt}
            style={[
              styles.unplacedBtn,
              {
                backgroundColor: showExcerpt ? theme.accentBg : theme.bgElevated,
                borderColor: showExcerpt ? theme.accentBorder : theme.border,
              },
            ]}
          >
            <Text
              style={[
                styles.unplacedBtnTxt,
                { color: showExcerpt ? theme.accent : theme.textMuted },
              ]}
            >
              {showExcerpt ? "Excerpts: On" : "Excerpts: Off"}
            </Text>
          </Pressable>
        </ScrollView>
      </View>

      {/* Jump Search Results Dropdown */}
      {searchOpen && searchMatches.length > 0 && (
        <View style={[styles.searchPanel, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
          <ScrollView style={{ maxHeight: 168 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {searchMatches.map((hit) => (
              <Pressable
                key={hit.node.id}
                style={[styles.searchHitRow, { borderTopColor: theme.rowSep }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  selectAndFocusNode(hit.node.id, true, true);
                  setSearchOpen(false);
                  setSearchQuery("");
                }}
              >
                <Text style={[styles.searchHitDate, { color: theme.accent }]} numberOfLines={1}>
                  {hit.dateLabel}
                </Text>
                <Text style={[styles.searchHitTitle, { color: theme.text }]} numberOfLines={1}>
                  {hit.node.title || "Untitled"}
                </Text>
                {hit.era ? (
                  <Text style={[styles.searchHitEra, { color: theme.textDim }]} numberOfLines={1}>
                    {hit.era}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Optional Unplaced Drawer */}
      {showUnscheduled && layout.unscheduled.length > 0 && (
        <View
          style={[
            styles.unplacedDrawer,
            { backgroundColor: theme.bgElevated, borderBottomColor: theme.border },
          ]}
        >
          <Text style={[styles.unplacedDrawerTitle, { color: theme.textMuted }]}>
            Missing "{axisField || "axis"}" ({layout.unscheduled.length}) — tap to edit:
          </Text>
          <View style={styles.unplacedChips}>
            {layout.unscheduled.slice(0, 30).map((n) => (
              <Pressable
                key={n.id}
                style={[
                  styles.unplacedChip,
                  { backgroundColor: theme.bgCard, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenRow(n);
                }}
              >
                <Text style={[styles.unplacedChipTxt, { color: theme.text }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {/* Era Chapter Jump Bar */}
      {eraJumps.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.eraJumpStrip, { borderBottomColor: theme.rowSep }]}
        >
          {eraJumps.map((ej) => {
            const active = activeItem?.era === ej.label;
            return (
              <Pressable
                key={ej.label}
                style={[
                  styles.eraJumpPill,
                  {
                    backgroundColor: active ? `${ej.color}22` : theme.bgElevated,
                    borderColor: active ? ej.color : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  selectAndFocusNode(ej.firstNodeId, true, true);
                }}
              >
                <View style={[styles.eraDot, { backgroundColor: ej.color }]} />
                <Text style={[styles.eraJumpTxt, { color: active ? ej.color : theme.text }]}>
                  {ej.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Main Interactive Documentary Stage */}
      {layout.items.length === 0 ? (
        <View style={styles.emptyStage}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>No milestones yet</Text>
          <Text style={[styles.emptySub, { color: theme.textMuted }]}>
            Edit this view to pick an Axis property (dates, years, fantasy eras like 4E 201, or
            Session 1).
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.stage,
            { height: stageHeight, backgroundColor: theme.bg },
          ]}
          onLayout={(ev) => {
            const w = Math.round(ev.nativeEvent.layout.width);
            if (w > 120 && Math.abs(w - stageWidth) > 2) setStageWidth(w);
          }}
        >
          {/* Center Spotlight Reticle */}
          <View
            pointerEvents="none"
            style={
              isHorizontal
                ? [
                    styles.reticleH,
                    {
                      left: Math.round(stageWidth * 0.5),
                      borderColor: `${theme.accent}44`,
                    },
                  ]
                : [
                    styles.reticleV,
                    {
                      top: Math.round(stageHeight * 0.5),
                      borderColor: `${theme.accent}44`,
                    },
                  ]
            }
          />

          <ScrollView
            ref={scrollerRef}
            horizontal={isHorizontal}
            nestedScrollEnabled
            showsHorizontalScrollIndicator={isHorizontal}
            showsVerticalScrollIndicator={!isHorizontal}
            scrollEventThrottle={32}
            onScroll={handleStageScroll}
            style={StyleSheet.absoluteFill}
          >
            <View
              style={
                isHorizontal
                  ? { width: layout.trackLength, height: HORIZ_STAGE_H, position: "relative" }
                  : { height: layout.trackLength, width: stageWidth, position: "relative" }
              }
            >
              {/* Central Spine Rule */}
              <View
                pointerEvents="none"
                style={
                  isHorizontal
                    ? [
                        styles.spineH,
                        { top: HORIZ_SPINE_Y, backgroundColor: theme.borderStrong },
                      ]
                    : [
                        styles.spineV,
                        { left: VERT_SPINE_X, backgroundColor: theme.borderStrong },
                      ]
                }
              />

              {/* Windowed Color-Coded Era Bands */}
              {visibleEraBands.map((band, bi) => {
                const col = eraAccentColor(band.label, band.colorIndex);
                if (isHorizontal) {
                  return (
                    <View
                      key={`${band.label}_${bi}`}
                      pointerEvents="none"
                      style={[
                        styles.eraBandH,
                        {
                          left: Math.round(band.startPx),
                          width: Math.max(54, Math.round(band.endPx - band.startPx)),
                          borderTopColor: col,
                          backgroundColor: `${col}12`,
                        },
                      ]}
                    >
                      <Text style={[styles.eraBandLbl, { color: col }]} numberOfLines={1}>
                        {band.label}
                      </Text>
                    </View>
                  );
                }
                return (
                  <View
                    key={`${band.label}_${bi}`}
                    pointerEvents="none"
                    style={[
                      styles.eraBandV,
                      {
                        top: Math.round(band.startPx),
                        height: Math.max(44, Math.round(band.endPx - band.startPx)),
                        borderLeftColor: col,
                        backgroundColor: `${col}12`,
                      },
                    ]}
                  >
                    <Text style={[styles.eraBandLblV, { color: col }]} numberOfLines={1}>
                      {band.label}
                    </Text>
                  </View>
                );
              })}

              {/* Windowed Graduated Axis Ticks */}
              {layout.ticks.map((tick, ti) => {
                const px = Math.round(tick.px);
                if (isHorizontal) {
                  return (
                    <React.Fragment key={ti}>
                      <View
                        pointerEvents="none"
                        style={[
                          styles.tickH,
                          {
                            left: px,
                            top: HORIZ_SPINE_Y - (tick.major ? 6 : 3),
                            height: tick.major ? 12 : 6,
                            backgroundColor: tick.major ? theme.textMuted : theme.borderStrong,
                          },
                        ]}
                      />
                      {tick.major && tick.label ? (
                        <Text
                          pointerEvents="none"
                          style={[
                            styles.tickLblH,
                            {
                              left: px - 36,
                              top: HORIZ_SPINE_Y + 8,
                              color: theme.textDim,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {tick.label}
                        </Text>
                      ) : null}
                    </React.Fragment>
                  );
                }
                return (
                  <React.Fragment key={ti}>
                    <View
                      pointerEvents="none"
                      style={[
                        styles.tickV,
                        {
                          top: px,
                          left: VERT_SPINE_X - (tick.major ? 7 : 4),
                          width: tick.major ? 14 : 8,
                          backgroundColor: tick.major ? theme.textMuted : theme.borderStrong,
                        },
                      ]}
                    />
                    {tick.major && tick.label ? (
                      <Text
                        pointerEvents="none"
                        style={[
                          styles.tickLblV,
                          {
                            top: px - 7,
                            width: VERT_SPINE_X - 12,
                            color: theme.textDim,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {tick.label}
                      </Text>
                    ) : null}
                  </React.Fragment>
                );
              })}

              {/* Virtualized Branches (Alternating Up/Down in Horizontal; Right of Spine in Vertical) */}
              {visibleClusters.map((cluster) => {
                const isStack = cluster.items.length > 1;
                const spotlight = isClusterSpotlighted(cluster);
                const currentItem = spotlightItemForCluster(cluster);
                const accent = eraAccentColor(currentItem.era || cluster.era);
                const px = Math.round(cluster.px);
                const pillLabel = spotlight ? currentItem.dateLabel : cluster.label;

                if (isHorizontal) {
                  const isUp = cluster.side === "a";
                  const cardW = spotlight ? 210 : 168;
                  const branchLeft = px - Math.round(cardW / 2);

                  return (
                    <React.Fragment key={cluster.id}>
                      {/* Spine Dot */}
                      <Pressable
                        hitSlop={14}
                        style={[
                          styles.spineDot,
                          {
                            left: px - (isStack && !spotlight ? 11 : spotlight ? 8 : 6),
                            top: HORIZ_SPINE_Y - (isStack && !spotlight ? 11 : spotlight ? 8 : 6),
                            width: isStack && !spotlight ? 22 : spotlight ? 16 : 12,
                            height: isStack && !spotlight ? 22 : spotlight ? 16 : 12,
                            backgroundColor: spotlight || isStack ? accent : theme.bgCard,
                            borderColor: accent,
                            borderWidth: spotlight ? 3 : 2,
                            zIndex: spotlight ? 12 : 6,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          if (isStack && !spotlight) {
                            setStackSheetClusterId(cluster.id);
                            centerOnPx(cluster.px, true);
                          } else {
                            selectAndFocusNode(currentItem.node.id, true, true);
                          }
                        }}
                      >
                        {isStack && !spotlight && (
                          <Text
                            style={[
                              styles.dotCountTxt,
                              { color: accent === theme.accent ? theme.accentText : "#fff" },
                            ]}
                          >
                            {cluster.items.length}
                          </Text>
                        )}
                      </Pressable>

                      {/* Vertical Connector Stem */}
                      <View
                        pointerEvents="none"
                        style={[
                          styles.stemH,
                          {
                            left: px - 0.75,
                            top: isUp ? HORIZ_SPINE_Y - 28 : HORIZ_SPINE_Y + 8,
                            height: 20,
                            backgroundColor: spotlight ? accent : theme.borderStrong,
                            zIndex: spotlight ? 10 : 4,
                          },
                        ]}
                      />

                      {/* Branch Stack (Date Pill + Card/StackDeck) */}
                      <View
                        style={[
                          styles.branchH,
                          {
                            left: branchLeft,
                            width: cardW,
                            zIndex: spotlight ? 15 : 5,
                            ...(isUp
                              ? { bottom: HORIZ_STAGE_H - (HORIZ_SPINE_Y - 28) }
                              : { top: HORIZ_SPINE_Y + 28 }),
                          },
                        ]}
                      >
                        {isUp ? (
                          <>
                            {renderClusterCard(cluster, accent, cardW)}
                            <Pressable
                              style={[
                                styles.datePill,
                                {
                                  backgroundColor: spotlight ? accent : theme.bgElevated,
                                  borderColor: spotlight ? accent : theme.borderStrong,
                                  marginTop: 5,
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                if (isStack && !spotlight) {
                                  setStackSheetClusterId(cluster.id);
                                  centerOnPx(cluster.px, true);
                                } else {
                                  selectAndFocusNode(currentItem.node.id, true, true);
                                }
                              }}
                            >
                              <Text
                                style={[
                                  styles.datePillTxt,
                                  {
                                    color: spotlight
                                      ? accent === theme.accent
                                        ? theme.accentText
                                        : "#fff"
                                      : theme.text,
                                  },
                                ]}
                                numberOfLines={1}
                              >
                                {pillLabel}
                              </Text>
                            </Pressable>
                          </>
                        ) : (
                          <>
                            <Pressable
                              style={[
                                styles.datePill,
                                {
                                  backgroundColor: spotlight ? accent : theme.bgElevated,
                                  borderColor: spotlight ? accent : theme.borderStrong,
                                  marginBottom: 5,
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                if (isStack && !spotlight) {
                                  setStackSheetClusterId(cluster.id);
                                  centerOnPx(cluster.px, true);
                                } else {
                                  selectAndFocusNode(currentItem.node.id, true, true);
                                }
                              }}
                            >
                              <Text
                                style={[
                                  styles.datePillTxt,
                                  {
                                    color: spotlight
                                      ? accent === theme.accent
                                        ? theme.accentText
                                        : "#fff"
                                      : theme.text,
                                  },
                                ]}
                                numberOfLines={1}
                              >
                                {pillLabel}
                              </Text>
                            </Pressable>
                            {renderClusterCard(cluster, accent, cardW)}
                          </>
                        )}
                      </View>
                    </React.Fragment>
                  );
                }

                // VERTICAL MODE: Spine at VERT_SPINE_X, branches extend cleanly to the right
                const vertCardW = Math.max(170, Math.min(270, stageWidth - VERT_SPINE_X - 30));
                return (
                  <React.Fragment key={cluster.id}>
                    <Pressable
                      hitSlop={8}
                      style={[
                        styles.spineDot,
                        {
                          left: VERT_SPINE_X - (isStack && !spotlight ? 11 : spotlight ? 8 : 6),
                          top: px - (isStack && !spotlight ? 11 : spotlight ? 8 : 6),
                          width: isStack && !spotlight ? 22 : spotlight ? 16 : 12,
                          height: isStack && !spotlight ? 22 : spotlight ? 16 : 12,
                          backgroundColor: spotlight || isStack ? accent : theme.bgCard,
                          borderColor: accent,
                          borderWidth: spotlight ? 3 : 2,
                          zIndex: spotlight ? 12 : 6,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (isStack && !spotlight) {
                          setStackSheetClusterId(cluster.id);
                          centerOnPx(cluster.px, true);
                        } else {
                          selectAndFocusNode(currentItem.node.id, true, true);
                        }
                      }}
                    >
                      {isStack && !spotlight && (
                        <Text
                          style={[
                            styles.dotCountTxt,
                            { color: accent === theme.accent ? theme.accentText : "#fff" },
                          ]}
                        >
                          {cluster.items.length}
                        </Text>
                      )}
                    </Pressable>

                    {/* Horizontal Connector Stem */}
                    <View
                      pointerEvents="none"
                      style={[
                        styles.stemV,
                        {
                          left: VERT_SPINE_X + 7,
                          top: px - 0.75,
                          width: 14,
                          backgroundColor: spotlight ? accent : theme.borderStrong,
                          zIndex: spotlight ? 10 : 4,
                        },
                      ]}
                    />

                    {/* Vertical Branch Card Container */}
                    <View
                      style={[
                        styles.branchV,
                        {
                          left: VERT_SPINE_X + 21,
                          top: px - 14,
                          width: vertCardW,
                          zIndex: spotlight ? 15 : 5,
                        },
                      ]}
                    >
                      <Pressable
                        style={[
                          styles.datePill,
                          {
                            alignSelf: "flex-start",
                            backgroundColor: spotlight ? accent : theme.bgElevated,
                            borderColor: spotlight ? accent : theme.borderStrong,
                            marginBottom: 4,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          if (isStack && !spotlight) {
                            setStackSheetClusterId(cluster.id);
                            centerOnPx(cluster.px, true);
                          } else {
                            selectAndFocusNode(currentItem.node.id, true, true);
                          }
                        }}
                      >
                        <Text
                          style={[
                            styles.datePillTxt,
                            {
                              color: spotlight
                                ? accent === theme.accent
                                  ? theme.accentText
                                  : "#fff"
                                : theme.text,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {pillLabel}
                        </Text>
                      </Pressable>
                      {renderClusterCard(cluster, accent, vertCardW)}
                    </View>
                  </React.Fragment>
                );
              })}
            </View>
          </ScrollView>

          {/* Floating Bottom-Right Diagram Zoom Pill (like desktop .chr-zoom-pill) */}
          <View
            style={[
              styles.zoomPill,
              { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
            ]}
          >
            <Pressable
              style={styles.zoomBtn}
              hitSlop={4}
              onPress={() => applyZoomAnchored(zoom / 1.4)}
            >
              <IconMinus size={13} color={theme.text} />
            </Pressable>
            <Pressable style={styles.zoomReadout} onPress={resetZoomFit}>
              <Text style={[styles.zoomReadoutTxt, { color: theme.textMuted }]}>
                {Math.round(zoom * 100)}%
              </Text>
            </Pressable>
            <Pressable
              style={styles.zoomBtn}
              hitSlop={4}
              onPress={() => applyZoomAnchored(zoom * 1.4)}
            >
              <IconPlus size={13} color={theme.text} />
            </Pressable>
          </View>
        </View>
      )}

      {/* Stack Picker BottomSheet (when tapping a minimized stack deck) */}
      <BottomSheet
        visible={Boolean(stackSheetCluster)}
        onClose={() => setStackSheetClusterId(null)}
        title={
          stackSheetCluster
            ? `${stackSheetCluster.items.length} events · ${stackSheetCluster.label}`
            : "Stacked events"
        }
        headerRight={
          stackSheetCluster ? (
            <Pressable
              style={[
                styles.unpackBtn,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                setStackSheetClusterId(null);
                applyZoomAnchored(zoom * 2.2);
              }}
            >
              <Text style={[styles.unpackBtnTxt, { color: theme.accent }]}>Zoom in</Text>
            </Pressable>
          ) : undefined
        }
        maxHeightFraction={0.68}
      >
        {stackSheetCluster && (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 6 }}>
            {stackSheetCluster.items.map((it) => {
              const active = expandedStackNodeId === it.node.id;
              return (
                <Pressable
                  key={it.node.id}
                  style={[
                    styles.fieldOptRow,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgElevated,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    selectAndFocusNode(it.node.id, true, true);
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.fieldOptSample, { color: theme.accent }]}>
                      {it.dateLabel}
                      {it.era ? ` · ${it.era}` : ""}
                    </Text>
                    <Text style={[styles.fieldOptTitle, { color: theme.text }]} numberOfLines={2}>
                      {it.node.title || "Untitled"}
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    style={[
                      styles.miniBtn,
                      {
                        width: 28,
                        height: 28,
                        borderColor: theme.border,
                        backgroundColor: theme.bgCard,
                      },
                    ]}
                    onPress={() => {
                      setStackSheetClusterId(null);
                      onOpenRow(it.node);
                    }}
                  >
                    <IconExternalLink size={13} color={theme.accent} />
                  </Pressable>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    borderWidth: 1,
    borderRadius: 11,
    overflow: "hidden",
  },
  toolbarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  axisChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    maxWidth: 175,
  },
  axisChipTxt: { fontSize: 12, fontWeight: "700", flexShrink: 1 },
  unplacedBtn: {
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  unplacedBtnTxt: { fontSize: 12, fontWeight: "600" },
  stepperGroup: { flexDirection: "row", alignItems: "center", gap: 4 },
  stepCounter: { fontSize: 12, fontWeight: "700", minWidth: 36, textAlign: "center" },
  iconSqBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentWrap: {
    flexDirection: "row",
    borderRadius: 8,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  segmentBtn: {
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  segmentTxt: { fontSize: 12, fontWeight: "600" },
  searchPanel: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  searchInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 40,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  searchInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  searchHitRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  searchHitDate: { fontSize: 12, fontWeight: "700", maxWidth: 94 },
  searchHitTitle: { flex: 1, fontSize: 13, fontWeight: "500" },
  searchHitEra: { fontSize: 12, maxWidth: 80 },
  unplacedDrawer: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  unplacedDrawerTitle: { fontSize: 12, fontWeight: "600" },
  unplacedChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  unplacedChip: {
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    maxWidth: 190,
    justifyContent: "center",
  },
  unplacedChipTxt: { fontSize: 12.5, fontWeight: "500" },
  eraJumpStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  eraJumpPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  eraDot: { width: 8, height: 8, borderRadius: 999 },
  eraJumpTxt: { fontSize: 12.5, fontWeight: "600" },
  emptyStage: {
    paddingVertical: 40,
    paddingHorizontal: 20,
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: { fontSize: 14.5, fontWeight: "700" },
  emptySub: { fontSize: 12.5, textAlign: "center", lineHeight: 18 },
  stage: {
    position: "relative",
    overflow: "hidden",
  },
  reticleH: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 0,
    borderLeftWidth: 1,
    borderStyle: "dashed",
    zIndex: 2,
  },
  reticleV: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 0,
    borderTopWidth: 1,
    borderStyle: "dashed",
    zIndex: 2,
  },
  spineH: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 2,
    zIndex: 3,
  },
  spineV: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 2,
    zIndex: 3,
  },
  eraBandH: {
    position: "absolute",
    top: 8,
    height: 22,
    borderTopWidth: 2.5,
    borderRadius: 4,
    paddingHorizontal: 7,
    justifyContent: "center",
    zIndex: 1,
  },
  eraBandV: {
    position: "absolute",
    left: 4,
    width: 64,
    borderLeftWidth: 3,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingTop: 3,
    zIndex: 1,
  },
  eraBandLbl: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  eraBandLblV: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  tickH: { position: "absolute", width: 1.5, zIndex: 3 },
  tickLblH: {
    position: "absolute",
    width: 84,
    textAlign: "center",
    fontSize: 12,
    fontWeight: "600",
    zIndex: 3,
  },
  tickV: { position: "absolute", height: 1.5, zIndex: 3 },
  tickLblV: {
    position: "absolute",
    left: 6,
    textAlign: "right",
    fontSize: 12,
    fontWeight: "600",
    zIndex: 3,
  },
  spineDot: {
    position: "absolute",
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  dotCountTxt: { fontSize: 12, fontWeight: "800", color: "#fff" },
  stemH: { position: "absolute", width: 1.5 },
  stemV: { position: "absolute", height: 1.5 },
  branchH: {
    position: "absolute",
    alignItems: "center",
  },
  branchV: {
    position: "absolute",
    alignItems: "flex-start",
  },
  datePill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 185,
    justifyContent: "center",
  },
  datePillTxt: { fontSize: 12, fontWeight: "700" },
  docCard: {
    borderRadius: 10,
    padding: 10,
    gap: 5,
    shadowColor: "#000",
    shadowOpacity: 0.14,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  cardEraTxt: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  cardTitle: { fontWeight: "700", lineHeight: 18 },
  cardExcerpt: { fontSize: 12.5, lineHeight: 17 },
  cardProps: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 5,
    marginTop: 2,
    gap: 4,
  },
  propRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  propKey: { fontSize: 12, fontWeight: "600", flexShrink: 1 },
  propBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: 1,
    maxWidth: 130,
  },
  propVal: { fontSize: 12, fontWeight: "600" },
  cardFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
    marginTop: 2,
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  openPageBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  openPageTxt: { fontSize: 12.5, fontWeight: "700" },
  stackBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 6,
    marginBottom: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stackBarTxt: { fontSize: 12, fontWeight: "700" },
  miniBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  stackDeckWrap: {
    position: "relative",
    paddingTop: 6,
  },
  stackLayer: {
    position: "absolute",
    left: 6,
    right: 6,
    height: 24,
    borderRadius: 8,
    borderWidth: 1,
  },
  stackLayer2: { top: 0, left: 10, right: 10, opacity: 0.65 },
  stackLayer1: { top: 3, left: 5, right: 5, opacity: 0.85 },
  stackFront: {
    borderRadius: 9,
    borderWidth: 1,
    padding: 9,
    gap: 4,
  },
  stackHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  stackPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  stackPillTxt: { fontSize: 12, fontWeight: "700" },
  stackTitle: { fontSize: 13, fontWeight: "600" },
  stackMore: { fontSize: 12 },
  zoomPill: {
    position: "absolute",
    right: 10,
    bottom: 10,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 3,
    zIndex: 25,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  zoomBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
  },
  zoomReadout: {
    paddingHorizontal: 8,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  zoomReadoutTxt: { fontSize: 12.5, fontWeight: "700", minWidth: 40, textAlign: "center" },
  sheetBody: { paddingHorizontal: 14, paddingBottom: 18, gap: 10 },
  slotTabsRow: { flexDirection: "row", gap: 6 },
  slotTab: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
    gap: 2,
    justifyContent: "center",
  },
  slotTabLbl: { fontSize: 12, fontWeight: "700", textTransform: "uppercase" },
  slotTabVal: { fontSize: 12.5, fontWeight: "600" },
  slotHint: { fontSize: 12.5, lineHeight: 18 },
  fieldOptRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  fieldOptTitle: { fontSize: 14, fontWeight: "600" },
  fieldOptSample: { fontSize: 12, marginTop: 1 },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  togglePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  togglePillTxt: { color: "#fff", fontSize: 12, fontWeight: "800" },
  unpackBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  unpackBtnTxt: { fontSize: 12.5, fontWeight: "700" },
});
