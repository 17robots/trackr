import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { clearMutationQueue } from "./syncEngine";
import {
  IconCheck,
  IconDatabase,
  IconEdit,
  IconLogout,
  IconPlus,
  IconRefresh,
  IconServer,
  IconShield,
  IconTrash,
} from "./Icons";
import { MOBILE_THEME_LIST, useTheme, type MobileUiScale } from "./theme";
import type { SavedServer, ServerVault, Workspace } from "./types";

export interface SettingsModalProps {
  visible: boolean;
  servers: SavedServer[];
  activeServer: SavedServer | null;
  workspaces?: Workspace[];
  activeWorkspace?: Workspace | null;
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
  onToggleCleartextFallback?: (serverId: string, allow: boolean) => void;
  onOpenServerAdmin?: () => void;
  onCacheCleared: () => void;
  pendingOfflineCount?: number;
  onPendingEditsCleared?: () => void;
  isViewer?: boolean;
}

const UI_SCALES: { id: MobileUiScale; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "comfortable", label: "Comfortable" },
  { id: "spacious", label: "Spacious" },
];

export function SettingsModal({
  visible,
  servers,
  activeServer,
  workspaces = [],
  activeWorkspace,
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
  onToggleCleartextFallback,
  onOpenServerAdmin,
  onCacheCleared,
  pendingOfflineCount = 0,
  onPendingEditsCleared,
  isViewer = false,
}: SettingsModalProps) {
  const { theme, themeId, setThemeId, uiScale, setUiScale } = useTheme();
  const [pinging, setPinging] = useState(false);
  const [pingNote, setPingNote] = useState("");
  const [cacheCount, setCacheCount] = useState(() => getOfflineCacheStats().fileCount);
  const [newWsName, setNewWsName] = useState("");
  const [renamingWsId, setRenamingWsId] = useState<number | null>(null);
  const [renameWsDraft, setRenameWsDraft] = useState("");
  const [wsBusy, setWsBusy] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"appearance" | "workspaces" | "servers" | "storage">("appearance");

  const closeThen = (fn: () => void) => {
    onClose();
    fn();
  };

  // MOB-BUG-11: Refresh offline cache count whenever modal becomes visible
  useEffect(() => {
    if (visible) {
      setCacheCount(getOfflineCacheStats().fileCount);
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
  const handleClearCache = async () => {
    const n = await clearOfflineCache();
    setCacheCount(getOfflineCacheStats().fileCount);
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

  const handleDiscardPendingEdits = () => {
    if (pendingOfflineCount <= 0) return;
    Alert.alert(
      `Discard ${pendingOfflineCount} Unsynced Edit${pendingOfflineCount === 1 ? "" : "s"}?`,
      "These offline changes have not been synced to the server yet and will be permanently lost.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Discard Edits",
          style: "destructive",
          onPress: () => {
            void (async () => {
              const removed = await clearMutationQueue(
                activeServer ? { serverId: activeServer.id } : undefined,
              );
              onPendingEditsCleared?.();
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              Alert.alert(
                "Unsynced Edits Discarded",
                `Removed ${removed} pending offline edit${removed === 1 ? "" : "s"}.`,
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
      maxHeightFraction={0.88}
      headerRight={
        <Pressable onPress={onClose} hitSlop={10}>
          <Text style={[styles.doneTxt, { color: theme.accent }]}>Done</Text>
        </Pressable>
      }
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }}
        contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 8, gap: 6 }}
      >
        {(
          [
            { id: "appearance", label: "Appearance" },
            { id: "workspaces", label: "Workspaces" },
            { id: "servers", label: "Servers" },
            { id: "storage", label: "Storage & Account" },
          ] as const
        ).map((tab) => {
          const active = settingsTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: active ? theme.accentBorder : theme.border,
                backgroundColor: active ? theme.accentBg : theme.bgInput,
              }}
              onPress={() => {
                void Haptics.selectionAsync();
                setSettingsTab(tab.id);
              }}
            >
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

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Theme Picker */}
        {settingsTab === "appearance" && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>THEME</Text>
          <View style={styles.themeGrid}>
            {MOBILE_THEME_LIST.map((t) => {
              const selected = t.id === themeId;
              return (
                <Pressable
                  key={t.id}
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

        {/* Workspaces CRUD */}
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
                    return (
                      <Pressable
                        key={v.name}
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

        {/* Storage & Session */}
        {settingsTab === "storage" && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            ADMIN, STORAGE &amp; SESSION
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bg, borderColor: theme.border }]}>
            {onOpenServerAdmin && activeServer && (
              <Pressable
                style={[
                  styles.listRow,
                  { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.rowSep },
                ]}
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
            <Pressable
              style={[
                styles.listRow,
                { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.rowSep },
              ]}
              onPress={() => void handleClearCache()}
            >
              <IconTrash size={15} color={theme.textSoft} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTxt, { color: theme.text }]}>Clear Offline Cache</Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                  {cacheCount} cached file{cacheCount === 1 ? "" : "s"} on device · keeps unsynced edits
                </Text>
              </View>
            </Pressable>

            {pendingOfflineCount > 0 && (
              <Pressable
                style={[
                  styles.listRow,
                  { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.rowSep },
                ]}
                onPress={handleDiscardPendingEdits}
              >
                <IconTrash size={15} color={theme.err} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTxt, { color: theme.err }]}>
                    Discard Unsynced Offline Edits ({pendingOfflineCount})
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    Permanently remove queued edits that have not synced yet
                  </Text>
                </View>
              </Pressable>
            )}

            {activeServer && (
              <Pressable
                style={styles.listRow}
                onPress={() => {
                  const unsyncedWarning =
                    pendingOfflineCount > 0
                      ? `\n\nWarning: ${pendingOfflineCount} unsynced offline edit${pendingOfflineCount === 1 ? "" : "s"} will be permanently discarded.`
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
                <Text style={[styles.rowTxt, { color: theme.err }]}>
                  Sign Out of {activeServer.name}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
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
  serverUrl: { fontSize: 11.5, fontFamily: "monospace", marginTop: 1 },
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
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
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
