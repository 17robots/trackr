import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconDailyNav, IconPagesNav, IconPlus, IconSearch } from "./Icons";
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
  onOpenDaily?: () => void;
  onOpenVault: () => void;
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
  onOpenDaily,
  onOpenVault,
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
            paddingBottom: Math.max(6, insets.bottom),
          },
        ]}
      >
        {/* 1. Pages */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Pages"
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
              size={19}
              color={drawerOpen ? theme.accent : theme.textMuted}
              strokeWidth={1.9}
            />
          </View>
          <Text
            style={[
              styles.label,
              { color: drawerOpen ? theme.accent : theme.textMuted },
            ]}
            numberOfLines={1}
          >
            Pages
          </Text>
        </Pressable>

        {/* 2. Search */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Search"
          style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenSearch();
          }}
        >
          <View style={styles.iconSlot}>
            <IconSearch size={19} color={theme.textMuted} strokeWidth={1.9} />
          </View>
          <Text style={[styles.label, { color: theme.textMuted }]} numberOfLines={1}>
            Search
          </Text>
        </Pressable>

        {/* 3. Capture (center accent pill) */}
        {!isViewer && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quick Capture"
            style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onOpenCapture();
            }}
          >
            <View style={[styles.capturePill, { backgroundColor: theme.accent }]}>
              <IconPlus size={16} color={theme.accentText} strokeWidth={2.4} />
            </View>
            <Text style={[styles.label, { color: theme.text }]} numberOfLines={1}>
              Capture
            </Text>
          </Pressable>
        )}

        {/* 4. Daily */}
        {Boolean(onOpenDaily) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Daily Note"
            style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenDaily?.();
            }}
          >
            <View style={styles.iconSlot}>
              <IconDailyNav size={19} color={theme.textMuted} strokeWidth={1.9} />
            </View>
            <Text style={[styles.label, { color: theme.textMuted }]} numberOfLines={1}>
              Daily
            </Text>
          </Pressable>
        )}

        {/* 5. Vault / Workspace */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Vaults and Settings"
          style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenVault();
          }}
        >
          <View style={styles.iconSlot}>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: connected ? theme.ok : theme.textMuted,
                },
                connected && {
                  shadowColor: theme.ok,
                  shadowOpacity: 0.55,
                  shadowRadius: 5,
                  shadowOffset: { width: 0, height: 0 },
                },
              ]}
            />
          </View>
          <Text style={[styles.label, { color: theme.textMuted }]} numberOfLines={1}>
            {vaultName || "Vault"}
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
    paddingTop: 6,
    paddingHorizontal: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  navBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    minHeight: 44,
    paddingVertical: 3,
    paddingHorizontal: 2,
    borderRadius: 10,
    minWidth: 0,
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.95 }],
  },
  iconSlot: {
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  capturePill: {
    width: 38,
    height: 24,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: 10,
    fontWeight: "500",
    lineHeight: 12,
    maxWidth: "100%",
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
  },
});
