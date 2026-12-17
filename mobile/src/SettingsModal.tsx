import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { clearOfflineCache, getOfflineCacheStats } from "./cache";
import { pickReachableServerUrl } from "./hosts";
import {
  IconCheck,
  IconDatabase,
  IconLogout,
  IconPlus,
  IconRefresh,
  IconServer,
  IconTrash,
} from "./Icons";
import { MOBILE_THEME_LIST, useTheme } from "./theme";
import type { SavedServer, ServerVault } from "./types";

interface SettingsModalProps {
  visible: boolean;
  servers: SavedServer[];
  activeServer: SavedServer | null;
  connected: boolean;
  onClose: () => void;
  onSelectServer: (server: SavedServer) => void;
  onSwitchVault: (vault: ServerVault) => void;
  onAddServer: () => void;
  onRemoveServer: (serverId: string) => void;
  onServerUrlUpdated: (serverId: string, url: string) => void;
  onCacheCleared: () => void;
}

export function SettingsModal({
  visible,
  servers,
  activeServer,
  connected,
  onClose,
  onSelectServer,
  onSwitchVault,
  onAddServer,
  onRemoveServer,
  onServerUrlUpdated,
  onCacheCleared,
}: SettingsModalProps) {
  const { theme, themeId, setThemeId } = useTheme();
  const [pinging, setPinging] = useState(false);
  const [pingNote, setPingNote] = useState("");
  const [cacheCount, setCacheCount] = useState(() => getOfflineCacheStats().fileCount);

  const handlePing = async () => {
    if (!activeServer) return;
    setPinging(true);
    setPingNote("");
    try {
      const best = await pickReachableServerUrl(activeServer.urls, activeServer.token || undefined);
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

  const handleClearCache = async () => {
    const n = await clearOfflineCache();
    setCacheCount(0);
    onCacheCleared();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert("Offline Cache Cleared", `Removed ${n} cached snapshot${n === 1 ? "" : "s"}.`);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>Settings</Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={[styles.doneTxt, { color: theme.accent }]}>Done</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          {/* Active Server & Vaults */}
          {activeServer && (
            <View style={styles.section}>
              <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>ACTIVE SERVER</Text>
              <View
                style={[
                  styles.card,
                  { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 10 },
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

                {/* Vault Switcher on this server */}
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
                              borderColor: active ? theme.accent : theme.border,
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
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>SERVERS</Text>
              <Pressable
                onPress={() => {
                  onClose();
                  onAddServer();
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
              >
                <IconPlus size={13} color={theme.accent} />
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                  Add Server
                </Text>
              </Pressable>
            </View>
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              {servers.map((srv, idx) => {
                const active = srv.id === activeServer?.id;
                return (
                  <Pressable
                    key={srv.id}
                    style={[
                      styles.listRow,
                      idx < servers.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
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

          {/* Theme Picker */}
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
                        backgroundColor: t.bgCard,
                        borderColor: selected ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setThemeId(t.id);
                    }}
                  >
                    <View style={styles.swatchRow}>
                      <View style={[styles.swatch, { backgroundColor: t.bg }]} />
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

          {/* Storage & Sign Out */}
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
              STORAGE &amp; SESSION
            </Text>
            <View
              style={[
                styles.card,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <Pressable
                style={[
                  styles.listRow,
                  { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
                ]}
                onPress={() => void handleClearCache()}
              >
                <IconTrash size={15} color={theme.textSoft} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTxt, { color: theme.text }]}>Clear Offline Cache</Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    {cacheCount} cached snapshot{cacheCount === 1 ? "" : "s"} on device
                  </Text>
                </View>
              </Pressable>

              {activeServer && (
                <Pressable
                  style={styles.listRow}
                  onPress={() => {
                    Alert.alert(
                      "Sign Out & Remove Server",
                      `Disconnect from ${activeServer.name}?`,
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
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 16, fontWeight: "600" },
  doneTxt: { fontSize: 14.5, fontWeight: "600" },
  scroll: { padding: 16, gap: 18, paddingBottom: 40 },
  section: { gap: 8 },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionLabel: { fontSize: 11, fontWeight: "600", letterSpacing: 0.7, paddingHorizontal: 2 },
  subLabel: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.6 },
  card: { borderRadius: 13, borderWidth: 1, overflow: "hidden" },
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
    borderRadius: 9,
    borderWidth: 1,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  rowTxt: { fontSize: 14, fontWeight: "600" },
  rowSub: { fontSize: 11.5, marginTop: 1 },
  themeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  themeTile: {
    width: "48.5%",
    borderRadius: 11,
    borderWidth: 1.5,
    padding: 10,
    gap: 8,
  },
  swatchRow: { flexDirection: "row", gap: 5 },
  swatch: { width: 14, height: 14, borderRadius: 7 },
  themeName: { fontSize: 12.5, fontWeight: "600" },
});
