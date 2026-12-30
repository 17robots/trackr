import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import {
  IconCheck,
  IconChevronsUpDown,
  IconDatabase,
  IconFileText,
  IconFolder,
  IconSearch,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import {
  formatTemplateNodeDisplayName,
  isBackingList,
  isCollectionBlock,
  isCollectionPage,
  isCollectionRow,
  isLegacyTemplateNode,
  isTemplateNode,
  isTrashedNode,
  listSelectableTemplates,
  parseFlatDcf,
  type NewPageInput,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./types";

type MobileLocation =
  | { kind: "root" }
  | { kind: "page"; node: TrackrNode }
  | { kind: "collection"; block: PageBlock; title: string; containerTitle: string };

type MobileLocationOption =
  | { kind: "root"; key: "root"; label: string; hint: string; favorite?: boolean }
  | { kind: "collection"; key: string; block: PageBlock; label: string; hint: string; favorite?: boolean }
  | { kind: "page"; key: string; node: TrackrNode; label: string; hint: string; favorite?: boolean };

export interface NewItemModalProps {
  visible: boolean;
  nodes: TrackrNode[];
  blocks: PageBlock[];
  connected?: boolean;
  workspaceName?: string;
  favoriteIds?: number[];
  defaultParentId?: number | null;
  defaultCollectionBlock?: PageBlock | null;
  defaultModel?: string | null;
  defaultInitialProps?: Record<string, PropValue> | null;
  defaultTitle?: string | null;
  defaultBody?: string | null;
  onClose: () => void;
  onSubmit: (input: NewPageInput) => Promise<TrackrNode | null>;
}

/**
 * Minimal Name + Location creation sheet for Mobile, matching Web's Ctrl+N modal:
 * choose a name and where it goes (workspace root, under any page, or inside a collection).
 */
export function NewItemModal({
  visible,
  nodes,
  blocks,
  connected = true,
  workspaceName,
  favoriteIds,
  defaultParentId,
  defaultCollectionBlock,
  defaultModel,
  defaultInitialProps,
  defaultTitle,
  defaultBody,
  onClose,
  onSubmit,
}: NewItemModalProps) {
  const { theme } = useTheme();
  const [title, setTitle] = useState("");
  const [selectedParentId, setSelectedParentId] = useState<number | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [locOpen, setLocOpen] = useState(false);
  const [locQuery, setLocQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const wasVisibleRef = useRef(false);
  const titleInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const collections = useMemo(() => {
    return blocks
      .filter((b) => {
        if (!isCollectionBlock(b)) return false;
        const owner = nodesById.get(b.container_id);
        return !owner || (!isTemplateNode(owner) && !isTrashedNode(owner));
      })
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const containerTitle = nodesById.get(b.container_id)?.title ?? "Page";
        const colTitle = (cfg.title || "").trim() || containerTitle || "Collection";
        return { block: b, title: colTitle, containerTitle };
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [blocks, nodesById]);

  const collectionContainerIds = useMemo(
    () => new Set(collections.map((c) => c.block.container_id)),
    [collections],
  );

  const templates = useMemo(
    () => listSelectableTemplates(nodes, blocks),
    [nodes, blocks],
  );

  const pages = useMemo(() => {
    return nodes
      .filter(
        (n) =>
          !isTrashedNode(n) &&
          !isLegacyTemplateNode(n) &&
          !isBackingList(n) &&
          !isCollectionRow(n) &&
          !(isCollectionPage(n) && collectionContainerIds.has(n.id)),
      )
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [nodes, collectionContainerIds]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      titleInputRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, [visible]);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!justOpened) return;
    setTitle(defaultTitle ?? "");
    setSelectedTemplateId(null);
    setErr("");
    setLocOpen(false);
    setLocQuery("");

    if (defaultCollectionBlock) {
      setSelectedBlockId(defaultCollectionBlock.id);
      setSelectedParentId(defaultCollectionBlock.container_id);
      return;
    }
    if (defaultModel) {
      const matchingBlock =
        blocks.find(
          (b) =>
            isCollectionBlock(b) &&
            b.container_id === defaultParentId &&
            parseFlatDcf(b.config_dcf).model === defaultModel,
        ) ??
        blocks.find(
          (b) => isCollectionBlock(b) && parseFlatDcf(b.config_dcf).model === defaultModel,
        ) ??
        null;
      if (matchingBlock) {
        setSelectedBlockId(matchingBlock.id);
        setSelectedParentId(matchingBlock.container_id);
        return;
      }
    }
    if (defaultParentId != null) {
      const host = nodesById.get(defaultParentId);
      if (host && isCollectionPage(host)) {
        const primary = collections.find((c) => c.block.container_id === host.id);
        if (primary) {
          setSelectedBlockId(primary.block.id);
          setSelectedParentId(host.id);
          return;
        }
      }
      setSelectedBlockId(null);
      setSelectedParentId(defaultParentId);
      return;
    }
    setSelectedBlockId(null);
    setSelectedParentId(null);
  }, [
    visible,
    defaultTitle,
    defaultParentId,
    defaultCollectionBlock,
    defaultModel,
    blocks,
    nodesById,
    collections,
  ]);

  const wsLabel = workspaceName?.trim() || "Workspace";

  const activeLocation: MobileLocation = useMemo(() => {
    if (selectedBlockId != null) {
      const found = collections.find((c) => c.block.id === selectedBlockId);
      if (found) {
        return {
          kind: "collection",
          block: found.block,
          title: found.title,
          containerTitle: found.containerTitle,
        };
      }
    }
    if (selectedParentId != null) {
      const page = nodesById.get(selectedParentId);
      if (page) return { kind: "page", node: page };
    }
    return { kind: "root" };
  }, [selectedBlockId, selectedParentId, collections, nodesById]);

  const selectedKey =
    activeLocation.kind === "collection"
      ? `col:${activeLocation.block.id}`
      : activeLocation.kind === "page"
        ? `page:${activeLocation.node.id}`
        : "root";

  const favoriteSet = useMemo(() => new Set(favoriteIds ?? []), [favoriteIds]);

  const options: MobileLocationOption[] = useMemo(() => {
    const q = locQuery.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const matches = (hay: string) =>
      terms.length === 0 || terms.every((t) => hay.toLowerCase().includes(t));
    const favs: MobileLocationOption[] = [];
    const rest: MobileLocationOption[] = [];

    if (matches(`${wsLabel} top level root workspace`)) {
      rest.push({ kind: "root", key: "root", label: wsLabel, hint: "Top level" });
    }
    for (const c of collections) {
      const isFav = favoriteSet.has(c.block.container_id);
      if (matches(`${c.title} ${c.containerTitle} collection ${isFav ? "favorite pinned" : ""}`)) {
        const opt: MobileLocationOption = {
          kind: "collection",
          key: `col:${c.block.id}`,
          block: c.block,
          label: c.title,
          hint: c.containerTitle !== c.title ? `Collection · ${c.containerTitle}` : "Collection",
          favorite: isFav,
        };
        if (isFav) favs.push(opt);
        else rest.push(opt);
      }
    }
    for (const p of pages) {
      const isFav = favoriteSet.has(p.id);
      const parentTitle = p.parent_id != null ? (nodesById.get(p.parent_id)?.title ?? "") : "";
      if (!matches(`${p.title} ${parentTitle} page ${isFav ? "favorite pinned" : ""}`)) continue;
      const opt: MobileLocationOption = {
        kind: "page",
        key: `page:${p.id}`,
        node: p,
        label: p.title,
        hint: parentTitle ? `in ${parentTitle}` : "Page",
        favorite: isFav,
      };
      if (isFav) favs.push(opt);
      else rest.push(opt);
    }
    return [...favs, ...rest];
  }, [locQuery, wsLabel, collections, pages, nodesById, favoriteSet]);

  const footerHint =
    activeLocation.kind === "collection"
      ? `Adds item to ${activeLocation.title}`
      : activeLocation.kind === "page"
        ? `New page under ${activeLocation.node.title}`
        : `New page in ${wsLabel}`;

  const handleSelectOption = (opt: MobileLocationOption) => {
    if (opt.kind === "root") {
      setSelectedBlockId(null);
      setSelectedParentId(null);
    } else if (opt.kind === "collection") {
      setSelectedBlockId(opt.block.id);
      setSelectedParentId(opt.block.container_id);
    } else {
      setSelectedBlockId(null);
      setSelectedParentId(opt.node.id);
    }
    setLocOpen(false);
    setLocQuery("");
  };

  const handleCreate = async () => {
    if (saving) return;
    const cleanTitle = title.trim() || "Untitled";
    setSaving(true);
    setErr("");
    try {
      const input: NewPageInput = { title: cleanTitle };
      if (selectedTemplateId != null) {
        input.template = selectedTemplateId;
      }
      if (activeLocation.kind === "collection") {
        input.collection_block = activeLocation.block.id;
        if (defaultBody?.trim()) input.body_md = defaultBody.trim();
        if (defaultInitialProps && Object.keys(defaultInitialProps).length > 0) {
          input.props = { ...defaultInitialProps };
        }
      } else {
        input.parent_id = activeLocation.kind === "page" ? activeLocation.node.id : null;
        if (defaultBody?.trim()) input.body_md = defaultBody.trim();
        if (defaultModel) input.models = [defaultModel];
        if (defaultInitialProps && Object.keys(defaultInitialProps).length > 0) {
          input.props = { ...defaultInitialProps };
        }
      }

      const created = await onSubmit(input);
      if (created) {
        if (Platform.OS !== "web") {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        }
        onClose();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="New Item"
      headerRight={
        <Pressable
          onPress={onClose}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <IconX size={20} color={theme.textMuted} />
        </Pressable>
      }
    >
      <View style={styles.body}>
        <Text style={{ fontSize: 12, color: theme.textMuted }}>
          Tip: Tap + for an instant blank note · Hold + to pick a template, collection, or location.
        </Text>
        {!connected && (
          <View
            style={[
              styles.offlineNote,
              { backgroundColor: theme.pillBg, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.offlineNoteText, { color: theme.textMuted }]}>
              Offline — will save locally and sync when reconnected.
            </Text>
          </View>
        )}

        {!!err && (
          <View
            style={[
              styles.errBanner,
              { backgroundColor: theme.errBg, borderColor: theme.err },
            ]}
          >
            <Text style={[styles.errText, { color: theme.err }]}>{err}</Text>
          </View>
        )}

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.textMuted }]}>Name</Text>
          <TextInput
            ref={titleInputRef}
            style={[
              styles.input,
              {
                color: theme.text,
                backgroundColor: theme.bgInput,
                borderColor: theme.border,
              },
            ]}
            value={title}
            onChangeText={setTitle}
            placeholder="Untitled (or type a name…)"
            placeholderTextColor={theme.textMuted}
            returnKeyType="done"
            onSubmitEditing={() => void handleCreate()}
          />
        </View>

        {templates.length > 0 && !defaultBody?.trim() && (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.textMuted }]}>Template</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ flexDirection: "row", gap: 6, paddingVertical: 2 }}
              keyboardShouldPersistTaps="handled"
            >
              <Pressable
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: selectedTemplateId === null ? theme.accent : theme.border,
                  backgroundColor: selectedTemplateId === null ? theme.accentBg : theme.bgInput,
                }}
                onPress={() => setSelectedTemplateId(null)}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: "600",
                    color: selectedTemplateId === null ? theme.accent : theme.textSoft,
                  }}
                >
                  Blank
                </Text>
              </Pressable>
              {templates.map((tpl) => {
                const active = selectedTemplateId === tpl.id;
                return (
                  <Pressable
                    key={tpl.id}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: active ? theme.accent : theme.border,
                      backgroundColor: active ? theme.accentBg : theme.bgInput,
                    }}
                    onPress={() => {
                      setSelectedTemplateId(tpl.id);
                      if (!title.trim() && tpl.title) {
                        setTitle(tpl.title);
                      }
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: "600",
                        color: active ? theme.accent : theme.textSoft,
                      }}
                      numberOfLines={1}
                    >
                      ⊞ {formatTemplateNodeDisplayName(tpl)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.textMuted }]}>Location</Text>
          <Pressable
            onPress={() => setLocOpen((prev) => !prev)}
            accessibilityRole="button"
            accessibilityLabel="Choose location"
            style={({ pressed }) => [
              styles.locTrigger,
              {
                backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                borderColor: locOpen ? theme.accent : theme.border,
              },
            ]}
          >
            {activeLocation.kind === "collection" ? (
              <IconDatabase size={15} color={theme.textMuted} />
            ) : activeLocation.kind === "page" ? (
              <IconFileText size={15} color={theme.textMuted} />
            ) : (
              <IconFolder size={15} color={theme.textMuted} />
            )}
            <Text style={[styles.locLabel, { color: theme.text }]} numberOfLines={1}>
              {activeLocation.kind === "collection"
                ? activeLocation.title
                : activeLocation.kind === "page"
                  ? activeLocation.node.title
                  : wsLabel}
            </Text>
            <Text style={[styles.locMeta, { color: theme.textMuted }]}>
              {activeLocation.kind === "collection"
                ? "Collection"
                : activeLocation.kind === "page"
                  ? "Page"
                  : "Top level"}
            </Text>
            <IconChevronsUpDown size={14} color={theme.textMuted} />
          </Pressable>

          {locOpen && (
            <View
              style={[
                styles.locDropdown,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <View style={[styles.locSearchRow, { borderBottomColor: theme.border }]}>
                <IconSearch size={14} color={theme.textMuted} />
                <TextInput
                  style={[styles.locSearchInput, { color: theme.text }]}
                  value={locQuery}
                  onChangeText={setLocQuery}
                  placeholder="Filter pages & collections…"
                  placeholderTextColor={theme.textMuted}
                />
              </View>
              <ScrollView style={styles.locList} keyboardShouldPersistTaps="handled">
                {options.length === 0 ? (
                  <Text style={[styles.locEmpty, { color: theme.textMuted }]}>
                    No matching locations
                  </Text>
                ) : (
                  options.map((opt) => {
                    const isSelected = opt.key === selectedKey;
                    return (
                      <Pressable
                        key={opt.key}
                        onPress={() => handleSelectOption(opt)}
                        style={({ pressed }) => [
                          styles.locRow,
                          {
                            backgroundColor:
                              pressed || isSelected ? theme.surfaceHover : "transparent",
                          },
                        ]}
                      >
                        {opt.kind === "collection" ? (
                          <IconDatabase size={14} color={theme.textMuted} />
                        ) : opt.kind === "page" ? (
                          <IconFileText size={14} color={theme.textMuted} />
                        ) : (
                          <IconFolder size={14} color={theme.textMuted} />
                        )}
                        <Text
                          style={[
                            styles.locRowLabel,
                            { color: theme.text, fontWeight: isSelected ? "600" : "400" },
                          ]}
                          numberOfLines={1}
                        >
                          {opt.label}
                        </Text>
                        {opt.favorite && (
                          <Text style={{ fontSize: 11, color: theme.accent, marginRight: 2 }}>
                            ★
                          </Text>
                        )}
                        <Text style={[styles.locRowHint, { color: theme.textMuted }]} numberOfLines={1}>
                          {opt.hint}
                        </Text>
                        {isSelected && <IconCheck size={14} color={theme.accent} />}
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            </View>
          )}
        </View>

        <View style={styles.footer}>
          <Text style={[styles.footerHint, { color: theme.textMuted }]} numberOfLines={1}>
            {footerHint}
          </Text>
          <View style={styles.footerActions}>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [
                styles.cancelBtn,
                { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
              ]}
            >
              <Text style={[styles.cancelText, { color: theme.text }]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleCreate()}
              disabled={saving}
              style={({ pressed }) => [
                styles.createBtn,
                {
                  backgroundColor: theme.accent,
                  opacity: saving ? 0.45 : pressed ? 0.82 : 1,
                },
              ]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={theme.accentText} />
              ) : (
                <Text style={[styles.createText, { color: theme.accentText }]}>Create</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
    gap: 14,
  },
  offlineNote: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  offlineNoteText: {
    fontSize: 12,
  },
  errBanner: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  errText: {
    fontSize: 13,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  locTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  locLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
  },
  locMeta: {
    fontSize: 12,
  },
  locDropdown: {
    marginTop: 6,
    borderWidth: 1,
    borderRadius: 8,
    overflow: "hidden",
  },
  locSearchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  locSearchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 2,
  },
  locList: {
    maxHeight: 200,
  },
  locEmpty: {
    padding: 14,
    textAlign: "center",
    fontSize: 13,
  },
  locRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  locRowLabel: {
    flex: 1,
    fontSize: 14,
  },
  locRowHint: {
    fontSize: 12,
    maxWidth: "40%",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingTop: 4,
  },
  footerHint: {
    flex: 1,
    fontSize: 12,
  },
  footerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: "500",
  },
  createBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
    minWidth: 74,
    alignItems: "center",
    justifyContent: "center",
  },
  createText: {
    fontSize: 14,
    fontWeight: "600",
  },
});
