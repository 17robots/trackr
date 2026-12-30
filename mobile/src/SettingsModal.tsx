import * as Haptics from "expo-haptics";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import { clearOfflineCache, getOfflineCacheStats } from "./cache";
import { pickReachableServerUrl } from "./hosts";
import { IntegrationsHubView } from "./IntegrationsHubView";
import { MobilePublishedSitesHub } from "./PublishStudioView";
import { clearMutationQueue } from "./syncEngine";
import {
  IconCheck,
  IconDatabase,
  IconDownload,
  IconEdit,
  IconGlobe,
  IconLogout,
  IconPlus,
  IconRefresh,
  IconServer,
  IconShield,
  IconSliders,
  IconTrash,
  IconZap,
} from "./Icons";
import {
  getEditorFontFamily,
  MOBILE_THEMES,
  MOBILE_THEME_LIST,
  MONO_FONT_FAMILY,
  useTheme,
  type MobileEditorFont,
  type MobileLineHeight,
  type MobileUiScale,
} from "./theme";
import type { SavedServer, ServerVault, Workspace } from "./types";

export interface SettingsModalProps {
  visible: boolean;
  servers: SavedServer[];
  activeServer: SavedServer | null;
  workspaces?: Workspace[];
  activeWorkspace?: Workspace | null;
  activeWsId?: number;
  connected: boolean;
  onClose: () => void;
  onSelectServer: (server: SavedServer) => void;
  onSwitchVault: (vault: ServerVault) => void;
  onSelectWorkspace?: (ws: Workspace) => void;
  onCreateWorkspace?: (name: string) => Promise<void>;
  onRenameWorkspace?: (ws: Workspace, nextName: string) => Promise<void>;
  onDeleteWorkspace?: (ws: Workspace) => Promise<void>;
  onAddServer: () => void;
  onRemoveServer: (serverId: string) => void;
  onServerUrlUpdated: (serverId: string, url: string) => void;
  onUpdateServerUrls?: (serverId: string, urls: string[]) => Promise<void>;
  onToggleCleartextFallback?: (serverId: string, allow: boolean) => void;
  onOpenServerAdmin?: () => void;
  onCacheCleared: () => void;
  onDownloadVaultOffline?: () => Promise<{ downloaded: number }>;
  pendingOfflineCount?: number;
  pendingByVault?: Record<string, number>;
  conflictsByVault?: Record<string, number>;
  totalServerPendingCount?: number;
  onSyncAllVaults?: () => void;
  onPendingEditsCleared?: () => void;
  isViewer?: boolean;
}

function formatCacheBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const UI_SCALES: { id: MobileUiScale; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "comfortable", label: "Comfortable" },
  { id: "spacious", label: "Spacious" },
];

const EDITOR_FONTS: { id: MobileEditorFont; label: string }[] = [
  { id: "sans", label: "Sans" },
  { id: "serif", label: "Serif" },
  { id: "mono", label: "Mono" },
];

const LINE_HEIGHTS: { id: MobileLineHeight; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "normal", label: "Normal" },
  { id: "relaxed", label: "Relaxed" },
];

export function SettingsModal({
  visible,
  servers,
  activeServer,
  workspaces = [],
  activeWorkspace,
  activeWsId,
  connected,
  onClose,
  onSelectServer,
  onSwitchVault,
  onSelectWorkspace,
  onCreateWorkspace,
  onRenameWorkspace,
  onDeleteWorkspace,
  onAddServer,
  onRemoveServer,
  onServerUrlUpdated,
  onUpdateServerUrls,
  onToggleCleartextFallback,
  onOpenServerAdmin,
  onCacheCleared,
  onDownloadVaultOffline,
  pendingOfflineCount = 0,
  pendingByVault = {},
  conflictsByVault = {},
  totalServerPendingCount = 0,
  onSyncAllVaults,
  onPendingEditsCleared,
  isViewer = false,
}: SettingsModalProps) {
  const {
    theme,
    themeId,
    setThemeId,
    uiScale,
    setUiScale,
    editorFont,
    setEditorFont,
    editorLineHeight,
    setEditorLineHeight,
    dailyNotesEnabled,
    setDailyNotesEnabled,
  } = useTheme();
  const [pinging, setPinging] = useState(false);
  const [pingNote, setPingNote] = useState("");
  const [cacheStats, setCacheStats] = useState<{
    fileCount: number;
    totalBytes?: number;
    bodyCount?: number;
    imageCount?: number;
  }>({ fileCount: 0 });
  const [downloadingOffline, setDownloadingOffline] = useState(false);
  const [offlineDownloadMsg, setOfflineDownloadMsg] = useState("");
  const [editingFallbackUrl, setEditingFallbackUrl] = useState(false);
  const [fallbackUrlDraft, setFallbackUrlDraft] = useState("");
  const [newWsName, setNewWsName] = useState("");
  const [renamingWsId, setRenamingWsId] = useState<number | null>(null);
  const [renameWsDraft, setRenameWsDraft] = useState("");
  const [wsBusy, setWsBusy] = useState(false);
  const [settingsTab, setSettingsTab] = useState<
    "appearance" | "account" | "storage" | "workspaces" | "servers" | "publish" | "integrations"
  >("appearance");
  const tabScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const bodyScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const tabLayoutsRef = useRef<Record<string, { x: number; width: number }>>({});
  const tabBarWidthRef = useRef(0);
  const deferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (deferTimerRef.current) {
        clearTimeout(deferTimerRef.current);
        deferTimerRef.current = null;
      }
    };
  }, []);

  const selectSettingsTab = (
    next: "appearance" | "account" | "storage" | "workspaces" | "servers" | "publish" | "integrations",
  ) => {
    void Haptics.selectionAsync();
    setSettingsTab(next);
    bodyScrollRef.current?.scrollTo({ y: 0, animated: false });
    const layout = tabLayoutsRef.current[next];
    if (layout && tabBarWidthRef.current > 0) {
      const targetX = Math.max(0, layout.x - (tabBarWidthRef.current - layout.width) / 2);
      tabScrollRef.current?.scrollTo({ x: targetX, animated: true });
    }
  };

  // Defer modal-to-modal handoffs on iOS so the closing <Modal> finishes dismissing before opening the next one.
  const closeThen = (fn: () => void) => {
    onClose();
    if (Platform.OS === "ios") {
      if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
      deferTimerRef.current = setTimeout(() => {
        deferTimerRef.current = null;
        fn();
      }, 260);
    } else {
      fn();
    }
  };

  const refreshCacheStats = () => {
    void Promise.resolve(getOfflineCacheStats())
      .then((stats) => {
        if (stats && typeof stats.fileCount === "number") {
          setCacheStats(stats);
        }
      })
      .catch(() => {});
  };

  // MOB-BUG-11: Refresh offline cache stats whenever modal becomes visible
  useEffect(() => {
    if (visible) {
      refreshCacheStats();
      setOfflineDownloadMsg("");
      setEditingFallbackUrl(false);
    }
  }, [visible]);

  const handlePing = async () => {
    if (!activeServer) return;
    setPinging(true);
    setPingNote("");
    try {
      const best = await pickReachableServerUrl(
        activeServer.urls,
        activeServer.token || undefined,
        {
          currentUrl: activeServer.activeUrl,
          allowHttpDowngrade: Boolean(activeServer.allowCleartextFallback),
        },
      );
      if (!best) {
        setPingNote("Unreachable on Tailscale or LAN.");
      } else {
        onServerUrlUpdated(activeServer.id, best.url);
        setPingNote(`Connected to ${best.url} (${best.latencyMs}ms)`);
      }
    } finally {
      setPinging(false);
    }
  };

  // UX-07: Only clear read-only offline caches here; never wipe unsynced offline mutations!
  const executeClearCache = async () => {
    const n = await clearOfflineCache();
    refreshCacheStats();
    onCacheCleared();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const preservedNote =
      pendingOfflineCount > 0
        ? `\n\nYour ${pendingOfflineCount} unsynced offline edit${pendingOfflineCount === 1 ? "" : "s"} were preserved.`
        : "";
    Alert.alert(
      "Offline Cache Cleared",
      `Removed ${n} cached file${n === 1 ? "" : "s"}.${preservedNote}`,
    );
  };

  const handleClearCache = () => {
    const sizeNote =
      cacheStats.totalBytes !== undefined
        ? `${formatCacheBytes(cacheStats.totalBytes)} (${cacheStats.fileCount} file${cacheStats.fileCount === 1 ? "" : "s"})`
        : `${cacheStats.fileCount} cached file${cacheStats.fileCount === 1 ? "" : "s"}`;
    const unsyncedNote =
      pendingOfflineCount > 0
        ? `\n\nYour ${pendingOfflineCount} unsynced offline edit${pendingOfflineCount === 1 ? "" : "s"} will be kept, but cached offline page copies will need to be re-downloaded when online.`
        : "\n\nDownloaded offline page copies and images will need a network connection to reload.";
    Alert.alert(
      "Clear Offline Cache?",
      `Remove ${sizeNote} of cached offline copies from this device?${unsyncedNote}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear Cache",
          style: "destructive",
          onPress: () => {
            void executeClearCache();
          },
        },
      ],
    );
  };

  const handleDownloadOffline = async () => {
    if (!onDownloadVaultOffline || downloadingOffline) return;
    setDownloadingOffline(true);
    setOfflineDownloadMsg("");
    try {
      const res = await onDownloadVaultOffline();
      refreshCacheStats();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setOfflineDownloadMsg(
        `Saved ${res.downloaded} page${res.downloaded === 1 ? "" : "s"} for offline reading.`,
      );
    } catch (err) {
      setOfflineDownloadMsg(
        err instanceof Error ? `Download failed: ${err.message}` : "Download failed.",
      );
    } finally {
      setDownloadingOffline(false);
    }
  };

  const handleDiscardPendingEdits = () => {
    if (pendingOfflineCount <= 0 || !activeServer) return;
    const targetWsId =
      activeWsId && activeWsId > 0
        ? activeWsId
        : activeWorkspace?.id && activeWorkspace.id > 0
          ? activeWorkspace.id
          : undefined;
    const scopeLabel =
      activeWorkspace?.name || activeServer.activeVaultTitle || activeServer.activeVault || activeServer.name;
    Alert.alert(
      `Discard ${pendingOfflineCount} Unsynced Edit${pendingOfflineCount === 1 ? "" : "s"}?`,
      `These offline changes in "${scopeLabel}" have not been synced to the server yet and will be permanently lost. Unsynced edits in other vaults or workspaces will not be affected.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Discard Edits",
          style: "destructive",
          onPress: () => {
            void (async () => {
              const removed = await clearMutationQueue({
                serverId: activeServer.id,
                vault: activeServer.activeVault,
                ...(targetWsId !== undefined ? { wsId: targetWsId } : {}),
              });
              onPendingEditsCleared?.();
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              Alert.alert(
                "Unsynced Edits Discarded",
                `Removed ${removed} pending offline edit${removed === 1 ? "" : "s"} in "${scopeLabel}".`,
              );
            })();
          },
        },
      ],
    );
  };

  const handleCreateWs = async () => {
    const clean = newWsName.trim();
    if (!clean || !onCreateWorkspace) return;
    setWsBusy(true);
    try {
      await onCreateWorkspace(clean);
      setNewWsName("");
    } catch (err) {
      Alert.alert("Create Workspace Failed", err instanceof Error ? err.message : String(err));
    } finally {
      setWsBusy(false);
    }
  };

  const handleRenameWs = async (ws: Workspace) => {
    const clean = renameWsDraft.trim();
    if (!clean || !onRenameWorkspace) return;
    setWsBusy(true);
    try {
      await onRenameWorkspace(ws, clean);
      setRenamingWsId(null);
      setRenameWsDraft("");
    } catch (err) {
      Alert.alert("Rename Workspace Failed", err instanceof Error ? err.message : String(err));
    } finally {
      setWsBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Settings"
      heightFraction={0.88}
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close Settings"
          onPress={onClose}
          hitSlop={10}
        >
          <Text style={[styles.doneTxt, { color: theme.accent }]}>Done</Text>
        </Pressable>
      }
    >
      <ScrollView
        ref={tabScrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(e) => {
          tabBarWidthRef.current = e.nativeEvent.layout.width;
        }}
        style={{ flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }}
        contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 9, gap: 7 }}
      >
        {(
          [
            { id: "appearance", label: "Appearance", Icon: IconSliders },
            { id: "account", label: "Account", Icon: IconShield },
            { id: "storage", label: "Storage", Icon: IconDownload },
            { id: "workspaces", label: "Workspaces", Icon: IconDatabase },
            { id: "servers", label: "Servers", Icon: IconServer },
            { id: "publish", label: "Publish", Icon: IconGlobe },
            { id: "integrations", label: "Integrations", Icon: IconZap },
          ] as const
        ).map((tab) => {
          const active = settingsTab === tab.id;
          const Icon = tab.Icon;
          return (
            <Pressable
              key={tab.id}
              onLayout={(e) => {
                tabLayoutsRef.current[tab.id] = {
                  x: e.nativeEvent.layout.x,
                  width: e.nativeEvent.layout.width,
                };
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: active ? theme.accentBorder : theme.border,
                backgroundColor: active ? theme.accentBg : theme.bgInput,
              }}
              onPress={() => selectSettingsTab(tab.id)}
            >
              <Icon size={13} color={active ? theme.accent : theme.textMuted} />
              <Text
                style={{
                  fontSize: 12.5,
                  fontWeight: active ? "700" : "500",
                  color: active ? theme.accent : theme.textSoft,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView
        ref={bodyScrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        {/* Theme Picker */}
        {settingsTab === "appearance" && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>THEME</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Match system light or dark appearance"
            accessibilityState={{ selected: themeId === "system" }}
            style={[
              styles.systemThemeTile,
              {
                backgroundColor: theme.bg,
                borderColor: themeId === "system" ? theme.accent : theme.border,
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setThemeId("system");
            }}
          >
            <View style={styles.swatchRow}>
              <View style={[styles.swatch, { backgroundColor: MOBILE_THEMES.light.bg, borderWidth: 1, borderColor: theme.borderStrong }]} />
              <View style={[styles.swatch, { backgroundColor: MOBILE_THEMES.dark.bg, borderWidth: 1, borderColor: theme.borderStrong }]} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.themeName, { color: theme.text }]}>System (Auto)</Text>
              <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                Follows your device Light / Dark appearance automatically
              </Text>
            </View>
            {themeId === "system" && <IconCheck size={15} color={theme.accent} />}
          </Pressable>
          <View style={styles.themeGrid}>
            {MOBILE_THEME_LIST.map((t) => {
              const selected = t.id === themeId;
              return (
                <Pressable
                  key={t.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.name} theme`}
                  accessibilityState={{ selected }}
                  style={[
                    styles.themeTile,
                    {
                      backgroundColor: t.bg,
                      borderColor: selected ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setThemeId(t.id);
                  }}
                >
                  <View style={styles.swatchRow}>
                    <View style={[styles.swatch, { backgroundColor: t.sidebar }]} />
                    <View style={[styles.swatch, { backgroundColor: t.accent }]} />
                    <View style={[styles.swatch, { backgroundColor: t.ok }]} />
                  </View>
                  <Text style={[styles.themeName, { color: t.text }]} numberOfLines={1}>
                    {t.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        )}

        {/* UI Scale Preference */}
        {settingsTab === "appearance" && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>UI SCALE</Text>
          <View
            style={[
              styles.segmented,
              { backgroundColor: theme.bg, borderColor: theme.border },
            ]}
          >
            {UI_SCALES.map((s) => {
              const active = uiScale === s.id;
              return (
                <Pressable
                  key={s.id}
                  style={[
                    styles.segBtn,
                    active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder, borderWidth: 1 },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setUiScale(s.id);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: "600",
                      color: active ? theme.accent : theme.textSoft,
                    }}
                  >
                    {s.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        )}

        {/* Editor Font Family */}
        {settingsTab === "appearance" && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>EDITOR FONT</Text>
          <View
            style={[
              styles.segmented,
              { backgroundColor: theme.bg, borderColor: theme.border },
            ]}
          >
            {EDITOR_FONTS.map((f) => {
              const active = editorFont === f.id;
              return (
                <Pressable
                  key={f.id}
                  style={[
                    styles.segBtn,
                    active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder, borderWidth: 1 },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setEditorFont(f.id);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: "600",
                      fontFamily: getEditorFontFamily(f.id),
                      color: active ? theme.accent : theme.textSoft,
                    }}
                  >
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        )}

        {/* Editor Line Height */}
        {settingsTab === "appearance" && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>LINE HEIGHT</Text>
          <View
            style={[
              styles.segmented,
              { backgroundColor: theme.bg, borderColor: theme.border },
            ]}
          >
            {LINE_HEIGHTS.map((lh) => {
              const active = editorLineHeight === lh.id;
              return (
                <Pressable
                  key={lh.id}
                  style={[
                    styles.segBtn,
                    active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder, borderWidth: 1 },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setEditorLineHeight(lh.id);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: "600",
                      color: active ? theme.accent : theme.textSoft,
                    }}
                  >
                    {lh.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        )}

        {/* Daily Notes Feature Toggle */}
        {settingsTab === "appearance" && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>FEATURES</Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 12,
              borderWidth: 1,
              backgroundColor: theme.bgCard,
              borderColor: theme.border,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>
                Daily Notes
              </Text>
              <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 2 }}>
                Show Daily note shortcuts on the new tab screen and in the command palette.
              </Text>
            </View>
            <Switch
              value={dailyNotesEnabled}
              onValueChange={(next) => {
                void Haptics.selectionAsync();
                setDailyNotesEnabled(next);
              }}
              trackColor={{ false: theme.borderStrong, true: theme.accent }}
              thumbColor={Platform.OS === "android" ? "#ffffff" : undefined}
            />
          </View>
        </View>
        )}

        {/* Workspaces CRUD */}
        {settingsTab === "integrations" && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>INTEGRATIONS HUB</Text>
            {activeServer && activeWorkspace ? (
              <IntegrationsHubView
                server={activeServer}
                workspaceId={activeWorkspace.id}
                canManage={!isViewer}
              />
            ) : (
              <Text style={{ fontSize: 12.5, color: theme.textMuted }}>
                Connect to a workspace server to manage Official, Community, and Custom integrations.
              </Text>
            )}
          </View>
        )}

        {settingsTab === "publish" && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>PUBLISHED SITES</Text>
            {activeServer && activeWorkspace ? (
              <MobilePublishedSitesHub
                server={activeServer}
                workspaceId={activeWorkspace.id}
                canManage={!isViewer}
              />
            ) : (
              <Text style={{ fontSize: 12.5, color: theme.textMuted }}>
                Connect to a workspace server to view and manage your published sites.
              </Text>
            )}
          </View>
        )}

        {settingsTab === "workspaces" && activeServer && onSelectWorkspace && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>WORKSPACES</Text>
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bg, borderColor: theme.border, padding: 10, gap: 8 },
              ]}
            >
              {workspaces.map((ws) => {
                const active = ws.id === activeWorkspace?.id;
                const isRenaming = renamingWsId === ws.id;
                return (
                  <View
                    key={ws.id}
                    style={[
                      styles.vaultRow,
                      {
                        borderColor: active ? theme.accentBorder : theme.border,
                        backgroundColor: active ? theme.accentBg : theme.bgElevated,
                      },
                    ]}
                  >
                    {isRenaming ? (
                      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <TextInput
                          style={[
                            styles.wsInput,
                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={renameWsDraft}
                          onChangeText={setRenameWsDraft}
                          placeholder="Workspace name"
                          placeholderTextColor={theme.textDim}
                          autoFocus
                          keyboardAppearance={theme.mode}
                        />
                        <Pressable
                          style={[styles.wsSmallBtn, { backgroundColor: theme.accent }]}
                          onPress={() => void handleRenameWs(ws)}
                          disabled={wsBusy}
                        >
                          <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: "600" }}>Save</Text>
                        </Pressable>
                        <Pressable
                          style={[styles.wsSmallBtn, { borderColor: theme.border, borderWidth: 1 }]}
                          onPress={() => setRenamingWsId(null)}
                        >
                          <Text style={{ color: theme.textSoft, fontSize: 12 }}>Cancel</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <>
                        <Pressable
                          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            onSelectWorkspace(ws);
                            onClose();
                          }}
                        >
                          <IconDatabase size={14} color={active ? theme.accent : theme.textMuted} />
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.rowTxt, { color: theme.text }]} numberOfLines={1}>
                              {ws.name}
                            </Text>
                            <Text style={[styles.rowSub, { color: theme.textMuted }]}>/{ws.slug}</Text>
                          </View>
                          {active ? <IconCheck size={14} color={theme.accent} /> : null}
                        </Pressable>
                        {!isViewer && onRenameWorkspace && (
                          <Pressable
                            hitSlop={6}
                            onPress={() => {
                              setRenamingWsId(ws.id);
                              setRenameWsDraft(ws.name);
                            }}
                          >
                            <IconEdit size={13} color={theme.textSoft} />
                          </Pressable>
                        )}
                        {!isViewer && onDeleteWorkspace && workspaces.length > 1 && (
                          <Pressable
                            hitSlop={6}
                            onPress={() => {
                              Alert.alert(
                                `Delete workspace "${ws.name}"?`,
                                "All pages and blocks in this workspace will be deleted.",
                                [
                                  { text: "Cancel", style: "cancel" },
                                  {
                                    text: "Delete",
                                    style: "destructive",
                                    onPress: () => {
                                      void (async () => {
                                        setWsBusy(true);
                                        try {
                                          await onDeleteWorkspace(ws);
                                        } catch (err) {
                                          Alert.alert(
                                            "Delete Workspace Failed",
                                            err instanceof Error ? err.message : String(err),
                                          );
                                        } finally {
                                          setWsBusy(false);
                                        }
                                      })();
                                    },
                                  },
                                ],
                              );
                            }}
                          >
                            <IconTrash size={13} color={theme.err} />
                          </Pressable>
                        )}
                      </>
                    )}
                  </View>
                );
              })}

              {!isViewer && onCreateWorkspace && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
                  <TextInput
                    style={[
                      styles.wsInput,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    placeholder="New workspace name..."
                    placeholderTextColor={theme.textDim}
                    value={newWsName}
                    onChangeText={setNewWsName}
                    onSubmitEditing={() => void handleCreateWs()}
                    keyboardAppearance={theme.mode}
                  />
                  <Pressable
                    style={[
                      styles.wsSmallBtn,
                      { backgroundColor: theme.accent, opacity: newWsName.trim() && !wsBusy ? 1 : 0.5 },
                    ]}
                    disabled={!newWsName.trim() || wsBusy}
                    onPress={() => void handleCreateWs()}
                  >
                    <Text style={{ color: theme.accentText, fontSize: 12.5, fontWeight: "600" }}>Create</Text>
                  </Pressable>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Active Server & Vaults */}
        {settingsTab === "servers" && activeServer && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>ACTIVE SERVER</Text>
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bg, borderColor: theme.border, padding: 12, gap: 10 },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: connected ? theme.ok : theme.warn },
                  ]}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.serverName, { color: theme.text }]} numberOfLines={1}>
                    {activeServer.name}
                  </Text>
                  <Text style={[styles.serverUrl, { color: theme.textMuted }]} numberOfLines={1}>
                    {activeServer.activeUrl}
                    {activeServer.username ? ` · @${activeServer.username}` : ""}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Ping and reconnect server"
                  hitSlop={8}
                  style={[styles.iconBtn, { borderColor: theme.border }]}
                  onPress={() => void handlePing()}
                  disabled={pinging}
                >
                  {pinging ? (
                    <ActivityIndicator size="small" color={theme.accent} />
                  ) : (
                    <IconRefresh size={14} color={theme.textSoft} />
                  )}
                </Pressable>
              </View>

              {pingNote ? (
                <Text style={{ fontSize: 12, color: theme.textSoft }}>{pingNote}</Text>
              ) : null}

              {onUpdateServerUrls && activeServer.activeUrl !== "local://device" && (
                <View
                  style={{
                    paddingTop: 6,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.rowSep,
                    gap: 6,
                  }}
                >
                  {editingFallbackUrl ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <TextInput
                        value={fallbackUrlDraft}
                        onChangeText={setFallbackUrlDraft}
                        placeholder="https://tailscale-host or http://192.168.1.x:7331"
                        placeholderTextColor={theme.textDim}
                        keyboardAppearance={theme.mode}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={[
                          styles.wsInput,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Save fallback URL"
                        style={[styles.wsSmallBtn, { backgroundColor: theme.accent }]}
                        onPress={() => {
                          const trimmed = fallbackUrlDraft.trim().replace(/\/+$/, "");
                          const nextUrls = trimmed
                            ? Array.from(new Set([activeServer.activeUrl, trimmed]))
                            : [activeServer.activeUrl];
                          void onUpdateServerUrls(activeServer.id, nextUrls).then(() => {
                            setEditingFallbackUrl(false);
                            setPingNote(trimmed ? `Saved fallback URL: ${trimmed}` : "Cleared fallback URL");
                          });
                        }}
                      >
                        <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: "600" }}>Save</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Edit fallback Tailscale or LAN URL"
                      style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 2 }}
                      onPress={() => {
                        const existingFallback =
                          activeServer.urls.find((u) => u !== activeServer.activeUrl) ?? "";
                        setFallbackUrlDraft(existingFallback);
                        setEditingFallbackUrl(true);
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.rowTxt, { color: theme.text, fontSize: 12.5 }]}>
                          Fallback URL (Tailscale / LAN)
                        </Text>
                        <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                          {activeServer.urls.find((u) => u !== activeServer.activeUrl) || "None configured · tap to add"}
                        </Text>
                      </View>
                      <IconEdit size={13} color={theme.accent} />
                    </Pressable>
                  )}
                </View>
              )}

              {onToggleCleartextFallback &&
                activeServer.urls.some((u) => u.startsWith("https://")) &&
                activeServer.urls.some((u) => u.startsWith("http://")) && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      paddingTop: 6,
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.rowSep,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.rowTxt, { color: theme.text, fontSize: 13 }]}>
                        Allow HTTP LAN Fallback
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                        Send token over cleartext http:// if HTTPS is unreachable
                      </Text>
                    </View>
                    <Switch
                      value={Boolean(activeServer.allowCleartextFallback)}
                      onValueChange={(next) => {
                        if (next) {
                          Alert.alert(
                            "Allow Unencrypted HTTP Fallback?",
                            "Only enable this if your HTTP fallback URL is on a trusted private LAN or VPN. Your session token may be sent over HTTP when HTTPS is unreachable.",
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Allow HTTP",
                                style: "destructive",
                                onPress: () => onToggleCleartextFallback(activeServer.id, true),
                              },
                            ],
                          );
                        } else {
                          onToggleCleartextFallback(activeServer.id, false);
                        }
                      }}
                      trackColor={{ false: theme.borderStrong, true: theme.warn }}
                    />
                  </View>
                )}

              {activeServer.mode === "vaults" && activeServer.vaults.length > 0 && (
                <View style={{ gap: 6, marginTop: 2 }}>
                  <Text style={[styles.subLabel, { color: theme.textMuted }]}>VAULTS</Text>
                  {activeServer.vaults.map((v) => {
                    const active = v.name === activeServer.activeVault;
                    const vKey = (v.name || "").trim();
                    const vaultPending = pendingByVault[vKey] ?? 0;
                    const vaultConflicts = conflictsByVault[vKey] ?? 0;
                    return (
                      <Pressable
                        key={v.name}
                        accessibilityRole="button"
                        accessibilityLabel={`Switch to vault ${v.title || v.name}`}
                        style={[
                          styles.vaultRow,
                          {
                            borderColor: active ? theme.accentBorder : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgElevated,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onSwitchVault(v);
                          onClose();
                        }}
                      >
                        <IconDatabase
                          size={15}
                          color={active ? theme.accent : theme.textMuted}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.rowTxt, { color: theme.text }]}>
                            {v.title || v.name}
                          </Text>
                          <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                            /v/{v.name}
                            {v.role ? ` · ${v.role}` : ""}
                          </Text>
                        </View>
                        {vaultConflicts > 0 ? (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 999,
                              backgroundColor: theme.errBg,
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: theme.err }}>
                              {vaultConflicts} conflict{vaultConflicts === 1 ? "" : "s"}
                            </Text>
                          </View>
                        ) : null}
                        {vaultPending > 0 ? (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 999,
                              backgroundColor: theme.warnBg,
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: theme.warn }}>
                              {vaultPending} pending
                            </Text>
                          </View>
                        ) : null}
                        {active ? <IconCheck size={15} color={theme.accent} /> : null}
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
        )}

        {/* All Servers */}
        {settingsTab === "servers" && (
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>SERVERS</Text>
            <Pressable
              onPress={() => closeThen(onAddServer)}
              style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
            >
              <IconPlus size={13} color={theme.accent} />
              <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                Add Server
              </Text>
            </Pressable>
          </View>
          <View style={[styles.card, { backgroundColor: theme.bg, borderColor: theme.border }]}>
            {servers.map((srv, idx) => {
              const active = srv.id === activeServer?.id;
              return (
                <Pressable
                  key={srv.id}
                  style={[
                    styles.listRow,
                    idx < servers.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: theme.rowSep,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectServer(srv);
                    onClose();
                  }}
                >
                  <IconServer size={15} color={active ? theme.accent : theme.textMuted} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.rowTxt, { color: theme.text }]} numberOfLines={1}>
                      {srv.name}
                      {srv.activeVaultTitle ? ` · ${srv.activeVaultTitle}` : ""}
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                      {srv.activeUrl}
                    </Text>
                  </View>
                  {active ? <IconCheck size={15} color={theme.accent} /> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
        )}

        {/* Account & Sign Out (top-level tab) */}
        {settingsTab === "account" && (
        <>
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>ACCOUNT &amp; SESSION</Text>
            <View style={[styles.card, { backgroundColor: theme.bg, borderColor: theme.border }]}>
              {activeServer ? (
                <>
                  <View
                    style={[
                      styles.listRow,
                      { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.rowSep },
                    ]}
                  >
                    <View
                      style={[
                        styles.dot,
                        { backgroundColor: connected ? theme.ok : theme.warn },
                      ]}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.rowTxt, { color: theme.text }]} numberOfLines={1}>
                        {activeServer.username ? `@${activeServer.username}` : activeServer.name}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                        {activeServer.name}
                        {activeServer.activeVaultTitle ? ` · ${activeServer.activeVaultTitle}` : ""}
                        {connected ? " · Connected" : " · Offline"}
                      </Text>
                    </View>
                  </View>

                  {onOpenServerAdmin && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Server Accounts, Vaults and Backups"
                      style={styles.listRow}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        closeThen(onOpenServerAdmin);
                      }}
                    >
                      <IconShield size={15} color={theme.accent} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.rowTxt, { color: theme.text }]}>
                          Server Accounts, Vaults &amp; Backups
                        </Text>
                        <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                          Password, email, sessions, devices, API keys, members &amp; backups
                        </Text>
                      </View>
                    </Pressable>
                  )}
                </>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Connect to a server"
                  style={styles.listRow}
                  onPress={() => closeThen(onAddServer)}
                >
                  <IconServer size={15} color={theme.accent} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTxt, { color: theme.text }]}>Connect to a Server</Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                      Sign in to sync your notes across devices
                    </Text>
                  </View>
                </Pressable>
              )}
            </View>
          </View>

          {activeServer && (
            <View style={styles.section}>
              <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>SIGN OUT</Text>
              <View style={[styles.card, { backgroundColor: theme.bg, borderColor: theme.border }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Sign out of ${activeServer.name}`}
                  style={styles.listRow}
                  onPress={() => {
                    const totalUnsynced = Math.max(pendingOfflineCount, totalServerPendingCount);
                    const unsyncedWarning =
                      totalUnsynced > 0
                        ? `\n\nWarning: ${totalUnsynced} unsynced offline edit${totalUnsynced === 1 ? "" : "s"} across this server will be permanently discarded.`
                        : "";
                    Alert.alert(
                      "Sign Out & Remove Server",
                      `Disconnect from ${activeServer.name} and clear its offline cache?${unsyncedWarning}`,
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Sign Out",
                          style: "destructive",
                          onPress: () => {
                            onRemoveServer(activeServer.id);
                            onClose();
                          },
                        },
                      ],
                    );
                  }}
                >
                  <IconLogout size={15} color={theme.err} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTxt, { color: theme.err }]}>
                      Sign Out of {activeServer.name}
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                      Disconnect this device and remove local cached data for this server
                    </Text>
                  </View>
                </Pressable>
              </View>
            </View>
          )}
        </>
        )}

        {/* Storage & Offline Sync */}
        {settingsTab === "storage" && (
        <>
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
              OFFLINE SYNC &amp; DOWNLOAD
            </Text>
            <View style={[styles.card, { backgroundColor: theme.bg, borderColor: theme.border }]}>
              {onDownloadVaultOffline && activeServer && activeServer.activeUrl !== "local://device" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Download full vault for offline reading"
                  disabled={downloadingOffline || !connected}
                  style={[
                    styles.listRow,
                    totalServerPendingCount > pendingOfflineCount && onSyncAllVaults
                      ? {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: theme.rowSep,
                          opacity: !connected ? 0.5 : 1,
                        }
                      : { opacity: !connected ? 0.5 : 1 },
                  ]}
                  onPress={() => void handleDownloadOffline()}
                >
                  {downloadingOffline ? (
                    <ActivityIndicator size="small" color={theme.accent} />
                  ) : (
                    <IconDownload size={15} color={theme.accent} />
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTxt, { color: theme.text }]}>
                      {downloadingOffline ? "Downloading Vault…" : "Download Vault for Offline"}
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                      {offlineDownloadMsg ||
                        "Cache all page bodies on this device for full offline reading and search"}
                    </Text>
                  </View>
                </Pressable>
              ) : (
                <View style={styles.listRow}>
                  <IconDownload size={15} color={theme.textMuted} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTxt, { color: theme.text }]}>Local Device Storage</Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                      Notes in this vault are stored directly on this device.
                    </Text>
                  </View>
                </View>
              )}

              {totalServerPendingCount > pendingOfflineCount && onSyncAllVaults && (
                <Pressable
                  style={styles.listRow}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSyncAllVaults();
                  }}
                >
                  <IconRefresh size={15} color={theme.warn} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTxt, { color: theme.text }]}>
                      Sync Other Vaults ({totalServerPendingCount - pendingOfflineCount} pending)
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                      Flush queued offline edits waiting in other vaults on this server
                    </Text>
                  </View>
                </Pressable>
              )}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
              CACHE MAINTENANCE
            </Text>
            <View style={[styles.card, { backgroundColor: theme.bg, borderColor: theme.border }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear offline cache"
                style={[
                  styles.listRow,
                  pendingOfflineCount > 0 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.rowSep,
                  },
                ]}
                onPress={handleClearCache}
              >
                <IconTrash size={15} color={theme.warn} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTxt, { color: theme.text }]}>Clear Offline Cache</Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    {cacheStats.totalBytes !== undefined
                      ? `${formatCacheBytes(cacheStats.totalBytes)} · ${cacheStats.fileCount} file${cacheStats.fileCount === 1 ? "" : "s"}${
                          cacheStats.imageCount ? ` (${cacheStats.imageCount} img)` : ""
                        } · asks before clearing · keeps unsynced edits`
                      : `${cacheStats.fileCount} cached file${cacheStats.fileCount === 1 ? "" : "s"} on device · asks before clearing · keeps unsynced edits`}
                  </Text>
                </View>
              </Pressable>

              {pendingOfflineCount > 0 && (
                <Pressable
                  style={styles.listRow}
                  onPress={handleDiscardPendingEdits}
                >
                  <IconTrash size={15} color={theme.err} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTxt, { color: theme.err }]}>
                      Discard Unsynced Offline Edits ({pendingOfflineCount})
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                      Only discards queued edits in the active vault &amp; workspace
                    </Text>
                  </View>
                </Pressable>
              )}
            </View>
          </View>
        </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  doneTxt: { fontSize: 14.5, fontWeight: "600" },
  scroll: { padding: 14, gap: 16, paddingBottom: 24 },
  section: { gap: 7 },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionLabel: { fontSize: 11, fontWeight: "600", letterSpacing: 0.6, paddingHorizontal: 2 },
  subLabel: { fontSize: 10.5, fontWeight: "600", letterSpacing: 0.6 },
  card: { borderRadius: 11, borderWidth: 1, overflow: "hidden" },
  dot: { width: 8, height: 8, borderRadius: 4 },
  serverName: { fontSize: 14.5, fontWeight: "600" },
  serverUrl: { fontSize: 11.5, fontFamily: MONO_FONT_FAMILY, marginTop: 1 },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  vaultRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  rowTxt: { fontSize: 14, fontWeight: "600" },
  rowSub: { fontSize: 11.5, marginTop: 1 },
  systemThemeTile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    padding: 10,
    marginBottom: 4,
  },
  themeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  themeTile: {
    width: "48.5%",
    borderRadius: 10,
    borderWidth: 1.5,
    padding: 10,
    gap: 8,
  },
  swatchRow: { flexDirection: "row", gap: 5 },
  swatch: { width: 12, height: 12, borderRadius: 6 },
  themeName: { fontSize: 12.5, fontWeight: "600" },
  segmented: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: "center",
  },
  wsInput: {
    flex: 1,
    minHeight: 38,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
  },
  wsSmallBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
});
