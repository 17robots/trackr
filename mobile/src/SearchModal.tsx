import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import {
  IconChevronRight,
  IconDatabase,
  IconExternalLink,
  IconFileText,
  IconPlus,
  IconSearch,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import {
  formatRelativeDate,
  isBackingList,
  isCollectionPage,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseNodeAliases,
  type SavedServer,
  type TrackrNode,
} from "./types";

export interface SearchModalProps {
  visible: boolean;
  server: SavedServer | null;
  workspaceId: number;
  nodes: TrackrNode[];
  initialQuery?: string;
  onClose: () => void;
  onSelectNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onCreatePage?: (title: string) => void;
}

type FilterTab = "all" | "pages" | "collections";

export interface ParsedSearchQuery {
  modelFilters: string[];
  tagFilters: string[];
  freeText: string;
  remoteQuery: string;
}

export function parseSearchQuery(rawInput: string): ParsedSearchQuery {
  const raw = rawInput.trim();
  if (!raw) return { modelFilters: [], tagFilters: [], freeText: "", remoteQuery: "" };
  const modelFilters: string[] = [];
  const tagFilters: string[] = [];
  const textParts: string[] = [];
  for (const tok of raw.split(/\s+/)) {
    if (tok.toLowerCase().startsWith("model:") && tok.length > 6) {
      modelFilters.push(tok.slice(6).toLowerCase());
    } else if (tok.startsWith("#") && tok.length > 1) {
      tagFilters.push(tok.slice(1).toLowerCase());
    } else {
      textParts.push(tok);
    }
  }
  const freeText = textParts.join(" ").toLowerCase();
  // Strip client-side operators (e.g. model:Task) before querying server FTS5 search;
  // when only #tag operators are provided, send the tag term(s) so body_omitted pages still match.
  const remoteQuery = textParts.join(" ").trim() || tagFilters.join(" ").trim();
  return { modelFilters, tagFilters, freeText, remoteQuery };
}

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
  initialQuery,
  onClose,
  onSelectNode,
  onOpenNodeNewTab,
  onCreatePage,
}: SearchModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<FilterTab>("all");
  const [remoteResults, setRemoteResults] = useState<TrackrNode[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!visible) {
      setQuery("");
      setTab("all");
      setRemoteResults([]);
      return;
    }
    setTab("all");
    if (initialQuery) {
      setQuery(initialQuery);
    }
  }, [visible, initialQuery]);

  useEffect(() => {
    setTab("all");
    setRemoteResults([]);
  }, [server?.id, server?.activeVault, workspaceId]);

  // Parse search operators: model:<name>, #tag, and free text terms
  const parsedSearch = useMemo(() => parseSearchQuery(query), [query]);

  useEffect(() => {
    const serverQ = parsedSearch.remoteQuery;
    if (!visible || !server || workspaceId <= 0 || serverQ.length < 2) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      void trackrApi
        .searchNodes(server, workspaceId, serverQ, 35)
        .then((res) => {
          if (!cancelled) setRemoteResults(res.nodes ?? []);
        })
        .catch(() => {
          if (!cancelled) setRemoteResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, server, workspaceId, parsedSearch.remoteQuery]);

  const nodesById = useMemo(
    () => (visible ? new Map(nodes.map((n) => [n.id, n])) : new Map<number, TrackrNode>()),
    [visible, nodes],
  );

  const combinedResults = useMemo(() => {
    // MOB-PERF-01: Skip search indexing when closed
    if (!visible) return [];
    const rawQ = query.trim().toLowerCase();
    const { modelFilters, tagFilters, freeText } = parsedSearch;
    const active = nodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n));

    const matchTab = (n: TrackrNode) => {
      if (tab === "collections") return isCollectionPage(n);
      if (tab === "pages") return !isCollectionPage(n);
      return true;
    };

    const matchOperators = (n: TrackrNode): boolean => {
      if (modelFilters.length > 0) {
        const lowerModels = (n.models ?? []).map((m) => m.toLowerCase());
        for (const mf of modelFilters) {
          if (!lowerModels.some((m) => m.includes(mf))) return false;
        }
      }
      if (tagFilters.length > 0) {
        const bodyLow = (n.body_md || "").toLowerCase();
        const tagsProp = String(n.props?.tags ?? n.props?.Tags ?? "").toLowerCase();
        for (const tf of tagFilters) {
          if (!bodyLow.includes(`#${tf}`) && !tagsProp.includes(tf)) return false;
        }
      }
      return true;
    };

    if (!rawQ) {
      return active
        .filter(matchTab)
        .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
        .slice(0, 30);
    }

    const seen = new Set<number>();
    const out: TrackrNode[] = [];

    for (const n of active) {
      if (!matchTab(n) || !matchOperators(n)) continue;
      if (!freeText) {
        seen.add(n.id);
        out.push(n);
        continue;
      }
      const inTitle = (n.title || "").toLowerCase().includes(freeText);
      const inAlias = !inTitle && parseNodeAliases(n).some((a) => a.toLowerCase().includes(freeText));
      const inBody = (n.body_md || "").toLowerCase().includes(freeText);
      let inProps = false;
      if (!inTitle && !inAlias && !inBody) {
        for (const [k, v] of Object.entries(n.props ?? {})) {
          if (isInternalPropKey(k)) continue;
          if (String(v ?? "").toLowerCase().includes(freeText)) {
            inProps = true;
            break;
          }
        }
      }
      if (inTitle || inAlias || inBody || inProps) {
        seen.add(n.id);
        out.push(n);
      }
    }

    for (const r of remoteResults) {
      if (seen.has(r.id) || isTrashedNode(r) || isTemplateNode(r) || isBackingList(r)) continue;
      if (!matchTab(r) || !matchOperators(r)) continue;
      seen.add(r.id);
      out.push(r);
    }

    return out;
  }, [visible, nodes, remoteResults, query, parsedSearch, tab]);

  return (
    <BottomSheet visible={visible} onClose={onClose} heightFraction={0.84}>
      <View style={styles.wrap}>
        {/* Quick Open Input Header */}
        <View style={[styles.searchHead, { borderBottomColor: theme.border }]}>
          <View
            style={[
              styles.inputWrap,
              { backgroundColor: theme.bgInput, borderColor: theme.border },
            ]}
          >
            <IconSearch size={15} color={theme.textMuted} />
            <TextInput
              style={[styles.input, { color: theme.text }]}
              placeholder="Search pages, #tag, model:Task..."
              placeholderTextColor={theme.textMuted}
              value={query}
              onChangeText={setQuery}
              autoFocus
              returnKeyType="search"
              onSubmitEditing={() => {
                if (combinedResults.length > 0) {
                  onClose();
                  onSelectNode(combinedResults[0]);
                } else if (
                  onCreatePage &&
                  query.trim() &&
                  !query.trim().startsWith("#") &&
                  !query.trim().startsWith("model:")
                ) {
                  const title = query.trim();
                  onClose();
                  onCreatePage(title);
                }
              }}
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
            <Text style={[styles.cancelTxt, { color: theme.textSoft }]}>Done</Text>
          </Pressable>
        </View>

        {/* Filter Chips */}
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
                    borderColor: active ? theme.accentBorder : theme.border,
                    backgroundColor: active ? theme.accentBg : theme.bg,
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
              {onCreatePage && query.trim() && !query.trim().startsWith("#") && !query.trim().startsWith("model:") ? (
                <Pressable
                  style={{
                    marginTop: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 14,
                    paddingVertical: 9,
                    borderRadius: 8,
                    backgroundColor: theme.accent,
                  }}
                  onPress={() => {
                    const title = query.trim();
                    onClose();
                    onCreatePage(title);
                  }}
                >
                  <IconPlus size={14} color={theme.accentText} />
                  <Text style={{ fontSize: 13.5, fontWeight: "700", color: theme.accentText }}>
                    Create page &ldquo;{query.trim()}&rdquo;
                  </Text>
                </Pressable>
              ) : null}
            </View>
          }
          ListFooterComponent={
            onCreatePage &&
            combinedResults.length > 0 &&
            query.trim() &&
            !query.trim().startsWith("#") &&
            !query.trim().startsWith("model:") &&
            !combinedResults.some((n) => (n.title || "").toLowerCase() === query.trim().toLowerCase()) ? (
              <Pressable
                style={{
                  marginHorizontal: 14,
                  marginTop: 10,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: theme.accentBorder,
                  backgroundColor: theme.accentBg,
                }}
                onPress={() => {
                  const title = query.trim();
                  onClose();
                  onCreatePage(title);
                }}
              >
                <IconPlus size={14} color={theme.accent} />
                <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.accent }}>
                  Create page &ldquo;{query.trim()}&rdquo;
                </Text>
              </Pressable>
            ) : undefined
          }
          renderItem={({ item }) => {
            const parent = item.parent_id ? nodesById.get(item.parent_id) : null;
            const snippetTerm =
              parsedSearch.freeText ||
              (parsedSearch.tagFilters[0] ? `#${parsedSearch.tagFilters[0]}` : "");
            const snippet = snippetTerm ? extractSnippet(item.body_md, snippetTerm) : "";
            return (
              <View style={[styles.resultRow, { borderBottomColor: theme.rowSep }]}>
                <Pressable
                  style={styles.resultMain}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectNode(item);
                    onClose();
                  }}
                >
                  <View style={styles.resultIcon}>
                    {isCollectionPage(item) ? (
                      <IconDatabase size={15} color={theme.accent} />
                    ) : (
                      <IconFileText size={15} color={theme.textMuted} />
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
                    <Text style={[styles.resultMeta, { color: theme.textMuted }]} numberOfLines={1}>
                      {parent ? `${parent.title} · ` : ""}
                      {formatRelativeDate(item.updated_at)}
                    </Text>
                  </View>
                </Pressable>
                {onOpenNodeNewTab ? (
                  <Pressable
                    hitSlop={8}
                    style={styles.newTabIcon}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenNodeNewTab(item);
                      onClose();
                    }}
                  >
                    <IconExternalLink size={15} color={theme.textMuted} />
                  </Pressable>
                ) : (
                  <IconChevronRight size={15} color={theme.textDim} />
                )}
              </View>
            );
          }}
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  searchHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, fontSize: 15, paddingVertical: 0 },
  cancelTxt: { fontSize: 14, fontWeight: "500" },
  tabsRow: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabChipTxt: { fontSize: 12, fontWeight: "500" },
  listContent: { paddingBottom: 20 },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  resultMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    minWidth: 0,
  },
  resultIcon: { width: 20, alignItems: "center" },
  resultTitle: { fontSize: 14.5, fontWeight: "500" },
  resultSnippet: { fontSize: 12.5, lineHeight: 17 },
  resultMeta: { fontSize: 11.5 },
  newTabIcon: {
    width: 32,
    height: 32,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyWrap: { padding: 36, alignItems: "center" },
  emptyTxt: { fontSize: 13.5 },
});
