import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { CollectionView } from "./CollectionView";
import {
  IconArrowLeft,
  IconCalendar,
  IconCheck,
  IconCheckSquare,
  IconChevronRight,
  IconCode,
  IconCopy,
  IconDatabase,
  IconEdit,
  IconEye,
  IconFileText,
  IconHash,
  IconImage,
  IconMenu,
  IconMoreVertical,
  IconPlus,
  IconSliders,
  IconSquare,
  IconStar,
  IconTag,
  IconTrash,
  IconX,
} from "./Icons";
import { MarkdownView, toggleTaskCheckboxInMarkdown } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  formatRelativeDate,
  isCollectionBlock,
  isCollectionPage,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseCheckboxValue,
  parseFlatDcf,
  pillColorsForValue,
  type Model,
  type ModelForm,
  type PageBlock,
  type PropValue,
  type SavedServer,
  type TrackrNode,
} from "./types";

interface PageScreenProps {
  server: SavedServer;
  workspaceId: number;
  node: TrackrNode;
  allNodes: TrackrNode[];
  blocks: PageBlock[];
  models: Model[];
  formsByModelId: Record<string, ModelForm>;
  collectionRowsByBlockId: Record<number, TrackrNode[]>;
  loadingBody: boolean;
  refreshing: boolean;
  isFavorite: boolean;
  connected: boolean;
  onRefresh: () => void;
  onOpenDrawer: () => void;
  onSelectNode: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onToggleFavorite: (nodeId: number) => void;
  onSavePatch: (
    nodeId: number,
    patch: { title?: string; body_md?: string; props?: Record<string, PropValue | null> },
  ) => Promise<void>;
  onTrashNode: (node: TrackrNode) => void;
  onAddChildPage: (parent: TrackrNode) => void;
  onAddCollectionItem: (block?: PageBlock | null) => void;
  onLoadCollectionRows: (blockId: number) => void;
  onEditingChange?: (editing: boolean) => void;
}

export function PageScreen({
  server,
  workspaceId,
  node,
  allNodes,
  blocks,
  models,
  formsByModelId,
  collectionRowsByBlockId,
  loadingBody,
  refreshing,
  isFavorite,
  connected,
  onRefresh,
  onOpenDrawer,
  onSelectNode,
  onOpenWikilink,
  onToggleFavorite,
  onSavePatch,
  onTrashNode,
  onAddChildPage,
  onAddCollectionItem,
  onLoadCollectionRows,
  onEditingChange,
}: PageScreenProps) {
  const { theme } = useTheme();
  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [bodyDraft, setBodyDraft] = useState(node.body_md);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [uploading, setUploading] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [newPropKey, setNewPropKey] = useState("");
  const [newPropVal, setNewPropVal] = useState("");
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const lastNodeIdRef = useRef<number>(node.id);

  // Sync drafts when switching pages or receiving freshly loaded body
  useEffect(() => {
    if (lastNodeIdRef.current !== node.id) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      lastNodeIdRef.current = node.id;
      dirtyRef.current = false;
      setEditing(false);
      onEditingChange?.(false);
      setTitleDraft(node.title);
      setBodyDraft(node.body_md);
      setSaveState("idle");
      return;
    }
    if (!dirtyRef.current) {
      setTitleDraft(node.title);
      setBodyDraft(node.body_md);
    }
  }, [node.id, node.title, node.body_md, onEditingChange]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  const parentNode = useMemo(
    () => (node.parent_id ? allNodes.find((n) => n.id === node.parent_id) ?? null : null),
    [allNodes, node.parent_id],
  );

  const pageBlocks = useMemo(
    () => blocks.filter((b) => b.container_id === node.id && isCollectionBlock(b)),
    [blocks, node.id],
  );

  // Ensure collection rows are fetched for collection blocks on this page
  useEffect(() => {
    for (const blk of pageBlocks) {
      if (!collectionRowsByBlockId[blk.id]) {
        onLoadCollectionRows(blk.id);
      }
    }
  }, [pageBlocks, collectionRowsByBlockId, onLoadCollectionRows]);

  const childPages = useMemo(
    () =>
      allNodes
        .filter(
          (n) =>
            n.parent_id === node.id &&
            !isTrashedNode(n) &&
            !isTemplateNode(n),
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allNodes, node.id],
  );

  const isDailyNote = /^\d{4}-\d{2}-\d{2}$/.test(node.title.trim());

  const dailyAgendaItems = useMemo(() => {
    if (!isDailyNote) return [];
    const target = node.title.trim();
    return allNodes
      .filter((n) => {
        if (n.id === node.id || isTrashedNode(n) || isTemplateNode(n)) return false;
        for (const [k, v] of Object.entries(n.props ?? {})) {
          if (k.startsWith("_")) continue;
          if (typeof v === "string" && v.startsWith(target)) return true;
        }
        return false;
      })
      .slice(0, 12);
  }, [isDailyNote, node.id, node.title, allNodes]);

  const pageModelForm: ModelForm | null = useMemo(() => {
    const modelName = node.models?.[0];
    if (!modelName) return null;
    const m = models.find((x) => x.name === modelName);
    return m ? formsByModelId[String(m.id)] ?? null : null;
  }, [node.models, models, formsByModelId]);

  const visibleProps = useMemo(() => {
    const entries: Array<{ key: string; value: PropValue }> = [];
    for (const [k, v] of Object.entries(node.props ?? {})) {
      if (isInternalPropKey(k)) continue;
      if (v === "" || v === null || v === undefined) continue;
      entries.push({ key: k, value: v });
    }
    return entries;
  }, [node.props]);

  const flushSave = useCallback(
    async (nextTitle: string, nextBody: string) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setSaveState("saving");
      try {
        await onSavePatch(node.id, { title: nextTitle, body_md: nextBody });
        dirtyRef.current = false;
        setSaveState("saved");
        setTimeout(() => setSaveState((s) => (s === "saved" ? "idle" : s)), 1600);
      } catch {
        setSaveState("error");
      }
    },
    [node.id, onSavePatch],
  );

  const scheduleAutosave = (nextTitle: string, nextBody: string) => {
    dirtyRef.current = true;
    setSaveState("idle");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void flushSave(nextTitle, nextBody);
    }, 850);
  };

  const toggleEditMode = async () => {
    void Haptics.selectionAsync();
    if (editing && dirtyRef.current) {
      await flushSave(titleDraft, bodyDraft);
    }
    const next = !editing;
    setEditing(next);
    onEditingChange?.(next);
  };

  const insertSnippet = (before: string, after = "") => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const start = Math.min(selection.start, bodyDraft.length);
    const end = Math.min(selection.end, bodyDraft.length);
    const selected = bodyDraft.slice(start, end);
    const next =
      bodyDraft.slice(0, start) + before + selected + after + bodyDraft.slice(end);
    setBodyDraft(next);
    scheduleAutosave(titleDraft, next);
  };

  const handleAttachPhoto = async () => {
    setActionsOpen(false);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission needed", "Allow photo library access to attach images.");
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.8,
      exif: false,
    });
    if (picked.canceled || !picked.assets?.length) return;
    const asset = picked.assets[0];
    setUploading(true);
    try {
      const mime = asset.mimeType || "image/jpeg";
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const fname = asset.fileName || `photo-${Date.now()}.${ext}`;
      const { attachment } = await trackrApi.uploadBlob(
        server,
        workspaceId,
        asset.uri,
        fname,
        mime,
        node.id,
      );
      const mdImg = `\n![${attachment.filename}](${attachment.url})\n`;
      const nextBody = `${bodyDraft}${mdImg}`;
      setBodyDraft(nextBody);
      await flushSave(titleDraft, nextBody);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Could not upload image.");
    } finally {
      setUploading(false);
    }
  };

  const handleToggleTask = (lineIndex: number) => {
    const next = toggleTaskCheckboxInMarkdown(bodyDraft, lineIndex);
    if (next === bodyDraft) return;
    setBodyDraft(next);
    void onSavePatch(node.id, { body_md: next });
  };

  const resolveModelFormForBlock = (blk: PageBlock): ModelForm | null => {
    const cfg = parseFlatDcf(blk.config_dcf);
    if (!cfg.model) return null;
    const m = models.find((x) => x.name === cfg.model);
    return m ? formsByModelId[String(m.id)] ?? null : null;
  };

  const rowsForBlock = (blk: PageBlock): TrackrNode[] => {
    const loaded = collectionRowsByBlockId[blk.id];
    if (loaded) return loaded;
    const cfg = parseFlatDcf(blk.config_dcf);
    const tag = cfg.collection_tag || cfg.tag || "";
    return allNodes.filter((n) => {
      if (isTrashedNode(n) || isTemplateNode(n)) return false;
      if (tag) return String(n.props?._collection ?? "") === tag;
      return n.parent_id === blk.container_id;
    });
  };

  // Track which blocks were rendered inline via :::trackr-embed::: so remaining blocks show below
  const embeddedIds = useMemo(() => {
    const ids = new Set<number>();
    const re = /:::trackr-embed\s+(\d+):::/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(bodyDraft || "")) !== null) {
      ids.add(Number(m[1]));
    }
    const rowRe = /:::trackr-row\s+(.+?)(?::::|\n|$)/g;
    while ((m = rowRe.exec(bodyDraft || "")) !== null) {
      for (const part of m[1].split(/\s+/)) {
        const idx = part.indexOf(":");
        const items = idx >= 0 ? part.slice(idx + 1) : part;
        for (const tok of items.split(",")) {
          const n = Number(tok.trim());
          if (Number.isInteger(n) && n > 0) ids.add(n);
        }
      }
    }
    return ids;
  }, [bodyDraft]);

  const unembeddedBlocks = useMemo(
    () => pageBlocks.filter((b) => !embeddedIds.has(b.id)),
    [pageBlocks, embeddedIds],
  );

  const renderBlockById = useCallback(
    (blockId: number) => {
      const blk = pageBlocks.find((b) => b.id === blockId);
      if (!blk) return null;
      const cfg = parseFlatDcf(blk.config_dcf);
      return (
        <CollectionView
          title={cfg.title || "Collection"}
          block={blk}
          rows={rowsForBlock(blk)}
          modelForm={resolveModelFormForBlock(blk)}
          compact
          onOpenRow={onSelectNode}
          onUpdateRowProps={(row, patch) => void onSavePatch(row.id, { props: patch })}
          onAddItem={onAddCollectionItem}
        />
      );
    },
    [pageBlocks, collectionRowsByBlockId, allNodes, models, formsByModelId, onSelectNode, onSavePatch, onAddCollectionItem],
  );

  const isFullCollection = isCollectionPage(node);
  const primaryCollectionBlock = pageBlocks[0] ?? null;

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      {/* Top Bar */}
      <View style={[styles.topBar, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
        <Pressable onPress={onOpenDrawer} hitSlop={10} style={styles.iconBtn}>
          <IconMenu size={20} color={theme.text} />
        </Pressable>

        {parentNode ? (
          <Pressable
            style={styles.breadcrumbBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              onSelectNode(parentNode);
            }}
          >
            <IconArrowLeft size={14} color={theme.textMuted} />
            <Text style={[styles.breadcrumbTxt, { color: theme.textMuted }]} numberOfLines={1}>
              {parentNode.title || "Parent"}
            </Text>
          </Pressable>
        ) : (
          <View style={{ flex: 1 }} />
        )}

        {/* Save status indicator */}
        {saveState === "saving" || uploading ? (
          <ActivityIndicator size="small" color={theme.accent} style={{ marginRight: 4 }} />
        ) : saveState === "saved" ? (
          <View style={styles.savedBadge}>
            <IconCheck size={12} color={theme.ok} />
            <Text style={[styles.savedTxt, { color: theme.ok }]}>Saved</Text>
          </View>
        ) : !connected ? (
          <Text style={[styles.offlinePill, { color: theme.warn }]}>Offline</Text>
        ) : null}

        {/* Read / Edit Toggle */}
        {!isFullCollection && (
          <Pressable
            onPress={() => void toggleEditMode()}
            style={[
              styles.modePill,
              {
                borderColor: editing ? theme.accent : theme.border,
                backgroundColor: editing ? theme.accentBg : theme.bgCard,
              },
            ]}
          >
            {editing ? (
              <>
                <IconEye size={14} color={theme.accent} />
                <Text style={[styles.modePillTxt, { color: theme.accent }]}>Read</Text>
              </>
            ) : (
              <>
                <IconEdit size={14} color={theme.textSoft} />
                <Text style={[styles.modePillTxt, { color: theme.textSoft }]}>Edit</Text>
              </>
            )}
          </Pressable>
        )}

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setPropsOpen(true);
          }}
          hitSlop={8}
          style={styles.iconBtn}
        >
          <IconSliders size={18} color={visibleProps.length > 0 ? theme.accent : theme.textMuted} />
        </Pressable>

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setActionsOpen(true);
          }}
          hitSlop={8}
          style={styles.iconBtn}
        >
          <IconMoreVertical size={18} color={theme.textSoft} />
        </Pressable>
      </View>

      {/* Editing Mode */}
      {editing ? (
        <View style={{ flex: 1 }}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.editorScroll}
            keyboardShouldPersistTaps="handled"
          >
            <TextInput
              style={[styles.editTitleInput, { color: theme.text }]}
              placeholder="Page title"
              placeholderTextColor={theme.textDim}
              value={titleDraft}
              onChangeText={(t) => {
                setTitleDraft(t);
                scheduleAutosave(t, bodyDraft);
              }}
              multiline
            />
            <TextInput
              style={[styles.editBodyInput, { color: theme.textSoft }]}
              placeholder="Write in Markdown..."
              placeholderTextColor={theme.textDim}
              value={bodyDraft}
              onChangeText={(t) => {
                setBodyDraft(t);
                scheduleAutosave(titleDraft, t);
              }}
              onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
              multiline
              textAlignVertical="top"
              autoCapitalize="sentences"
            />
          </ScrollView>

          {/* Formatting Accessory Bar */}
          <View
            style={[
              styles.formatBar,
              { backgroundColor: theme.bgCard, borderTopColor: theme.border },
            ]}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.formatBarInner}
              keyboardShouldPersistTaps="always"
            >
              <Pressable style={styles.fmtBtn} onPress={() => insertSnippet("## ")}>
                <IconHash size={15} color={theme.textSoft} />
                <Text style={[styles.fmtTxt, { color: theme.textSoft }]}>Heading</Text>
              </Pressable>
              <Pressable style={styles.fmtBtn} onPress={() => insertSnippet("- [ ] ")}>
                <IconCheckSquare size={15} color={theme.textSoft} />
                <Text style={[styles.fmtTxt, { color: theme.textSoft }]}>Task</Text>
              </Pressable>
              <Pressable style={styles.fmtBtn} onPress={() => insertSnippet("[[", "]]")}>
                <Text style={[styles.fmtMono, { color: theme.textSoft }]}>[[ ]]</Text>
              </Pressable>
              <Pressable style={styles.fmtBtn} onPress={() => insertSnippet("**", "**")}>
                <Text style={[styles.fmtBold, { color: theme.textSoft }]}>B</Text>
              </Pressable>
              <Pressable style={styles.fmtBtn} onPress={() => insertSnippet("```\n", "\n```")}>
                <IconCode size={15} color={theme.textSoft} />
              </Pressable>
              <Pressable
                style={styles.fmtBtn}
                onPress={() => void handleAttachPhoto()}
                disabled={uploading}
              >
                <IconImage size={15} color={theme.textSoft} />
                <Text style={[styles.fmtTxt, { color: theme.textSoft }]}>Photo</Text>
              </Pressable>
            </ScrollView>
            <Pressable
              style={[styles.doneEditBtn, { backgroundColor: theme.accent }]}
              onPress={() => void toggleEditMode()}
            >
              <Text style={[styles.doneEditTxt, { color: theme.accentText }]}>Done</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        /* Reading / Collection Mode */
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.readScroll}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={theme.accent}
            />
          }
        >
          {/* Page Header */}
          <View style={styles.titleBlock}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
              <Text style={[styles.pageTitle, { color: theme.text }]}>
                {node.title || "Untitled"}
              </Text>
              <Pressable
                hitSlop={10}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleFavorite(node.id);
                }}
                style={{ paddingTop: 4 }}
              >
                <IconStar
                  size={19}
                  color={isFavorite ? theme.warn : theme.textDim}
                  filled={isFavorite}
                />
              </Pressable>
            </View>
            <View style={styles.metaRow}>
              {isFullCollection ? (
                <View style={[styles.metaChip, { backgroundColor: theme.bgElevated }]}>
                  <IconDatabase size={11} color={theme.textMuted} />
                  <Text style={[styles.metaTxt, { color: theme.textMuted }]}>Collection</Text>
                </View>
              ) : isDailyNote ? (
                <View style={[styles.metaChip, { backgroundColor: theme.bgElevated }]}>
                  <IconCalendar size={11} color={theme.accent} />
                  <Text style={[styles.metaTxt, { color: theme.accent }]}>Daily Note</Text>
                </View>
              ) : null}
              {node.models?.map((m) => (
                <View key={m} style={[styles.metaChip, { backgroundColor: theme.accentBg }]}>
                  <IconTag size={11} color={theme.accent} />
                  <Text style={[styles.metaTxt, { color: theme.accent }]}>{m}</Text>
                </View>
              ))}
              {node.updated_at ? (
                <Text style={[styles.metaTxt, { color: theme.textDim }]}>
                  Updated {formatRelativeDate(node.updated_at)}
                </Text>
              ) : null}
            </View>
          </View>

          {/* Horizontal Property Pills Strip */}
          {visibleProps.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.propStrip}
            >
              {visibleProps.map(({ key, value }) => {
                const strVal = typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
                const c = pillColorsForValue(strVal, theme.mode);
                return (
                  <Pressable
                    key={key}
                    style={[
                      styles.propChip,
                      { backgroundColor: c.bg, borderColor: c.border },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPropsOpen(true);
                    }}
                  >
                    <Text style={[styles.propChipKey, { color: theme.textMuted }]}>{key}</Text>
                    <Text style={[styles.propChipVal, { color: c.fg }]}>{strVal}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {/* Daily Agenda Strip for Daily Notes */}
          {isDailyNote && dailyAgendaItems.length > 0 && (
            <View
              style={[
                styles.agendaBox,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <View style={styles.sectionHeadRow}>
                <IconCalendar size={14} color={theme.accent} />
                <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>
                  SCHEDULED FOR {node.title}
                </Text>
              </View>
              {dailyAgendaItems.map((item) => (
                <Pressable
                  key={item.id}
                  style={[styles.childRow, { borderTopColor: theme.border }]}
                  onPress={() => onSelectNode(item)}
                >
                  <IconFileText size={14} color={theme.textMuted} />
                  <Text style={[styles.childTitle, { color: theme.text }]} numberOfLines={1}>
                    {item.title || "Untitled"}
                  </Text>
                  <IconChevronRight size={14} color={theme.textDim} />
                </Pressable>
              ))}
            </View>
          )}

          {/* Main Content: Full-Page Collection OR Markdown Body */}
          {isFullCollection ? (
            <CollectionView
              block={primaryCollectionBlock}
              rows={
                primaryCollectionBlock
                  ? rowsForBlock(primaryCollectionBlock)
                  : childPages
              }
              modelForm={
                primaryCollectionBlock
                  ? resolveModelFormForBlock(primaryCollectionBlock)
                  : null
              }
              onOpenRow={onSelectNode}
              onUpdateRowProps={(row, patch) => void onSavePatch(row.id, { props: patch })}
              onAddItem={onAddCollectionItem}
            />
          ) : loadingBody ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.loadingTxt, { color: theme.textMuted }]}>Loading page...</Text>
            </View>
          ) : (
            <View style={{ gap: 16 }}>
              {bodyDraft.trim() ? (
                <MarkdownView
                  text={bodyDraft}
                  server={server}
                  onOpenWikilink={onOpenWikilink}
                  onToggleTask={(lineIdx) => handleToggleTask(lineIdx)}
                  onRenderEmbedBlock={renderBlockById}
                />
              ) : (
                <Pressable
                  style={[styles.emptyPageTap, { borderColor: theme.border }]}
                  onPress={() => void toggleEditMode()}
                >
                  <IconEdit size={16} color={theme.textMuted} />
                  <Text style={[styles.emptyPageTxt, { color: theme.textMuted }]}>
                    Empty page. Tap to start writing...
                  </Text>
                </Pressable>
              )}

              {/* Any collection blocks not explicitly embedded in body_md */}
              {unembeddedBlocks.map((blk) => {
                const cfg = parseFlatDcf(blk.config_dcf);
                return (
                  <CollectionView
                    key={blk.id}
                    title={cfg.title || "Collection"}
                    block={blk}
                    rows={rowsForBlock(blk)}
                    modelForm={resolveModelFormForBlock(blk)}
                    compact
                    onOpenRow={onSelectNode}
                    onUpdateRowProps={(row, patch) => void onSavePatch(row.id, { props: patch })}
                    onAddItem={onAddCollectionItem}
                  />
                );
              })}

              {/* Child Subpages */}
              {childPages.length > 0 && (
                <View
                  style={[
                    styles.childrenCard,
                    { backgroundColor: theme.bgCard, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.sectionHeadRow}>
                    <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>
                      SUBPAGES ({childPages.length})
                    </Text>
                    <Pressable
                      hitSlop={8}
                      onPress={() => onAddChildPage(node)}
                      style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                    >
                      <IconPlus size={13} color={theme.accent} />
                      <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accent }}>
                        New
                      </Text>
                    </Pressable>
                  </View>
                  {childPages.map((ch) => (
                    <Pressable
                      key={ch.id}
                      style={[styles.childRow, { borderTopColor: theme.border }]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onSelectNode(ch);
                      }}
                    >
                      {isCollectionPage(ch) ? (
                        <IconDatabase size={14} color={theme.accent} />
                      ) : (
                        <IconFileText size={14} color={theme.textMuted} />
                      )}
                      <Text style={[styles.childTitle, { color: theme.text }]} numberOfLines={1}>
                        {ch.title || "Untitled"}
                      </Text>
                      <IconChevronRight size={14} color={theme.textDim} />
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          )}
        </ScrollView>
      )}

      {/* Properties Sheet Modal */}
      <Modal
        visible={propsOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setPropsOpen(false)}
      >
        <KeyboardAvoidingView
          style={[styles.sheetWrap, { backgroundColor: theme.bg }]}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={[styles.sheetHead, { borderBottomColor: theme.border }]}>
            <Text style={[styles.sheetTitle, { color: theme.text }]}>Properties</Text>
            <Pressable onPress={() => setPropsOpen(false)} hitSlop={10}>
              <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.accent }}>Done</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.sheetScroll} keyboardShouldPersistTaps="handled">
            {/* Existing + Model fields */}
            {(() => {
              const keys = new Set<string>();
              const ordered: Array<{ key: string; choices: string[]; isCheckbox: boolean }> = [];
              if (pageModelForm) {
                for (const f of pageModelForm.fields) {
                  if (isInternalPropKey(f.name) || keys.has(f.name)) continue;
                  keys.add(f.name);
                  ordered.push({
                    key: f.name,
                    choices: f.choices ?? [],
                    isCheckbox: f.widget === "checkbox",
                  });
                }
              }
              for (const k of Object.keys(node.props ?? {})) {
                if (isInternalPropKey(k) || keys.has(k)) continue;
                keys.add(k);
                ordered.push({
                  key: k,
                  choices: [],
                  isCheckbox: typeof node.props[k] === "boolean",
                });
              }

              return ordered.map(({ key, choices, isCheckbox }) => {
                const cur = node.props?.[key];
                return (
                  <View
                    key={key}
                    style={[
                      styles.propCard,
                      { backgroundColor: theme.bgCard, borderColor: theme.border },
                    ]}
                  >
                    <View style={styles.propCardHead}>
                      <Text style={[styles.propKeyTxt, { color: theme.textMuted }]}>{key}</Text>
                      <Pressable
                        hitSlop={8}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          void onSavePatch(node.id, { props: { [key]: null } });
                        }}
                      >
                        <IconX size={14} color={theme.textDim} />
                      </Pressable>
                    </View>

                    {isCheckbox ? (
                      <Pressable
                        style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          void onSavePatch(node.id, {
                            props: { [key]: !parseCheckboxValue(cur) },
                          });
                        }}
                      >
                        {parseCheckboxValue(cur) ? (
                          <IconCheckSquare size={18} color={theme.ok} />
                        ) : (
                          <IconSquare size={18} color={theme.textMuted} />
                        )}
                        <Text style={{ fontSize: 14, color: theme.text }}>
                          {parseCheckboxValue(cur) ? "Checked" : "Unchecked"}
                        </Text>
                      </Pressable>
                    ) : choices.length > 0 ? (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                        {choices.map((ch) => {
                          const active = String(cur ?? "") === ch;
                          return (
                            <Pressable
                              key={ch}
                              style={[
                                styles.choicePill,
                                {
                                  borderColor: active ? theme.accent : theme.border,
                                  backgroundColor: active ? theme.accentBg : theme.bgElevated,
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                void onSavePatch(node.id, {
                                  props: { [key]: active ? null : ch },
                                });
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: "600",
                                  color: active ? theme.accent : theme.textSoft,
                                }}
                              >
                                {ch}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : (
                      <TextInput
                        style={[
                          styles.propInput,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        defaultValue={cur !== undefined && cur !== null ? String(cur) : ""}
                        placeholder="Empty"
                        placeholderTextColor={theme.textDim}
                        onEndEditing={(e) => {
                          const val = e.nativeEvent.text;
                          if (val !== String(cur ?? "")) {
                            void onSavePatch(node.id, { props: { [key]: val || null } });
                          }
                        }}
                      />
                    )}
                  </View>
                );
              });
            })()}

            {/* Add custom property */}
            <View
              style={[
                styles.propCard,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.propKeyTxt, { color: theme.textMuted }]}>ADD PROPERTY</Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TextInput
                  style={[
                    styles.propInput,
                    {
                      flex: 1,
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                  placeholder="Name (e.g. Status)"
                  placeholderTextColor={theme.textDim}
                  value={newPropKey}
                  onChangeText={setNewPropKey}
                />
                <TextInput
                  style={[
                    styles.propInput,
                    {
                      flex: 1,
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                  placeholder="Value"
                  placeholderTextColor={theme.textDim}
                  value={newPropVal}
                  onChangeText={setNewPropVal}
                />
              </View>
              <Pressable
                style={[styles.addPropBtn, { backgroundColor: theme.accent }]}
                onPress={() => {
                  const k = newPropKey.trim();
                  if (!k) return;
                  void Haptics.selectionAsync();
                  void onSavePatch(node.id, { props: { [k]: newPropVal.trim() } });
                  setNewPropKey("");
                  setNewPropVal("");
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: theme.accentText }}>
                  Add Property
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Page Actions Menu Modal */}
      <Modal
        visible={actionsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setActionsOpen(false)}
      >
        <Pressable style={styles.menuBackdrop} onPress={() => setActionsOpen(false)}>
          <View
            style={[
              styles.menuSheet,
              { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
            ]}
          >
            <Text style={[styles.menuTitle, { color: theme.textMuted }]} numberOfLines={1}>
              {node.title || "Untitled"}
            </Text>

            <Pressable
              style={styles.menuRow}
              onPress={() => {
                setActionsOpen(false);
                void Haptics.selectionAsync();
                onToggleFavorite(node.id);
              }}
            >
              <IconStar size={17} color={isFavorite ? theme.warn : theme.textSoft} filled={isFavorite} />
              <Text style={[styles.menuRowTxt, { color: theme.text }]}>
                {isFavorite ? "Remove from Favorites" : "Add to Favorites"}
              </Text>
            </Pressable>

            <Pressable
              style={styles.menuRow}
              onPress={() => {
                setActionsOpen(false);
                onAddChildPage(node);
              }}
            >
              <IconPlus size={17} color={theme.textSoft} />
              <Text style={[styles.menuRowTxt, { color: theme.text }]}>New Subpage</Text>
            </Pressable>

            <Pressable style={styles.menuRow} onPress={() => void handleAttachPhoto()}>
              <IconImage size={17} color={theme.textSoft} />
              <Text style={[styles.menuRowTxt, { color: theme.text }]}>Attach Photo</Text>
            </Pressable>

            <Pressable
              style={styles.menuRow}
              onPress={() => {
                setActionsOpen(false);
                void Clipboard.setStringAsync(`# ${node.title}\n\n${bodyDraft}`);
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              }}
            >
              <IconCopy size={17} color={theme.textSoft} />
              <Text style={[styles.menuRowTxt, { color: theme.text }]}>Copy Markdown</Text>
            </Pressable>

            <Pressable
              style={[styles.menuRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
              onPress={() => {
                setActionsOpen(false);
                Alert.alert("Move to Trash", `Move "${node.title || "Untitled"}" to Trash?`, [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Move to Trash",
                    style: "destructive",
                    onPress: () => onTrashNode(node),
                  },
                ]);
              }}
            >
              <IconTrash size={17} color={theme.err} />
              <Text style={[styles.menuRowTxt, { color: theme.err }]}>Move to Trash</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  breadcrumbBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
  },
  breadcrumbTxt: { fontSize: 13, fontWeight: "500", flexShrink: 1 },
  savedBadge: { flexDirection: "row", alignItems: "center", gap: 3, marginRight: 2 },
  savedTxt: { fontSize: 11.5, fontWeight: "600" },
  offlinePill: { fontSize: 11.5, fontWeight: "600", marginRight: 2 },
  modePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  modePillTxt: { fontSize: 12.5, fontWeight: "600" },
  readScroll: { padding: 16, gap: 14, paddingBottom: 100 },
  titleBlock: { gap: 8 },
  pageTitle: { flex: 1, fontSize: 25, fontWeight: "700", letterSpacing: -0.4, lineHeight: 31 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  metaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  metaTxt: { fontSize: 11.5, fontWeight: "500" },
  propStrip: { flexDirection: "row", gap: 6, paddingVertical: 2 },
  propChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  propChipKey: { fontSize: 11.5, fontWeight: "500" },
  propChipVal: { fontSize: 12, fontWeight: "600" },
  agendaBox: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  childrenCard: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  sectionHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sectionHeadTxt: { fontSize: 11, fontWeight: "700", letterSpacing: 0.7, flex: 1 },
  childRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  childTitle: { flex: 1, fontSize: 14, fontWeight: "500" },
  loadingWrap: { paddingVertical: 40, alignItems: "center", gap: 8 },
  loadingTxt: { fontSize: 13 },
  emptyPageTap: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 32,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  emptyPageTxt: { fontSize: 14 },
  editorScroll: { padding: 16, gap: 10, paddingBottom: 40 },
  editTitleInput: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.3,
    paddingVertical: 4,
  },
  editBodyInput: {
    fontSize: 15,
    lineHeight: 23,
    minHeight: 340,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  formatBar: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 6,
  },
  formatBarInner: { flexDirection: "row", alignItems: "center", gap: 4 },
  fmtBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 7,
  },
  fmtTxt: { fontSize: 12, fontWeight: "600" },
  fmtMono: { fontSize: 13, fontFamily: "monospace", fontWeight: "700" },
  fmtBold: { fontSize: 14, fontWeight: "800" },
  doneEditBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 8,
  },
  doneEditTxt: { fontSize: 12.5, fontWeight: "600" },
  sheetWrap: { flex: 1 },
  sheetHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetTitle: { fontSize: 16, fontWeight: "600" },
  sheetScroll: { padding: 16, gap: 12, paddingBottom: 40 },
  propCard: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  propCardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  propKeyTxt: { fontSize: 11.5, fontWeight: "700", letterSpacing: 0.5 },
  propInput: {
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 13.5,
  },
  choicePill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  addPropBtn: {
    height: 38,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  menuBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
    padding: 12,
  },
  menuSheet: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
    paddingBottom: 6,
  },
  menuTitle: {
    fontSize: 12,
    fontWeight: "600",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuRowTxt: { fontSize: 15, fontWeight: "500" },
});
