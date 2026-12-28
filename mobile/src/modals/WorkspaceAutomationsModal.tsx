import React, { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Switch, Text, TextInput, View } from "react-native";
import { BottomSheet } from "../BottomSheet";
import { IconEdit, IconPlay, IconSearch, IconZap } from "../Icons";
import { useTheme } from "../theme";
import { automationNeedsInputs, parseAutomationBlock, type Automation, type PageBlock, type TrackrNode } from "../types";
import { styles } from "./workspaceToolsStyles";

// ---------------------------------------------------------------------------
// 5. WorkspaceAutomationsModal (Workspace-wide Automations overview)
// ---------------------------------------------------------------------------

export interface WorkspaceAutomationsModalProps {
  visible: boolean;
  onClose: () => void;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  runningAutomationKey?: string | null;
  onRunAutomation: (automationId: number) => void;
  onToggleAutomation: (block: PageBlock, enabled: boolean) => void;
  onOpenPageAutomations: (node: TrackrNode) => void;
  isViewer?: boolean;
}

export function WorkspaceAutomationsModal({
  visible,
  onClose,
  allNodes,
  allBlocks,
  runningAutomationKey,
  onRunAutomation,
  onToggleAutomation,
  onOpenPageAutomations,
  isViewer = false,
}: WorkspaceAutomationsModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");

  const closeThen = (fn: () => void) => {
    onClose();
    fn();
  };

  const nodesById = useMemo(() => {
    const m = new Map<number, TrackrNode>();
    if (!visible) return m;
    for (const n of allNodes) m.set(n.id, n);
    return m;
  }, [visible, allNodes]);

  const items = useMemo(() => {
    if (!visible) return [];
    const q = query.trim().toLowerCase();
    const out: Array<{ block: PageBlock; auto: Automation; host: TrackrNode | null }> = [];
    for (const b of allBlocks) {
      if (b.kind !== "automation") continue;
      const auto = parseAutomationBlock(b);
      if (!auto) continue;
      const host = nodesById.get(b.container_id) ?? null;
      if (
        q &&
        !auto.name.toLowerCase().includes(q) &&
        !auto.trigger.kind.toLowerCase().includes(q) &&
        !(host?.title || "").toLowerCase().includes(q)
      ) {
        continue;
      }
      out.push({ block: b, auto, host });
    }
    return out;
  }, [visible, allBlocks, nodesById, query]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Workspace Automations (${items.length})`}
      heightFraction={0.82}
    >
      <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            height: 36,
            paddingHorizontal: 10,
            borderRadius: 8,
            borderWidth: 1,
            backgroundColor: theme.bgInput,
            borderColor: theme.border,
          }}
        >
          <IconSearch size={14} color={theme.textMuted} />
          <TextInput
            style={{ flex: 1, fontSize: 13.5, color: theme.text }}
            value={query}
            onChangeText={setQuery}
            placeholder="Filter automations..."
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
          />
        </View>
      </View>
      <FlatList
        data={items}
        keyExtractor={(it) => String(it.block.id)}
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 24, gap: 8 }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <IconZap size={22} color={theme.textDim} />
            <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
              No automations in this workspace
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Open any page&apos;s Settings → Automations tab to create automations, connections, or secrets.
            </Text>
          </View>
        }
        renderItem={({ item: { block, auto, host } }) => {
          const running = runningAutomationKey === `${auto.id}:0`;
          return (
            <View
              style={{
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.bgCard,
                padding: 12,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 14.5, fontWeight: "700", color: theme.text }} numberOfLines={1}>
                    {auto.name}
                  </Text>
                  <Text style={{ fontSize: 12, color: theme.textMuted }} numberOfLines={1}>
                    {auto.trigger.kind}
                    {host ? ` · on ${host.title || "Untitled"}` : ""}
                  </Text>
                </View>
                {!isViewer && (
                  <Switch
                    value={auto.enabled}
                    onValueChange={(next) => onToggleAutomation(block, next)}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  />
                )}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {!isViewer && (
                  <Pressable
                    disabled={!auto.enabled || running}
                    onPress={() => {
                      const needsSheet =
                        automationNeedsInputs(auto) ||
                        auto.inputs.length > 0 ||
                        Boolean(auto.trigger?.secret);
                      if (needsSheet) {
                        closeThen(() => onRunAutomation(auto.id));
                      } else {
                        onRunAutomation(auto.id);
                      }
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: auto.enabled ? theme.accentBorder : theme.border,
                      backgroundColor: auto.enabled ? theme.accentBg : theme.bgInput,
                    }}
                  >
                    {running ? (
                      <ActivityIndicator size={11} color={theme.accent} />
                    ) : (
                      <IconPlay size={11} color={auto.enabled ? theme.accent : theme.textDim} filled />
                    )}
                    <Text style={{ fontSize: 12, fontWeight: "600", color: auto.enabled ? theme.accent : theme.textDim }}>
                      Run now
                    </Text>
                  </Pressable>
                )}
                {host && (
                  <Pressable
                    onPress={() => closeThen(() => onOpenPageAutomations(host))}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: theme.border,
                      backgroundColor: theme.bgInput,
                    }}
                  >
                    <IconEdit size={11} color={theme.textSoft} />
                    <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textSoft }}>
                      {isViewer ? "View" : "Configure"}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          );
        }}
      />
    </BottomSheet>
  );
}

