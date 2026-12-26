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
import { IconChevronDown, IconChevronRight, IconHash, IconSearch, IconX } from "./Icons";
import { slugifyHeading } from "./MarkdownView";
import { LocalGraphCanvas } from "./PageExtrasModals";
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

export type MobileRightTab =
  | "outline"
  | "backlinks"
  | "links"
  | "tags"
  | "graph"
  | "ai"
  | "comments"
  | "props";

export interface DrawerHeadingTarget {
  text: string;
  level: number;
  slug: string;
  line?: number;
}

export interface LinkedMentionGroup {
  sourceNode: TrackrNode;
  snippets: string[];
}

export interface IncomingUnlinkedMention {
  sourceNode: TrackrNode;
  matchedText: string;
  snippet: string;
}

export interface OutgoingUnlinkedMention {
  targetNode: TrackrNode;
  matchedText: string;
  snippet: string;
}

export interface NestedTagNode {
  name: string;
  fullPath: string;
  directCount: number;
  totalCount: number;
  children: NestedTagNode[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Masks fenced code blocks, inline code, wikilinks, markdown links, and URLs with spaces (preserving indices). */
function maskNonProseRanges(body: string): string {
  if (!body) return "";
  const blank = (m: string) => " ".repeat(m.length);
  return body
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/`[^`\n]+`/g, blank)
    .replace(/!?\[\[[^\]]+\]\]/g, blank)
    .replace(/!\[[^\]]*\]\([^)]+\)/g, blank)
    .replace(/\[[^\]]+\]\([^)]+\)/g, blank)
    .replace(/https?:\/\/\S+/gi, blank);
}

function makeSnippet(text: string, idx: number, matchLen: number): string {
  const start = Math.max(0, idx - 38);
  const end = Math.min(text.length, idx + matchLen + 56);
  const core = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${core}${end < text.length ? "…" : ""}`;
}

function buildWordMatchRegex(term: string): RegExp {
  const esc = escapeRegExp(term.trim());
  const startsWord = /^[A-Za-z0-9_]/.test(term.trim());
  const endsWord = /[A-Za-z0-9_]$/.test(term.trim());
  const pre = startsWord ? "(?<![A-Za-z0-9_])" : "";
  const post = endsWord ? "(?![A-Za-z0-9_])" : "";
  return new RegExp(`${pre}${esc}${post}`, "i");
}

/** Finds all notes linking to `currentNode` (matching title, aliases, or numeric ID) with context snippets per occurrence. */
export function collectLinkedMentionGroups(
  currentNode: TrackrNode,
  allNodes: TrackrNode[],
): LinkedMentionGroup[] {
  const names = new Set<string>(
    [currentNode.title, String(currentNode.id), ...parseNodeAliases(currentNode)]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  if (names.size === 0) return [];

  const groups: LinkedMentionGroup[] = [];
  const re = /!?\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;

  for (const n of allNodes) {
    if (n.id === currentNode.id || isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) {
      continue;
    }
    const snippets: string[] = [];
    const body = n.body_md || "";
    if (body.includes("[[")) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(body)) !== null) {
        const target = m[1].split("^")[0].trim().toLowerCase();
        if (names.has(target)) {
          if (snippets.length < 6) {
            snippets.push(makeSnippet(body, m.index, m[0].length));
          }
        }
      }
    }
    if (n.props) {
      for (const [k, v] of Object.entries(n.props)) {
        if (k.startsWith("_") || typeof v !== "string") continue;
        if (v.includes("[[")) {
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(v)) !== null) {
            const target = m[1].split("^")[0].trim().toLowerCase();
            if (names.has(target)) {
              if (snippets.length < 6) {
                snippets.push(`${k}: ${v.trim()}`);
              }
              break;
            }
          }
        }
      }
    }
    if (snippets.length > 0) {
      groups.push({ sourceNode: n, snippets });
    }
  }
  return groups;
}

/** Finds incoming notes mentioning `currentNode`'s title or aliases in plain text outside `[[...]]`. */
export function collectIncomingUnlinkedMentions(
  currentNode: TrackrNode,
  allNodes: TrackrNode[],
): IncomingUnlinkedMention[] {
  const candidates = [currentNode.title, ...parseNodeAliases(currentNode)]
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  if (candidates.length === 0) return [];
  const regexes = candidates.map((c) => buildWordMatchRegex(c));

  const out: IncomingUnlinkedMention[] = [];
  for (const n of allNodes) {
    if (n.id === currentNode.id || isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) {
      continue;
    }
    const body = n.body_md || "";
    if (!body) continue;
    const masked = maskNonProseRanges(body);
    for (const re of regexes) {
      const m = re.exec(masked);
      if (m && m.index >= 0) {
        const matchedText = body.slice(m.index, m.index + m[0].length);
        out.push({
          sourceNode: n,
          matchedText,
          snippet: makeSnippet(body, m.index, m[0].length),
        });
        break;
      }
    }
    if (out.length >= 40) break;
  }
  return out;
}

/** Finds other notes whose title or aliases appear unlinked inside `currentNode`'s body. */
export function collectOutgoingUnlinkedMentions(
  currentNode: TrackrNode,
  allNodes: TrackrNode[],
  alreadyLinkedIds: Set<number>,
): OutgoingUnlinkedMention[] {
  const body = currentNode.body_md || "";
  if (!body) return [];
  const masked = maskNonProseRanges(body);
  const maskedLower = masked.toLowerCase();
  const out: OutgoingUnlinkedMention[] = [];

  for (const other of allNodes) {
    if (
      other.id === currentNode.id ||
      alreadyLinkedIds.has(other.id) ||
      isTrashedNode(other) ||
      isTemplateNode(other) ||
      isBackingList(other)
    ) {
      continue;
    }
    const candidates = [other.title, ...parseNodeAliases(other)]
      .map((s) => s.trim())
      .filter((s) => s.length >= 3);
    for (const cand of candidates) {
      // Fast lowercase substring check before regex
      if (!maskedLower.includes(cand.toLowerCase())) continue;
      const re = buildWordMatchRegex(cand);
      const m = re.exec(masked);
      if (m && m.index >= 0) {
        const matchedText = body.slice(m.index, m.index + m[0].length);
        out.push({
          targetNode: other,
          matchedText,
          snippet: makeSnippet(body, m.index, m[0].length),
        });
        break;
      }
    }
    if (out.length >= 40) break;
  }
  return out;
}

/** Extracts nested `#parent/child` tags across all active notes and builds a collapsible tag tree with note counts. */
export function buildNestedTagTree(allNodes: TrackrNode[]): NestedTagNode[] {
  interface MutableNode {
    name: string;
    fullPath: string;
    directIds: Set<number>;
    allIds: Set<number>;
    children: Map<string, MutableNode>;
  }

  const root = new Map<string, MutableNode>();
  const inlineTagRe = /(?:^|(?<=\s))#([A-Za-z][A-Za-z0-9_/-]*)/g;

  const recordTag = (nodeId: number, rawTag: string) => {
    const clean = rawTag.replace(/^#+/, "").replace(/\/+$/, "").trim();
    if (!clean) return;
    const segments = clean.split("/").filter(Boolean);
    if (segments.length === 0) return;

    let map = root;
    let pathAcc = "";
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      const key = seg.toLowerCase();
      pathAcc = pathAcc ? `${pathAcc}/${seg}` : seg;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          name: seg,
          fullPath: pathAcc,
          directIds: new Set<number>(),
          allIds: new Set<number>(),
          children: new Map<string, MutableNode>(),
        };
        map.set(key, entry);
      }
      entry.allIds.add(nodeId);
      if (i === segments.length - 1) {
        entry.directIds.add(nodeId);
      }
      map = entry.children;
    }
  };

  for (const n of allNodes) {
    if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
    const body = n.body_md || "";
    if (body.includes("#")) {
      const stripped = body.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]+`/g, " ");
      inlineTagRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = inlineTagRe.exec(stripped)) !== null) {
        recordTag(n.id, m[1]);
      }
    }
    const rawProp = n.props?.tags ?? n.props?.Tags;
    if (typeof rawProp === "string" && rawProp.trim()) {
      for (const tok of rawProp.split(/[,\s]+/)) {
        const cleaned = tok.replace(/^#+/, "").trim();
        if (cleaned && /^[A-Za-z][A-Za-z0-9_/-]*$/.test(cleaned)) {
          recordTag(n.id, cleaned);
        }
      }
    }
  }

  const freeze = (map: Map<string, MutableNode>): NestedTagNode[] =>
    Array.from(map.values())
      .map((m) => ({
        name: m.name,
        fullPath: m.fullPath,
        directCount: m.directIds.size,
        totalCount: m.allIds.size,
        children: freeze(m.children),
      }))
      .sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name));

  return freeze(root);
}

export interface RightInspectorDrawerProps {
  visible: boolean;
  anim: Animated.Value; // 0 = closed (off right edge), 1 = fully open
  currentNode: TrackrNode | null;
  allNodes: TrackrNode[];
  username?: string;
  activeHeading?: string;
  onClose: () => void;
  onSnapOpen: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onJumpToHeading?: (heading: DrawerHeadingTarget) => void;
  onSaveComments?: (node: TrackrNode, nextJson: string) => void;
  onAskVault?: (question: string, activeNodeId?: number) => Promise<AiResponse>;
  onLinkMention?: (
    sourceNode: TrackrNode,
    matchedText: string,
    targetTitle: string,
  ) => void | Promise<void>;
  onLinkAllMentions?: (
    mentions: Array<{ sourceNode: TrackrNode; matchedText: string }>,
    targetTitle: string,
  ) => void | Promise<void>;
  onLinkOutgoingMention?: (
    targetTitle: string,
    matchedText: string,
  ) => void | Promise<void>;
  onSelectTag?: (tag: string) => void;
}

export function RightInspectorDrawer({
  visible,
  anim,
  currentNode,
  allNodes,
  username,
  activeHeading,
  onClose,
  onSnapOpen,
  onOpenNode,
  onOpenWikilink,
  onJumpToHeading,
  onSaveComments,
  onAskVault,
  onLinkMention,
  onLinkAllMentions,
  onLinkOutgoingMention,
  onSelectTag,
}: RightInspectorDrawerProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const drawerWidth = Math.min(350, Math.round(winWidth * 0.86));
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;

  const [activeTab, setActiveTab] = useState<MobileRightTab>("outline");
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const [outlineFilter, setOutlineFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [expandedBacklinkIds, setExpandedBacklinkIds] = useState<Record<number, boolean>>({});
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [expandedTags, setExpandedTags] = useState<Record<string, boolean>>({});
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

  // Swipe right anywhere on the drawer to dismiss smoothly (disabled over interactive graph gestures)
  const closePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          activeTabRef.current !== "graph" &&
          g.dx > 8 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.25,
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
    const out: DrawerHeadingTarget[] = [];
    let inFence = false;
    const lines = currentNode.body_md.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      const t = lines[idx].trim();
      if (t.startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{1,6})\s+(.+)$/.exec(t);
      if (m) {
        const txt = m[2].trim();
        out.push({ level: m[1].length, text: txt, slug: slugifyHeading(txt), line: idx });
      }
    }
    return out;
  }, [visible, currentNode?.body_md]);

  const filteredHeadings = useMemo(() => {
    const q = outlineFilter.trim().toLowerCase();
    if (!q) return headings;
    return headings.filter((h) => h.text.toLowerCase().includes(q));
  }, [headings, outlineFilter]);

  const linkedMentions = useMemo(
    () => (visible && currentNode ? collectLinkedMentionGroups(currentNode, allNodes) : []),
    [visible, currentNode, allNodes],
  );

  const incomingUnlinked = useMemo(
    () =>
      visible && currentNode && activeTab === "backlinks"
        ? collectIncomingUnlinkedMentions(currentNode, allNodes)
        : [],
    [visible, currentNode, allNodes, activeTab],
  );

  const outgoing = useMemo(() => {
    if (!visible || !currentNode) return [];
    const byKey = new Map<string, TrackrNode>();
    for (const n of allNodes) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      const k = n.title.trim().toLowerCase();
      if (k && !byKey.has(k)) byKey.set(k, n);
      for (const al of parseNodeAliases(n)) {
        const ak = al.trim().toLowerCase();
        if (ak && !byKey.has(ak)) byKey.set(ak, n);
      }
    }
    const seen = new Set<string>();
    const out: Array<{ target: string; node?: TrackrNode }> = [];
    const re = /\[\[([^\[\]|#\n]+)/g;
    const body = currentNode.body_md || "";
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const target = m[1].split("^")[0].trim();
      const key = target.toLowerCase();
      if (!target || seen.has(key)) continue;
      seen.add(key);
      out.push({ target, node: byKey.get(key) });
    }
    return out;
  }, [visible, currentNode, allNodes]);

  const outgoingUnlinked = useMemo(() => {
    if (!visible || !currentNode || (activeTab !== "backlinks" && activeTab !== "links")) {
      return [];
    }
    const linkedIds = new Set<number>(
      outgoing.map((o) => o.node?.id).filter((id): id is number => typeof id === "number"),
    );
    return collectOutgoingUnlinkedMentions(currentNode, allNodes, linkedIds);
  }, [visible, currentNode, allNodes, outgoing, activeTab]);

  const tagTree = useMemo(
    () => (visible && activeTab === "tags" ? buildNestedTagTree(allNodes) : []),
    [visible, activeTab, allNodes],
  );

  const toggleSection = (key: string) => {
    void Haptics.selectionAsync();
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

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
        {/* Header & Horizontally Scrollable Tab Strip */}
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={styles.tabRow}
          >
            {(
              [
                { id: "outline", label: "Outline" },
                { id: "backlinks", label: `Links (${linkedMentions.length})` },
                { id: "tags", label: "Tags" },
                { id: "graph", label: "Graph" },
                ...(onAskVault ? [{ id: "ai" as MobileRightTab, label: "✦ AI" }] : []),
                { id: "comments", label: `Notes (${openComments.length})` },
                { id: "props", label: "Props" },
              ] as Array<{ id: MobileRightTab; label: string }>
            ).map((t) => {
              const active = activeTab === t.id || (t.id === "backlinks" && activeTab === "links");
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
          </ScrollView>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <IconX size={16} color={theme.textMuted} />
          </Pressable>
        </View>

        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
          {activeTab === "outline" && (
            <View style={{ gap: 6 }}>
              {headings.length > 0 && (
                <View
                  style={[
                    styles.filterInputWrap,
                    { backgroundColor: theme.bgInput, borderColor: theme.border },
                  ]}
                >
                  <IconSearch size={13} color={theme.textMuted} />
                  <TextInput
                    value={outlineFilter}
                    onChangeText={setOutlineFilter}
                    placeholder="Filter headings..."
                    placeholderTextColor={theme.textDim}
                    style={[styles.filterInput, { color: theme.text }]}
                  />
                  {outlineFilter ? (
                    <Pressable onPress={() => setOutlineFilter("")} hitSlop={6}>
                      <IconX size={13} color={theme.textMuted} />
                    </Pressable>
                  ) : null}
                </View>
              )}

              {headings.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No headings in this note yet.
                </Text>
              ) : filteredHeadings.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No headings matching &ldquo;{outlineFilter}&rdquo;.
                </Text>
              ) : (
                filteredHeadings.map((h, idx) => {
                  const activeNorm = (activeHeading || "").trim().toLowerCase();
                  const isActive =
                    Boolean(activeNorm) &&
                    (h.slug === activeNorm ||
                      h.text.toLowerCase() === activeNorm ||
                      h.slug === slugifyHeading(activeHeading || ""));
                  return (
                    <Pressable
                      key={`${h.slug}-${idx}`}
                      style={[
                        styles.outlineRow,
                        {
                          paddingLeft: 10 + Math.max(0, h.level - minLevel) * 14,
                          backgroundColor: isActive ? theme.accentBg : "transparent",
                          borderLeftWidth: isActive ? 2.5 : 0,
                          borderLeftColor: isActive ? theme.accent : "transparent",
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onJumpToHeading?.(h);
                        onClose();
                      }}
                    >
                      <Text
                        style={[
                          styles.headingLevelTag,
                          { color: isActive ? theme.accent : theme.textDim },
                        ]}
                      >
                        H{h.level}
                      </Text>
                      <Text
                        style={[
                          styles.outlineTxt,
                          {
                            color: isActive ? theme.accent : theme.text,
                            fontWeight: isActive ? "700" : h.level <= 2 ? "600" : "400",
                          },
                        ]}
                        numberOfLines={2}
                      >
                        {h.text}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          )}

          {(activeTab === "backlinks" || activeTab === "links") && (
            <View style={{ gap: 12 }}>
              {/* 1. Linked Mentions */}
              <View style={{ gap: 6 }}>
                <Pressable
                  onPress={() => toggleSection("linked")}
                  style={styles.sectionHeaderRow}
                >
                  {collapsedSections.linked ? (
                    <IconChevronRight size={13} color={theme.textMuted} />
                  ) : (
                    <IconChevronDown size={13} color={theme.textMuted} />
                  )}
                  <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                    LINKED MENTIONS ({linkedMentions.length})
                  </Text>
                </Pressable>
                {!collapsedSections.linked &&
                  (linkedMentions.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
                      No notes link to &ldquo;{currentNode?.title ?? "this note"}&rdquo; yet.
                    </Text>
                  ) : (
                    linkedMentions.map((grp) => {
                      const isExpanded = expandedBacklinkIds[grp.sourceNode.id] ?? true;
                      return (
                        <View
                          key={grp.sourceNode.id}
                          style={[
                            styles.card,
                            { backgroundColor: theme.bgElevated, borderColor: theme.border },
                          ]}
                        >
                          <View style={styles.mentionCardHead}>
                            <Pressable
                              hitSlop={6}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setExpandedBacklinkIds((prev) => ({
                                  ...prev,
                                  [grp.sourceNode.id]: !isExpanded,
                                }));
                              }}
                              style={{ paddingRight: 2 }}
                            >
                              {isExpanded ? (
                                <IconChevronDown size={13} color={theme.textMuted} />
                              ) : (
                                <IconChevronRight size={13} color={theme.textMuted} />
                              )}
                            </Pressable>
                            <Pressable
                              style={{ flex: 1, minWidth: 0 }}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                onClose();
                                onOpenNode(grp.sourceNode);
                              }}
                            >
                              <Text
                                style={[styles.cardTitle, { color: theme.text }]}
                                numberOfLines={1}
                              >
                                {grp.sourceNode.title || "Untitled"}
                              </Text>
                            </Pressable>
                            <View style={[styles.countPill, { backgroundColor: theme.pillBg }]}>
                              <Text style={[styles.countPillTxt, { color: theme.textMuted }]}>
                                {grp.snippets.length}
                              </Text>
                            </View>
                          </View>
                          {isExpanded && (
                            <View style={{ gap: 5, marginTop: 2 }}>
                              {grp.snippets.map((snip, si) => (
                                <Pressable
                                  key={si}
                                  onPress={() => {
                                    void Haptics.selectionAsync();
                                    onClose();
                                    onOpenNode(grp.sourceNode);
                                  }}
                                  style={[
                                    styles.snippetBox,
                                    { backgroundColor: theme.bgCard, borderColor: theme.border },
                                  ]}
                                >
                                  <Text
                                    style={[styles.snippetTxt, { color: theme.textSoft }]}
                                    numberOfLines={3}
                                  >
                                    {snip}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          )}
                        </View>
                      );
                    })
                  ))}
              </View>

              {/* 2. Unlinked Mentions (Incoming) */}
              <View style={{ gap: 6 }}>
                <View style={styles.sectionHeaderRow}>
                  <Pressable
                    onPress={() => toggleSection("unlinkedIn")}
                    style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}
                  >
                    {collapsedSections.unlinkedIn ? (
                      <IconChevronRight size={13} color={theme.textMuted} />
                    ) : (
                      <IconChevronDown size={13} color={theme.textMuted} />
                    )}
                    <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                      UNLINKED MENTIONS ({incomingUnlinked.length})
                    </Text>
                  </Pressable>
                  {incomingUnlinked.length > 0 &&
                  currentNode &&
                  (onLinkAllMentions || onLinkMention) ? (
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (onLinkAllMentions) {
                          void onLinkAllMentions(
                            incomingUnlinked.map((m) => ({
                              sourceNode: m.sourceNode,
                              matchedText: m.matchedText,
                            })),
                            currentNode.title,
                          );
                        } else if (onLinkMention) {
                          for (const m of incomingUnlinked) {
                            void onLinkMention(m.sourceNode, m.matchedText, currentNode.title);
                          }
                        }
                      }}
                      style={[
                        styles.linkActionBtn,
                        { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                    >
                      <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                        Link all
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {!collapsedSections.unlinkedIn &&
                  (incomingUnlinked.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
                      No unlinked mentions found.
                    </Text>
                  ) : (
                    incomingUnlinked.map((m) => (
                      <View
                        key={`in-unlinked-${m.sourceNode.id}`}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgElevated, borderColor: theme.border },
                        ]}
                      >
                        <View style={styles.mentionCardHead}>
                          <Pressable
                            style={{ flex: 1, minWidth: 0 }}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onClose();
                              onOpenNode(m.sourceNode);
                            }}
                          >
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {m.sourceNode.title || "Untitled"}
                            </Text>
                          </Pressable>
                          {onLinkMention && currentNode ? (
                            <Pressable
                              onPress={() => {
                                void Haptics.selectionAsync();
                                void onLinkMention(m.sourceNode, m.matchedText, currentNode.title);
                              }}
                              style={[
                                styles.linkActionBtn,
                                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                              ]}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                                Link
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                        <Text style={[styles.snippetTxt, { color: theme.textMuted }]} numberOfLines={2}>
                          {m.snippet}
                        </Text>
                      </View>
                    ))
                  ))}
              </View>

              {/* 3. Outgoing Links */}
              <View style={{ gap: 6 }}>
                <Pressable
                  onPress={() => toggleSection("outgoing")}
                  style={styles.sectionHeaderRow}
                >
                  {collapsedSections.outgoing ? (
                    <IconChevronRight size={13} color={theme.textMuted} />
                  ) : (
                    <IconChevronDown size={13} color={theme.textMuted} />
                  )}
                  <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                    OUTGOING LINKS ({outgoing.length})
                  </Text>
                </Pressable>
                {!collapsedSections.outgoing &&
                  (outgoing.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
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
                  ))}
              </View>

              {/* 4. Outgoing Unlinked Mentions */}
              <View style={{ gap: 6 }}>
                <Pressable
                  onPress={() => toggleSection("unlinkedOut")}
                  style={styles.sectionHeaderRow}
                >
                  {collapsedSections.unlinkedOut ? (
                    <IconChevronRight size={13} color={theme.textMuted} />
                  ) : (
                    <IconChevronDown size={13} color={theme.textMuted} />
                  )}
                  <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                    OUTGOING UNLINKED ({outgoingUnlinked.length})
                  </Text>
                </Pressable>
                {!collapsedSections.unlinkedOut &&
                  (outgoingUnlinked.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
                      No unlinked references to other notes.
                    </Text>
                  ) : (
                    outgoingUnlinked.map((om) => (
                      <View
                        key={`out-unlinked-${om.targetNode.id}`}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgElevated, borderColor: theme.border },
                        ]}
                      >
                        <View style={styles.mentionCardHead}>
                          <Pressable
                            style={{ flex: 1, minWidth: 0 }}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onClose();
                              onOpenNode(om.targetNode);
                            }}
                          >
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {om.targetNode.title || "Untitled"}
                            </Text>
                          </Pressable>
                          {onLinkOutgoingMention ? (
                            <Pressable
                              onPress={() => {
                                void Haptics.selectionAsync();
                                void onLinkOutgoingMention(om.targetNode.title, om.matchedText);
                              }}
                              style={[
                                styles.linkActionBtn,
                                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                              ]}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                                Link
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                        <Text style={[styles.snippetTxt, { color: theme.textMuted }]} numberOfLines={2}>
                          {om.snippet}
                        </Text>
                      </View>
                    ))
                  ))}
              </View>
            </View>
          )}

          {activeTab === "tags" && (
            <View style={{ gap: 8 }}>
              <View
                style={[
                  styles.filterInputWrap,
                  { backgroundColor: theme.bgInput, borderColor: theme.border },
                ]}
              >
                <IconSearch size={13} color={theme.textMuted} />
                <TextInput
                  value={tagFilter}
                  onChangeText={setTagFilter}
                  placeholder="Filter #tags..."
                  placeholderTextColor={theme.textDim}
                  style={[styles.filterInput, { color: theme.text }]}
                />
                {tagFilter ? (
                  <Pressable onPress={() => setTagFilter("")} hitSlop={6}>
                    <IconX size={13} color={theme.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              {tagTree.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No #tags found in this workspace yet.
                </Text>
              ) : (
                (() => {
                  const q = tagFilter.trim().replace(/^#+/, "").toLowerCase();
                  const filterBranch = (nodes: NestedTagNode[]): NestedTagNode[] => {
                    if (!q) return nodes;
                    const kept: NestedTagNode[] = [];
                    for (const node of nodes) {
                      const kids = filterBranch(node.children);
                      if (node.fullPath.toLowerCase().includes(q) || kids.length > 0) {
                        kept.push({ ...node, children: kids });
                      }
                    }
                    return kept;
                  };
                  const visibleTree = filterBranch(tagTree);
                  if (visibleTree.length === 0) {
                    return (
                      <Text style={[styles.empty, { color: theme.textMuted }]}>
                        No tags matching &ldquo;{tagFilter}&rdquo;.
                      </Text>
                    );
                  }
                  const renderTagBranch = (node: NestedTagNode, depth: number): React.ReactNode => {
                    const hasKids = node.children.length > 0;
                    const isOpen = q ? true : (expandedTags[node.fullPath] ?? depth === 0);
                    return (
                      <View key={node.fullPath}>
                        <View
                          style={[
                            styles.tagTreeRow,
                            { paddingLeft: 6 + depth * 14 },
                          ]}
                        >
                          {hasKids ? (
                            <Pressable
                              hitSlop={8}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setExpandedTags((prev) => ({
                                  ...prev,
                                  [node.fullPath]: !isOpen,
                                }));
                              }}
                              style={styles.tagChevronBtn}
                            >
                              {isOpen ? (
                                <IconChevronDown size={13} color={theme.textMuted} />
                              ) : (
                                <IconChevronRight size={13} color={theme.textMuted} />
                              )}
                            </Pressable>
                          ) : (
                            <View style={styles.tagChevronBtn} />
                          )}
                          <Pressable
                            style={styles.tagLabelBtn}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              if (onSelectTag) {
                                onClose();
                                onSelectTag(`#${node.fullPath}`);
                              } else if (hasKids) {
                                setExpandedTags((prev) => ({
                                  ...prev,
                                  [node.fullPath]: !isOpen,
                                }));
                              }
                            }}
                          >
                            <IconHash size={12} color={theme.accent} />
                            <Text
                              style={[styles.tagNameTxt, { color: theme.text }]}
                              numberOfLines={1}
                            >
                              {node.name}
                            </Text>
                            <View style={[styles.countPill, { backgroundColor: theme.pillBg }]}>
                              <Text style={[styles.countPillTxt, { color: theme.textMuted }]}>
                                {node.totalCount}
                              </Text>
                            </View>
                          </Pressable>
                        </View>
                        {hasKids && isOpen
                          ? node.children.map((ch) => renderTagBranch(ch, depth + 1))
                          : null}
                      </View>
                    );
                  };
                  return visibleTree.map((t) => renderTagBranch(t, 0));
                })()
              )}
            </View>
          )}

          {activeTab === "graph" && (
            <LocalGraphCanvas
              allNodes={allNodes}
              currentNodeId={currentNode?.id ?? null}
              compact
              height={360}
              onOpenNode={(n) => {
                onClose();
                onOpenNode(n);
              }}
              onOpenWikilink={(target) => {
                onClose();
                onOpenWikilink(target);
              }}
            />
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
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingRight: 4,
  },
  tabBtn: {
    paddingVertical: 6,
    paddingHorizontal: 9,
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
  emptySmall: {
    fontSize: 12.5,
    lineHeight: 17,
    paddingVertical: 4,
    paddingLeft: 4,
  },
  filterInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    paddingHorizontal: 9,
    height: 34,
    marginBottom: 4,
  },
  filterInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  outlineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingVertical: 7,
    paddingRight: 8,
    borderRadius: 6,
  },
  headingLevelTag: {
    fontSize: 10,
    fontWeight: "700",
    width: 18,
  },
  outlineTxt: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 2,
  },
  sectionHeaderTxt: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  mentionCardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  countPillTxt: {
    fontSize: 10.5,
    fontWeight: "700",
  },
  snippetBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  snippetTxt: {
    fontSize: 12,
    lineHeight: 17,
  },
  linkActionBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tagTreeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 4,
  },
  tagChevronBtn: {
    width: 20,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  tagLabelBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderRadius: 6,
    minWidth: 0,
  },
  tagNameTxt: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "500",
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
