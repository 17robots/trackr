import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Image, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { authenticatedImageSource } from "../../api";
import { IconCheckSquare, IconChevronLeft, IconChevronRight, IconExternalLink, IconImage, IconSquare, IconX } from "../../Icons";
import { CachedAuthImage } from "../../MarkdownView";
import { useTheme } from "../../theme";
import { type TrackrNode } from "../../types";
import { type ExtraViewProps, LIGHTBOX_EMBEDDED_PAGE_SIZE, extractImageUrl, styles } from "./shared";

/* ============================================================================
 * 9. LIGHTBOX VIEW (2-column media gallery + fullscreen image viewer)
 * ============================================================================ */
export function LightboxCollectionView({
  rows,
  activeSavedView,
  server,
  onOpenRow,
  onEnsureNodeBody,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const imgField = activeSavedView?.lightboxImageField;
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const lastImageTapRef = useRef<number>(0);
  const [embeddedLimit, setEmbeddedLimit] = useState(LIGHTBOX_EMBEDDED_PAGE_SIZE);
  const hydratedRequestedRef = useRef<Set<number>>(new Set());
  const modalListRef = useRef<FlatList<(typeof items)[number]> | null>(null);
  const onEnsureNodeBodyRef = useRef(onEnsureNodeBody);
  onEnsureNodeBodyRef.current = onEnsureNodeBody;

  const hydrateNodeIfNeeded = useCallback((node: TrackrNode) => {
    const ensure = onEnsureNodeBodyRef.current;
    if (!ensure || !node.body_omitted) return;
    if (hydratedRequestedRef.current.has(node.id)) return;
    hydratedRequestedRef.current.add(node.id);
    ensure(node.id);
  }, []);

  // Hydrate initial window of body_omitted items so visible body-embedded images render
  useEffect(() => {
    if (!onEnsureNodeBody) return;
    const cap = primaryScroll ? 16 : embeddedLimit;
    let queued = 0;
    for (let i = 0; i < rows.length && i < cap; i += 1) {
      if (queued >= 16) break;
      const n = rows[i];
      if (!n.body_omitted) continue;
      if (hydratedRequestedRef.current.has(n.id)) continue;
      hydratedRequestedRef.current.add(n.id);
      onEnsureNodeBody(n.id);
      queued += 1;
    }
  }, [rows, onEnsureNodeBody, primaryScroll, embeddedLimit]);

  const items = useMemo(
    () =>
      rows.map((n) => {
        const rawUrl = extractImageUrl(n, imgField, server);
        const imageSource = rawUrl
          ? server
            ? authenticatedImageSource(server, rawUrl)
            : /^https?:\/\//i.test(rawUrl) || /^data:image\//i.test(rawUrl)
              ? { uri: rawUrl }
              : null
          : null;
        return {
          node: n,
          imageUrl: rawUrl,
          imageSource,
        };
      }),
    [rows, imgField, server],
  );

  const onGridViewableItemsChangedRef = useRef(
    ({ viewableItems }: { viewableItems: Array<{ item?: unknown }> }) => {
      for (let i = 0; i < viewableItems.length; i += 1) {
        const item = viewableItems[i]?.item as { node?: TrackrNode } | undefined;
        if (item?.node) hydrateNodeIfNeeded(item.node);
      }
    },
  );
  const gridViewabilityConfigRef = useRef({ itemVisiblePercentThreshold: 20 });

  const current = viewerIndex !== null ? items[viewerIndex] ?? null : null;
  const slideWidth = Math.max(240, winWidth);
  const LIGHTBOX_GRID_ROW_HEIGHT = 166;

  const navigateModalTo = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= items.length) return;
    setZoomed(false);
    setViewerIndex(nextIdx);
    modalListRef.current?.scrollToIndex({ index: nextIdx, animated: true });
    const target = items[nextIdx]?.node;
    if (target) hydrateNodeIfNeeded(target);
  };

  const handleLightboxImageTap = () => {
    const now = Date.now();
    if (now - lastImageTapRef.current < 300) {
      lastImageTapRef.current = 0;
      void Haptics.selectionAsync();
      setZoomed((z) => !z);
    } else {
      lastImageTapRef.current = now;
    }
  };

  const renderLightboxCard = (item: (typeof items)[number], idx: number) => {
    const isSel = Boolean(selectMode && selectedRowIds?.has(item.node.id));
    return (
      <Pressable
        key={item.node.id}
        style={[
          styles.lightboxCard,
          {
            backgroundColor: isSel ? theme.accentBg : theme.bgCard,
            borderColor: isSel ? theme.accent : theme.border,
            borderWidth: isSel ? 1.5 : StyleSheet.hairlineWidth,
          },
        ]}
        onPress={() => {
          void Haptics.selectionAsync();
          if (selectMode && onToggleSelectRow) {
            onToggleSelectRow(item.node.id);
          } else if (item.imageUrl) {
            setViewerIndex(idx);
          } else {
            onOpenRow(item.node);
          }
        }}
      >
        {item.imageSource ? (
          <CachedAuthImage
            source={item.imageSource}
            alt={item.node.title || "Image"}
            style={styles.lightboxThumb}
            resizeMode="cover"
            resizeMethod="resize"
          />
        ) : (
          <View style={[styles.lightboxThumbPlaceholder, { backgroundColor: theme.bgElevated }]}>
            <IconImage size={24} color={theme.textDim} />
          </View>
        )}
        {selectMode && (
          <View
            style={[
              styles.lightboxSelectBadge,
              { backgroundColor: theme.bgCard, borderColor: isSel ? theme.accent : theme.borderStrong },
            ]}
          >
            {isSel ? (
              <IconCheckSquare size={15} color={theme.accent} />
            ) : (
              <IconSquare size={15} color={theme.textDim} />
            )}
          </View>
        )}
        <View style={styles.lightboxCaption}>
          <Text style={[styles.lightboxTitle, { color: theme.text }]} numberOfLines={1}>
            {item.node.title || "Untitled"}
          </Text>
        </View>
      </Pressable>
    );
  };

  const embeddedItems = primaryScroll ? items : items.slice(0, embeddedLimit);

  return (
    <View style={primaryScroll ? { flex: 1 } : undefined}>
      {primaryScroll ? (
        <FlatList
          data={items}
          keyExtractor={(item) => String(item.node.id)}
          numColumns={2}
          columnWrapperStyle={styles.lightboxColumnWrap}
          renderItem={({ item, index }) => renderLightboxCard(item, index)}
          getItemLayout={(_data, index) => ({
            length: LIGHTBOX_GRID_ROW_HEIGHT,
            offset: LIGHTBOX_GRID_ROW_HEIGHT * index,
            index,
          })}
          windowSize={3}
          maxToRenderPerBatch={2}
          initialNumToRender={4}
          removeClippedSubviews
          onViewableItemsChanged={onGridViewableItemsChangedRef.current}
          viewabilityConfig={gridViewabilityConfigRef.current}
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 8, paddingBottom: 28 }}
          keyboardShouldPersistTaps="handled"
        />
      ) : (
        <View style={{ gap: 8 }}>
          <View style={styles.lightboxGrid}>
            {embeddedItems.map((item, idx) => renderLightboxCard(item, idx))}
          </View>
          {items.length > embeddedItems.length && (
            <Pressable
              style={[styles.showMoreBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              onPress={() => setEmbeddedLimit((prev) => prev + LIGHTBOX_EMBEDDED_PAGE_SIZE)}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Show {Math.min(LIGHTBOX_EMBEDDED_PAGE_SIZE, items.length - embeddedItems.length)} more ({embeddedItems.length} of {items.length})
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {viewerIndex !== null && current !== null && (
        <Modal
          visible
          transparent
          statusBarTranslucent
          animationType="fade"
          onRequestClose={() => {
            setZoomed(false);
            setViewerIndex(null);
          }}
        >
          <View
            style={[
              styles.lightboxModal,
              {
                paddingTop: Math.max(insets.top + 10, 28),
                paddingBottom: Math.max(insets.bottom + 14, 24),
                paddingLeft: insets.left,
                paddingRight: insets.right,
              },
            ]}
          >
            <View style={[styles.lightboxModalTop, { paddingHorizontal: 14 }]}>
              <Text style={styles.lightboxModalTitle} numberOfLines={1}>
                {current.node.title || "Untitled"}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Pressable
                  style={[
                    styles.lightboxModalBtn,
                    zoomed && { backgroundColor: theme.accentBg, borderWidth: 1, borderColor: theme.accentBorder },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setZoomed((z) => !z);
                  }}
                >
                  <Text style={{ color: "#ffffff", fontSize: 11.5, fontWeight: "700" }}>
                    {zoomed ? "2×" : "1×"}
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.lightboxModalBtn}
                  onPress={() => {
                    const target = current.node;
                    setZoomed(false);
                    setViewerIndex(null);
                    onOpenRow(target);
                  }}
                >
                  <IconExternalLink size={16} color="#ffffff" />
                </Pressable>
                <Pressable
                  style={styles.lightboxModalBtn}
                  onPress={() => {
                    setZoomed(false);
                    setViewerIndex(null);
                  }}
                >
                  <IconX size={18} color="#ffffff" />
                </Pressable>
              </View>
            </View>

            <FlatList
              ref={modalListRef}
              data={items}
              horizontal
              pagingEnabled
              scrollEnabled={!zoomed}
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item) => String(item.node.id)}
              initialScrollIndex={viewerIndex}
              getItemLayout={(_data, index) => ({
                length: slideWidth,
                offset: slideWidth * index,
                index,
              })}
              windowSize={3}
              maxToRenderPerBatch={2}
              initialNumToRender={2}
              removeClippedSubviews
              onMomentumScrollEnd={(evt) => {
                const nextIdx = Math.max(
                  0,
                  Math.min(items.length - 1, Math.round(evt.nativeEvent.contentOffset.x / slideWidth)),
                );
                if (nextIdx !== viewerIndex) {
                  setZoomed(false);
                  setViewerIndex(nextIdx);
                  const target = items[nextIdx]?.node;
                  if (target) hydrateNodeIfNeeded(target);
                }
              }}
              style={{ flex: 1 }}
              renderItem={({ item }) => (
                <Pressable
                  style={[styles.lightboxSlide, { width: slideWidth, overflow: "hidden" }]}
                  onPress={handleLightboxImageTap}
                >
                  {item.imageSource ? (
                    <Image
                      source={item.imageSource}
                      style={[
                        styles.lightboxFullImg,
                        zoomed && { transform: [{ scale: 2 }] },
                      ]}
                      resizeMode="contain"
                    />
                  ) : (
                    <View style={[styles.lightboxThumbPlaceholder, { width: 160, height: 160, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.08)" }]}>
                      <IconImage size={36} color="#888" />
                    </View>
                  )}
                </Pressable>
              )}
            />

            <View style={[styles.lightboxNavRow, { paddingHorizontal: 26 }]}>
              <Pressable
                style={styles.lightboxModalBtn}
                disabled={viewerIndex === 0}
                onPress={() => navigateModalTo(viewerIndex - 1)}
              >
                <IconChevronLeft size={18} color={viewerIndex === 0 ? "#666" : "#fff"} />
              </Pressable>
              <Text style={{ color: "#ccc", fontSize: 13 }}>
                {viewerIndex + 1} / {items.length}
              </Text>
              <Pressable
                style={styles.lightboxModalBtn}
                disabled={viewerIndex === items.length - 1}
                onPress={() => navigateModalTo(viewerIndex + 1)}
              >
                <IconChevronRight
                  size={18}
                  color={viewerIndex === items.length - 1 ? "#666" : "#fff"}
                />
              </Pressable>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

