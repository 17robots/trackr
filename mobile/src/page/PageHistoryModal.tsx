import { Directory, File, Paths } from "expo-file-system";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconClock, IconRestore, IconTrash, IconX } from "../Icons";
import { useTheme } from "../theme";
import { computeLineDiff } from "../types";
import { styles } from "./pageExtrasStyles";

// ============================================================================
// 2. Local Page History Storage & PageHistoryModal (LCS Line Diff)
// ============================================================================

export interface LocalPageSnapshot {
  id: string;
  ts: number;
  title: string;
  body_md: string;
  label?: string;
}

const HISTORY_DIR_NAME = "trackr-page-history";
const MAX_SNAPSHOTS_PER_NODE = 20;
const AUTO_SNAPSHOT_MIN_INTERVAL_MS = 45_000;
export const MAX_LOCAL_SNAP_META_ENTRIES = 50;

interface LocalSnapMetaEntry {
  ts: number;
  titleHash: string;
  bodyHash: string;
  bodyLen: number;
}

/**
 * Compact deterministic fingerprint (dual 32-bit FNV-1a + DJB2 + length) so
 * `lastLocalSnapMeta` never retains full raw `body_md` strings in memory.
 */
export function hashSnapshotText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 = (Math.imul(h2, 33) ^ ch) >>> 0;
  }
  return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}:${text.length}`;
}

const lastLocalSnapMeta = new Map<string, LocalSnapMetaEntry>();

function getLocalSnapMeta(key: string): LocalSnapMetaEntry | undefined {
  const existing = lastLocalSnapMeta.get(key);
  if (!existing) return undefined;
  lastLocalSnapMeta.delete(key);
  lastLocalSnapMeta.set(key, existing);
  return existing;
}

function setLocalSnapMeta(key: string, entry: LocalSnapMetaEntry): void {
  if (lastLocalSnapMeta.has(key)) {
    lastLocalSnapMeta.delete(key);
  }
  lastLocalSnapMeta.set(key, entry);
  while (lastLocalSnapMeta.size > MAX_LOCAL_SNAP_META_ENTRIES) {
    const oldestKey = lastLocalSnapMeta.keys().next().value;
    if (oldestKey === undefined) break;
    lastLocalSnapMeta.delete(oldestKey);
  }
}

export function clearLocalSnapMetaCache(serverIdPrefix?: string): void {
  if (!serverIdPrefix) {
    lastLocalSnapMeta.clear();
    return;
  }
  const prefix = `${serverIdPrefix}::`;
  for (const key of Array.from(lastLocalSnapMeta.keys())) {
    if (key.startsWith(prefix)) {
      lastLocalSnapMeta.delete(key);
    }
  }
}

export function getLocalSnapMetaCacheSize(): number {
  return lastLocalSnapMeta.size;
}

function safeHistoryKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "default";
}

function ensureHistoryDir(): Directory {
  const dir = new Directory(Paths.cache, HISTORY_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function historyFile(serverId: string, vault: string, nodeId: number): File {
  const key = safeHistoryKey(`${serverId}__${vault || "single"}__${nodeId}`);
  return new File(ensureHistoryDir(), `hist_${key}.json`);
}

export async function loadLocalPageSnapshots(
  serverId: string,
  vault: string,
  nodeId: number,
): Promise<LocalPageSnapshot[]> {
  try {
    const file = historyFile(serverId, vault, nodeId);
    if (!file.exists) return [];
    const raw = await file.text();
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is LocalPageSnapshot =>
        Boolean(
          s &&
            typeof s === "object" &&
            typeof (s as LocalPageSnapshot).id === "string" &&
            typeof (s as LocalPageSnapshot).ts === "number" &&
            typeof (s as LocalPageSnapshot).body_md === "string",
        ),
    );
  } catch {
    return [];
  }
}

export async function saveLocalPageSnapshot(
  serverId: string,
  vault: string,
  nodeId: number,
  title: string,
  body_md: string,
  opts?: { force?: boolean; label?: string },
): Promise<LocalPageSnapshot[]> {
  const mapKey = `${serverId}::${vault || "single"}::${nodeId}`;
  const now = Date.now();
  const titleHash = hashSnapshotText(title);
  const bodyHash = hashSnapshotText(body_md);
  const bodyLen = body_md.length;

  if (!opts?.force) {
    const meta = getLocalSnapMeta(mapKey);
    if (meta) {
      if (meta.bodyHash === bodyHash && meta.titleHash === titleHash) return [];
      const deltaChars = Math.abs(bodyLen - meta.bodyLen);
      if (now - meta.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
        return [];
      }
    }
  }

  const existing = await loadLocalPageSnapshots(serverId, vault, nodeId);
  const latest = existing[0];
  if (!opts?.force && latest) {
    setLocalSnapMeta(mapKey, {
      ts: latest.ts,
      titleHash: hashSnapshotText(latest.title),
      bodyHash: hashSnapshotText(latest.body_md),
      bodyLen: latest.body_md.length,
    });
    if (latest.body_md === body_md && latest.title === title) return existing;
    const deltaChars = Math.abs(bodyLen - latest.body_md.length);
    if (now - latest.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
      return existing;
    }
  }

  const snap: LocalPageSnapshot = {
    id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
    ts: now,
    title,
    body_md,
    label: opts?.label,
  };
  const next = [snap, ...existing].slice(0, MAX_SNAPSHOTS_PER_NODE);
  setLocalSnapMeta(mapKey, { ts: now, titleHash, bodyHash, bodyLen });
  try {
    const file = historyFile(serverId, vault, nodeId);
    await file.write(JSON.stringify(next));
  } catch {
    // Non-fatal persistence error
  }
  return next;
}

export async function deleteLocalPageSnapshot(
  serverId: string,
  vault: string,
  nodeId: number,
  snapId: string,
): Promise<LocalPageSnapshot[]> {
  const mapKey = `${serverId}::${vault || "single"}::${nodeId}`;
  lastLocalSnapMeta.delete(mapKey);
  const existing = await loadLocalPageSnapshots(serverId, vault, nodeId);
  const next = existing.filter((s) => s.id !== snapId);
  try {
    const file = historyFile(serverId, vault, nodeId);
    await file.write(JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

function formatSnapTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface PageHistoryModalProps {
  visible: boolean;
  onClose: () => void;
  serverId: string;
  vault: string;
  nodeId: number;
  currentTitle: string;
  currentBody: string;
  readOnly?: boolean;
  onRestore?: (title: string, body_md: string) => void;
}

export function PageHistoryModal({
  visible,
  onClose,
  serverId,
  vault,
  nodeId,
  currentTitle,
  currentBody,
  readOnly = false,
  onRestore,
}: PageHistoryModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const canRestore = !readOnly && Boolean(onRestore);
  const [snapshots, setSnapshots] = useState<LocalPageSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"diff" | "raw">("diff");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await loadLocalPageSnapshots(serverId, vault, nodeId);
      setSnapshots(list);
      setSelectedId((prev) =>
        prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null,
      );
    } finally {
      setLoading(false);
    }
  }, [serverId, vault, nodeId]);

  useEffect(() => {
    if (visible) {
      void refresh();
    }
  }, [visible, refresh]);

  const selectedSnap = useMemo(
    () => (visible ? snapshots.find((s) => s.id === selectedId) ?? null : null),
    [visible, snapshots, selectedId],
  );

  const diffLines = useMemo(() => {
    if (!visible || !selectedSnap) return [];
    // Comparing current -> selectedSnap shows what restoring will add (+) / remove (-)
    return computeLineDiff(currentBody, selectedSnap.body_md);
  }, [visible, currentBody, selectedSnap]);

  const diffSummary = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const l of diffLines) {
      if (l.kind === "add") added += 1;
      else if (l.kind === "del") removed += 1;
    }
    return { added, removed };
  }, [diffLines]);

  const handleSaveNow = async () => {
    const next = await saveLocalPageSnapshot(serverId, vault, nodeId, currentTitle, currentBody, {
      force: true,
      label: "Manual",
    });
    setSnapshots(next);
    if (next[0]) setSelectedId(next[0].id);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const executeDelete = async (id: string) => {
    const next = await deleteLocalPageSnapshot(serverId, vault, nodeId, id);
    setSnapshots(next);
    if (selectedId === id) setSelectedId(next[0]?.id ?? null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleDelete = (snap: LocalPageSnapshot) => {
    Alert.alert(
      "Delete Snapshot?",
      `Permanently delete the snapshot saved ${formatSnapTime(snap.ts)}? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void executeDelete(snap.id);
          },
        },
      ],
    );
  };

  const handleRestore = () => {
    if (!canRestore || !selectedSnap || !onRestore) return;
    Alert.alert(
      "Restore this version?",
      "Your current page text will be saved as a safety snapshot before restoring.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Restore",
          onPress: () => {
            void saveLocalPageSnapshot(serverId, vault, nodeId, currentTitle, currentBody, {
              force: true,
              label: "Before restore",
            }).finally(() => {
              onRestore(selectedSnap.title, selectedSnap.body_md);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              onClose();
            });
          },
        },
      ],
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.fullModal,
          {
            backgroundColor: theme.bg,
            paddingTop: Platform.OS === "ios" ? 12 : Math.max(14, insets.top),
            paddingBottom: Math.max(14, insets.bottom),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        {/* Header */}
        <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <IconClock size={17} color={theme.accent} />
            <Text style={[styles.modalTitle, { color: theme.text }]} numberOfLines={1}>
              Page History ({snapshots.length})
            </Text>
          </View>
          <Pressable
            onPress={() => void handleSaveNow()}
            style={[styles.primaryPillBtn, { backgroundColor: theme.accentBg, borderWidth: 1, borderColor: theme.accentBorder }]}
          >
            <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
              Save snapshot
            </Text>
          </Pressable>
          <Pressable onPress={onClose} hitSlop={8} style={styles.iconCloseBtn}>
            <IconX size={19} color={theme.textSoft} />
          </Pressable>
        </View>

        {loading ? (
          <View style={styles.centerEmpty}>
            <ActivityIndicator color={theme.accent} />
          </View>
        ) : snapshots.length === 0 ? (
          <View style={styles.centerEmpty}>
            <IconClock size={26} color={theme.textDim} />
            <Text style={[styles.emptyHead, { color: theme.text }]}>No local snapshots yet</Text>
            <Text style={[styles.emptyDesc, { color: theme.textMuted }]}>
              Tap "Save snapshot" to checkpoint this page before major edits. Up to 20 versions are kept locally.
            </Text>
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            {/* Horizontal snapshot selector */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }}
              contentContainerStyle={styles.snapRail}
            >
              {snapshots.map((snap) => {
                const active = snap.id === selectedId;
                return (
                  <Pressable
                    key={snap.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedId(snap.id);
                    }}
                    style={[
                      styles.snapCard,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bgCard,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: "700", color: active ? theme.accent : theme.text }}>
                        {formatSnapTime(snap.ts)}
                      </Text>
                      {snap.label ? (
                        <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textMuted }}>
                          {snap.label}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={{ fontSize: 11.5, color: theme.textSoft }} numberOfLines={1}>
                      {snap.title || "Untitled"}
                    </Text>
                    <Text style={{ fontSize: 10.5, color: theme.textMuted }}>
                      {snap.body_md.length} chars
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {selectedSnap ? (
              <View style={{ flex: 1 }}>
                {/* Diff toolbar */}
                <View style={[styles.diffBar, { borderBottomColor: theme.border, backgroundColor: theme.surface }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      onPress={() => setViewMode("diff")}
                      style={[
                        styles.segChip,
                        {
                          backgroundColor: viewMode === "diff" ? theme.accentBg : theme.pillBg,
                          borderColor: viewMode === "diff" ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: viewMode === "diff" ? theme.accent : theme.textSoft }}>
                        Diff (+{diffSummary.added} / -{diffSummary.removed})
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setViewMode("raw")}
                      style={[
                        styles.segChip,
                        {
                          backgroundColor: viewMode === "raw" ? theme.accentBg : theme.pillBg,
                          borderColor: viewMode === "raw" ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: viewMode === "raw" ? theme.accent : theme.textSoft }}>
                        Snapshot
                      </Text>
                    </Pressable>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Delete snapshot"
                    onPress={() => handleDelete(selectedSnap)}
                    hitSlop={8}
                  >
                    <IconTrash size={15} color={theme.err} />
                  </Pressable>
                </View>

                {/* Diff or Raw content */}
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 2 }}>
                  {selectedSnap.title !== currentTitle ? (
                    <View
                      style={[
                        styles.titleDiffBanner,
                        { backgroundColor: theme.warnBg, borderColor: theme.warn },
                      ]}
                    >
                      <Text style={{ fontSize: 12, color: theme.warn, fontWeight: "600" }}>
                        Title: "{currentTitle}" {"->"} "{selectedSnap.title}"
                      </Text>
                    </View>
                  ) : null}

                  {viewMode === "diff" ? (
                    diffLines.length === 0 ? (
                      <Text style={{ color: theme.textMuted, padding: 14 }}>Empty document.</Text>
                    ) : (
                      diffLines.map((line, idx) => {
                        const isAdd = line.kind === "add";
                        const isDel = line.kind === "del";
                        return (
                          <View
                            key={idx}
                            style={[
                              styles.diffLineRow,
                              {
                                backgroundColor: isAdd
                                  ? theme.okBg
                                  : isDel
                                    ? theme.errBg
                                    : "transparent",
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.diffPrefix,
                                {
                                  color: isAdd ? theme.ok : isDel ? theme.err : theme.textDim,
                                },
                              ]}
                            >
                              {isAdd ? "+" : isDel ? "-" : " "}
                            </Text>
                            <Text
                              selectable
                              style={[
                                styles.diffText,
                                {
                                  color: isAdd ? theme.ok : isDel ? theme.err : theme.textSoft,
                                },
                              ]}
                            >
                              {line.text || " "}
                            </Text>
                          </View>
                        );
                      })
                    )
                  ) : (
                    <Text selectable style={[styles.rawMonoText, { color: theme.textSoft }]}>
                      {selectedSnap.body_md || "(Empty snapshot)"}
                    </Text>
                  )}
                </ScrollView>

                {/* Restore footer */}
                <View style={[styles.modalFooter, { borderTopColor: theme.border, backgroundColor: theme.surface }]}>
                  <Text style={{ fontSize: 12, color: theme.textMuted, flex: 1 }} numberOfLines={1}>
                    Saved {new Date(selectedSnap.ts).toLocaleString()}
                  </Text>
                  {canRestore ? (
                    <Pressable
                      onPress={handleRestore}
                      style={[styles.restoreBtn, { backgroundColor: theme.accent }]}
                    >
                      <IconRestore size={14} color={theme.accentText} />
                      <Text style={{ fontSize: 13.5, fontWeight: "700", color: theme.accentText }}>
                        Restore version
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textMuted }}>
                      Read-only
                    </Text>
                  )}
                </View>
              </View>
            ) : null}
          </View>
        )}
      </View>
    </Modal>
  );
}

