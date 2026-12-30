import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import { pickReachableServerUrl } from "./hosts";
import {
  IconAlertCircle,
  IconCheck,
  IconCheckSquare,
  IconClock,
  IconDatabase,
  IconFolder,
  IconGraph,
  IconLogout,
  IconPlus,
  IconRefresh,
  IconServer,
  IconSettings,
  IconShield,
} from "./Icons";
import { MONO_FONT_FAMILY, useTheme } from "./theme";
import type { SavedServer, ServerVault, Workspace } from "./types";

export interface VaultSwitcherSheetProps {
  visible: boolean;
  servers: SavedServer[];
  activeServer: SavedServer | null;
  workspaces: Workspace[];
  activeWsId: number;
  connected: boolean;
  pendingByVault?: Record<string, number>;
  conflictsByVault?: Record<string, number>;
  totalServerPendingCount?: number;
  onSyncAllVaults?: () => void;
  onClose: () => void;
  onSwitchVault: (vault: ServerVault) => void;
  onSwitchWorkspace: (wsId: number) => void;
  onSelectServer: (server: SavedServer) => void;
  onServerUrlUpdated: (serverId: string, url: string) => void;
  onAddServer: () => void;
  onOpenSettings: () => void;
  onOpenServerAdmin?: () => void;
  onOpenTasks?: () => void;
  onOpenGraph?: () => void;
  onOpenActivity?: () => void;
  onOpenVaultHealth?: () => void;
  onRemoveServer: (serverId: string) => void;
  onRefreshVault: (resolvedUrl?: string) => void;
}

export const VaultSwitcherSheet = memo(function VaultSwitcherSheet({
  visible,
  servers,
  activeServer,
  workspaces,
  activeWsId,
  connected,
  pendingByVault = {},
  conflictsByVault = {},
  totalServerPendingCount = 0,
  onSyncAllVaults,
  onClose,
  onSwitchVault,
  onSwitchWorkspace,
  onSelectServer,
  onServerUrlUpdated,
  onAddServer,
  onOpenSettings,
  onOpenServerAdmin,
  onOpenTasks,
  onOpenGraph,
  onOpenActivity,
  onOpenVaultHealth,
  onRemoveServer,
  onRefreshVault,
}: VaultSwitcherSheetProps) {
  const { theme } = useTheme();
  const [probing, setProbing] = useState(false);
  const [probeMsg, setProbeMsg] = useState("");
  const deferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (deferTimerRef.current) {
        clearTimeout(deferTimerRef.current);
        deferTimerRef.current = null;
      }
    };
  }, []);

  // Wait for BottomSheet's close animation to complete on iOS before opening another <Modal>
  // so iOS never drops or freezes overlapping native modal transitions.
  const closeThenOpen = (openNext?: () => void) => {
    onClose();
    if (!openNext) return;
    if (Platform.OS === "ios") {
      if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
      deferTimerRef.current = setTimeout(() => {
        deferTimerRef.current = null;
        openNext();
      }, 260);
    } else {
      openNext();
    }
  };

  const handleProbe = async () => {
    if (!activeServer) return;
    setProbing(true);
    setProbeMsg("");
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
        setProbeMsg("Server unreachable on Tailscale or LAN.");
      } else {
        onServerUrlUpdated(activeServer.id, best.url);
        setProbeMsg(`Connected (${best.latencyMs}ms)`);
        onRefreshVault(best.url);
      }
    } finally {
      setProbing(false);
    }
  };

  const otherServers = servers.filter((s) => s.id !== activeServer?.id);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Vaults & Workspaces"
      maxHeightFraction={0.82}
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Settings"
          hitSlop={8}
          style={[
            styles.headerAction,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            closeThenOpen(onOpenSettings);
          }}
        >
          <IconSettings size={14} color={theme.textSoft} />
          <Text style={[styles.headerActionTxt, { color: theme.text }]}>Settings</Text>
        </Pressable>
      }
    >
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Active Server Summary */}
        {activeServer && (
          <View style={styles.section}>
            <View
              style={[
                styles.serverCard,
                { backgroundColor: theme.bg, borderColor: theme.border },
              ]}
            >
              <View style={styles.serverRow}>
                <View
                  style={[
                    styles.statusDot,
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
                  accessibilityLabel="Probe and refresh server connection"
                  hitSlop={8}
                  style={[styles.refreshBtn, { borderColor: theme.border }]}
                  onPress={() => void handleProbe()}
                  disabled={probing}
                >
                  {probing ? (
                    <ActivityIndicator size="small" color={theme.accent} />
                  ) : (
                    <IconRefresh size={14} color={theme.textSoft} />
                  )}
                </Pressable>
              </View>
              {probeMsg ? (
                <Text style={[styles.probeMsg, { color: theme.textSoft }]}>{probeMsg}</Text>
              ) : null}
            </View>
          </View>
        )}

        {/* Vaults on Active Server */}
        {activeServer && activeServer.mode === "vaults" && activeServer.vaults.length > 0 && (
          <View style={styles.section}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>VAULTS</Text>
              {totalServerPendingCount > 0 && onSyncAllVaults && (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSyncAllVaults();
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 4 }}
                >
                  <IconRefresh size={12} color={theme.accent} />
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                    Sync all ({totalServerPendingCount})
                  </Text>
                </Pressable>
              )}
            </View>
            <View style={{ gap: 4 }}>
              {activeServer.vaults.map((v) => {
                const active = v.name === activeServer.activeVault;
                const vaultKey = (v.name || "").trim();
                const vaultPending = pendingByVault[vaultKey] ?? 0;
                const vaultConflicts = conflictsByVault[vaultKey] ?? 0;
                return (
                  <Pressable
                    key={v.name}
                    accessibilityRole="button"
                    accessibilityLabel={`Switch to vault ${v.title || v.name}`}
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.itemRow,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bg,
                        borderColor: active ? theme.accentBorder : theme.border,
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
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                        {v.title || v.name}
                      </Text>
                      <Text style={[styles.itemSub, { color: theme.textMuted }]} numberOfLines={1}>
                        /v/{v.name}
                        {v.role ? ` · ${v.role}` : ""}
                      </Text>
                    </View>
                    {vaultConflicts > 0 && (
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
                    )}
                    {vaultPending > 0 && (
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
                    )}
                    {active && <IconCheck size={15} color={theme.accent} />}
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {/* Workspaces inside Active Vault */}
        {workspaces.length > 1 && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>WORKSPACES</Text>
            <View style={{ gap: 4 }}>
              {workspaces.map((ws) => {
                const active = ws.id === activeWsId;
                return (
                  <Pressable
                    key={ws.id}
                    style={[
                      styles.itemRow,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bg,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      if (ws.id !== activeWsId) onSwitchWorkspace(ws.id);
                      onClose();
                    }}
                  >
                    <IconFolder size={15} color={active ? theme.accent : theme.textMuted} />
                    <Text style={[styles.itemTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                      {ws.name}
                    </Text>
                    {active && <IconCheck size={15} color={theme.accent} />}
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {/* Other Saved Servers */}
        {otherServers.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>OTHER SERVERS</Text>
            <View style={{ gap: 4 }}>
              {otherServers.map((srv) => (
                <Pressable
                  key={srv.id}
                  style={[
                    styles.itemRow,
                    { backgroundColor: theme.bg, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectServer(srv);
                    onClose();
                  }}
                >
                  <IconServer size={15} color={theme.textMuted} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                      {srv.name}
                      {srv.activeVaultTitle ? ` · ${srv.activeVaultTitle}` : ""}
                    </Text>
                    <Text style={[styles.itemSub, { color: theme.textMuted }]} numberOfLines={1}>
                      {srv.activeUrl}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Workspace & Server Tools */}
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>WORKSPACE TOOLS</Text>
          <View style={{ gap: 4 }}>
            {onOpenTasks && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Global Tasks Inbox"
                style={[styles.itemRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  closeThenOpen(onOpenTasks);
                }}
              >
                <IconCheckSquare size={15} color={theme.ok} />
                <Text style={[styles.itemTitle, { color: theme.text, flex: 1 }]}>Open Tasks</Text>
              </Pressable>
            )}
            {onOpenGraph && (
              <Pressable
                style={[styles.itemRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  closeThenOpen(onOpenGraph);
                }}
              >
                <IconGraph size={15} color={theme.accent} />
                <Text style={[styles.itemTitle, { color: theme.text, flex: 1 }]}>Knowledge Graph</Text>
              </Pressable>
            )}
            {onOpenActivity && (
              <Pressable
                style={[styles.itemRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  closeThenOpen(onOpenActivity);
                }}
              >
                <IconClock size={15} color={theme.textSoft} />
                <Text style={[styles.itemTitle, { color: theme.text, flex: 1 }]}>Activity Feed</Text>
              </Pressable>
            )}
            {onOpenVaultHealth && (
              <Pressable
                style={[styles.itemRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  closeThenOpen(onOpenVaultHealth);
                }}
              >
                <IconAlertCircle size={15} color={theme.warn} />
                <Text style={[styles.itemTitle, { color: theme.text, flex: 1 }]}>Vault Health</Text>
              </Pressable>
            )}
            {onOpenServerAdmin && (
              <Pressable
                style={[styles.itemRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  closeThenOpen(onOpenServerAdmin);
                }}
              >
                <IconShield size={15} color={theme.accent} />
                <Text style={[styles.itemTitle, { color: theme.text, flex: 1 }]}>
                  Accounts, Members &amp; Backups
                </Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Footer Actions */}
        <View style={[styles.actionsRow, { borderTopColor: theme.border }]}>
          <Pressable
            style={[
              styles.actionBtn,
              { backgroundColor: theme.bg, borderColor: theme.border },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              closeThenOpen(onAddServer);
            }}
          >
            <IconPlus size={15} color={theme.accent} />
            <Text style={[styles.actionBtnTxt, { color: theme.accent }]}>Add server</Text>
          </Pressable>

          {activeServer && (
            <Pressable
              style={[
                styles.actionBtn,
                { backgroundColor: theme.bg, borderColor: theme.border },
              ]}
              onPress={() => {
                Alert.alert(
                  "Sign Out",
                  `Disconnect from ${activeServer.name}?${
                    totalServerPendingCount > 0
                      ? `\n\nWarning: ${totalServerPendingCount} unsynced offline edit${totalServerPendingCount === 1 ? "" : "s"} will be permanently discarded.`
                      : ""
                  }`,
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
              <Text style={[styles.actionBtnTxt, { color: theme.err }]}>Sign out</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </BottomSheet>
  );
});

const styles = StyleSheet.create({
  headerAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
  },
  headerActionTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  scroll: {
    padding: 14,
    gap: 14,
  },
  section: {
    gap: 6,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.6,
    paddingHorizontal: 2,
  },
  serverCard: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 11,
    gap: 6,
  },
  serverRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  serverName: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  serverUrl: {
    fontSize: 11.5,
    fontFamily: MONO_FONT_FAMILY,
    marginTop: 1,
  },
  refreshBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  probeMsg: {
    fontSize: 12,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  itemSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
  },
  actionBtnTxt: {
    fontSize: 13.5,
    fontWeight: "600",
  },
});
