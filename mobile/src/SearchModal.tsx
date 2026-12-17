import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { IconChevronRight, IconDatabase, IconFileText, IconSearch, IconX } from "./Icons";
import { useTheme } from "./theme";
import {
  formatRelativeDate,
  isCollectionPage,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  type SavedServer,
  type TrackrNode,
} from "./types";

interface SearchModalProps {
  visible: boolean;
  server: SavedServer | null;
  workspaceId: number;
  nodes: TrackrNode[];
  onClose: () => void;
  onSelectNode: (node: TrackrNode) => void;
}

type FilterTab = "all" | "pages" | "collections";

function extractSnippet(body: string, q: string): string {
  const clean = (body || "")
    .replace(/:::trackr-[^:\n]+:::/g, " ")
    .replace(/[#*_`>\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  const idx = clean.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return clean.slice(0, 110);
  const start = Math.max(0, idx - 32);
  const end = Math.min(clean.length, idx + q.length + 72);
  return `${start > 0 ? "..." : ""}${clean.slice(start, end)}${end < clean.length ? "..." : ""}`;
}

export function SearchModal({
  visible,
  server,
  workspaceId,
  nodes,
  onClose,
  onSelectNode,
}: SearchModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<FilterTab>("all");
  const [remoteResults, setRemoteResults] = useState<TrackrNode[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!visible) {
      setQuery("");
      setRemoteResults([]);
      return;
    }
  }, [visible]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!visible || !server || workspaceId <= 0 || trimmed.length < 2) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      void trackrApi
        .searchNodes(server, workspaceId, trimmed, 35)
        .then((res) => {
          if (!cancelled) setRemoteResults(res.nodes ?? []);
        })
        .catch(() => {
          if (!cancelled) setRemoteResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, server, workspaceId, query]);

  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const combinedResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    const active = nodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));

    const matchTab = (n: TrackrNode) => {
      if (tab === "collections") return isCollectionPage(n);
      if (tab === "pages") return !isCollectionPage(n);
      return true;
    };

    if (!q) {
      return active
        .filter(matchTab)
        .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
        .slice(0, 30);
    }

    const seen = new Set<number>();
    const out: TrackrNode[] = [];

    // 1. Instant local title / property matches first
    for (const n of active) {
      if (!matchTab(n)) continue;
      const inTitle = (n.title || "").toLowerCase().includes(q);
      const inBody = (n.body_md || "").toLowerCase().includes(q);
      let inProps = false;
      if (!inTitle && !inBody) {
        for (const [k, v] of Object.entries(n.props ?? {})) {
          if (isInternalPropKey(k)) continue;
          if (String(v ?? "").toLowerCase().includes(q)) {
            inProps = true;
            break;
          }
        }
      }
      if (inTitle || inBody || inProps) {
        seen.add(n.id);
        out.push(n);
      }
    }

    // 2. Append server FTS5 hits not already matched locally
    for (const r of remoteResults) {
      if (seen.has(r.id) || isTrashedNode(r) || isTemplateNode(r)) continue;
      if (!matchTab(r)) continue;
      seen.add(r.id);
      out.push(r);
    }

    return out;
  }, [nodes, remoteResults, query, tab]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.wrap, { backgroundColor: theme.bg }]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[styles.searchHead, { borderBottomColor: theme.border }]}>
          <View
            style={[
              styles.inputWrap,
              { backgroundColor: theme.bgInput, borderColor: theme.border },
            ]}
          >
            <IconSearch size={16} color={theme.textMuted} />
            <TextInput
              style={[styles.input, { color: theme.text }]}
              placeholder="Search titles, properties, and notes..."
              placeholderTextColor={theme.textDim}
              value={query}
              onChangeText={setQuery}
              autoFocus
              returnKeyType="search"
            />
            {searching ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : query ? (
              <Pressable onPress={() => setQuery("")} hitSlop={8}>
                <IconX size={15} color={theme.textMuted} />
              </Pressable>
            ) : null}
          </View>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={[styles.cancelTxt, { color: theme.accent }]}>Cancel</Text>
          </Pressable>
        </View>

        {/* Filter chips */}
        <View style={[styles.tabsRow, { borderBottomColor: theme.border }]}>
          {(
            [
              { id: "all", label: "All" },
              { id: "pages", label: "Pages" },
              { id: "collections", label: "Collections" },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <Pressable
                key={t.id}
                style={[
                  styles.tabChip,
                  {
                    borderColor: active ? theme.accent : theme.border,
                    backgroundColor: active ? theme.accentBg : theme.bgCard,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setTab(t.id);
                }}
              >
                <Text
                  style={[
                    styles.tabChipTxt,
                    { color: active ? theme.accent : theme.textSoft },
                  ]}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <FlatList
          data={combinedResults}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                {query.trim() ? "No matching pages found." : "No pages in this workspace."}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const parent = item.parent_id ? nodesById.get(item.parent_id) : null;
            const snippet = query.trim() ? extractSnippet(item.body_md, query.trim()) : "";
            return (
              <Pressable
                style={[styles.resultRow, { borderBottomColor: theme.border }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectNode(item);
                  onClose();
                }}
              >
                <View style={styles.resultIcon}>
                  {isCollectionPage(item) ? (
                    <IconDatabase size={16} color={theme.accent} />
                  ) : (
                    <IconFileText size={16} color={theme.textMuted} />
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={[styles.resultTitle, { color: theme.text }]} numberOfLines={1}>
                    {item.title || "Untitled"}
                  </Text>
                  {snippet ? (
                    <Text
                      style={[styles.resultSnippet, { color: theme.textSoft }]}
                      numberOfLines={2}
                    >
                      {snippet}
                    </Text>
                  ) : null}
                  <Text style={[styles.resultMeta, { color: theme.textDim }]} numberOfLines={1}>
                    {parent ? `${parent.title} · ` : ""}
                    {formatRelativeDate(item.updated_at)}
                  </Text>
                </View>
                <IconChevronRight size={15} color={theme.textDim} />
              </Pressable>
            );
          }}
        />
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  searchHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 40,
    paddingHorizontal: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  input: { flex: 1, fontSize: 14.5, paddingVertical: 0 },
  cancelTxt: { fontSize: 14.5, fontWeight: "600" },
  tabsRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  tabChipTxt: { fontSize: 12.5, fontWeight: "600" },
  listContent: { paddingBottom: 32 },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  resultIcon: { width: 22, alignItems: "center" },
  resultTitle: { fontSize: 15, fontWeight: "600" },
  resultSnippet: { fontSize: 12.5, lineHeight: 17 },
  resultMeta: { fontSize: 11.5 },
  emptyWrap: { padding: 36, alignItems: "center" },
  emptyTxt: { fontSize: 13.5 },
});
