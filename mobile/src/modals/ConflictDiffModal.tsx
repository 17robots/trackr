import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconAlertCircle, IconX } from "../Icons";
import {
  buildConflictFieldDiffs,
  loadMutationQueue,
  removeMutation,
  type ConflictFieldDiff,
  type SyncConflict,
} from "../syncEngine";
import { useTheme } from "../theme";
import { computeLineDiff, formatRelativeDate } from "../types";
import { styles } from "./workspaceToolsStyles";

export { buildConflictFieldDiffs, type ConflictFieldDiff };

// ---------------------------------------------------------------------------
// 4. ConflictDiffModal
// ---------------------------------------------------------------------------

export interface ConflictDiffModalProps {
  visible: boolean;
  conflict: SyncConflict | null;
  queueCount?: number;
  crossVaultLabel?: string | null;
  onSwitchToConflictVault?: () => void;
  onClose: () => void;
  onResolve: (choice: "local" | "remote" | "both", conflict: SyncConflict) => void | Promise<void>;
  onMutationRevUpdated?: (mutationId: string, nextRev: number) => void;
}

interface DiffLine {
  kind: "same" | "local" | "remote";
  text: string;
}

export function ConflictDiffModal({
  visible,
  conflict,
  queueCount = 1,
  crossVaultLabel = null,
  onSwitchToConflictVault,
  onClose,
  onResolve,
  onMutationRevUpdated,
}: ConflictDiffModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [viewMode, setViewMode] = useState<"unified" | "side">("unified");
  const [busyChoice, setBusyChoice] = useState<"local" | "remote" | "both" | null>(null);
  const [resolveError, setResolveError] = useState("");
  const mountedRef = useRef(true);
  // Tracks the latest live mutation rev if an earlier Keep Mine / Merge failed offline
  // (which coalesces and increments rev in the queue), so a subsequent resolution can
  // cleanly delete the bumped entry instead of deadlocking on a stale rev.
  const bumpedMutationRevRef = useRef<{ id: string; rev: number } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setResolveError("");
    bumpedMutationRevRef.current = null;
  }, [visible, conflict?.mutationId, conflict?.nodeId]);

  const fieldDiffs = useMemo(() => {
    if (!conflict) return [];
    return buildConflictFieldDiffs(conflict);
  }, [conflict]);

  const hasBodyDiff = useMemo(() => {
    if (!conflict) return false;
    return (conflict.localBody || "") !== (conflict.remoteBody || "");
  }, [conflict]);

  const diffLines = useMemo<DiffLine[]>(() => {
    if (!conflict) return [];
    return computeLineDiff(conflict.remoteBody || "", conflict.localBody || "").map((entry) => ({
      kind: entry.kind === "del" ? "remote" : entry.kind === "add" ? "local" : "same",
      text: entry.text,
    }));
  }, [conflict]);

  const stats = useMemo(() => {
    let localAdded = 0;
    let remoteRemoved = 0;
    for (const l of diffLines) {
      if (l.kind === "local") localAdded += 1;
      else if (l.kind === "remote") remoteRemoved += 1;
    }
    return { localAdded, remoteRemoved };
  }, [diffLines]);

  const handleChoice = useCallback(
    async (choice: "local" | "remote" | "both") => {
      if (!conflict || busyChoice) return;
      setBusyChoice(choice);
      setResolveError("");
      try {
        await onResolve(choice, conflict);
        // If a prior offline Keep Mine / Merge bumped the mutation's rev, the parent's
        // removeMutation(id, staleRev) was a no-op; clean up the exact bumped rev now.
        const bumped = bumpedMutationRevRef.current;
        if (conflict.mutationId && bumped && bumped.id === conflict.mutationId) {
          await removeMutation(bumped.id, bumped.rev);
          bumpedMutationRevRef.current = null;
        }
      } catch (err) {
        if (conflict.mutationId) {
          try {
            const liveQueue = await loadMutationQueue();
            const liveMut = liveQueue.find((m) => m.id === conflict.mutationId);
            if (liveMut) {
              bumpedMutationRevRef.current = { id: liveMut.id, rev: liveMut.rev };
              onMutationRevUpdated?.(liveMut.id, liveMut.rev);
            }
          } catch {
            // ignore queue inspection error
          }
        }
        if (mountedRef.current) {
          const msg = err instanceof Error ? err.message : String(err);
          setResolveError(
            msg || "Could not save conflict resolution. Retry when online or choose Keep server's.",
          );
        }
      } finally {
        if (mountedRef.current) setBusyChoice(null);
      }
    },
    [conflict, busyChoice, onResolve, onMutationRevUpdated],
  );

  if (!visible || !conflict) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.conflictRoot}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.backdrop }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.conflictCard,
            {
              backgroundColor: theme.surface,
              borderColor: theme.borderStrong,
              marginTop: Math.max(24, insets.top + 12),
              marginBottom: Math.max(20, insets.bottom + 12),
              marginLeft: Math.max(12, insets.left),
              marginRight: Math.max(12, insets.right),
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.conflictHeader, { borderBottomColor: theme.border }]}>
            <View style={[styles.paletteIconBox, { backgroundColor: theme.warnBg }]}>
              <IconAlertCircle size={17} color={theme.warn} />
            </View>
            <View style={styles.flex1}>
              <Text style={[styles.conflictTitle, { color: theme.text }]} numberOfLines={1}>
                Sync Conflict{queueCount > 1 ? ` (1 of ${queueCount})` : ""}:{" "}
                {conflict.title || "Untitled"}
              </Text>
              <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={2}>
                Server changed {formatRelativeDate(conflict.remoteUpdatedAt)}
                {conflict.conflictFields && conflict.conflictFields.length > 0
                  ? ` · ${conflict.conflictFields.join(", ")}`
                  : " while edited offline"}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={({ pressed }) => [
                styles.iconBtnSmall,
                { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
              ]}
            >
              <IconX size={16} color={theme.textSoft} />
            </Pressable>
          </View>

          {/* Explicit non-body field diffs (title, models, view, parent, properties) */}
          {fieldDiffs.length > 0 && (
            <ScrollView
              style={{
                maxHeight: hasBodyDiff ? 160 : 280,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.border,
              }}
              contentContainerStyle={{ padding: 12, gap: 8 }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "700",
                  letterSpacing: 0.5,
                  color: theme.textMuted,
                }}
              >
                CONFLICTING FIELDS ({fieldDiffs.length})
              </Text>
              {fieldDiffs.map((fd) => (
                <View
                  key={fd.key}
                  style={{
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bg,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: theme.border,
                      backgroundColor: theme.bgElevated,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "700", color: theme.text }}>
                      {fd.label}
                    </Text>
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 6,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      backgroundColor: theme.okBg,
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.ok }}>
                      + Mine:
                    </Text>
                    <Text style={{ flex: 1, fontSize: 12, color: theme.text }}>
                      {fd.localValue}
                    </Text>
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 6,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      backgroundColor: theme.errBg,
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.err }}>
                      - Server:
                    </Text>
                    <Text style={{ flex: 1, fontSize: 12, color: theme.text }}>
                      {fd.remoteValue}
                    </Text>
                  </View>
                </View>
              ))}
            </ScrollView>
          )}

          {/* Mode toggle + stats */}
          {hasBodyDiff ? (
          <>
          <View style={[styles.diffToolbar, { borderBottomColor: theme.border }]}>
            <View style={[styles.segmentGroup, { backgroundColor: theme.pillBg }]}>
              <Pressable
                onPress={() => setViewMode("unified")}
                style={[
                  styles.segmentBtn,
                  viewMode === "unified" && { backgroundColor: theme.bgElevated },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: viewMode === "unified" ? theme.text : theme.textMuted },
                  ]}
                >
                  Unified Diff
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setViewMode("side")}
                style={[
                  styles.segmentBtn,
                  viewMode === "side" && { backgroundColor: theme.bgElevated },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: viewMode === "side" ? theme.text : theme.textMuted },
                  ]}
                >
                  Side-by-Side
                </Text>
              </Pressable>
            </View>

            <View style={styles.diffStatPills}>
              <Text style={[styles.diffStatText, { color: theme.ok, backgroundColor: theme.okBg }]}>
                +{stats.localAdded} mine
              </Text>
              <Text style={[styles.diffStatText, { color: theme.err, backgroundColor: theme.errBg }]}>
                -{stats.remoteRemoved} server
              </Text>
            </View>
          </View>

          {/* Diff content */}
          {viewMode === "unified" ? (
            <ScrollView style={styles.diffScroll} contentContainerStyle={styles.diffBodyPad}>
              {diffLines.map((line, idx) => {
                const bg =
                  line.kind === "local"
                    ? theme.okBg
                    : line.kind === "remote"
                      ? theme.errBg
                      : "transparent";
                const prefix = line.kind === "local" ? "+" : line.kind === "remote" ? "-" : " ";
                const prefixColor =
                  line.kind === "local"
                    ? theme.ok
                    : line.kind === "remote"
                      ? theme.err
                      : theme.textDim;
                return (
                  <View key={idx} style={[styles.diffLineRow, { backgroundColor: bg }]}>
                    <Text style={[styles.diffPrefix, { color: prefixColor }]}>{prefix}</Text>
                    <Text style={[styles.diffLineText, { color: theme.text }]}>
                      {line.text || " "}
                    </Text>
                  </View>
                );
              })}
            </ScrollView>
          ) : (
            <ScrollView style={styles.diffScroll} contentContainerStyle={styles.sideContainer}>
              <View
                style={[
                  styles.sidePane,
                  { backgroundColor: theme.bgCode, borderColor: theme.ok },
                ]}
              >
                <Text style={[styles.sidePaneLabel, { color: theme.ok }]}>
                  YOUR LOCAL CHANGES
                </Text>
                <Text style={[styles.diffLineText, { color: theme.text }]}>
                  {conflict.localBody || "(empty)"}
                </Text>
              </View>
              <View
                style={[
                  styles.sidePane,
                  { backgroundColor: theme.bgCode, borderColor: theme.err },
                ]}
              >
                <Text style={[styles.sidePaneLabel, { color: theme.err }]}>
                  SERVER VERSION
                </Text>
                <Text style={[styles.diffLineText, { color: theme.text }]}>
                  {conflict.remoteBody || "(empty)"}
                </Text>
              </View>
            </ScrollView>
          )}
          </>
          ) : (
            <View style={{ paddingHorizontal: 14, paddingVertical: 14 }}>
              <Text style={{ fontSize: 12.5, color: theme.textMuted, lineHeight: 18 }}>
                Page body text is identical — the conflict is only in the fields shown above.
              </Text>
            </View>
          )}

          {/* Resolution error banner */}
          {resolveError ? (
            <View
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                backgroundColor: theme.errBg,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.err,
              }}
            >
              <Text style={{ fontSize: 12, color: theme.err, lineHeight: 17 }}>
                {resolveError}
              </Text>
            </View>
          ) : null}

          {/* Cross-vault notice or 3 Resolution actions */}
          {crossVaultLabel ? (
            <View
              style={[
                styles.conflictFooter,
                {
                  borderTopColor: theme.border,
                  flexDirection: "column",
                  alignItems: "stretch",
                  gap: 10,
                },
              ]}
            >
              <Text style={{ fontSize: 12.5, color: theme.textSoft, lineHeight: 18 }}>
                This conflict belongs to{" "}
                <Text style={{ fontWeight: "700", color: theme.text }}>{crossVaultLabel}</Text>.
                Switch to that vault to resolve it — it will stay queued until then.
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {onSwitchToConflictVault && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Switch to ${crossVaultLabel}`}
                    onPress={onSwitchToConflictVault}
                    style={({ pressed }) => [
                      styles.resolveBtn,
                      {
                        flex: 1,
                        backgroundColor: theme.accent,
                        borderColor: theme.accent,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.resolveBtnText, { color: theme.accentText }]}>
                      Switch Vault
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Keep conflict queued for later"
                  onPress={onClose}
                  style={({ pressed }) => [
                    styles.resolveBtn,
                    {
                      backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated,
                      borderColor: theme.borderStrong,
                    },
                  ]}
                >
                  <Text style={[styles.resolveBtnText, { color: theme.text }]}>Later</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={[styles.conflictFooter, { borderTopColor: theme.border }]}>
              <Pressable
                disabled={Boolean(busyChoice)}
                onPress={() => void handleChoice("local")}
                style={({ pressed }) => [
                  styles.resolveBtn,
                  {
                    backgroundColor: theme.accentBg,
                    borderColor: theme.accentBorder,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                {busyChoice === "local" ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : (
                  <Text style={[styles.resolveBtnText, { color: theme.accent }]}>Keep mine</Text>
                )}
              </Pressable>

              <Pressable
                disabled={Boolean(busyChoice)}
                onPress={() => void handleChoice("remote")}
                style={({ pressed }) => [
                  styles.resolveBtn,
                  {
                    backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated,
                    borderColor: theme.borderStrong,
                  },
                ]}
              >
                {busyChoice === "remote" ? (
                  <ActivityIndicator size="small" color={theme.textSoft} />
                ) : (
                  <Text style={[styles.resolveBtnText, { color: theme.text }]}>Keep server's</Text>
                )}
              </Pressable>

              <Pressable
                disabled={Boolean(busyChoice)}
                onPress={() => void handleChoice("both")}
                style={({ pressed }) => [
                  styles.resolveBtn,
                  {
                    backgroundColor: theme.okBg,
                    borderColor: theme.ok,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                {busyChoice === "both" ? (
                  <ActivityIndicator size="small" color={theme.ok} />
                ) : (
                  <Text style={[styles.resolveBtnText, { color: theme.ok }]}>
                    Save both (append)
                  </Text>
                )}
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

