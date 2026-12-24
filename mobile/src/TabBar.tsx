import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "./BottomSheet";
import {
  IconCalendar,
  IconCheck,
  IconChevronLeft,
  IconDatabase,
  IconFileText,
  IconPlus,
  IconSidebar,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import { isCollectionPage, type TrackrNode } from "./types";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "offline";

export interface MobileTab {
  id: string;
  nodeId: number | null;
  backStack: number[];
}

export interface TabBarProps {
  tabs: MobileTab[];
  activeTabId: string;
  activeTitle: string;
  breadcrumbs: TrackrNode[];
  canGoBack: boolean;
  saveStatus: SaveStatus;
  resolveNode: (nodeId: number | null) => TrackrNode | null;
  onToggleSidebar: () => void;
  onGoBack: () => void;
  onOpenBreadcrumb: (node: TrackrNode) => void;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onRetryConnect?: () => void;
}

export function TabBar({
  tabs,
  activeTabId,
  activeTitle,
  breadcrumbs,
  canGoBack,
  saveStatus,
  resolveNode,
  onToggleSidebar,
  onGoBack,
  onOpenBreadcrumb,
  onActivateTab,
  onCloseTab,
  onNewTab,
  onRetryConnect,
}: TabBarProps) {
  const { theme } = useTheme();
  const [tabSheetOpen, setTabSheetOpen] = useState(false);
  const [crumbsOpen, setCrumbsOpen] = useState(false);

  const hasBackOrParent = canGoBack || breadcrumbs.length > 0;

  const handleBack = () => {
    void Haptics.selectionAsync();
    if (canGoBack) {
      onGoBack();
    } else if (breadcrumbs.length > 0) {
      onOpenBreadcrumb(breadcrumbs[breadcrumbs.length - 1]);
    }
  };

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
            borderBottomColor: theme.border,
          },
        ]}
      >
        {/* Left: Sidebar toggle + optional Back chevron */}
        <View style={styles.leftGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Toggle sidebar"
            onPress={() => {
              void Haptics.selectionAsync();
              onToggleSidebar();
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <IconSidebar size={16} color={theme.textSoft} />
          </Pressable>

          {hasBackOrParent && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              onPress={handleBack}
              hitSlop={8}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <IconChevronLeft size={17} color={theme.text} strokeWidth={2.2} />
            </Pressable>
          )}
        </View>

        {/* Center: Current tab/page title (tapping shows breadcrumbs if present) */}
        <Pressable
          style={styles.centerBtn}
          onPress={() => {
            if (breadcrumbs.length > 0) {
              void Haptics.selectionAsync();
              setCrumbsOpen(true);
            }
          }}
        >
          <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
            {activeTitle || "New tab"}
          </Text>
          {breadcrumbs.length > 0 && (
            <Text style={[styles.crumbHint, { color: theme.textMuted }]} numberOfLines={1}>
              {breadcrumbs.map((b) => b.title || "Untitled").join(" / ")}
            </Text>
          )}
        </Pressable>

        {/* Right: Save Status Pill + [N] Mobile Tab Count Box */}
        <View style={styles.rightGroup}>
          {saveStatus !== "idle" && (
            <Pressable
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

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open tabs (${tabs.length})`}
            onPress={() => {
              void Haptics.selectionAsync();
              setTabSheetOpen(true);
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.countBtn, pressed && styles.pressed]}
          >
            <View style={[styles.countBox, { borderColor: theme.textSoft }]}>
              <Text style={[styles.countTxt, { color: theme.textSoft }]}>{tabs.length}</Text>
            </View>
          </Pressable>
        </View>
      </View>

      {/* Tabs Switcher Bottom Sheet */}
      <BottomSheet
        visible={tabSheetOpen}
        onClose={() => setTabSheetOpen(false)}
        title={`Tabs (${tabs.length})`}
        maxHeightFraction={0.78}
        headerRight={
          <View style={styles.sheetHeaderActions}>
            <Pressable
              style={[styles.newTabBtn, { backgroundColor: theme.accent }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setTabSheetOpen(false);
                onNewTab();
              }}
            >
              <IconPlus size={13} color={theme.accentText} strokeWidth={2.3} />
              <Text style={[styles.newTabTxt, { color: theme.accentText }]}>New tab</Text>
            </Pressable>
            <Pressable
              style={[
                styles.doneBtn,
                { backgroundColor: theme.bgElevated, borderColor: theme.border },
              ]}
              onPress={() => setTabSheetOpen(false)}
            >
              <Text style={[styles.doneTxt, { color: theme.text }]}>Done</Text>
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
                style={[
                  styles.tabRow,
                  {
                    backgroundColor: active ? theme.surfaceHover : "transparent",
                    borderColor: active ? theme.borderStrong : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onActivateTab(tab.id);
                  setTabSheetOpen(false);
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
                  style={styles.closeBtn}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    onCloseTab(tab.id);
                    if (tabs.length <= 1) setTabSheetOpen(false);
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
              style={[
                styles.tabRow,
                {
                  backgroundColor: theme.bg,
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
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  leftGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  rightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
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
  countBtn: {
    minWidth: 34,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  countBox: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 4,
    borderRadius: 6,
    borderWidth: 1.7,
    alignItems: "center",
    justifyContent: "center",
  },
  countTxt: {
    fontSize: 11.5,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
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
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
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
