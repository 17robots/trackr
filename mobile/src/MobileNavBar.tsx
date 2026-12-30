import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconSearch,
} from "./Icons";
import { useTheme } from "./theme";

export interface MobileNavBarProps {
  tabsOpen?: boolean;
  tabsCount: number;
  canGoBack: boolean;
  canGoForward: boolean;
  connected: boolean;
  pendingOfflineCount: number;
  hidden?: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onOpenCapture: () => void;
  onLongPressCapture?: () => void;
  onOpenSearch: () => void;
  onOpenTabs: () => void;
  onRetrySync?: () => void;
  isViewer?: boolean;
}

export const MobileNavBar = memo(function MobileNavBar({
  tabsOpen = false,
  tabsCount,
  canGoBack,
  canGoForward,
  connected,
  pendingOfflineCount,
  hidden,
  onGoBack,
  onGoForward,
  onOpenCapture,
  onLongPressCapture,
  onOpenSearch,
  onOpenTabs,
  onRetrySync,
  isViewer = false,
}: MobileNavBarProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [kbVisible, setKbVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const subShow = Keyboard.addListener(showEvent, () => setKbVisible(true));
    const subHide = Keyboard.addListener(hideEvent, () => setKbVisible(false));
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  if (hidden || kbVisible) return null;

  const showOfflineStrip = !connected || pendingOfflineCount > 0;
  const displayTabCount = tabsCount > 99 ? "99+" : String(Math.max(1, tabsCount));

  return (
    <View style={styles.wrap}>
      {showOfflineStrip && (
        <View
          style={[
            styles.offlineStrip,
            {
              backgroundColor: theme.accentBg,
              borderTopColor: theme.borderStrong,
            },
          ]}
        >
          <Text style={[styles.offlineTxt, { color: theme.text }]} numberOfLines={1}>
            {!connected
              ? pendingOfflineCount > 0
                ? `Offline · ${pendingOfflineCount} change${pendingOfflineCount === 1 ? "" : "s"} queued`
                : "Offline · showing cached notes"
              : `${pendingOfflineCount} offline change${pendingOfflineCount === 1 ? "" : "s"} waiting`}
          </Text>
          {onRetrySync && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                connected ? "Sync queued offline changes now" : "Retry server connection"
              }
              style={[
                styles.retryBtn,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.borderStrong,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onRetrySync();
              }}
            >
              <Text style={[styles.retryTxt, { color: theme.text }]}>
                {connected ? "Sync now" : "Retry"}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      <View
        style={[
          styles.rail,
          {
            backgroundColor: theme.sidebar,
            borderTopColor: theme.border,
            paddingBottom: Math.max(4, insets.bottom),
            paddingLeft: Math.max(12, insets.left),
            paddingRight: Math.max(12, insets.right),
          },
        ]}
      >
        {/* 1. Back */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Navigate back"
          accessibilityState={{ disabled: !canGoBack }}
          disabled={!canGoBack}
          hitSlop={4}
          style={({ pressed }) => [styles.railBtn, canGoBack && pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onGoBack();
          }}
        >
          <IconChevronLeft
            size={20}
            color={canGoBack ? theme.textSoft : theme.textDim}
            strokeWidth={1.95}
          />
        </Pressable>

        {/* 2. Forward */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Navigate forward"
          accessibilityState={{ disabled: !canGoForward }}
          disabled={!canGoForward}
          hitSlop={4}
          style={({ pressed }) => [styles.railBtn, canGoForward && pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onGoForward();
          }}
        >
          <IconChevronRight
            size={20}
            color={canGoForward ? theme.textSoft : theme.textDim}
            strokeWidth={1.95}
          />
        </Pressable>

        {/* 3. Quick Capture (+) — tap for instant editable note, long-press for full New Item picker */}
        {!isViewer && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New note"
            accessibilityHint={
              onLongPressCapture
                ? "Tap to create a blank note immediately. Long press to choose a template, collection, or location."
                : "Tap to create a blank note immediately"
            }
            hitSlop={4}
            delayLongPress={320}
            style={({ pressed }) => [styles.railBtn, pressed && styles.pressed]}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onOpenCapture();
            }}
            onLongPress={
              onLongPressCapture
                ? () => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    onLongPressCapture();
                  }
                : undefined
            }
          >
            <View
              style={[
                styles.plusRing,
                {
                  backgroundColor: theme.accentBg,
                  borderColor: theme.accentBorder,
                },
              ]}
            >
              <IconPlus size={17} color={theme.accent} strokeWidth={2.2} />
            </View>
          </Pressable>
        )}

        {/* 4. Search / Quick Switcher */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Search pages and commands"
          hitSlop={4}
          style={({ pressed }) => [styles.railBtn, pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenSearch();
          }}
        >
          <IconSearch size={19} color={theme.textSoft} strokeWidth={1.9} />
        </Pressable>

        {/* 5. Tabs Switcher ([N]) */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open tabs (${tabsCount})`}
          accessibilityState={{ selected: tabsOpen }}
          hitSlop={4}
          style={({ pressed }) => [styles.railBtn, pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenTabs();
          }}
        >
          {tabsOpen && (
            <View style={[styles.activeTick, { backgroundColor: theme.accent }]} />
          )}
          <View
            style={[
              styles.tabBox,
              { borderColor: tabsOpen ? theme.accent : theme.textSoft },
            ]}
          >
            <Text
              style={[
                styles.tabBoxTxt,
                { color: tabsOpen ? theme.accent : theme.textSoft },
              ]}
              numberOfLines={1}
            >
              {displayTabCount}
            </Text>
          </View>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
  },
  offlineStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderTopWidth: 1,
  },
  offlineTxt: {
    flex: 1,
    fontSize: 12,
    fontWeight: "500",
  },
  retryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  retryTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  rail: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingTop: 4,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  railBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    minWidth: 0,
  },
  activeTick: {
    position: "absolute",
    top: 0,
    width: 20,
    height: 2.5,
    borderRadius: 999,
  },
  pressed: {
    opacity: 0.68,
    transform: [{ scale: 0.92 }],
  },
  plusRing: {
    width: 30,
    height: 30,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBox: {
    minWidth: 21,
    height: 21,
    paddingHorizontal: 4,
    borderRadius: 6,
    borderWidth: 1.75,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBoxTxt: {
    fontSize: 10.5,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
});
