import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconDailyNav, IconLayers, IconPagesNav, IconPlus, IconSearch } from "./Icons";
import { useTheme } from "./theme";

export interface MobileNavBarProps {
  drawerOpen: boolean;
  connected: boolean;
  pendingOfflineCount: number;
  vaultName: string;
  hidden?: boolean;
  onToggleDrawer: () => void;
  onOpenSearch: () => void;
  onOpenCapture: () => void;
  onOpenVault: () => void;
  onOpenDaily?: () => void;
  onRetrySync?: () => void;
  isViewer?: boolean;
}

export function MobileNavBar({
  drawerOpen,
  connected,
  pendingOfflineCount,
  vaultName,
  hidden,
  onToggleDrawer,
  onOpenSearch,
  onOpenCapture,
  onOpenVault,
  onOpenDaily,
  onRetrySync,
  isViewer = false,
}: MobileNavBarProps) {
  const { theme, dailyNotesEnabled } = useTheme();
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
              accessibilityLabel={connected ? "Sync queued offline changes now" : "Retry server connection"}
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
          styles.bar,
          {
            backgroundColor: theme.sidebar,
            borderTopColor: theme.border,
            paddingBottom: Math.max(4, insets.bottom),
            paddingLeft: Math.max(12, insets.left),
            paddingRight: Math.max(12, insets.right),
          },
        ]}
      >
        {/* 1. Pages / Sidebar */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={drawerOpen ? "Close Pages sidebar" : "Open Pages sidebar"}
          accessibilityState={{ selected: drawerOpen }}
          style={({ pressed }) => [
            styles.navBtn,
            drawerOpen && { backgroundColor: theme.accentBg },
            pressed && styles.pressed,
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            onToggleDrawer();
          }}
        >
          <View style={styles.iconSlot}>
            <IconPagesNav
              size={20}
              color={drawerOpen ? theme.accent : theme.textMuted}
              strokeWidth={1.85}
            />
          </View>
          <Text
            style={[
              styles.navLabel,
              { color: drawerOpen ? theme.accent : theme.textMuted },
            ]}
            numberOfLines={1}
          >
            Pages
          </Text>
        </Pressable>

        {/* 2. Today's Daily Note (shown when Daily Notes setting is enabled) */}
        {dailyNotesEnabled && onOpenDaily && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Today's Daily Note"
            style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenDaily();
            }}
          >
            <View style={styles.iconSlot}>
              <IconDailyNav size={20} color={theme.textMuted} strokeWidth={1.85} />
            </View>
            <Text style={[styles.navLabel, { color: theme.textMuted }]} numberOfLines={1}>
              Today
            </Text>
          </Pressable>
        )}

        {/* 3. Capture (center accent pill) */}
        {!isViewer && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quick Capture new note, task, or item"
            style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onOpenCapture();
            }}
          >
            <View style={[styles.capturePill, { backgroundColor: theme.accent }]}>
              <IconPlus size={16} color={theme.accentText} strokeWidth={2.4} />
            </View>
            <Text style={[styles.navLabel, { color: theme.accent }]} numberOfLines={1}>
              Capture
            </Text>
          </Pressable>
        )}

        {/* 4. Search / Quick Switcher */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Search pages and commands"
          style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenSearch();
          }}
        >
          <View style={styles.iconSlot}>
            <IconSearch size={20} color={theme.textMuted} strokeWidth={1.85} />
          </View>
          <Text style={[styles.navLabel, { color: theme.textMuted }]} numberOfLines={1}>
            Search
          </Text>
        </Pressable>

        {/* 5. Vault & Settings (with live connection indicator dot) */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            vaultName
              ? `${vaultName} — Vaults and Settings (${connected ? "connected" : "offline"})`
              : `Vaults and Settings (${connected ? "connected" : "offline"})`
          }
          style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenVault();
          }}
        >
          <View style={styles.iconSlot}>
            <IconLayers size={19} color={theme.textMuted} strokeWidth={1.85} />
            <View
              style={[
                styles.statusDotBadge,
                {
                  backgroundColor: connected ? theme.ok : theme.textDim,
                  borderColor: theme.sidebar,
                },
              ]}
            />
          </View>
          <Text style={[styles.navLabel, { color: theme.textMuted }]} numberOfLines={1}>
            {vaultName || "Vaults"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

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
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: 4,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  navBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    paddingVertical: 4,
    paddingHorizontal: 2,
    borderRadius: 10,
    minWidth: 0,
    gap: 2,
  },
  navLabel: {
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.15,
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.95 }],
  },
  iconSlot: {
    position: "relative",
    width: 26,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  capturePill: {
    width: 36,
    height: 24,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  statusDotBadge: {
    position: "absolute",
    top: 3,
    right: 2,
    width: 7,
    height: 7,
    borderRadius: 999,
    borderWidth: 1.5,
  },
});
