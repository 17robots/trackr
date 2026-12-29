import * as Haptics from "expo-haptics";
import React, { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "./theme";

/**
 * Keeps BottomSheet-backed modals mounted briefly after close so exit animations
 * finish smoothly, while staying completely unmounted when closed (zero closed-sheet work).
 */
export function useSheetMounted(open: boolean, closeDelayMs = 220): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => setMounted(false), closeDelayMs);
    return () => clearTimeout(timer);
  }, [open, closeDelayMs]);
  return open || mounted;
}

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  /** Max sheet height as fraction of viewport (default 0.86). */
  maxHeightFraction?: number;
  /** Fixed height as fraction of viewport when using FlatList inside. */
  heightFraction?: number;
  avoidKeyboard?: boolean;
  /** Render inline inside an absolute-fill View instead of a native Modal (avoids iOS stacked-Modal freezes). */
  inline?: boolean;
  /** Hide the bottom hairline border under the header for seamless note-canvas sheets. */
  headerBorderless?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

interface OverlayEntry {
  node: React.ReactNode;
  onClose: () => void;
}

class BottomSheetOverlayStore {
  private map = new Map<string, OverlayEntry>();
  private listeners = new Set<() => void>();

  set(id: string, entry: OverlayEntry | null) {
    if (entry === null) {
      if (!this.map.has(id)) return;
      this.map.delete(id);
    } else {
      this.map.set(id, entry);
    }
    for (const fn of this.listeners) fn();
  }

  entries(): Array<[string, OverlayEntry]> {
    return Array.from(this.map.entries());
  }

  topOnClose(): (() => void) | null {
    let last: OverlayEntry | null = null;
    for (const entry of this.map.values()) last = entry;
    return last ? last.onClose : null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

const BottomSheetHostContext = createContext<BottomSheetOverlayStore | null>(null);

function BottomSheetOverlayOutlet({ store }: { store: BottomSheetOverlayStore }) {
  const [, setTick] = useState(0);
  useEffect(() => store.subscribe(() => setTick((t) => t + 1)), [store]);
  const entries = store.entries();
  if (entries.length === 0) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {entries.map(([id, entry]) => (
        <React.Fragment key={id}>{entry.node}</React.Fragment>
      ))}
    </View>
  );
}

export function BottomSheet({
  visible,
  onClose,
  title,
  headerLeft,
  headerRight,
  maxHeightFraction = 0.86,
  heightFraction,
  avoidKeyboard = true,
  inline = false,
  headerBorderless = false,
  contentStyle,
  children,
}: BottomSheetProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const isTablet = screenW >= 768;
  const parentHost = useContext(BottomSheetHostContext);
  const overlayId = useId();
  const localHostRef = useRef<BottomSheetOverlayStore | null>(null);
  if (!inline && !parentHost && !localHostRef.current) {
    localHostRef.current = new BottomSheetOverlayStore();
  }
  const hostIntoParent = !inline && parentHost !== null;
  const effectiveInline = inline || hostIntoParent;
  const [rendered, setRendered] = useState(visible);
  const renderedRef = useRef(visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Always start progress at 0 so conditionally mounted sheets animate in smoothly instead of popping.
  const progress = useRef(new Animated.Value(0)).current;
  const dragY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      renderedRef.current = true;
      setRendered(true);
      dragY.setValue(0);
      progress.stopAnimation();
      Animated.spring(progress, {
        toValue: 1,
        useNativeDriver: true,
        damping: 26,
        stiffness: 290,
        mass: 0.78,
      }).start();
    } else if (renderedRef.current) {
      progress.stopAnimation();
      Animated.timing(progress, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          renderedRef.current = false;
          setRendered(false);
        }
      });
    }
  }, [visible, progress, dragY]);

  // Register Android hardware Back button handler when rendered inline (non-Modal)
  useEffect(() => {
    if (!inline || !visible) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [inline, visible]);

  const snapDragBack = useRef(() => {
    Animated.spring(dragY, {
      toValue: 0,
      useNativeDriver: true,
      damping: 24,
      stiffness: 280,
    }).start();
  }).current;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx) * 1.2,
      onPanResponderMove: (_evt, g) => {
        if (g.dy > 0) dragY.setValue(g.dy);
      },
      onPanResponderRelease: (_evt, g) => {
        if (g.dy > 75 || g.vy > 0.65) {
          void Haptics.selectionAsync();
          onCloseRef.current();
          // If onClose was intercepted (e.g., Discard Draft confirmation alert where user taps
          // "Keep editing"), visible stays true—spring back to resting position so the sheet
          // never gets stranded mid-screen.
          setTimeout(() => {
            if (visibleRef.current) {
              snapDragBack();
            }
          }, 80);
        } else {
          snapDragBack();
        }
      },
      onPanResponderTerminate: () => {
        snapDragBack();
      },
    }),
  ).current;

  const hasHeader = Boolean(title || headerLeft || headerRight);
  const safeMaxH = Math.max(240, screenH - insets.top - 12);
  const maxH = Math.min(Math.round(screenH * maxHeightFraction), safeMaxH);
  const fixedH = heightFraction
    ? Math.min(Math.round(screenH * heightFraction), safeMaxH)
    : undefined;
  const slideDistance = Math.max(fixedH ?? maxH, Math.round(screenH * 0.85));

  const slideTranslate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [slideDistance, 0],
  });

  const backdropOpacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });

  const sheetBody = rendered ? (
    <Animated.View
      style={[
        styles.sheet,
        {
          backgroundColor: theme.mode === "light" ? theme.surface : theme.bgElevated,
          borderTopColor: theme.border,
          maxHeight: maxH,
          height: fixedH,
          maxWidth: isTablet ? 620 : undefined,
          alignSelf: isTablet ? "center" : undefined,
          borderTopLeftRadius: isTablet ? 18 : 14,
          borderTopRightRadius: isTablet ? 18 : 14,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          paddingBottom: Math.max(14, insets.bottom + 8),
          transform: [{ translateY: Animated.add(slideTranslate, dragY) }],
        },
        contentStyle,
      ]}
    >
      {/* Drag Handle */}
      <View
        {...panResponder.panHandlers}
        style={styles.handleZone}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Drag down to close sheet"
      >
        <View
          style={[
            styles.handlePill,
            {
              backgroundColor:
                theme.mode === "light"
                  ? "rgba(55, 53, 47, 0.22)"
                  : "rgba(255, 255, 255, 0.22)",
            },
          ]}
        />
      </View>

      {hasHeader && (
        <View
          {...panResponder.panHandlers}
          style={[
            styles.header,
            headerBorderless
              ? { borderBottomWidth: 0, paddingBottom: 6 }
              : { borderBottomColor: theme.border },
          ]}
        >
          {headerLeft ? <View style={styles.headerSide}>{headerLeft}</View> : null}
          {title ? (
            <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
              {title}
            </Text>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {headerRight ? <View style={styles.headerSide}>{headerRight}</View> : null}
        </View>
      )}

      {children}
    </Animated.View>
  ) : null;

  const content = rendered ? (
    <View style={effectiveInline ? styles.inlineRoot : styles.root}>
      <Animated.View
        style={[
          styles.backdrop,
          {
            backgroundColor: theme.backdrop,
            opacity: backdropOpacity,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title ? `Dismiss ${title}` : "Dismiss sheet"}
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
      </Animated.View>

      {avoidKeyboard ? (
        <KeyboardAvoidingView
          style={styles.kav}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          pointerEvents="box-none"
        >
          {sheetBody}
        </KeyboardAvoidingView>
      ) : (
        <View style={styles.kav} pointerEvents="box-none">
          {sheetBody}
        </View>
      )}
    </View>
  ) : null;

  const hostedActiveRef = useRef(false);
  useEffect(() => {
    if (!hostIntoParent || !parentHost) return;
    if (!rendered || !content) {
      if (hostedActiveRef.current) {
        hostedActiveRef.current = false;
        parentHost.set(overlayId, null);
      }
      return;
    }
    hostedActiveRef.current = true;
    parentHost.set(overlayId, {
      node: content,
      onClose: () => onCloseRef.current(),
    });
  }, [hostIntoParent, parentHost, overlayId, rendered, visible, title, headerLeft, headerRight, children, theme, screenW, screenH, insets.left, insets.right, insets.bottom, maxHeightFraction, heightFraction, avoidKeyboard, headerBorderless, contentStyle]);

  useEffect(() => {
    if (!hostIntoParent || !parentHost) return;
    return () => {
      parentHost.set(overlayId, null);
    };
  }, [hostIntoParent, parentHost, overlayId]);

  if (!rendered) return null;

  if (hostIntoParent) {
    return null;
  }

  if (inline) {
    return content;
  }

  const hostStore = localHostRef.current!;

  return (
    <Modal
      visible={rendered}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => {
        const nestedClose = hostStore.topOnClose();
        if (nestedClose) {
          nestedClose();
        } else {
          onCloseRef.current();
        }
      }}
    >
      <BottomSheetHostContext.Provider value={hostStore}>
        {content}
        <BottomSheetOverlayOutlet store={hostStore} />
      </BottomSheetHostContext.Provider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  inlineRoot: {
    ...StyleSheet.absoluteFill,
    justifyContent: "flex-end",
    zIndex: 999,
    elevation: 24,
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  kav: {
    flex: 1,
    width: "100%",
    justifyContent: "flex-end",
  },
  sheet: {
    width: "100%",
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.42,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -6 },
    elevation: 16,
  },
  handleZone: {
    alignItems: "center",
    paddingTop: 8,
    paddingBottom: 6,
  },
  handlePill: {
    width: 36,
    height: 4,
    borderRadius: 999,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerSide: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: "600",
  },
});
