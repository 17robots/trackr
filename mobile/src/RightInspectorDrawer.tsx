import * as Haptics from "expo-haptics";
import React, { useMemo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconX } from "./Icons";
import { slugifyHeading } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseMobilePageComments,
  parseNodeAliases,
  type AiCitation,
  type AiResponse,
  type MobilePageComment,
  type TrackrNode,
} from "./types";

export type MobileRightTab = "outline" | "backlinks" | "links" | "ai" | "comments" | "props";

export interface RightInspectorDrawerProps {
  visible: boolean;
  anim: Animated.Value; // 0 = closed (off right edge), 1 = fully open
  currentNode: TrackrNode | null;
  allNodes: TrackrNode[];
  username?: string;
  onClose: () => void;
  onSnapOpen: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onJumpToHeading?: (slug: string) => void;
  onSaveComments?: (node: TrackrNode, nextJson: string) => void;
  onAskVault?: (question: string, activeNodeId?: number) => Promise<AiResponse>;
}

export function RightInspectorDrawer({
  visible,
  anim,
  currentNode,
  allNodes,
  username,
  onClose,
  onSnapOpen,
  onOpenNode,
  onOpenWikilink,
  onJumpToHeading,
  onSaveComments,
  onAskVault,
}: RightInspectorDrawerProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const drawerWidth = Math.min(340, Math.round(winWidth * 0.84));
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;

  const [activeTab, setActiveTab] = useState<MobileRightTab>("outline");
  const [commentDraft, setCommentDraft] = useState("");
  const [expandedPropKey, setExpandedPropKey] = useState<string | null>(null);
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiTurns, setAiTurns] = useState<
    Array<{ role: "user" | "assistant"; text: string; citations?: AiCitation[]; model?: string; error?: string }>
  >([]);

  const handleAskVault = async () => {
    const q = aiQuestion.trim();
    if (!q || aiBusy || !onAskVault) return;
    setAiQuestion("");
    setAiTurns((prev) => [...prev, { role: "user", text: q }]);
    setAiBusy(true);
    try {
      const res = await onAskVault(q, currentNode?.id);
      if (!res.ok) {
        setAiTurns((prev) => [...prev, { role: "assistant", text: "", error: res.error || "AI request failed" }]);
      } else {
        setAiTurns((prev) => [
          ...prev,
          { role: "assistant", text: res.answer || res.text || "", citations: res.citations ?? [], model: res.model },
        ]);
      }
    } catch (err) {
      setAiTurns((prev) => [
        ...prev,
        { role: "assistant", text: "", error: err instanceof Error ? err.message : "Could not reach AI provider" },
      ]);
    } finally {
      setAiBusy(false);
    }
  };

  const vaultProps = useMemo(() => {
    if (!visible || activeTab !== "props") return [];
    const skip = new Set(["icon", "cover", "full_width", "editor_mode", "node_view", "open_display"]);
    const map = new Map<string, TrackrNode[]>();
    for (const n of allNodes) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      for (const [k, v] of Object.entries(n.props ?? {})) {
        if (k.startsWith("_") || skip.has(k)) continue;
        if (v === undefined || v === null || v === "") continue;
        const arr = map.get(k) ?? [];
        arr.push(n);
        map.set(k, arr);
      }
    }
    return Array.from(map.entries())
      .map(([key, pages]) => ({
        key,
        pages: pages.sort((a, b) => a.title.localeCompare(b.title)),
      }))
      .sort((a, b) => b.pages.length - a.pages.length || a.key.localeCompare(b.key));
  }, [visible, activeTab, allNodes]);

  // Swipe right anywhere on the drawer to dismiss smoothly
  const closePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          g.dx > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.25,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          anim.stopAnimation();
        },
        onPanResponderMove: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          const progress = Math.max(0, Math.min(1, 1 - g.dx / w));
          anim.setValue(progress);
        },
        onPanResponderRelease: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          if (g.dx > w * 0.25 || g.vx > 0.35) {
            onClose();
          } else {
            onSnapOpen();
          }
        },
        onPanResponderTerminate: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          if (g.dx > w * 0.25 || g.vx > 0.35) {
            onClose();
          } else {
            onSnapOpen();
          }
        },
      }),
    [anim, onClose, onSnapOpen],
  );

  const headings = useMemo(() => {
    if (!visible || !currentNode?.body_md) return [];
    const out: Array<{ level: number; text: string; slug: string }> = [];
    let inFence = false;
    for (const line of currentNode.body_md.split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{1,6})\s+(.+)$/.exec(t);
      if (m) {
        const txt = m[2].trim();
        out.push({ level: m[1].length, text: txt, slug: slugifyHeading(txt) });
      }
    }
    return out;
  }, [visible, currentNode?.body_md]);

  const backlinks = useMemo(() => {
    if (!visible || !currentNode) return [];
    const names = new Set<string>(
      [currentNode.title, ...parseNodeAliases(currentNode)]
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );
    if (names.size === 0) return [];
    const out: TrackrNode[] = [];
    const re = /\[\[([^\[\]|#\n]+)/g;
    for (const n of allNodes) {
      if (n.id === currentNode.id || isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) {
        continue;
      }
      let matched = false;
      if (n.body_md && n.body_md.includes("[[")) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(n.body_md)) !== null) {
          if (names.has(m[1].trim().toLowerCase())) {
            matched = true;
            break;
          }
        }
      }
      if (!matched && n.props) {
        for (const [k, v] of Object.entries(n.props)) {
          if (k.startsWith("_") || typeof v !== "string") continue;
          if (v.includes("[[")) {
            re.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = re.exec(v)) !== null) {
              if (names.has(m[1].trim().toLowerCase())) {
                matched = true;
                break;
              }
            }
          }
          if (matched) break;
        }
      }
      if (matched) out.push(n);
    }
    return out;
  }, [visible, currentNode, allNodes]);

  const outgoing = useMemo(() => {
    if (!visible || !currentNode) return [];
    const byKey = new Map<string, TrackrNode>();
    for (const n of allNodes) {
      if (isTrashedNode(n) || isTemplateNode(n)) continue;
      const k = n.title.trim().toLowerCase();
      if (k && !byKey.has(k)) byKey.set(k, n);
      for (const al of parseNodeAliases(n)) {
        const ak = al.toLowerCase();
        if (ak && !byKey.has(ak)) byKey.set(ak, n);
      }
    }
    const seen = new Set<string>();
    const out: Array<{ target: string; node?: TrackrNode }> = [];
    const re = /\[\[([^\[\]|#\n]+)/g;
    const body = currentNode.body_md || "";
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const target = m[1].trim();
      const key = target.toLowerCase();
      if (!target || seen.has(key)) continue;
      seen.add(key);
      out.push({ target, node: byKey.get(key) });
    }
    return out;
  }, [visible, currentNode, allNodes]);

  const comments = useMemo(
    () => (currentNode ? parseMobilePageComments(currentNode.props?._comments_json) : []),
    [currentNode],
  );

  const openComments = useMemo(() => comments.filter((c) => !c.resolved), [comments]);

  const commitComments = (next: MobilePageComment[]) => {
    if (!currentNode || !onSaveComments) return;
    onSaveComments(currentNode, next.length > 0 ? JSON.stringify(next) : "");
  };

  const handleAddComment = () => {
    const txt = commentDraft.trim();
    if (!txt || !currentNode) return;
    const next: MobilePageComment[] = [
      ...comments,
      {
        id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        author: username || "You",
        text: txt,
        createdAt: new Date().toISOString(),
        resolved: false,
      },
    ];
    commitComments(next);
    setCommentDraft("");
    void Haptics.selectionAsync();
  };

  if (!visible) return null;

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [drawerWidth, 0],
  });
  const backdropOpacity = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.45],
  });

  const minLevel = headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 1;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: "#000", opacity: backdropOpacity },
        ]}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>

      <Animated.View
        {...closePanResponder.panHandlers}
        style={[
          styles.drawer,
          {
            width: drawerWidth,
            backgroundColor: theme.sidebar,
            borderLeftColor: theme.border,
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: Math.max(insets.bottom, 12),
            transform: [{ translateX }],
          },
        ]}
      >
        {/* Header & Tab Strip */}
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <View style={styles.tabRow}>
            {(
              [
                { id: "outline", label: "Outline" },
                { id: "backlinks", label: `Back (${backlinks.length})` },
                { id: "links", label: `Links (${outgoing.length})` },
                ...(onAskVault ? [{ id: "ai" as MobileRightTab, label: "✦ AI" }] : []),
                { id: "comments", label: `Notes (${openComments.length})` },
                { id: "props", label: "Props" },
              ] as Array<{ id: MobileRightTab; label: string }>
            ).map((t) => {
              const active = activeTab === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setActiveTab(t.id);
                  }}
                  style={[
                    styles.tabBtn,
                    active && { backgroundColor: theme.accentBg },
                  ]}
                >
                  <Text
                    style={[
                      styles.tabTxt,
                      { color: active ? theme.accent : theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <IconX size={16} color={theme.textMuted} />
          </Pressable>
        </View>

        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
          {activeTab === "outline" && (
            headings.length === 0 ? (
              <Text style={[styles.empty, { color: theme.textMuted }]}>
                No headings in this note yet.
              </Text>
            ) : (
              headings.map((h, idx) => (
                <Pressable
                  key={`${h.slug}-${idx}`}
                  style={[
                    styles.outlineRow,
                    { paddingLeft: 10 + Math.max(0, h.level - minLevel) * 14 },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onJumpToHeading?.(h.slug);
                  }}
                >
                  <Text style={[styles.outlineTxt, { color: theme.text }]} numberOfLines={2}>
                    {h.text}
                  </Text>
                </Pressable>
              ))
            )
          )}

          {activeTab === "backlinks" && (
            backlinks.length === 0 ? (
              <Text style={[styles.empty, { color: theme.textMuted }]}>
                No pages link to "{currentNode?.title ?? "this page"}" yet.
              </Text>
            ) : (
              backlinks.map((n) => (
                <Pressable
                  key={n.id}
                  style={[
                    styles.card,
                    { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenNode(n);
                  }}
                >
                  <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                    {n.title || "Untitled"}
                  </Text>
                  {n.models?.[0] ? (
                    <Text style={[styles.cardMeta, { color: theme.textMuted }]}>
                      {n.models[0]}
                    </Text>
                  ) : null}
                </Pressable>
              ))
            )
          )}

          {activeTab === "links" && (
            outgoing.length === 0 ? (
              <Text style={[styles.empty, { color: theme.textMuted }]}>
                No outgoing [[wikilinks]] in this note.
              </Text>
            ) : (
              outgoing.map((ol) => (
                <Pressable
                  key={ol.target}
                  style={[
                    styles.card,
                    { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    if (ol.node) onOpenNode(ol.node);
                    else onOpenWikilink(ol.target);
                  }}
                >
                  <Text
                    style={[
                      styles.cardTitle,
                      { color: ol.node ? theme.text : theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {ol.node ? ol.node.title : `◌ ${ol.target}`}
                  </Text>
                  {!ol.node && (
                    <Text style={[styles.cardMeta, { color: theme.accent }]}>
                      Tap to create
                    </Text>
                  )}
                </Pressable>
              ))
            )
          )}

          {activeTab === "comments" && (
            <View style={{ gap: 8 }}>
              {openComments.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No open comments on this page.
                </Text>
              ) : (
                openComments.map((c) => (
                  <View
                    key={c.id}
                    style={[
                      styles.card,
                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    ]}
                  >
                    {c.quote ? (
                      <Text
                        style={[
                          styles.quote,
                          { color: theme.textMuted, borderLeftColor: theme.accent },
                        ]}
                        numberOfLines={2}
                      >
                        “{c.quote}”
                      </Text>
                    ) : null}
                    <View style={styles.commentHead}>
                      <Text style={[styles.commentAuthor, { color: theme.text }]}>
                        {c.author}
                      </Text>
                      {onSaveComments && (
                        <Pressable
                          onPress={() =>
                            commitComments(
                              comments.map((x) =>
                                x.id === c.id ? { ...x, resolved: true } : x,
                              ),
                            )
                          }
                        >
                          <Text style={{ fontSize: 12, color: theme.accent }}>✓ Resolve</Text>
                        </Pressable>
                      )}
                    </View>
                    <Text style={[styles.commentBody, { color: theme.text }]}>{c.text}</Text>
                  </View>
                ))
              )}

              {currentNode && onSaveComments && (
                <View style={styles.commentComposer}>
                  <TextInput
                    style={[
                      styles.commentInput,
                      {
                        backgroundColor: theme.bgElevated,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                    placeholder="Add a comment…"
                    placeholderTextColor={theme.textDim}
                    value={commentDraft}
                    onChangeText={setCommentDraft}
                    multiline
                  />
                  <Pressable
                    onPress={handleAddComment}
                    disabled={!commentDraft.trim()}
                    style={[
                      styles.commentSend,
                      {
                        backgroundColor: commentDraft.trim() ? theme.accent : theme.bgElevated,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: commentDraft.trim() ? "#fff" : theme.textMuted,
                        fontWeight: "600",
                        fontSize: 13,
                      }}
                    >
                      Post comment
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}

          {activeTab === "props" && (
            vaultProps.length === 0 ? (
              <Text style={[styles.empty, { color: theme.textMuted }]}>
                No properties used in this vault yet.
              </Text>
            ) : (
              vaultProps.map((prop) => {
                const isOpen = expandedPropKey === prop.key;
                return (
                  <View
                    key={prop.key}
                    style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                  >
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setExpandedPropKey((cur) => (cur === prop.key ? null : prop.key));
                      }}
                      style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}
                    >
                      <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                        {`${isOpen ? "▾" : "▸"} ${prop.key}`}
                      </Text>
                      <Text style={{ fontSize: 12, color: theme.textMuted }}>{prop.pages.length}</Text>
                    </Pressable>
                    {isOpen && (
                      <View style={{ marginTop: 8, gap: 6 }}>
                        {prop.pages.slice(0, 30).map((pg) => (
                          <Pressable
                            key={pg.id}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onClose();
                              onOpenNode(pg);
                            }}
                            style={{ paddingVertical: 4, paddingHorizontal: 6 }}
                          >
                            <Text style={{ fontSize: 13, color: theme.accent }} numberOfLines={1}>
                              {pg.title}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })
            )
          )}

          {activeTab === "ai" && (
            <View style={{ gap: 10 }}>
              <Text style={{ fontSize: 12, color: theme.textMuted, lineHeight: 17 }}>
                Ask anything across your vault. Answers cite relevant notes with clickable links.
              </Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <TextInput
                  value={aiQuestion}
                  onChangeText={setAiQuestion}
                  placeholder="Ask your vault…"
                  placeholderTextColor={theme.textMuted}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleAskVault()}
                  style={{
                    flex: 1,
                    borderWidth: 1,
                    borderColor: theme.border,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    color: theme.text,
                    backgroundColor: theme.bgInput,
                    fontSize: 13,
                  }}
                />
                <Pressable
                  onPress={() => void handleAskVault()}
                  disabled={aiBusy || !aiQuestion.trim()}
                  style={{
                    backgroundColor: theme.accent,
                    borderRadius: 8,
                    paddingHorizontal: 12,
                    justifyContent: "center",
                    opacity: aiBusy || !aiQuestion.trim() ? 0.5 : 1,
                  }}
                >
                  <Text style={{ color: "#fff", fontSize: 12.5, fontWeight: "600" }}>
                    {aiBusy ? "…" : "Ask"}
                  </Text>
                </Pressable>
              </View>
              {aiTurns.map((t, idx) => (
                <View
                  key={idx}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: t.role === "user" ? theme.bgInput : theme.bgCard,
                    gap: 6,
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                    {t.role === "user" ? "YOU" : `✦ ASK VAULT${t.model ? ` · ${t.model}` : ""}`}
                  </Text>
                  {t.error ? (
                    <Text style={{ fontSize: 12.5, color: "#dc2626" }}>{t.error}</Text>
                  ) : (
                    <Text style={{ fontSize: 13, color: theme.text, lineHeight: 19 }}>{t.text}</Text>
                  )}
                  {(t.citations?.length ?? 0) > 0 && (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                      {t.citations!.map((c) => (
                        <Pressable
                          key={c.id}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            const found = allNodes.find((n) => n.id === c.id);
                            onClose();
                            if (found) onOpenNode(found);
                            else onOpenWikilink(c.title);
                          }}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                            borderRadius: 999,
                            borderWidth: 1,
                            borderColor: theme.border,
                            backgroundColor: theme.accentBg,
                          }}
                        >
                          <Text style={{ fontSize: 11.5, color: theme.accent, fontWeight: "600" }}>
                            ↗ {c.title}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  drawer: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    elevation: 16,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: -4, height: 0 },
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  tabRow: {
    flex: 1,
    flexDirection: "row",
    gap: 2,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 6,
    alignItems: "center",
  },
  tabTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  closeBtn: {
    padding: 6,
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    padding: 12,
    gap: 6,
  },
  empty: {
    fontSize: 13,
    lineHeight: 19,
    paddingVertical: 12,
  },
  outlineRow: {
    paddingVertical: 7,
    paddingRight: 8,
    borderRadius: 6,
  },
  outlineTxt: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 10,
    gap: 4,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  cardMeta: {
    fontSize: 11.5,
  },
  quote: {
    fontSize: 12,
    fontStyle: "italic",
    borderLeftWidth: 2,
    paddingLeft: 8,
    marginBottom: 4,
  },
  commentHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  commentAuthor: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  commentBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  commentComposer: {
    gap: 6,
    marginTop: 6,
  },
  commentInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 9,
    minHeight: 56,
    fontSize: 13.5,
    textAlignVertical: "top",
  },
  commentSend: {
    alignSelf: "flex-end",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 7,
  },
});
