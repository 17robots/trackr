import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { BottomSheet } from "../BottomSheet";
import { IconCheck, IconFile, IconFileText, IconFolder, IconLink, IconPlus, IconSearch, IconX } from "../Icons";
import { parseAliases } from "../markdownUtils";
import { hasNodeBody, resolveEffectiveNodeBody } from "../nodeBodyStore";
import { useTheme } from "../theme";
import { formatRelativeDate, isBackingList, isCollectionPage, isTemplateNode, isTrashedNode, isVisiblePageBlock, makeSnippet, type PageBlock, type TrackrNode } from "../types";
import { styles } from "./workspaceToolsStyles";

// ---------------------------------------------------------------------------
// 3. VaultHealthModal
// ---------------------------------------------------------------------------

export interface VaultHealthModalProps {
  visible: boolean;
  onClose: () => void;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  onOpenNode: (node: TrackrNode) => void;
  onCreatePage: (title: string) => void | Promise<void>;
  isViewer?: boolean;
}

type HealthTab = "broken" | "orphans" | "empty" | "duplicates";

interface BrokenLinkEntry {
  key: string;
  target: string;
  count: number;
  sources: { node: TrackrNode; snippet: string }[];
}

interface DuplicateGroup {
  key: string;
  title: string;
  nodes: TrackrNode[];
}

const WIKILINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;
const IGNORED_LINK_EXT_RE = /\.(base|canvas|png|jpe?g|gif|webp|svg|pdf|mp3|wav|mp4|webm)$/i;

export function VaultHealthModal({
  visible,
  onClose,
  allNodes,
  allBlocks,
  onOpenNode,
  onCreatePage,
  isViewer = false,
}: VaultHealthModalProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<HealthTab>("broken");
  const [query, setQuery] = useState("");
  const [creatingKey, setCreatingKey] = useState<string | null>(null);

  const analysis = useMemo(() => {
    // MOB-PERF-01: Skip full-vault regex scan when modal is closed
    if (!visible) {
      return {
        totalPages: 0,
        collectionsCount: 0,
        blocksCount: 0,
        brokenLinks: [] as BrokenLinkEntry[],
        orphans: [] as TrackrNode[],
        emptyPages: [] as TrackrNode[],
        duplicates: [] as DuplicateGroup[],
      };
    }
    const active = allNodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n));
    const activeById = new Map<number, TrackrNode>();
    const titleIdx = new Map<string, TrackrNode>();
    const byNormTitle = new Map<string, TrackrNode[]>();

    for (const n of active) {
      activeById.set(n.id, n);
      const norm = (n.title || "").trim().toLowerCase();
      if (norm) {
        if (!titleIdx.has(norm)) titleIdx.set(norm, n);
        const list = byNormTitle.get(norm);
        if (list) list.push(n);
        else byNormTitle.set(norm, [n]);
      }
    }
    for (const n of active) {
      for (const alias of parseAliases(n.props)) {
        const key = alias.toLowerCase();
        if (key && !titleIdx.has(key)) titleIdx.set(key, n);
      }
    }

    const incomingCounts = new Map<number, number>();
    const brokenMap = new Map<string, BrokenLinkEntry>();

    const recordBroken = (target: string, src: TrackrNode, snippet: string) => {
      const key = target.toLowerCase();
      let entry = brokenMap.get(key);
      if (!entry) {
        entry = { key, target, count: 0, sources: [] };
        brokenMap.set(key, entry);
      }
      entry.count += 1;
      if (!entry.sources.some((s) => s.node.id === src.id)) {
        entry.sources.push({ node: src, snippet });
      }
    };

    const bumpIncoming = (fromId: number, toId: number) => {
      if (fromId === toId || !activeById.has(toId)) return;
      incomingCounts.set(toId, (incomingCounts.get(toId) ?? 0) + 1);
    };

    for (const n of active) {
      const body = resolveEffectiveNodeBody(n);
      if (body) {
        WIKILINK_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = WIKILINK_RE.exec(body)) !== null) {
          const target = m[1].trim();
          if (!target || IGNORED_LINK_EXT_RE.test(target)) continue;
          const hit = titleIdx.get(target.toLowerCase());
          if (hit) {
            bumpIncoming(n.id, hit.id);
          } else {
            recordBroken(target, n, makeSnippet(body, m.index, m[0].length));
          }
        }
      }
      for (const [k, v] of Object.entries(n.props || {})) {
        if (k.startsWith("_") || v === null || v === undefined || typeof v === "boolean") continue;
        if (typeof v === "string") {
          WIKILINK_RE.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = WIKILINK_RE.exec(v)) !== null) {
            const target = m[1].trim();
            if (!target || IGNORED_LINK_EXT_RE.test(target)) continue;
            const hit = titleIdx.get(target.toLowerCase());
            if (hit) {
              bumpIncoming(n.id, hit.id);
            } else {
              recordBroken(target, n, `${k}: ${v}`);
            }
          }
        } else if (typeof v === "number" && Number.isInteger(v) && v > 0 && k !== "year" && k !== "end-year") {
          if (activeById.has(v)) bumpIncoming(n.id, v);
        }
      }
    }

    const blocksByContainer = new Map<number, number>();
    for (const b of allBlocks) {
      if (isVisiblePageBlock(b)) {
        blocksByContainer.set(b.container_id, (blocksByContainer.get(b.container_id) ?? 0) + 1);
      }
    }

    const collections = active.filter((n) => isCollectionPage(n));
    const brokenLinks = Array.from(brokenMap.values()).sort(
      (a, b) => b.count - a.count || a.target.localeCompare(b.target),
    );
    const orphans = active
      .filter(
        (n) =>
          !isCollectionPage(n) &&
          !n.parent_id &&
          (incomingCounts.get(n.id) ?? 0) === 0,
      )
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));

    const emptyPages = active
      .filter((n) => {
        if (isCollectionPage(n)) return false;
        const hasKnownBody = !n.body_omitted || hasNodeBody(n.id);
        if (!hasKnownBody) return false;
        return (
          resolveEffectiveNodeBody(n).trim().length === 0 &&
          (blocksByContainer.get(n.id) ?? 0) === 0
        );
      })
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));

    const duplicates: DuplicateGroup[] = [];
    for (const [key, list] of byNormTitle.entries()) {
      if (list.length > 1) {
        duplicates.push({
          key,
          title: list[0].title || "Untitled",
          nodes: list,
        });
      }
    }
    duplicates.sort((a, b) => b.nodes.length - a.nodes.length || a.title.localeCompare(b.title));

    return {
      totalPages: active.length,
      collectionsCount: collections.length,
      blocksCount: allBlocks.length,
      brokenLinks,
      orphans,
      emptyPages,
      duplicates,
    };
  }, [visible, allNodes, allBlocks]);

  const q = query.trim().toLowerCase();

  const filteredBroken = useMemo(
    () =>
      analysis.brokenLinks.filter(
        (b) =>
          !q ||
          b.target.toLowerCase().includes(q) ||
          b.sources.some((s) => (s.node.title || "").toLowerCase().includes(q)),
      ),
    [analysis.brokenLinks, q],
  );

  const filteredOrphans = useMemo(
    () =>
      analysis.orphans.filter((n) => !q || (n.title || "").toLowerCase().includes(q)),
    [analysis.orphans, q],
  );

  const filteredEmpty = useMemo(
    () =>
      analysis.emptyPages.filter((n) => !q || (n.title || "").toLowerCase().includes(q)),
    [analysis.emptyPages, q],
  );

  const filteredDuplicates = useMemo(
    () =>
      analysis.duplicates.filter((g) => !q || g.title.toLowerCase().includes(q)),
    [analysis.duplicates, q],
  );

  const handleCreateBroken = useCallback(
    async (entry: BrokenLinkEntry) => {
      if (creatingKey) return;
      setCreatingKey(entry.key);
      try {
        await onCreatePage(entry.target);
      } finally {
        setCreatingKey(null);
      }
    },
    [creatingKey, onCreatePage],
  );

  const metrics = [
    { label: "Pages", value: analysis.totalPages, tone: theme.text },
    { label: "Collections", value: analysis.collectionsCount, tone: theme.accent },
    { label: "Blocks", value: analysis.blocksCount, tone: theme.textSoft },
    {
      label: "Broken",
      value: analysis.brokenLinks.length,
      tone: analysis.brokenLinks.length > 0 ? theme.err : theme.ok,
    },
    {
      label: "Orphans",
      value: analysis.orphans.length,
      tone: analysis.orphans.length > 0 ? theme.warn : theme.ok,
    },
    {
      label: "Empty",
      value: analysis.emptyPages.length,
      tone: analysis.emptyPages.length > 0 ? theme.warn : theme.ok,
    },
    {
      label: "Duplicates",
      value: analysis.duplicates.length,
      tone: analysis.duplicates.length > 0 ? theme.err : theme.ok,
    },
  ];

  const tabs: { id: HealthTab; label: string; count: number }[] = [
    { id: "broken", label: "Broken Links", count: analysis.brokenLinks.length },
    { id: "orphans", label: "Orphans", count: analysis.orphans.length },
    { id: "empty", label: "Empty", count: analysis.emptyPages.length },
    { id: "duplicates", label: "Duplicates", count: analysis.duplicates.length },
  ];

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Vault Health"
      heightFraction={0.88}
      avoidKeyboard
      headerRight={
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
      }
    >
      {/* Metrics Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[styles.metricsScroll, { borderBottomColor: theme.border }]}
        contentContainerStyle={styles.metricsRow}
      >
        {metrics.map((m) => (
          <View
            key={m.label}
            style={[
              styles.metricCard,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.metricValue, { color: m.tone }]}>{m.value}</Text>
            <Text style={[styles.metricLabel, { color: theme.textMuted }]}>{m.label}</Text>
          </View>
        ))}
      </ScrollView>

      {/* Tabs */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[styles.tabScroll, { borderBottomColor: theme.border }]}
        contentContainerStyle={styles.tabRow}
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => setTab(t.id)}
              style={[
                styles.tabPill,
                {
                  backgroundColor: active ? theme.accentBg : theme.pillBg,
                  borderColor: active ? theme.accentBorder : "transparent",
                },
              ]}
            >
              <Text
                style={[
                  styles.tabPillText,
                  { color: active ? theme.accent : theme.textSoft },
                ]}
              >
                {t.label}
              </Text>
              <Text
                style={[
                  styles.tabCount,
                  { color: active ? theme.accent : theme.textMuted },
                ]}
              >
                {t.count}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Filter input */}
      <View style={[styles.inlineFilterWrap, { borderBottomColor: theme.border }]}>
        <IconSearch size={15} color={theme.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filter results..."
          placeholderTextColor={theme.textDim}
          style={[styles.inlineFilterInput, { color: theme.text }]}
          keyboardAppearance={theme.mode}
        />
        {query.length > 0 ? (
          <Pressable onPress={() => setQuery("")} hitSlop={8}>
            <IconX size={14} color={theme.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {/* Tab content */}
      {tab === "broken" ? (
        <FlatList
          data={filteredBroken}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No broken wikilinks
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Every [[wikilink]] resolves to an existing page or alias.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const busy = creatingKey === item.key;
            return (
              <View
                style={[
                  styles.healthCard,
                  { backgroundColor: theme.bgCard, borderColor: theme.border },
                ]}
              >
                <View style={styles.healthCardHead}>
                  <View style={styles.healthTitleWrap}>
                    <IconLink size={15} color={theme.err} />
                    <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                      [[{item.target}]]
                    </Text>
                    <Text
                      style={[
                        styles.smallBadge,
                        { color: theme.err, backgroundColor: theme.errBg },
                      ]}
                    >
                      {item.count}x
                    </Text>
                  </View>
                  {!isViewer && (
                    <Pressable
                      onPress={() => void handleCreateBroken(item)}
                      disabled={Boolean(creatingKey)}
                      style={({ pressed }) => [
                        styles.createStubBtn,
                        {
                          backgroundColor: theme.accentBg,
                          borderColor: theme.accentBorder,
                          opacity: pressed ? 0.72 : 1,
                        },
                      ]}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color={theme.accent} />
                      ) : (
                        <>
                          <IconPlus size={13} color={theme.accent} />
                          <Text style={[styles.createStubText, { color: theme.accent }]}>
                            Create page
                          </Text>
                        </>
                      )}
                    </Pressable>
                  )}
                </View>
                <View style={styles.sourcesList}>
                  {item.sources.slice(0, 4).map((src) => (
                    <Pressable
                      key={src.node.id}
                      onPress={() => {
                        onClose();
                        onOpenNode(src.node);
                      }}
                      style={({ pressed }) => [
                        styles.sourceRow,
                        { backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated },
                      ]}
                    >
                      <IconFileText size={13} color={theme.textMuted} />
                      <View style={styles.flex1}>
                        <Text style={[styles.sourceTitle, { color: theme.textSoft }]} numberOfLines={1}>
                          {src.node.title || "Untitled"}
                        </Text>
                        {src.snippet ? (
                          <Text style={[styles.sourceSnippet, { color: theme.textMuted }]} numberOfLines={1}>
                            {src.snippet}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  ))}
                  {item.sources.length > 4 ? (
                    <Text style={[styles.moreText, { color: theme.textDim }]}>
                      +{item.sources.length - 4} more referencing pages
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          }}
        />
      ) : tab === "orphans" ? (
        <FlatList
          data={filteredOrphans}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No orphan pages
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                All top-level pages have incoming links or live under a parent page.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                onClose();
                onOpenNode(item);
              }}
              style={({ pressed }) => [
                styles.simpleHealthRow,
                {
                  borderBottomColor: theme.rowSep,
                  backgroundColor: pressed ? theme.surfaceHover : "transparent",
                },
              ]}
            >
              <IconFile size={15} color={theme.warn} />
              <View style={styles.flex1}>
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                  No parent · No incoming links · {formatRelativeDate(item.updated_at)}
                </Text>
              </View>
            </Pressable>
          )}
        />
      ) : tab === "empty" ? (
        <FlatList
          data={filteredEmpty}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No empty pages
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Every loaded page contains text or blocks.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                onClose();
                onOpenNode(item);
              }}
              style={({ pressed }) => [
                styles.simpleHealthRow,
                {
                  borderBottomColor: theme.rowSep,
                  backgroundColor: pressed ? theme.surfaceHover : "transparent",
                },
              ]}
            >
              <IconFileText size={15} color={theme.textMuted} />
              <View style={styles.flex1}>
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                  Empty body · Updated {formatRelativeDate(item.updated_at)}
                </Text>
              </View>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={filteredDuplicates}
          keyExtractor={(item) => item.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <IconCheck size={24} color={theme.ok} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No duplicate titles
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Every active page has a unique title.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View
              style={[
                styles.healthCard,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <View style={styles.healthCardHead}>
                <View style={styles.healthTitleWrap}>
                  <IconFolder size={15} color={theme.err} />
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.smallBadge,
                    { color: theme.err, backgroundColor: theme.errBg },
                  ]}
                >
                  {item.nodes.length} pages
                </Text>
              </View>
              <View style={styles.sourcesList}>
                {item.nodes.map((n) => (
                  <Pressable
                    key={n.id}
                    onPress={() => {
                      onClose();
                      onOpenNode(n);
                    }}
                    style={({ pressed }) => [
                      styles.sourceRow,
                      { backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated },
                    ]}
                  >
                    <IconFileText size={13} color={theme.textSoft} />
                    <Text style={[styles.sourceTitle, { color: theme.textSoft, flex: 1 }]} numberOfLines={1}>
                      Page #{n.id}
                    </Text>
                    <Text style={[styles.timeText, { color: theme.textDim }]}>
                      {formatRelativeDate(n.updated_at)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        />
      )}
    </BottomSheet>
  );
}

