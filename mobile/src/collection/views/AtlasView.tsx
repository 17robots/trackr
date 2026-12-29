import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { authenticatedImageSource } from "../../api";
import { pillColorsForOption } from "../../CollectionPropertiesSheet";
import { IconCheck, IconCheckSquare, IconChevronRight, IconMapPin, IconSquare } from "../../Icons";
import { CachedAuthImage } from "../../MarkdownView";
import { useTheme } from "../../theme";
import { type TrackrNode } from "../../types";
import { type ExtraViewProps, styles } from "./shared";

/* ============================================================================
 * 4. ATLAS VIEW (Interactive pin map canvas + coordinate list)
 * ============================================================================ */
function parseMobileAtlasLod(raw: unknown): { tier: 1 | 2 | 3; minZoom: number; label: string } {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return { tier: 1, minZoom: 0.5, label: "Major" };
  const pct = s.match(/^(\d+(?:\.\d+)?)%$/);
  if (pct) {
    const z = Math.max(0.5, Math.min(6, Number(pct[1]) / 100));
    return { tier: z <= 1.05 ? 1 : z < 2.0 ? 2 : 3, minZoom: z, label: `${Math.round(z * 100)}%+` };
  }
  const xm = s.match(/^(\d+(?:\.\d+)?)x$/);
  if (xm) {
    const z = Math.max(0.5, Math.min(6, Number(xm[1])));
    return { tier: z <= 1.05 ? 1 : z < 2.0 ? 2 : 3, minZoom: z, label: `${z}x+` };
  }
  if (["2", "mid", "medium", "regional", "city", "town", "landmark", "standard", "secondary", "p2", "area"].includes(s)) {
    return { tier: 2, minZoom: 1.35, label: "Mid" };
  }
  if (["3", "detail", "local", "minor", "low", "village", "poi", "room", "street", "note", "p3", "secret"].includes(s)) {
    return { tier: 3, minZoom: 2.1, label: "Detail" };
  }
  const num = Number(s);
  if (Number.isFinite(num) && num > 1.05) {
    const z = Math.min(6, num >= 4 ? 3.0 : num);
    return { tier: z < 2.0 ? 2 : 3, minZoom: z, label: `${Math.round(z * 100)}%+` };
  }
  return { tier: 1, minZoom: 0.5, label: "Major" };
}

export function AtlasCollectionView({
  rows,
  fields,
  activeSavedView,
  server,
  onOpenRow,
  onUpdateRowProps,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const xField = activeSavedView?.atlasXField || "map_x";
  const yField = activeSavedView?.atlasYField || "map_y";
  const colorField = activeSavedView?.atlasColorField || "";
  const lodField = activeSavedView?.atlasLodField || "map_lod";
  const [zoom, setZoom] = useState(1);
  const [lodEnabled, setLodEnabled] = useState(activeSavedView?.atlasLodEnabled !== false);
  const [viewportW, setViewportW] = useState(320);
  const [placingNodeId, setPlacingNodeId] = useState<number | null>(null);
  const BASE_H = 220;

  const placingNode = useMemo(
    () => (placingNodeId !== null ? rows.find((r) => r.id === placingNodeId) ?? null : null),
    [placingNodeId, rows],
  );

  const handleRowTap = (node: TrackrNode) => {
    if (selectMode && onToggleSelectRow) {
      void Haptics.selectionAsync();
      onToggleSelectRow(node.id);
    } else {
      onOpenRow(node);
    }
  };

  useEffect(() => {
    setLodEnabled(activeSavedView?.atlasLodEnabled !== false);
  }, [activeSavedView?.atlasLodEnabled]);

  const colorFieldDef = useMemo(
    () => (colorField ? fields.find((f) => f.name === colorField) : undefined),
    [fields, colorField],
  );

  const mapSource = useMemo(() => {
    if (!activeSavedView?.atlasMapUrl) return null;
    if (server) return authenticatedImageSource(server, activeSavedView.atlasMapUrl);
    return /^https?:\/\//i.test(activeSavedView.atlasMapUrl)
      ? { uri: activeSavedView.atlasMapUrl }
      : null;
  }, [activeSavedView?.atlasMapUrl, server]);

  const [selectedPinId, setSelectedPinId] = useState<number | null>(null);

  const { pinned, unpinned } = useMemo(() => {
    const p: Array<{ node: TrackrNode; x: number; y: number; color: string; tier: 1 | 2 | 3; minZoom: number; lodLabel: string }> = [];
    const u: TrackrNode[] = [];
    for (const r of rows) {
      const rx = Number(r.props?.[xField]);
      const ry = Number(r.props?.[yField]);
      if (Number.isFinite(rx) && Number.isFinite(ry) && r.props?.[xField] !== "" && r.props?.[yField] !== "") {
        const cVal = colorField ? String(r.props?.[colorField] ?? "").trim() : "";
        const color = cVal
          ? pillColorsForOption(cVal, theme.mode, colorFieldDef?.choiceColors).fg
          : theme.accent;
        const lodRaw =
          r.props?.[lodField] ??
          r.props?.map_lod ??
          r.props?.tier ??
          r.props?.min_zoom ??
          r.props?.importance;
        const lod = parseMobileAtlasLod(lodRaw);
        p.push({
          node: r,
          x: Math.max(0, Math.min(100, rx)),
          y: Math.max(0, Math.min(100, ry)),
          color,
          tier: lod.tier,
          minZoom: lod.minZoom,
          lodLabel: lod.label,
        });
      } else {
        u.push(r);
      }
    }
    return { pinned: p, unpinned: u };
  }, [rows, xField, yField, colorField, colorFieldDef?.choiceColors, lodField, theme.mode, theme.accent]);

  const visiblePinned = useMemo(
    () => (lodEnabled ? pinned.filter((p) => zoom + 0.01 >= p.minZoom) : pinned),
    [pinned, lodEnabled, zoom],
  );
  const hiddenCount = Math.max(0, pinned.length - visiblePinned.length);

  const selectedPin = pinned.find((p) => p.node.id === selectedPinId) ?? null;
  const contentW = Math.max(120, Math.round(viewportW * zoom));
  const contentH = Math.max(96, Math.round(BASE_H * zoom));

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: theme.borderStrong,
              backgroundColor: theme.bgInput,
            }}
            onPress={() => {
              void Haptics.selectionAsync();
              setZoom((z) => Math.max(0.5, +(z / 1.35).toFixed(2)));
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: theme.text }}>−</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              if (zoom !== 1) {
                void Haptics.selectionAsync();
                setZoom(1);
              }
            }}
          >
            <Text style={[styles.metaTxt, { color: theme.textSoft, minWidth: 42, textAlign: "center" }]}>
              {Math.round(zoom * 100)}%
            </Text>
          </Pressable>
          <Pressable
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: theme.borderStrong,
              backgroundColor: theme.bgInput,
            }}
            onPress={() => {
              void Haptics.selectionAsync();
              setZoom((z) => Math.min(6, +(z * 1.35).toFixed(2)));
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: theme.text }}>+</Text>
          </Pressable>
        </View>
        <Pressable
          style={{
            paddingHorizontal: 9,
            paddingVertical: 4,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: lodEnabled ? theme.accentBorder : theme.border,
            backgroundColor: lodEnabled ? theme.accentBg : theme.bgInput,
          }}
          onPress={() => {
            void Haptics.selectionAsync();
            setLodEnabled((v) => !v);
          }}
        >
          <Text style={{ fontSize: 11.5, fontWeight: "600", color: lodEnabled ? theme.accent : theme.textSoft }}>
            {lodEnabled
              ? hiddenCount > 0
                ? `LOD · ${visiblePinned.length}/${pinned.length}`
                : "LOD: Auto"
              : "LOD: All"}
          </Text>
        </Pressable>
      </View>

      <View
        style={[
          styles.atlasCanvas,
          { height: BASE_H, backgroundColor: theme.bgCard, borderColor: theme.border },
        ]}
        onLayout={(e) => {
          const w = Math.round(e.nativeEvent.layout.width);
          if (w > 0 && w !== viewportW) setViewportW(w);
        }}
      >
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={zoom > 1.02}
          contentContainerStyle={{
            minWidth: viewportW,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={zoom > 1.02}
            contentContainerStyle={{
              minHeight: BASE_H,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Pressable
              disabled={!placingNode}
              onPress={(e) => {
                if (!placingNode) return;
                const lx = e.nativeEvent.locationX;
                const ly = e.nativeEvent.locationY;
                const pctX = Math.max(0, Math.min(100, Math.round((lx / Math.max(1, contentW)) * 100)));
                const pctY = Math.max(0, Math.min(100, Math.round((ly / Math.max(1, contentH)) * 100)));
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onUpdateRowProps(placingNode, { [xField]: pctX, [yField]: pctY });
                setSelectedPinId(placingNode.id);
                setPlacingNodeId(null);
              }}
              style={{ width: contentW, height: contentH, position: "relative" }}
            >
              {mapSource ? (
                <CachedAuthImage
                  source={mapSource}
                  alt="Map"
                  style={{ width: contentW, height: contentH }}
                  resizeMode="cover"
                  resizeMethod="resize"
                />
              ) : (
                <View style={styles.atlasGridBg}>
                  <Text style={[styles.metaTxt, { color: theme.textDim }]}>
                    {placingNode
                      ? `Tap map to place "${placingNode.title || "Untitled"}"`
                      : `Pin Map (${xField}, ${yField})`}
                  </Text>
                </View>
              )}

              {visiblePinned.map((pin) => {
                const active = selectedPin?.node.id === pin.node.id;
                const isSel = Boolean(selectMode && selectedRowIds?.has(pin.node.id));
                const tierScale = pin.tier === 1 ? 1.05 : pin.tier === 2 ? 0.92 : 0.8;
                const px = (pin.x / 100) * contentW;
                const py = (pin.y / 100) * contentH;
                return (
                  <Pressable
                    key={pin.node.id}
                    style={[
                      styles.atlasPin,
                      {
                        left: px,
                        top: py,
                        backgroundColor: isSel ? theme.accent : pin.color,
                        borderColor: active || isSel ? theme.text : theme.bg,
                        transform: [
                          { translateX: -11 },
                          { translateY: -11 },
                          { scale: active || isSel ? 1.25 : tierScale },
                        ],
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      if (selectMode && onToggleSelectRow) {
                        onToggleSelectRow(pin.node.id);
                      } else {
                        setSelectedPinId(pin.node.id);
                      }
                    }}
                  >
                    {isSel ? (
                      <IconCheck size={12} color={theme.accentText} strokeWidth={2.6} />
                    ) : (
                      <IconMapPin size={12} color="#ffffff" />
                    )}
                  </Pressable>
                );
              })}
            </Pressable>
          </ScrollView>
        </ScrollView>
      </View>

      {placingNode && (
        <View
          style={[
            styles.atlasCallout,
            { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
          ]}
        >
          <IconMapPin size={15} color={theme.accent} />
          <Text style={[styles.metaTxt, { color: theme.accent, flex: 1, fontWeight: "600" }]} numberOfLines={2}>
            Tap anywhere on the map to set ({xField}, {yField}) for "{placingNode.title || "Untitled"}"
          </Text>
          <Pressable
            style={[styles.tinyBtn, { borderColor: theme.accentBorder, backgroundColor: theme.bgCard }]}
            onPress={() => setPlacingNodeId(null)}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>Cancel</Text>
          </Pressable>
        </View>
      )}

      {selectedPin && (
        <View
          style={[
            styles.atlasCallout,
            { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
          ]}
        >
          <Pressable
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
            onPress={() => handleRowTap(selectedPin.node)}
          >
            <IconMapPin size={15} color={selectedPin.color} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                {selectedPin.node.title || "Untitled"}
              </Text>
              <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                ({Math.round(selectedPin.x)}%, {Math.round(selectedPin.y)}%)
              </Text>
            </View>
          </Pressable>
          {!selectMode && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable
                style={[styles.tinyBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setPlacingNodeId(selectedPin.node.id);
                }}
              >
                <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>Move</Text>
              </Pressable>
              <Pressable
                style={[styles.tinyBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onUpdateRowProps(selectedPin.node, { [xField]: null, [yField]: null });
                  setSelectedPinId(null);
                }}
              >
                <Text style={[styles.tinyBtnTxt, { color: theme.textMuted }]}>Unpin</Text>
              </Pressable>
            </View>
          )}
          <IconChevronRight size={14} color={theme.accent} />
        </View>
      )}

      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
        <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
          Pinned ({pinned.length}) · Unpinned ({unpinned.length})
        </Text>
        {[...pinned.map((p) => p.node), ...unpinned].map((n) => {
          const match = pinned.find((p) => p.node.id === n.id);
          const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
          const isPlacing = placingNodeId === n.id;
          return (
            <View
              key={n.id}
              style={[
                styles.unschedRow,
                {
                  borderTopColor: theme.rowSep,
                  backgroundColor: isSel || isPlacing ? theme.accentBg : "transparent",
                },
              ]}
            >
              <Pressable
                style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
                onPress={() => handleRowTap(n)}
              >
                {selectMode ? (
                  isSel ? (
                    <IconCheckSquare size={15} color={theme.accent} />
                  ) : (
                    <IconSquare size={15} color={theme.textDim} />
                  )
                ) : (
                  <IconMapPin size={13} color={match ? match.color : theme.textDim} />
                )}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
              </Pressable>
              {!selectMode && (
                <Pressable
                  style={[
                    styles.tinyBtn,
                    {
                      borderColor: isPlacing ? theme.accent : theme.border,
                      backgroundColor: isPlacing ? theme.accent : theme.bgElevated,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPlacingNodeId(isPlacing ? null : n.id);
                  }}
                >
                  <Text
                    style={[
                      styles.tinyBtnTxt,
                      { color: isPlacing ? theme.accentText : match ? theme.textSoft : theme.accent },
                    ]}
                  >
                    {isPlacing
                      ? "Tap map…"
                      : match
                        ? `${Math.round(match.x)}, ${Math.round(match.y)}`
                        : "Place pin"}
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

