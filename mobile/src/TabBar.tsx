import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheet } from "./BottomSheet";
import {
  IconCalendar,
  IconCheck,
  IconDatabase,
  IconFileText,
  IconPlus,
  IconSidebar,
  IconX,
} from "./Icons";
import type { MobileTab } from "./tabHistory";
import { useTheme } from "./theme";
import { isCollectionPage, type TrackrNode } from "./types";

export type { MobileTab } from "./tabHistory";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "offline";

export interface TabBarProps {
  tabs: MobileTab[];
  activeTabId: string;
  activeTitle: string;
  breadcrumbs: TrackrNode[];
  saveStatus: SaveStatus;
  isPageOpen?: boolean;
  titleScrolledPast?: boolean;
  headerRightControls?: React.ReactNode;
  tabsSheetOpen: boolean;
  onCloseTabsSheet: () => void;
  resolveNode: (nodeId: number | null) => TrackrNode | null;
  onToggleSidebar: () => void;
  onOpenBreadcrumb: (node: TrackrNode) => void;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs?: (keepTabId: string) => void;
  onNewTab: () => void;
  onRetryConnect?: () => void;
  onScrollToTop?: () => void;
}

export function TabBar({
  tabs,
  activeTabId,
  activeTitle,
  breadcrumbs,
  saveStatus,
  isPageOpen = false,
  titleScrolledPast = false,
  headerRightControls,
  tabsSheetOpen,
  onCloseTabsSheet,
  resolveNode,
  onToggleSidebar,
  onOpenBreadcrumb,
  onActivateTab,
  onCloseTab,
  onCloseOtherTabs,
  onNewTab,
  onRetryConnect,
  onScrollToTop,
}: TabBarProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [crumbsOpen, setCrumbsOpen] = useState(false);

  const renderTabIcon = (node: TrackrNode | null, active: boolean) => {
    const color = active ? theme.accent : theme.textMuted;
    if (!node) return <IconPlus size={15} color={color} />;
    if (isCollectionPage(node)) return <IconDatabase size={15} color={color} />;
    if (/^\d{4}-\d{2}-\d{2}$/.test((node.title || "").trim())) {
      return <IconCalendar size={15} color={color} />;
    }
    return <IconFileText size={15} color={color} />;
  };

  return (
    <>
      <View
        style={[
          styles.bar,
          {
            backgroundColor: theme.bg,
            paddingLeft: Math.max(8, insets.left),
            paddingRight: Math.max(8, insets.right),
            borderBottomWidth: titleScrolledPast ? StyleSheet.hairlineWidth : 0,
            borderBottomColor: theme.border,
          },
        ]}
      >
        {/* Left: Pages sidebar toggle */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle sidebar"
          onPress={() => {
            void Haptics.selectionAsync();
            onToggleSidebar();
          }}
          hitSlop={4}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <IconSidebar size={17} color={theme.textSoft} />
        </Pressable>

        {/* Center: Sticky page title when scrolled past title, quiet parent breadcrumb otherwise */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            titleScrolledPast && activeTitle
              ? `${activeTitle} — scroll to top`
              : breadcrumbs.length > 0
                ? "Show page path"
                : activeTitle || "New tab"
          }
          style={styles.centerBtn}
          disabled={!titleScrolledPast && breadcrumbs.length === 0}
          onPress={() => {
            if (titleScrolledPast && onScrollToTop) {
              void Haptics.selectionAsync();
              onScrollToTop();
            } else if (breadcrumbs.length > 0) {
              void Haptics.selectionAsync();
              setCrumbsOpen(true);
            }
          }}
        >
          {isPageOpen ? (
            titleScrolledPast && activeTitle ? (
              <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
                {activeTitle}
              </Text>
            ) : breadcrumbs.length > 0 ? (
              <Text style={[styles.crumbTitle, { color: theme.textMuted }]} numberOfLines={1}>
                {breadcrumbs.map((b) => b.title || "Untitled").join(" / ")}
              </Text>
            ) : null
          ) : (
            <>
              <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
                {activeTitle || "New tab"}
              </Text>
              {breadcrumbs.length > 0 && (
                <Text style={[styles.crumbHint, { color: theme.textMuted }]} numberOfLines={1}>
                  {breadcrumbs.map((b) => b.title || "Untitled").join(" / ")}
                </Text>
              )}
            </>
          )}
        </Pressable>

        {/* Right: Save Status Pill + Page Controls (Edit, Inspector, ⋯) */}
        <View style={styles.rightGroup}>
          {saveStatus !== "idle" && (
            <Pressable
              accessibilityRole={saveStatus === "offline" && onRetryConnect ? "button" : "text"}
              accessibilityLabel={`Save status: ${saveStatus}`}
              disabled={saveStatus !== "offline" || !onRetryConnect}
              onPress={() => {
                void Haptics.selectionAsync();
                onRetryConnect?.();
              }}
              style={[
                styles.savePill,
                {
                  backgroundColor:
                    saveStatus === "offline"
                      ? theme.warnBg
                      : saveStatus === "error"
                        ? theme.errBg
                        : saveStatus === "saved"
                          ? theme.okBg
                          : theme.pillBg,
                  borderColor:
                    saveStatus === "offline"
                      ? theme.warn
                      : saveStatus === "error"
                        ? theme.err
                        : "transparent",
                },
              ]}
            >
              {saveStatus === "saved" && <IconCheck size={11} color={theme.ok} />}
              <Text
                style={[
                  styles.savePillTxt,
                  {
                    color:
                      saveStatus === "saving"
                        ? theme.textSoft
                        : saveStatus === "saved"
                          ? theme.ok
                          : saveStatus === "offline"
                            ? theme.warn
                            : theme.err,
                  },
                ]}
                numberOfLines={1}
              >
                {saveStatus === "saving"
                  ? "Saving…"
                  : saveStatus === "saved"
                    ? "Saved"
                    : saveStatus === "offline"
                      ? "Offline"
                      : "Failed"}
              </Text>
            </Pressable>
          )}

          {headerRightControls}
        </View>
      </View>

      {/* Tabs Switcher Bottom Sheet (opened from the bottom utility rail) */}
      <BottomSheet
        visible={tabsSheetOpen}
        onClose={onCloseTabsSheet}
        title={`Tabs (${tabs.length})`}
        maxHeightFraction={0.78}
        headerRight={
          <View style={styles.sheetHeaderActions}>
            {tabs.length > 1 && onCloseOtherTabs && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close other tabs"
                style={({ pressed }) => [
                  styles.doneBtn,
                  { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
                ]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onCloseOtherTabs(activeTabId);
                }}
              >
                <Text style={[styles.doneTxt, { color: theme.textMuted }]}>Close others</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open new tab"
              style={({ pressed }) => [
                styles.newTabBtn,
                { backgroundColor: theme.accent, opacity: pressed ? 0.8 : 1 },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onCloseTabsSheet();
                onNewTab();
              }}
            >
              <IconPlus size={13} color={theme.accentText} strokeWidth={2.3} />
              <Text style={[styles.newTabTxt, { color: theme.accentText }]}>New tab</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close tabs sheet"
              style={({ pressed }) => [
                styles.doneBtn,
                { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
              ]}
              onPress={onCloseTabsSheet}
            >
              <Text style={[styles.doneTxt, { color: theme.accent, fontWeight: "600" }]}>Done</Text>
            </Pressable>
          </View>
        }
      >
        <ScrollView contentContainerStyle={styles.tabList}>
          {tabs.map((tab) => {
            const node = resolveNode(tab.nodeId);
            const active = tab.id === activeTabId;
            const title = node ? node.title || "Untitled" : "New tab";
            return (
              <Pressable
                key={tab.id}
                style={({ pressed }) => [
                  styles.tabRow,
                  {
                    backgroundColor: active || pressed ? theme.surfaceHover : "transparent",
                    borderColor: active ? theme.borderStrong : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onActivateTab(tab.id);
                  onCloseTabsSheet();
                }}
              >
                <View style={styles.tabIcon}>{renderTabIcon(node, active)}</View>
                <Text style={[styles.tabTitle, { color: theme.text }]} numberOfLines={1}>
                  {title}
                </Text>
                {active && (
                  <Text style={[styles.currentBadge, { color: theme.accent }]}>Current</Text>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Close ${title}`}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.closeBtn,
                    pressed && { opacity: 0.6 },
                  ]}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    onCloseTab(tab.id);
                    if (tabs.length <= 1) onCloseTabsSheet();
                  }}
                >
                  <IconX size={16} color={theme.textMuted} />
                </Pressable>
              </Pressable>
            );
          })}
        </ScrollView>
      </BottomSheet>

      {/* Breadcrumbs Bottom Sheet */}
      <BottomSheet
        visible={crumbsOpen}
        onClose={() => setCrumbsOpen(false)}
        title="Page path"
        maxHeightFraction={0.55}
      >
        <ScrollView contentContainerStyle={styles.tabList}>
          {breadcrumbs.map((crumb, idx) => (
            <Pressable
              key={crumb.id}
              style={({ pressed }) => [
                styles.tabRow,
                {
                  backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                  borderColor: theme.border,
                  marginLeft: Math.min(idx * 10, 40),
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setCrumbsOpen(false);
                onOpenBreadcrumb(crumb);
              }}
            >
              <IconFileText size={15} color={theme.textMuted} />
              <Text style={[styles.tabTitle, { color: theme.text }]} numberOfLines={1}>
                {crumb.title || "Untitled"}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 44,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    gap: 4,
  },
  rightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.7,
    transform: [{ scale: 0.94 }],
  },
  centerBtn: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 4,
    justifyContent: "center",
  },
  title: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  crumbTitle: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  crumbHint: {
    fontSize: 10.5,
    marginTop: 1,
  },
  savePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  savePillTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  sheetHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  newTabBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  newTabTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  doneBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 7,
  },
  doneTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  tabList: {
    padding: 12,
    gap: 6,
  },
  tabRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabIcon: {
    width: 20,
    alignItems: "center",
  },
  tabTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "500",
  },
  currentBadge: {
    fontSize: 11,
    fontWeight: "600",
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
});
