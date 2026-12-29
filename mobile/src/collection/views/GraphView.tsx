import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Circle, Path, Text as SvgText } from "react-native-svg";
import { pillColorsForOption, stripWikilinkBrackets } from "../../CollectionPropertiesSheet";
import { IconCheckSquare, IconChevronRight, IconSquare } from "../../Icons";
import { useTheme } from "../../theme";
import { type TrackrNode } from "../../types";
import { type ExtraViewProps, CHART_PALETTE, styles } from "./shared";

/* ============================================================================
 * 7. GRAPH VIEW (Interactive SVG relation & wikilink graph)
 * ============================================================================ */
const colGraphBodyLinksCache = new WeakMap<TrackrNode, { body: string; targets: string[] }>();

function getCollectionRowWikilinks(row: TrackrNode): string[] {
  const body = row.body_md || "";
  if (!body || !body.includes("[[")) return [];
  const hit = colGraphBodyLinksCache.get(row);
  if (hit && hit.body === body) return hit.targets;
  const targets: string[] = [];
  const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const clean = m[1].trim().toLowerCase();
    if (clean) targets.push(clean);
  }
  colGraphBodyLinksCache.set(row, { body, targets });
  return targets;
}

export function GraphCollectionView({
  rows,
  fields,
  activeSavedView,
  onOpenRow,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const edgeField = activeSavedView?.graphEdgeField || "";
  const colorField = (activeSavedView?.graphColorField || "").trim();
  const layoutMode: "force" | "hierarchy" =
    activeSavedView?.graphLayout === "hierarchy" ? "hierarchy" : "force";
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const colorFieldDef = useMemo(
    () => (colorField ? fields.find((f) => f.name === colorField) : undefined),
    [fields, colorField],
  );

  const { positioned, edges, legend } = useMemo(() => {
    const capped = rows.slice(0, 32);
    const idSet = new Set(capped.map((r) => r.id));
    const titleMap = new Map(capped.map((r) => [(r.title || "").trim().toLowerCase(), r.id]));
    const W = 320;
    const H = 260;
    const cx = W / 2;
    const cy = H / 2;
    const radius = Math.min(W, H) * 0.37;

    const edgeList: Array<{ from: number; to: number }> = [];
    const seenEdge = new Set<string>();
    const childrenOf = new Map<number, number[]>();
    const inDegree = new Map<number, number>();
    for (const r of capped) {
      childrenOf.set(r.id, []);
      inDegree.set(r.id, 0);
    }

    const addEdge = (a: number, b: number) => {
      if (a === b || !idSet.has(a) || !idSet.has(b)) return;
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (seenEdge.has(k)) return;
      seenEdge.add(k);
      edgeList.push({ from: a, to: b });
      childrenOf.get(a)?.push(b);
      inDegree.set(b, (inDegree.get(b) ?? 0) + 1);
    };

    for (const r of capped) {
      if (r.parent_id && idSet.has(r.parent_id)) addEdge(r.parent_id, r.id);
      if (edgeField) {
        const raw = r.props?.[edgeField];
        if (typeof raw === "number") addEdge(r.id, raw);
        else if (typeof raw === "string") {
          for (const part of raw.split(",")) {
            const clean = part.replace(/^\[\[|\]\]$/g, "").trim();
            const nId = Number(clean);
            if (Number.isFinite(nId) && idSet.has(nId)) addEdge(r.id, nId);
            else {
              const target = titleMap.get(clean.toLowerCase());
              if (target) addEdge(r.id, target);
            }
          }
        }
      }
      // Wikilinks in body (cached per row body)
      const bodyLinks = getCollectionRowWikilinks(r);
      for (let bi = 0; bi < bodyLinks.length; bi += 1) {
        const target = titleMap.get(bodyLinks[bi]);
        if (target) addEdge(r.id, target);
      }
    }

    const legendMap = new Map<string, string>();
    const nodeColorFor = (r: TrackrNode, idx: number): string => {
      if (!colorField) return CHART_PALETTE[idx % CHART_PALETTE.length];
      const raw = String(r.props?.[colorField] ?? "").trim();
      if (!raw) {
        legendMap.set("Unassigned", theme.textDim);
        return theme.textDim;
      }
      const label = stripWikilinkBrackets(raw).trim() || raw;
      const fg = pillColorsForOption(raw, theme.mode, colorFieldDef?.choiceColors).fg;
      if (!legendMap.has(label)) legendMap.set(label, fg);
      return fg;
    };

    let nodes: Array<{ node: TrackrNode; x: number; y: number; color: string }>;
    if (layoutMode === "hierarchy") {
      // BFS depth assignment from roots (in-degree 0), with fallback for cycles
      const depthOf = new Map<number, number>();
      const queue: number[] = [];
      for (const r of capped) {
        if ((inDegree.get(r.id) ?? 0) === 0) {
          depthOf.set(r.id, 0);
          queue.push(r.id);
        }
      }
      const bfs = () => {
        let head = 0;
        while (head < queue.length) {
          const cur = queue[head++];
          const d = depthOf.get(cur) ?? 0;
          for (const nxt of childrenOf.get(cur) ?? []) {
            if (!depthOf.has(nxt)) {
              depthOf.set(nxt, d + 1);
              queue.push(nxt);
            }
          }
        }
      };
      bfs();
      for (const r of capped) {
        if (!depthOf.has(r.id)) {
          depthOf.set(r.id, 0);
          queue.push(r.id);
          bfs();
        }
      }
      const layers = new Map<number, TrackrNode[]>();
      for (const r of capped) {
        const d = depthOf.get(r.id) ?? 0;
        const arr = layers.get(d) ?? [];
        arr.push(r);
        layers.set(d, arr);
      }
      const sortedDepths = Array.from(layers.keys()).sort((a, b) => a - b);
      const numLayers = Math.max(1, sortedDepths.length);
      const padX = 28;
      const padY = 30;
      const usableW = W - padX * 2;
      const usableH = H - padY * 2;
      const posById = new Map<number, { x: number; y: number }>();
      sortedDepths.forEach((d, li) => {
        const layerNodes = layers.get(d) ?? [];
        const y = numLayers === 1 ? H / 2 : padY + (li / (numLayers - 1)) * usableH;
        const count = layerNodes.length;
        layerNodes.forEach((n, ni) => {
          const x = count === 1 ? W / 2 : padX + (ni / (count - 1)) * usableW;
          posById.set(n.id, { x, y });
        });
      });
      nodes = capped.map((r, i) => {
        const pos = posById.get(r.id) ?? { x: cx, y: cy };
        return {
          node: r,
          x: pos.x,
          y: pos.y,
          color: nodeColorFor(r, i),
        };
      });
    } else {
      nodes = capped.map((r, i) => {
        const angle = (i / Math.max(1, capped.length)) * Math.PI * 2 - Math.PI / 2;
        return {
          node: r,
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius,
          color: nodeColorFor(r, i),
        };
      });
    }

    return {
      positioned: nodes,
      edges: edgeList,
      legend: Array.from(legendMap.entries()).slice(0, 8),
    };
  }, [rows, edgeField, colorField, colorFieldDef?.choiceColors, layoutMode, theme.mode, theme.textDim]);

  const byId = useMemo(() => new Map(positioned.map((p) => [p.node.id, p])), [positioned]);
  const selected = selectedId ? byId.get(selectedId) ?? null : null;

  // Batch edges into at most 2 SVG <Path> layers instead of mounting N individual <Line> native views
  const { normalEdgePath, highlightedEdgePath } = useMemo(() => {
    const normalParts: string[] = [];
    const hiParts: string[] = [];
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      if (!a || !b) continue;
      const seg = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      if (selectedId !== null && (selectedId === e.from || selectedId === e.to)) {
        hiParts.push(seg);
      } else {
        normalParts.push(seg);
      }
    }
    return {
      normalEdgePath: normalParts.join(""),
      highlightedEdgePath: hiParts.join(""),
    };
  }, [edges, byId, selectedId]);

  return (
    <View style={{ gap: 8 }}>
      <View
        style={[
          styles.svgCard,
          { backgroundColor: theme.bgCard, borderColor: theme.border },
        ]}
      >
        <Svg width="100%" height={260} viewBox="0 0 320 260">
          {normalEdgePath ? (
            <Path
              d={normalEdgePath}
              fill="none"
              stroke={theme.borderStrong}
              strokeWidth={1}
              strokeOpacity={selectedId !== null ? 0.25 : 0.55}
            />
          ) : null}
          {highlightedEdgePath ? (
            <Path
              d={highlightedEdgePath}
              fill="none"
              stroke={theme.accent}
              strokeWidth={1.8}
              strokeOpacity={0.9}
            />
          ) : null}
          {positioned.map((p) => {
            const isSel = Boolean(selectMode && selectedRowIds?.has(p.node.id));
            const active = selectedId === p.node.id || isSel;
            return (
              <React.Fragment key={p.node.id}>
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={active ? 9 : 6.5}
                  fill={active ? theme.accent : p.color}
                  stroke={isSel ? theme.text : theme.bg}
                  strokeWidth={2}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    if (selectMode && onToggleSelectRow) {
                      onToggleSelectRow(p.node.id);
                    } else {
                      setSelectedId(p.node.id);
                    }
                  }}
                />
                {positioned.length <= 16 && (
                  <SvgText
                    x={p.x}
                    y={p.y + 18}
                    fontSize={9}
                    fill={theme.textMuted}
                    textAnchor="middle"
                  >
                    {(p.node.title || "Untitled").slice(0, 12)}
                  </SvgText>
                )}
              </React.Fragment>
            );
          })}
        </Svg>
        <Text style={[styles.metaTxt, { color: theme.textDim, textAlign: "center" }]}>
          {positioned.length} nodes · {edges.length} connections ·{" "}
          {layoutMode === "hierarchy" ? "Hierarchy" : "Force"} (tap a node)
        </Text>
        {legend.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, paddingTop: 4 }}>
            {legend.map(([label, col]) => (
              <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <View style={[styles.legendDot, { backgroundColor: col }]} />
                <Text style={[styles.metaTxt, { color: theme.textSoft }]}>{label}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {selected && !selectMode && (
        <Pressable
          style={[
            styles.atlasCallout,
            { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
          ]}
          onPress={() => onOpenRow(selected.node)}
        >
          <View style={[styles.legendDot, { backgroundColor: selected.color }]} />
          <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
            {selected.node.title || "Untitled"}
          </Text>
          <Text style={[styles.openBtnTxt, { color: theme.accent }]}>Open</Text>
          <IconChevronRight size={14} color={theme.accent} />
        </Pressable>
      )}
      {selectMode && onToggleSelectRow && (
        <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
            Select items ({selectedRowIds?.size ?? 0} selected)
          </Text>
          {rows.map((n) => {
            const isSel = Boolean(selectedRowIds?.has(n.id));
            return (
              <Pressable
                key={n.id}
                style={[
                  styles.unschedRow,
                  {
                    borderTopColor: theme.rowSep,
                    backgroundColor: isSel ? theme.accentBg : "transparent",
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleSelectRow(n.id);
                }}
              >
                {isSel ? (
                  <IconCheckSquare size={15} color={theme.accent} />
                ) : (
                  <IconSquare size={15} color={theme.textDim} />
                )}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

