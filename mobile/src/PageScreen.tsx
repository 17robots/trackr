import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { resolveBlobUrl, trackrApi, vaultApiBase } from "./api";
import { AddBlockSheet, BlockSettingsModal } from "./BlockStudioModals";
import {
  ButtonBlockWidget,
  MetricBlockCard,
  PageTileBlock,
  QueryBlockCard,
} from "./BlockWidgets";
import { BottomSheet } from "./BottomSheet";
import { canvasHasCards, CanvasEditor } from "./CanvasEditor";
import {
  CollectionPropertyEditorForm,
  pillColorsForOption,
  propertyTypeMeta,
  removeFieldFromSavedViews,
  renameFieldInSavedViews,
} from "./CollectionPropertiesSheet";
import { CollectionView } from "./CollectionView";
import { RichPropertyWidget } from "./CollectionViewConfigSheet";
import {
  buildPageRenderFlow,
  isCompactMultiColRow,
  isTextItem,
  type BlockRow,
} from "./docBlocks";
import {
  IconCalendar,
  IconCanvas,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconCode,
  IconCopy,
  IconDatabase,
  IconDownload,
  IconEdit,
  IconExternalLink,
  IconEye,
  IconFileText,
  IconFolderPlus,
  IconGraph,
  IconHash,
  IconImage,
  IconLayers,
  IconLink,
  IconList,
  IconMoreHorizontal,
  IconPlus,
  IconSettings,
  IconShare,
  IconSquare,
  IconStar,
  IconTrash,
  IconX,
} from "./Icons";
import { MarkdownView, toggleTaskCheckboxInMarkdown } from "./MarkdownView";
import {
  COVER_GRADIENTS,
  CoverGradientSvg,
  PageBacklinksSheet,
  PageCoverIconSheet,
  PageExportSheet,
  PageHistoryModal,
  PageOutlineSheet,
  saveLocalPageSnapshot,
} from "./PageExtrasModals";
import type { SaveStatus } from "./TabBar";
import { useTheme } from "./theme";
import {
  encodeFlatDcf,
  formatRelativeDate,
  isCanvasPage,
  isCollectionBlock,
  isCollectionPage,
  isCollectionRow,
  isInternalPropKey,
  isPageTile,
  isTemplateNode,
  isTrashedNode,
  pageTileTargetId,
  pageViewOf,
  parseAutomationBlock,
  parseCheckboxValue,
  parseCollectionFields,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  parsePagePolicy,
  parseReportBlock,
  parseSavedViews,
  pillColorsForValue,
  todayIso,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type Model,
  type ModelForm,
  type NotionColor,
  type PageBlock,
  type PageView,
  type PropValue,
  type SavedServer,
  type TrackrNode,
} from "./types";

interface PropRowSpec {
  key: string;
  widget: CollectionFieldType;
  choices: string[];
  choiceColors?: Record<string, NotionColor>;
  relationTarget?: string;
  currencySymbol?: string;
  source: "model" | "collection" | "custom";
  collectionBlock?: PageBlock;
  fieldSpec?: CollectionFieldSpec;
}

export interface PageScreenProps {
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
  runningAutomationKey?: string | null;
  onRefresh: () => void;
  onSelectNode: (node: TrackrNode) => void;
  onOpenNodeNewTab: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onToggleFavorite: (nodeId: number) => void;
  onSavePatch: (
    nodeId: number,
    patch: { title?: string; body_md?: string; props?: Record<string, PropValue | null> },
  ) => Promise<void>;
  onTrashNode: (node: TrackrNode) => void;
  onAddChildPage: (parent: TrackrNode) => void;
  onAddCollectionItem: (
    block?: PageBlock | null,
    initialProps?: Record<string, PropValue>,
  ) => void;
  onLoadCollectionRows: (blockId: number) => void;
  onEnsureNodeBody: (nodeId: number) => void;
  onRunButtonBlock: (block: PageBlock) => void;
  onRunRowAutomation: (automationId: number, rowNode: TrackrNode) => void;
  onRunBulkAutomation?: (automationId: number, rowIds: number[]) => void;
  onUpdateBlock: (block: PageBlock) => Promise<void> | void;
  onCreateBlock: (containerId: number, kind: string, configDcf: string, embedInBody?: boolean) => Promise<void>;
  onTrashBlock: (block: PageBlock) => void;
  onOpenPageSettings: (node: TrackrNode) => void;
  onOpenGraph: () => void;
  onChangePageView: (node: TrackrNode, target: PageView) => Promise<void>;
  onSaveAsTemplate: (node: TrackrNode) => Promise<void>;
  onNotify?: (message: string) => void;
  onEditingChange?: (editing: boolean) => void;
  onSaveStatusChange?: (status: SaveStatus) => void;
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
  runningAutomationKey,
  onRefresh,
  onSelectNode,
  onOpenNodeNewTab,
  onOpenWikilink,
  onToggleFavorite,
  onSavePatch,
  onTrashNode,
  onAddChildPage,
  onAddCollectionItem,
  onLoadCollectionRows,
  onEnsureNodeBody,
  onRunButtonBlock,
  onRunRowAutomation,
  onRunBulkAutomation,
  onUpdateBlock,
  onCreateBlock,
  onTrashBlock,
  onOpenPageSettings,
  onOpenGraph,
  onChangePageView,
  onSaveAsTemplate,
  onNotify,
  onEditingChange,
  onSaveStatusChange,
}: PageScreenProps) {
  const { theme } = useTheme();
  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [bodyDraft, setBodyDraft] = useState(node.body_md);
  const [uploading, setUploading] = useState(false);

  // Inline properties panel state
  const [propsExpanded, setPropsExpanded] = useState(true);
  const [addingProp, setAddingProp] = useState(false);
  const [addPropMode, setAddPropMode] = useState<"collection" | "custom">("custom");
  const [newPropKey, setNewPropKey] = useState("");
  const [newPropType, setNewPropType] = useState<"text" | "number" | "date" | "checkbox" | "url">("text");
  const [newPropVal, setNewPropVal] = useState("");
  const [pickerSpec, setPickerSpec] = useState<PropRowSpec | null>(null);
  const [customChoiceDraft, setCustomChoiceDraft] = useState("");
  const [editingPropSpec, setEditingPropSpec] = useState<PropRowSpec | null>(null);
  const [renameCustomKeyDraft, setRenameCustomKeyDraft] = useState("");

  // Page menu, Share, Block Studio & Page Extras sheets
  const [actionsOpen, setActionsOpen] = useState(false);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [addBlockOpen, setAddBlockOpen] = useState(false);
  const [editingBlock, setEditingBlock] = useState<PageBlock | null>(null);
  const [coverSheetOpen, setCoverSheetOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const lastNodeIdRef = useRef<number>(node.id);
  const bodyInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    if (lastNodeIdRef.current !== node.id) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      lastNodeIdRef.current = node.id;
      dirtyRef.current = false;
      setEditing(false);
      onEditingChange?.(false);
      setTitleDraft(node.title);
      setBodyDraft(node.body_md);
      setAddingProp(false);
      setPickerSpec(null);
      setEditingPropSpec(null);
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

  const nodesById = useMemo(() => new Map(allNodes.map((n) => [n.id, n])), [allNodes]);

  const parentNode = useMemo(
    () => (node.parent_id ? nodesById.get(node.parent_id) ?? null : null),
    [nodesById, node.parent_id],
  );

  const pageFlow = useMemo(
    () => buildPageRenderFlow(bodyDraft, blocks, node.id),
    [bodyDraft, blocks, node.id],
  );

  const collectionBlocks = useMemo(
    () => pageFlow.ownedBlocks.filter(isCollectionBlock),
    [pageFlow.ownedBlocks],
  );

  useEffect(() => {
    for (const blk of collectionBlocks) {
      if (!collectionRowsByBlockId[blk.id]) {
        onLoadCollectionRows(blk.id);
      }
    }
  }, [collectionBlocks, collectionRowsByBlockId, onLoadCollectionRows]);

  // All pinned page tile targets across the workspace (never shown as untagged collection rows)
  const pinnedTileNodeIds = useMemo(() => {
    const ids = new Set<number>();
    for (const b of blocks) {
      if (isPageTile(b)) {
        const nid = pageTileTargetId(parseFlatDcf(b.config_dcf));
        if (nid > 0) ids.add(nid);
      }
    }
    return ids;
  }, [blocks]);

  const childPages = useMemo(
    () =>
      allNodes
        .filter(
          (n) =>
            n.parent_id === node.id &&
            !isTrashedNode(n) &&
            !isTemplateNode(n) &&
            !isCollectionRow(n),
        )
        .sort((a, b) => (a.title || "").localeCompare(b.title || "")),
    [allNodes, node.id],
  );

  const isDailyNote = /^\d{4}-\d{2}-\d{2}$/.test((node.title || "").trim());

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

  const parentCollectionBlocks = useMemo(() => {
    if (!node.parent_id) return [];
    const list = blocks.filter(
      (b) => b.container_id === node.parent_id && isCollectionBlock(b),
    );
    const colTag =
      typeof node.props?._collection === "string" ? node.props._collection.trim() : "";
    if (colTag) {
      const tagged = list.filter((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        return (cfg.collection_tag || cfg.tag || "").trim() === colTag;
      });
      if (tagged.length > 0) return tagged;
    }
    return list;
  }, [blocks, node.parent_id, node.props?._collection]);

  const primaryParentCollectionBlock = parentCollectionBlocks[0] ?? null;

  // Combine model fields + parent collection schema fields + custom props for inline properties panel
  const propRows: PropRowSpec[] = useMemo(() => {
    const out: PropRowSpec[] = [];
    const seen = new Set<string>();

    // 1. Page's own models
    for (const modelName of node.models ?? []) {
      const m = models.find((x) => x.name === modelName);
      const form = m ? formsByModelId[String(m.id)] : undefined;
      if (!form) continue;
      for (const f of form.fields) {
        if (isInternalPropKey(f.name) || seen.has(f.name)) continue;
        seen.add(f.name);
        out.push({
          key: f.name,
          widget:
            f.widget === "checkbox"
              ? "checkbox"
              : f.widget === "select"
                ? "select"
                : f.widget === "tags"
                  ? "multiselect"
                  : f.widget === "relation"
                    ? "relation"
                    : f.widget === "url"
                      ? "url"
                      : f.widget === "email"
                        ? "email"
                        : f.widget === "number"
                          ? f.format === "currency"
                            ? "currency"
                            : f.format === "rating"
                              ? "rating"
                              : f.format === "progress"
                                ? "progress"
                                : "number"
                          : f.widget === "date" || f.widget === "datetime"
                            ? "date"
                            : "text",
          choices: f.choices ?? [],
          relationTarget: f.relation_model,
          source: "model",
        });
      }
    }

    // 2. Parent collection block schema (if this page is a collection item)
    for (const pb of parentCollectionBlocks) {
      const cfg = parseFlatDcf(pb.config_dcf);
      if (cfg.model) {
        const m = models.find((x) => x.name === cfg.model);
        const form = m ? formsByModelId[String(m.id)] : undefined;
        if (form) {
          for (const f of form.fields) {
            if (isInternalPropKey(f.name) || seen.has(f.name)) continue;
            seen.add(f.name);
            out.push({
              key: f.name,
              widget:
                f.widget === "checkbox"
                  ? "checkbox"
                  : f.widget === "select"
                    ? "select"
                    : f.widget === "tags"
                      ? "multiselect"
                      : f.widget === "relation"
                        ? "relation"
                        : f.widget === "url"
                          ? "url"
                          : f.widget === "email"
                            ? "email"
                            : f.widget === "number"
                              ? f.format === "currency"
                                ? "currency"
                                : f.format === "rating"
                                  ? "rating"
                                  : f.format === "progress"
                                    ? "progress"
                                    : "number"
                              : f.widget === "date" || f.widget === "datetime"
                                ? "date"
                                : "text",
              choices: f.choices ?? [],
              relationTarget: f.relation_model,
              source: "model",
              collectionBlock: pb,
            });
          }
        }
      }
      for (const cf of parseCollectionFields(cfg)) {
        if (isInternalPropKey(cf.name) || seen.has(cf.name)) continue;
        seen.add(cf.name);
        out.push({
          key: cf.name,
          widget: cf.type,
          choices: cf.choices ?? [],
          choiceColors: cf.choiceColors,
          relationTarget: cf.relationTarget,
          currencySymbol: cf.currencySymbol,
          source: "collection",
          collectionBlock: pb,
          fieldSpec: cf,
        });
      }
      if (cfg.extra_fields) {
        for (const raw of cfg.extra_fields.split(",")) {
          const ef = raw.trim();
          if (!ef || isInternalPropKey(ef) || seen.has(ef)) continue;
          seen.add(ef);
          out.push({
            key: ef,
            widget: "text",
            choices: [],
            source: "collection",
            collectionBlock: pb,
          });
        }
      }
    }

    // 3. Page's own custom properties
    for (const [k, v] of Object.entries(node.props ?? {})) {
      if (isInternalPropKey(k) || seen.has(k)) continue;
      if (v === "" || v === null || v === undefined) continue;
      seen.add(k);
      out.push({
        key: k,
        widget:
          typeof v === "boolean"
            ? "checkbox"
            : typeof v === "number"
              ? "number"
              : typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)
                ? "date"
                : typeof v === "string" && /^https?:\/\//i.test(v)
                  ? "url"
                  : "text",
        choices: [],
        source: "custom",
      });
    }

    return out;
  }, [node.models, node.props, models, formsByModelId, parentCollectionBlocks]);

  const flushSave = useCallback(
    async (nextTitle: string, nextBody: string) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      onSaveStatusChange?.("saving");
      try {
        await onSavePatch(node.id, { title: nextTitle, body_md: nextBody });
        void saveLocalPageSnapshot(server.id, server.activeVault, node.id, nextTitle, nextBody);
        dirtyRef.current = false;
        onSaveStatusChange?.("saved");
      } catch {
        onSaveStatusChange?.("error");
      }
    },
    [node.id, server.id, server.activeVault, onSavePatch, onSaveStatusChange],
  );

  const scheduleAutosave = useCallback(
    (nextTitle: string, nextBody: string) => {
      dirtyRef.current = true;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void flushSave(nextTitle, nextBody);
      }, 750);
    },
    [flushSave],
  );

  const enterEditMode = () => {
    if (isCollectionPage(node)) return;
    void Haptics.selectionAsync();
    setEditing(true);
    onEditingChange?.(true);
    setTimeout(() => bodyInputRef.current?.focus(), 60);
  };

  const exitEditMode = async () => {
    void Haptics.selectionAsync();
    if (dirtyRef.current) {
      await flushSave(titleDraft, bodyDraft);
    }
    setEditing(false);
    onEditingChange?.(false);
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
    onSaveStatusChange?.("saving");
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
      onSaveStatusChange?.("error");
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Could not upload image.");
    } finally {
      setUploading(false);
    }
  };

  const handleToggleTask = (lineIndex: number) => {
    const next = toggleTaskCheckboxInMarkdown(bodyDraft, lineIndex);
    if (next === bodyDraft) return;
    setBodyDraft(next);
    onSaveStatusChange?.("saving");
    void onSavePatch(node.id, { body_md: next })
      .then(() => onSaveStatusChange?.("saved"))
      .catch(() => onSaveStatusChange?.("error"));
  };

  const handlePropUpdate = (key: string, val: PropValue | null) => {
    onSaveStatusChange?.("saving");
    void onSavePatch(node.id, { props: { [key]: val } })
      .then(() => onSaveStatusChange?.("saved"))
      .catch(() => onSaveStatusChange?.("error"));
  };

  const handleRenameCustomProp = (oldKey: string, nextKeyRaw: string) => {
    const cleanNew = nextKeyRaw.trim().replace(/,/g, "");
    if (!cleanNew || cleanNew === oldKey) return;
    if (isInternalPropKey(cleanNew)) {
      Alert.alert("Reserved name", `"${cleanNew}" is reserved.`);
      return;
    }
    const curVal = node.props?.[oldKey];
    onSaveStatusChange?.("saving");
    void onSavePatch(node.id, {
      props: {
        [cleanNew]: curVal ?? "",
        [oldKey]: null,
      },
    })
      .then(() => onSaveStatusChange?.("saved"))
      .catch(() => onSaveStatusChange?.("error"));
  };

  const handleSaveParentCollectionField = (
    blk: PageBlock,
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) => {
    if (!onUpdateBlock) return;
    const cleanName = spec.name.trim().replace(/,/g, "");
    if (!cleanName) return;
    const cfg = parseFlatDcf(blk.config_dcf);
    const existingSpecs = parseCollectionFields(cfg);
    const matchName = prevName || cleanName;
    const cleanSpec: CollectionFieldSpec = { ...spec, name: cleanName };
    const idx = existingSpecs.findIndex(
      (f) => f.name === matchName || f.name === cleanName,
    );
    const nextSpecs =
      idx >= 0
        ? existingSpecs.map((f, i) => (i === idx ? cleanSpec : f))
        : [...existingSpecs, cleanSpec];

    const nextCfg: Record<string, string> = {
      ...cfg,
      fields_json: JSON.stringify(nextSpecs),
    };
    const extraList = (nextCfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (prevName && prevName !== cleanName && extraList.includes(prevName)) {
      nextCfg.extra_fields = extraList
        .map((f) => (f === prevName ? cleanName : f))
        .join(", ");
    }
    const hasPropRename = Boolean(prevName && prevName !== cleanName);
    if (hasPropRename && prevName) {
      const savedViews = parseSavedViews(cfg);
      if (savedViews.length > 0) {
        nextCfg.views_json = JSON.stringify(
          renameFieldInSavedViews(savedViews, prevName, cleanName),
        );
      }
    }
    void onUpdateBlock({ ...blk, config_dcf: encodeFlatDcf(nextCfg) });

    // Migrate sibling rows if renamed or choices renamed
    const renameEntries = Object.entries(choiceRenames ?? {}).filter(
      ([oldOpt, newOpt]) => oldOpt && oldOpt !== newOpt,
    );
    const hasChoiceRenames = renameEntries.length > 0;
    if (hasPropRename || hasChoiceRenames) {
      const renameMap = new Map(renameEntries);
      const sourceKey = hasPropRename && prevName ? prevName : cleanName;
      const siblings = rowsForBlock(blk);
      for (const r of siblings) {
        const curVal = r.props?.[sourceKey];
        if (curVal === undefined || curVal === null || curVal === "") continue;
        let nextVal: PropValue | null = curVal;
        if (hasChoiceRenames && typeof curVal === "string") {
          if (cleanSpec.type === "multiselect") {
            const parts = curVal
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
              .map((item) => (renameMap.has(item) ? renameMap.get(item)! : item))
              .filter(Boolean);
            nextVal = parts.length > 0 ? parts.join(", ") : null;
          } else {
            const trimmed = curVal.trim();
            if (renameMap.has(trimmed)) {
              nextVal = renameMap.get(trimmed)! || null;
            }
          }
        }
        if (hasPropRename && prevName) {
          void onSavePatch(r.id, { props: { [cleanName]: nextVal, [prevName]: null } });
        } else if (nextVal !== curVal) {
          void onSavePatch(r.id, { props: { [cleanName]: nextVal } });
        }
      }
    } else if (!prevName && cleanSpec.defaultValue) {
      // Apply default value immediately to this page if empty
      const cur = node.props?.[cleanName];
      if (cur === undefined || cur === null || cur === "") {
        const defVal: PropValue =
          cleanSpec.type === "checkbox"
            ? cleanSpec.defaultValue === "true"
            : cleanSpec.defaultValue;
        handlePropUpdate(cleanName, defVal);
      }
    }
  };

  const handleDeleteParentCollectionField = (blk: PageBlock, fieldName: string) => {
    if (!onUpdateBlock || !fieldName) return;
    const cfg = parseFlatDcf(blk.config_dcf);
    const remaining = parseCollectionFields(cfg).filter((f) => f.name !== fieldName);
    const nextCfg: Record<string, string> = { ...cfg };
    if (remaining.length > 0) nextCfg.fields_json = JSON.stringify(remaining);
    else delete nextCfg.fields_json;
    const extraList = (nextCfg.extra_fields || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && s !== fieldName);
    if (extraList.length > 0) nextCfg.extra_fields = extraList.join(", ");
    else delete nextCfg.extra_fields;
    const savedViews = parseSavedViews(cfg);
    if (savedViews.length > 0) {
      nextCfg.views_json = JSON.stringify(removeFieldFromSavedViews(savedViews, fieldName));
    }
    void onUpdateBlock({ ...blk, config_dcf: encodeFlatDcf(nextCfg) });
    for (const r of rowsForBlock(blk)) {
      if (r.props && fieldName in r.props && r.props[fieldName] !== "") {
        void onSavePatch(r.id, { props: { [fieldName]: null } });
      }
    }
  };

  const resolveModelFormForBlock = (blk: PageBlock): ModelForm | null => {
    const cfg = parseFlatDcf(blk.config_dcf);
    if (!cfg.model) return null;
    const m = models.find((x) => x.name === cfg.model);
    return m ? formsByModelId[String(m.id)] ?? null : null;
  };

  const rowsForBlock = useCallback(
    (blk: PageBlock): TrackrNode[] => {
      const loaded = collectionRowsByBlockId[blk.id];
      if (loaded) return loaded;

      const cfg = parseFlatDcf(blk.config_dcf);
      const scope = (cfg.scope || "local").trim();
      const explicitPages = parseCsvIds(cfg.source_containers || cfg.source_ids);
      const modelFilter = parseCsvStrings(cfg.models || cfg.model);
      const tag = (cfg.collection_tag || cfg.tag || "").trim();

      let list: TrackrNode[];
      if (explicitPages.length > 0) {
        const pageSet = new Set(explicitPages);
        list = allNodes.filter((n) => n.parent_id !== null && pageSet.has(n.parent_id));
      } else if (scope === "global") {
        list = allNodes;
      } else if (scope === "subtree") {
        const descendants = new Set<number>();
        const queue = [blk.container_id];
        for (let head = 0; head < queue.length; head++) {
          const cid = queue[head];
          for (const n of allNodes) {
            if (n.parent_id === cid && !descendants.has(n.id)) {
              descendants.add(n.id);
              queue.push(n.id);
            }
          }
        }
        list = allNodes.filter((n) => descendants.has(n.id));
      } else {
        list = allNodes.filter((n) => n.parent_id === blk.container_id);
      }

      return list.filter((n) => {
        if (isTrashedNode(n) || isTemplateNode(n)) return false;
        if (pinnedTileNodeIds.has(n.id)) return false;
        if (modelFilter.length > 0 && !modelFilter.some((m) => n.models.includes(m))) return false;
        if (tag && scope === "local" && explicitPages.length === 0) {
          return String(n.props?._collection ?? "") === tag;
        }
        return true;
      });
    },
    [collectionRowsByBlockId, allNodes, pinnedTileNodeIds],
  );

  // Orphan child pages: direct children NOT already linked by a Page Tile or owned by a collection on this page
  const orphanChildPages = useMemo(() => {
    const linkedOnThisPage = new Set<number>();
    for (const blk of pageFlow.ownedBlocks) {
      if (isPageTile(blk)) {
        const nid = pageTileTargetId(parseFlatDcf(blk.config_dcf));
        if (nid > 0) linkedOnThisPage.add(nid);
      }
      if (isCollectionBlock(blk)) {
        for (const row of rowsForBlock(blk)) {
          linkedOnThisPage.add(row.id);
        }
      }
    }
    return childPages.filter((ch) => !linkedOnThisPage.has(ch.id));
  }, [childPages, pageFlow.ownedBlocks, rowsForBlock]);

  const hasLoadedCollectionRows = useCallback(
    (blockId: number) => Boolean(collectionRowsByBlockId[blockId]),
    [collectionRowsByBlockId],
  );

  const isFullCollection = isCollectionPage(node);
  const isCanvas = isCanvasPage(node);
  const currentView = pageViewOf(node);
  const primaryCollectionBlock = collectionBlocks[0] ?? null;

  const settingsCount = useMemo(() => {
    const autoCount = blocks.filter(
      (b) => (b.kind === "automation" || b.kind === "report") && b.container_id === node.id,
    ).length;
    const pol = parsePagePolicy(node);
    const polCount = pol ? (pol.row.enabled ? 1 : 0) + (pol.automation.enabled ? 1 : 0) : 0;
    return autoCount + polCount;
  }, [blocks, node]);

  const viewBlockedReason = (target: PageView): string | null => {
    if (currentView === target) return null;
    if (target === "canvas" && bodyDraft.trim()) return "Only an empty page can become a canvas";
    if (currentView === "canvas" && canvasHasCards(bodyDraft)) {
      return "A canvas with cards keeps its view";
    }
    return null;
  };

  const openShareSheet = async () => {
    setActionsOpen(false);
    setShareSheetOpen(true);
    setShareLoading(true);
    try {
      const res = await trackrApi.getNodeShare(server, workspaceId, node.id);
      setShareUrl(res.shared && res.token ? `${vaultApiBase(server)}/s/${res.token}` : null);
    } catch {
      setShareUrl(null);
    } finally {
      setShareLoading(false);
    }
  };

  const handleCreateShare = async () => {
    setShareLoading(true);
    try {
      const res = await trackrApi.createNodeShare(server, workspaceId, node.id);
      const url = res.token ? `${vaultApiBase(server)}/s/${res.token}` : null;
      setShareUrl(url);
      if (url) {
        await Clipboard.setStringAsync(url);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onNotify?.("Public read-only link copied");
      }
    } catch (err) {
      Alert.alert("Share failed", err instanceof Error ? err.message : "Could not create share link");
    } finally {
      setShareLoading(false);
    }
  };

  const handleRevokeShare = async () => {
    setShareLoading(true);
    try {
      await trackrApi.revokeNodeShare(server, workspaceId, node.id);
      setShareUrl(null);
      onNotify?.("Public share link revoked");
    } catch (err) {
      Alert.alert("Error", err instanceof Error ? err.message : "Could not revoke link");
    } finally {
      setShareLoading(false);
    }
  };

  const renderBlockWidget = (blk: PageBlock, compactRow = false) => {
    const kind = (blk.kind || "").toLowerCase();
    const cfg = parseFlatDcf(blk.config_dcf);

    if (kind === "button") {
      const autoId = Number(cfg.automation_id || 0);
      const isRunning =
        (cfg.action || "") === "automation" &&
        autoId > 0 &&
        runningAutomationKey === `${autoId}:${blk.container_id}`;
      return (
        <ButtonBlockWidget
          key={blk.id}
          block={blk}
          running={isRunning}
          compactRow={compactRow}
          onPress={onRunButtonBlock}
          onEditBlock={(b) => setEditingBlock(b)}
        />
      );
    }

    if (kind === "metric") {
      return (
        <MetricBlockCard
          key={blk.id}
          block={blk}
          allNodes={allNodes}
          onOpenNode={onSelectNode}
          onEditBlock={(b) => setEditingBlock(b)}
        />
      );
    }

    if (kind === "query") {
      return (
        <QueryBlockCard
          key={blk.id}
          block={blk}
          allNodes={allNodes}
          onOpenNode={onSelectNode}
          onEditBlock={(b) => setEditingBlock(b)}
        />
      );
    }

    if (kind === "page") {
      return (
        <PageTileBlock
          key={blk.id}
          block={blk}
          allNodes={allNodes}
          nodesById={nodesById}
          allBlocks={blocks}
          server={server}
          currentUsername={server.username}
          runningAutomationKey={runningAutomationKey}
          resolveModelFormForBlock={resolveModelFormForBlock}
          rowsForBlock={rowsForBlock}
          hasLoadedCollectionRows={hasLoadedCollectionRows}
          onLoadCollectionRows={onLoadCollectionRows}
          onEnsureNodeBody={onEnsureNodeBody}
          onOpenNode={onSelectNode}
          onOpenNodeNewTab={onOpenNodeNewTab}
          onOpenWikilink={onOpenWikilink}
          onUpdateRowProps={(row, patch) => void onSavePatch(row.id, { props: patch })}
          onRunRowAutomation={onRunRowAutomation}
          onRunBulkAutomation={onRunBulkAutomation}
          onAddCollectionItem={onAddCollectionItem}
          onUpdateBlock={onUpdateBlock}
          onEditBlock={(b) => setEditingBlock(b)}
          onTrashBlock={onTrashBlock}
          onTrashNode={onTrashNode}
        />
      );
    }

    if (isCollectionBlock(blk)) {
      return (
        <CollectionView
          key={blk.id}
          title={cfg.title || "Collection"}
          block={blk}
          rows={rowsForBlock(blk)}
          allNodes={allNodes}
          allBlocks={blocks}
          availableModels={models}
          modelForm={resolveModelFormForBlock(blk)}
          server={server}
          currentUsername={server.username}
          compact
          runningAutomationKey={runningAutomationKey}
          onOpenRow={onSelectNode}
          onOpenRowNewTab={onOpenNodeNewTab}
          onUpdateRowProps={(row, patch) => void onSavePatch(row.id, { props: patch })}
          onRunRowAutomation={onRunRowAutomation}
          onRunBulkAutomation={onRunBulkAutomation}
          onUpdateBlock={onUpdateBlock}
          onEditBlock={(b) => setEditingBlock(b)}
          onTrashRow={onTrashNode}
          onAddItem={onAddCollectionItem}
        />
      );
    }

    return null;
  };

  const renderBlockRow = (row: BlockRow, rowIdx: number) => {
    // Side-by-side 2-column grid for compact blocks (button + button, metric + metric)
    if (isCompactMultiColRow(row, pageFlow.blocksById)) {
      return (
        <View key={`row-compact-${rowIdx}`} style={styles.compactRowGrid}>
          {row.map((col, ci) => (
            <View key={`col-${ci}`} style={styles.compactRowCol}>
              {col.items.map((item, ii) => {
                if (isTextItem(item)) return null;
                const blk = pageFlow.blocksById.get(item);
                if (!blk) return null;
                return <View key={`item-${blk.id}-${ii}`}>{renderBlockWidget(blk, true)}</View>;
              })}
            </View>
          ))}
        </View>
      );
    }

    // Standard full-width reading order across columns & text cells
    return (
      <View key={`row-stack-${rowIdx}`} style={styles.rowStack}>
        {row.map((col, ci) => (
          <View key={`col-${ci}`} style={styles.rowStackCol}>
            {col.items.map((item, ii) => {
              if (isTextItem(item)) {
                if (!item.text.trim()) return null;
                return (
                  <Pressable key={`txt-${ci}-${ii}`} onPress={enterEditMode}>
                    <MarkdownView
                      text={item.text}
                      server={server}
                      allNodes={allNodes}
                      onOpenNode={onSelectNode}
                      onOpenWikilink={onOpenWikilink}
                    />
                  </Pressable>
                );
              }
              const blk = pageFlow.blocksById.get(item);
              if (!blk) return null;
              return (
                <View key={`blk-${blk.id}-${ii}`}>
                  {renderBlockWidget(blk, false)}
                </View>
              );
            })}
          </View>
        ))}
      </View>
    );
  };

  const renderInlineProperties = () => (
    <View style={[styles.propsPanel, { borderBottomColor: theme.border }]}>
      <View style={styles.propsHeaderRow}>
        <Pressable
          style={styles.propsHeader}
          onPress={() => {
            void Haptics.selectionAsync();
            setPropsExpanded((v) => !v);
          }}
        >
          {propsExpanded ? (
            <IconChevronDown size={13} color={theme.textMuted} />
          ) : (
            <IconChevronRight size={13} color={theme.textMuted} />
          )}
          <Text style={[styles.propsHeaderTxt, { color: theme.textMuted }]}>
            Properties{propRows.length > 0 ? ` (${propRows.length})` : ""}
          </Text>
        </Pressable>

        {propsExpanded && (
          <Pressable
            hitSlop={8}
            style={[
              styles.propsHeaderAddBtn,
              { borderColor: theme.border, backgroundColor: theme.bgElevated },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setAddPropMode(primaryParentCollectionBlock ? "collection" : "custom");
              setNewPropKey("");
              setNewPropVal("");
              setNewPropType("text");
              setAddingProp(true);
            }}
          >
            <IconPlus size={12} color={theme.accent} strokeWidth={2.4} />
            <Text style={[styles.propsHeaderAddTxt, { color: theme.accent }]}>Add</Text>
          </Pressable>
        )}
      </View>

      {propsExpanded && (
        <View style={styles.propsBody}>
          {propRows.map((spec) => {
            const rawVal = node.props?.[spec.key];
            const tMeta = propertyTypeMeta(spec.widget);
            const canInspect =
              spec.source === "custom" ||
              (spec.source === "collection" && Boolean(spec.collectionBlock && onUpdateBlock)) ||
              (rawVal !== undefined && rawVal !== null && rawVal !== "");
            return (
              <View key={spec.key} style={styles.propRow}>
                <Pressable
                  disabled={!canInspect}
                  style={styles.propKeyCol}
                  onPress={() => {
                    if (!canInspect) return;
                    void Haptics.selectionAsync();
                    setRenameCustomKeyDraft(spec.key);
                    setEditingPropSpec(spec);
                  }}
                >
                  <View
                    style={[
                      styles.propTypeTag,
                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.propTypeTagTxt, { color: theme.textDim }]}>
                      {tMeta.glyph}
                    </Text>
                  </View>
                  <Text style={[styles.propKeyTxt, { color: theme.textMuted }]} numberOfLines={1}>
                    {spec.key}
                  </Text>
                </Pressable>
                <View style={styles.propValCol}>
                  {spec.widget === "checkbox" ? (
                    <Pressable
                      style={styles.propCheckTap}
                      onPress={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        handlePropUpdate(spec.key, !parseCheckboxValue(rawVal));
                      }}
                    >
                      {parseCheckboxValue(rawVal) ? (
                        <IconCheckSquare size={17} color={theme.ok} />
                      ) : (
                        <IconSquare size={17} color={theme.textMuted} />
                      )}
                      <Text style={[styles.propValTxt, { color: theme.textSoft }]}>
                        {parseCheckboxValue(rawVal) ? "Checked" : "Unchecked"}
                      </Text>
                    </Pressable>
                  ) : spec.widget === "select" || spec.widget === "multiselect" ? (
                    <Pressable
                      style={styles.propSelectTap}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setCustomChoiceDraft("");
                        setPickerSpec(spec);
                      }}
                    >
                      {rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== "" ? (
                        <View style={styles.propPillsWrap}>
                          {String(rawVal)
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                            .map((tok) => {
                              const c = pillColorsForOption(tok, theme.mode, spec.choiceColors);
                              return (
                                <View
                                  key={tok}
                                  style={[
                                    styles.propPill,
                                    { backgroundColor: c.bg, borderColor: c.border },
                                  ]}
                                >
                                  <Text style={[styles.propPillTxt, { color: c.fg }]}>{tok}</Text>
                                </View>
                              );
                            })}
                        </View>
                      ) : (
                        <Text style={[styles.propPlaceholder, { color: theme.textDim }]}>
                          Empty
                        </Text>
                      )}
                    </Pressable>
                  ) : spec.widget === "rating" ||
                    spec.widget === "progress" ||
                    spec.widget === "currency" ||
                    spec.widget === "url" ||
                    spec.widget === "email" ||
                    spec.widget === "date" ||
                    spec.widget === "relation" ? (
                    <RichPropertyWidget
                      field={{
                        name: spec.key,
                        type: spec.widget,
                        relationTarget: spec.relationTarget,
                        currencySymbol: spec.currencySymbol,
                        choices: spec.choices,
                      }}
                      value={rawVal}
                      allNodes={allNodes}
                      excludeNodeId={node.id}
                      onChange={(nextVal) => handlePropUpdate(spec.key, nextVal)}
                      onOpenNode={onSelectNode}
                    />
                  ) : (
                    <TextInput
                      key={`${node.id}-${spec.key}-${String(rawVal ?? "")}`}
                      style={[styles.propInlineInput, { color: theme.text }]}
                      defaultValue={rawVal !== undefined && rawVal !== null ? String(rawVal) : ""}
                      placeholder="Empty"
                      placeholderTextColor={theme.textDim}
                      keyboardType={spec.widget === "number" ? "numeric" : "default"}
                      onEndEditing={(e) => {
                        const next = e.nativeEvent.text.trim();
                        const prev = rawVal !== undefined && rawVal !== null ? String(rawVal) : "";
                        if (next !== prev) {
                          const typedVal: PropValue | null =
                            !next
                              ? null
                              : spec.widget === "number" && !Number.isNaN(Number(next))
                                ? Number(next)
                                : next;
                          handlePropUpdate(spec.key, typedVal);
                        }
                      }}
                    />
                  )}
                </View>
              </View>
            );
          })}

          <Pressable
            style={styles.addPropTrigger}
            onPress={() => {
              void Haptics.selectionAsync();
              setAddPropMode(primaryParentCollectionBlock ? "collection" : "custom");
              setNewPropKey("");
              setNewPropVal("");
              setNewPropType("text");
              setAddingProp(true);
            }}
          >
            <IconPlus size={13} color={theme.textMuted} />
            <Text style={[styles.addPropTriggerTxt, { color: theme.textMuted }]}>
              Add property
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.pageScroll,
          editing && { paddingBottom: 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.accent}
          />
        }
      >
        {/* Compact Trackr Page Header Bar (Breadcrumb + Mode + Star + ⋯) */}
        <View style={[styles.pageActionBar, { borderBottomColor: theme.border }]}>
          <View style={styles.pageActionLeft}>
            {parentNode ? (
              <Pressable
                style={styles.parentCrumb}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectNode(parentNode);
                }}
              >
                <Text style={[styles.parentCrumbTxt, { color: theme.textMuted }]} numberOfLines={1}>
                  {parentNode.title || "Parent"}
                </Text>
                <IconChevronRight size={12} color={theme.textDim} />
              </Pressable>
            ) : (
              <Text style={[styles.updatedHint, { color: theme.textDim }]} numberOfLines={1}>
                {node.updated_at ? `Edited ${formatRelativeDate(node.updated_at)}` : ""}
              </Text>
            )}
          </View>

          <View style={styles.pageActionRight}>
            {uploading && <ActivityIndicator size="small" color={theme.accent} />}

            {!isFullCollection && !isCanvas && (
              <Pressable
                style={[
                  styles.ghostTool,
                  editing && { backgroundColor: theme.accentBg },
                ]}
                onPress={() => {
                  if (editing) void exitEditMode();
                  else enterEditMode();
                }}
              >
                {editing ? (
                  <>
                    <IconEye size={13} color={theme.accent} />
                    <Text style={[styles.ghostToolTxt, { color: theme.accent }]}>Done</Text>
                  </>
                ) : (
                  <>
                    <IconEdit size={13} color={theme.textMuted} />
                    <Text style={[styles.ghostToolTxt, { color: theme.textMuted }]}>Edit</Text>
                  </>
                )}
              </Pressable>
            )}

            {!isFullCollection && !isCanvas && (
              <Pressable
                accessibilityLabel="Add block"
                hitSlop={8}
                style={styles.ghostIcon}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setAddBlockOpen(true);
                }}
              >
                <IconPlus size={15} color={theme.textMuted} />
              </Pressable>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Page settings"
              hitSlop={8}
              style={styles.ghostIcon}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenPageSettings(node);
              }}
            >
              <IconSettings size={15} color={theme.textMuted} />
            </Pressable>

            <Pressable
              hitSlop={8}
              style={styles.ghostIcon}
              onPress={() => {
                void Haptics.selectionAsync();
                onToggleFavorite(node.id);
              }}
            >
              <IconStar
                size={15}
                color={isFavorite ? theme.warn : theme.textMuted}
                filled={isFavorite}
              />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Page menu"
              hitSlop={8}
              style={styles.ghostIcon}
              onPress={() => {
                void Haptics.selectionAsync();
                setActionsOpen(true);
              }}
            >
              <IconMoreHorizontal size={17} color={theme.textSoft} />
            </Pressable>
          </View>
        </View>

        {/* Page Cover Banner & Optional Icon Badge */}
        {(() => {
          const rawCover = typeof node.props?.cover === "string" ? node.props.cover.trim() : "";
          const rawIcon = typeof node.props?.icon === "string" ? node.props.icon.trim() : "";
          const gradPreset = rawCover.startsWith("gradient:")
            ? COVER_GRADIENTS.find((g) => g.id === rawCover) ?? null
            : null;
          return (
            <>
              {rawCover ? (
                <Pressable
                  style={[styles.coverBanner, { borderColor: theme.border }]}
                  onPress={() => setCoverSheetOpen(true)}
                >
                  {gradPreset ? (
                    <CoverGradientSvg preset={gradPreset} height={96} />
                  ) : (
                    <Image
                      source={{ uri: resolveBlobUrl(server, rawCover) }}
                      style={{ width: "100%", height: 96 }}
                      resizeMode="cover"
                    />
                  )}
                </Pressable>
              ) : null}

              <View style={styles.titleLineRow}>
                {rawIcon ? (
                  <Pressable
                    style={[
                      styles.pageIconBadge,
                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    ]}
                    onPress={() => setCoverSheetOpen(true)}
                  >
                    <Text style={[styles.pageIconTxt, { color: theme.text }]}>{rawIcon}</Text>
                  </Pressable>
                ) : null}
                <TextInput
                  style={[styles.inlineTitleInput, { flex: 1, color: theme.text }]}
                  value={titleDraft}
                  placeholder="Untitled"
                  placeholderTextColor={theme.textDim}
                  multiline
                  onChangeText={(t) => {
                    setTitleDraft(t);
                    scheduleAutosave(t, bodyDraft);
                  }}
                  onBlur={() => {
                    if (dirtyRef.current) {
                      void flushSave(titleDraft, bodyDraft);
                    }
                  }}
                />
              </View>
            </>
          );
        })()}

        {/* Inline Collapsible Properties Panel */}
        {renderInlineProperties()}

        {/* Daily Agenda Strip for YYYY-MM-DD Daily Notes */}
        {isDailyNote && dailyAgendaItems.length > 0 && (
          <View
            style={[
              styles.agendaBox,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
          >
            <View style={styles.sectionHeadRow}>
              <IconCalendar size={13} color={theme.accent} />
              <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>
                Scheduled for {node.title}
              </Text>
            </View>
            {dailyAgendaItems.map((item) => (
              <Pressable
                key={item.id}
                style={[styles.childRow, { borderTopColor: theme.rowSep }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectNode(item);
                }}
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

        {/* Main Content: Full-Page Collection OR Canvas OR Inline Markdown Editor OR Unified Desktop-Parity Flow */}
        {isFullCollection ? (
          <CollectionView
            block={primaryCollectionBlock}
            rows={primaryCollectionBlock ? rowsForBlock(primaryCollectionBlock) : childPages}
            allNodes={allNodes}
            allBlocks={blocks}
            availableModels={models}
            modelForm={
              primaryCollectionBlock ? resolveModelFormForBlock(primaryCollectionBlock) : null
            }
            server={server}
            currentUsername={server.username}
            runningAutomationKey={runningAutomationKey}
            onOpenRow={onSelectNode}
            onOpenRowNewTab={onOpenNodeNewTab}
            onUpdateRowProps={(row, patch) => void onSavePatch(row.id, { props: patch })}
            onRunRowAutomation={onRunRowAutomation}
            onRunBulkAutomation={onRunBulkAutomation}
            onUpdateBlock={onUpdateBlock}
            onEditBlock={primaryCollectionBlock ? (b) => setEditingBlock(b) : undefined}
            onTrashRow={onTrashNode}
            onAddItem={onAddCollectionItem}
          />
        ) : isCanvas ? (
          <CanvasEditor
            body={bodyDraft}
            allNodes={allNodes}
            server={server}
            onOpenNode={onSelectNode}
            onOpenWikilink={onOpenWikilink}
            onSaveBody={(nextBody) => {
              setBodyDraft(nextBody);
              scheduleAutosave(titleDraft, nextBody);
            }}
          />
        ) : editing ? (
          <TextInput
            ref={bodyInputRef}
            style={[styles.inlineBodyEditor, { color: theme.text }]}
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
            scrollEnabled={false}
          />
        ) : loadingBody ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color={theme.accent} />
            <Text style={[styles.loadingTxt, { color: theme.textMuted }]}>Loading page...</Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {pageFlow.segments.length > 0 ? (
              pageFlow.segments.map((seg, idx) => {
                if (seg.kind === "row") {
                  return renderBlockRow(seg.row, idx);
                }

                return (
                  <Pressable key={`prose-${idx}`} onPress={enterEditMode}>
                    <MarkdownView
                      text={seg.text}
                      server={server}
                      allNodes={allNodes}
                      onOpenNode={onSelectNode}
                      onOpenWikilink={onOpenWikilink}
                      onToggleTask={(relLine) => handleToggleTask(seg.startLine + relLine)}
                    />
                  </Pressable>
                );
              })
            ) : orphanChildPages.length === 0 ? (
              <Pressable style={styles.emptyTapArea} onPress={enterEditMode}>
                <Text style={[styles.emptyTapTxt, { color: theme.textMuted }]}>
                  Tap to start writing...
                </Text>
              </Pressable>
            ) : null}

            {/* Lightweight Notion-style inline page rows ONLY for unlinked orphan child pages */}
            {orphanChildPages.length > 0 && (
              <View style={styles.orphanLinksWrap}>
                {orphanChildPages.map((ch) => (
                  <Pressable
                    key={ch.id}
                    style={({ pressed }) => [
                      styles.orphanLinkRow,
                      { borderBottomColor: theme.rowSep },
                      pressed && { backgroundColor: theme.surfaceHover },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onSelectNode(ch);
                    }}
                  >
                    {isCollectionPage(ch) ? (
                      <IconDatabase size={15} color={theme.accent} />
                    ) : (
                      <IconFileText size={15} color={theme.textMuted} />
                    )}
                    <Text style={[styles.orphanLinkTitle, { color: theme.text }]} numberOfLines={1}>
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

      {/* Docked Formatting Toolbar above keyboard while editing */}
      {editing && (
        <View
          style={[
            styles.formatBar,
            { backgroundColor: theme.surface, borderTopColor: theme.borderStrong },
          ]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.formatBarInner}
            keyboardShouldPersistTaps="always"
          >
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => insertSnippet("## ")}
            >
              <IconHash size={14} color={theme.text} />
              <Text style={[styles.fmtTxt, { color: theme.text }]}>H</Text>
            </Pressable>
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => insertSnippet("**", "**")}
            >
              <Text style={[styles.fmtBold, { color: theme.text }]}>B</Text>
            </Pressable>
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => insertSnippet("*", "*")}
            >
              <Text style={[styles.fmtItalic, { color: theme.text }]}>I</Text>
            </Pressable>
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => insertSnippet("- [ ] ")}
            >
              <IconCheckSquare size={14} color={theme.text} />
              <Text style={[styles.fmtTxt, { color: theme.text }]}>Task</Text>
            </Pressable>
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => insertSnippet("- ")}
            >
              <IconList size={14} color={theme.text} />
              <Text style={[styles.fmtTxt, { color: theme.text }]}>Bullet</Text>
            </Pressable>
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => insertSnippet("[[", "]]")}
            >
              <Text style={[styles.fmtMono, { color: theme.text }]}>[[Link]]</Text>
            </Pressable>
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => insertSnippet("```\n", "\n```")}
            >
              <IconCode size={14} color={theme.text} />
            </Pressable>
            <Pressable
              style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => void handleAttachPhoto()}
              disabled={uploading}
            >
              <IconImage size={14} color={theme.text} />
              <Text style={[styles.fmtTxt, { color: theme.text }]}>Photo</Text>
            </Pressable>
          </ScrollView>

          <Pressable
            style={[styles.doneEditBtn, { backgroundColor: theme.accent }]}
            onPress={() => void exitEditMode()}
          >
            <Text style={[styles.doneEditTxt, { color: theme.accentText }]}>Done</Text>
          </Pressable>
        </View>
      )}

      {/* Property Option Picker Bottom Sheet */}
      <BottomSheet
        visible={pickerSpec !== null}
        onClose={() => setPickerSpec(null)}
        title={pickerSpec?.key ?? "Select"}
      >
        {pickerSpec && (
          <ScrollView
            contentContainerStyle={styles.sheetList}
            keyboardShouldPersistTaps="handled"
          >
            {(() => {
              const curRaw = String(node.props?.[pickerSpec.key] ?? "").trim();
              const isMulti = pickerSpec.widget === "multiselect";
              const curList = isMulti
                ? curRaw
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean)
                : curRaw
                  ? [curRaw]
                  : [];
              const allChoices = Array.from(new Set([...pickerSpec.choices, ...curList]));

              const toggleChoice = (opt: string) => {
                void Haptics.selectionAsync();
                if (isMulti) {
                  const next = curList.includes(opt)
                    ? curList.filter((x) => x !== opt)
                    : [...curList, opt];
                  handlePropUpdate(pickerSpec.key, next.length > 0 ? next.join(", ") : null);
                } else {
                  handlePropUpdate(pickerSpec.key, curRaw === opt ? null : opt);
                  setPickerSpec(null);
                }
              };

              return (
                <>
                  {allChoices.map((opt) => {
                    const active = curList.includes(opt);
                    const c = pillColorsForOption(opt, theme.mode, pickerSpec.choiceColors);
                    return (
                      <Pressable
                        key={opt}
                        style={[
                          styles.sheetRow,
                          active && { backgroundColor: theme.accentBg },
                        ]}
                        onPress={() => toggleChoice(opt)}
                      >
                        <View
                          style={[
                            styles.propPill,
                            { backgroundColor: c.bg, borderColor: c.border },
                          ]}
                        >
                          <Text style={[styles.propPillTxt, { color: c.fg }]}>{opt}</Text>
                        </View>
                        <View style={{ flex: 1 }} />
                        {active && <IconCheck size={15} color={theme.accent} />}
                      </Pressable>
                    );
                  })}

                  <View style={[styles.customChoiceRow, { borderTopColor: theme.border }]}>
                    <TextInput
                      style={[
                        styles.customChoiceInput,
                        {
                          backgroundColor: theme.bgInput,
                          borderColor: theme.border,
                          color: theme.text,
                        },
                      ]}
                      placeholder="Custom option..."
                      placeholderTextColor={theme.textMuted}
                      value={customChoiceDraft}
                      onChangeText={setCustomChoiceDraft}
                      returnKeyType="done"
                      onSubmitEditing={() => {
                        const v = customChoiceDraft.trim();
                        if (!v) return;
                        toggleChoice(v);
                        setCustomChoiceDraft("");
                      }}
                    />
                    <Pressable
                      style={[styles.smallBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                      onPress={() => {
                        const v = customChoiceDraft.trim();
                        if (!v) return;
                        toggleChoice(v);
                        setCustomChoiceDraft("");
                      }}
                    >
                      <Text style={{ color: theme.accentText, fontWeight: "600", fontSize: 12.5 }}>
                        Set
                      </Text>
                    </Pressable>
                  </View>

                  {curRaw ? (
                    <Pressable
                      style={styles.sheetRow}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        handlePropUpdate(pickerSpec.key, null);
                        setPickerSpec(null);
                      }}
                    >
                      <IconX size={15} color={theme.textMuted} />
                      <Text style={[styles.sheetRowTxt, { color: theme.textMuted }]}>Clear</Text>
                    </Pressable>
                  ) : null}
                </>
              );
            })()}
          </ScrollView>
        )}
      </BottomSheet>

      {/* Add Property Bottom Sheet (Collection Typed Property OR Page Custom Property) */}
      <BottomSheet
        visible={addingProp}
        onClose={() => setAddingProp(false)}
        title="Add Property"
        heightFraction={0.82}
      >
        <ScrollView
          contentContainerStyle={styles.propModalBody}
          keyboardShouldPersistTaps="handled"
        >
          {primaryParentCollectionBlock && (
            <View
              style={[
                styles.propModeSeg,
                { backgroundColor: theme.bgInput, borderColor: theme.border },
              ]}
            >
              {(
                [
                  { id: "collection", label: "Collection property" },
                  { id: "custom", label: "This page only" },
                ] as const
              ).map((opt) => {
                const active = addPropMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    style={[
                      styles.propModeSegBtn,
                      active && {
                        backgroundColor: theme.accentBg,
                        borderColor: theme.accentBorder,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setAddPropMode(opt.id);
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: active ? "600" : "500",
                        color: active ? theme.accent : theme.textSoft,
                      }}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {addPropMode === "collection" && primaryParentCollectionBlock ? (
            <CollectionPropertyEditorForm
              mode="create"
              availableModels={models}
              onSubmit={(spec) => {
                handleSaveParentCollectionField(primaryParentCollectionBlock, spec);
                setAddingProp(false);
              }}
              onCancel={() => setAddingProp(false)}
            />
          ) : (
            <View style={{ gap: 12 }}>
              <View style={{ gap: 6 }}>
                <Text style={[styles.propModalLabel, { color: theme.textMuted }]}>
                  PROPERTY NAME
                </Text>
                <TextInput
                  style={[
                    styles.addPropField,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.borderStrong,
                      color: theme.text,
                    },
                  ]}
                  placeholder="e.g. Era, Author, Year, Notes..."
                  placeholderTextColor={theme.textDim}
                  value={newPropKey}
                  onChangeText={setNewPropKey}
                  autoFocus
                />
              </View>

              <View style={{ gap: 6 }}>
                <Text style={[styles.propModalLabel, { color: theme.textMuted }]}>TYPE</Text>
                <View style={styles.customTypeRow}>
                  {(
                    [
                      { id: "text", label: "Text" },
                      { id: "number", label: "Number" },
                      { id: "date", label: "Date" },
                      { id: "checkbox", label: "Check" },
                      { id: "url", label: "URL" },
                    ] as const
                  ).map((t) => {
                    const active = newPropType === t.id;
                    return (
                      <Pressable
                        key={t.id}
                        style={[
                          styles.customTypeChip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgElevated,
                            borderColor: active ? theme.accent : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setNewPropType(t.id);
                          if (t.id === "date" && !newPropVal) setNewPropVal(todayIso());
                          if (t.id === "checkbox") setNewPropVal("true");
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: active ? "600" : "500",
                            color: active ? theme.accent : theme.textSoft,
                          }}
                        >
                          {t.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={{ gap: 6 }}>
                <Text style={[styles.propModalLabel, { color: theme.textMuted }]}>VALUE</Text>
                {newPropType === "checkbox" ? (
                  <Pressable
                    style={[
                      styles.addPropField,
                      {
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        backgroundColor: theme.bgInput,
                        borderColor: theme.borderStrong,
                      },
                    ]}
                    onPress={() =>
                      setNewPropVal((prev) => (prev === "true" ? "false" : "true"))
                    }
                  >
                    {newPropVal === "true" ? (
                      <IconCheckSquare size={16} color={theme.ok} />
                    ) : (
                      <IconSquare size={16} color={theme.textMuted} />
                    )}
                    <Text style={{ fontSize: 13.5, color: theme.text }}>
                      {newPropVal === "true" ? "Checked" : "Unchecked"}
                    </Text>
                  </Pressable>
                ) : (
                  <TextInput
                    style={[
                      styles.addPropField,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.borderStrong,
                        color: theme.text,
                      },
                    ]}
                    placeholder={
                      newPropType === "date"
                        ? "YYYY-MM-DD"
                        : newPropType === "url"
                          ? "https://..."
                          : "Value"
                    }
                    placeholderTextColor={theme.textDim}
                    keyboardType={newPropType === "number" ? "numeric" : "default"}
                    value={newPropVal}
                    onChangeText={setNewPropVal}
                    returnKeyType="done"
                  />
                )}
              </View>

              <View style={styles.addPropBtns}>
                <Pressable
                  style={[styles.smallBtn, { borderColor: theme.borderStrong }]}
                  onPress={() => setAddingProp(false)}
                >
                  <Text style={{ fontSize: 13, color: theme.textSoft, fontWeight: "600" }}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.smallBtn,
                    {
                      flex: 1,
                      alignItems: "center",
                      backgroundColor: newPropKey.trim() ? theme.accent : theme.bgElevated,
                      borderColor: newPropKey.trim() ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    const k = newPropKey.trim().replace(/,/g, "");
                    if (!k) return;
                    if (isInternalPropKey(k)) {
                      Alert.alert("Reserved name", `"${k}" is reserved.`);
                      return;
                    }
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    let finalVal: PropValue = newPropVal.trim();
                    if (newPropType === "checkbox") {
                      finalVal = newPropVal === "true";
                    } else if (
                      newPropType === "number" &&
                      newPropVal.trim() !== "" &&
                      !Number.isNaN(Number(newPropVal.trim()))
                    ) {
                      finalVal = Number(newPropVal.trim());
                    }
                    handlePropUpdate(k, finalVal);
                    setNewPropKey("");
                    setNewPropVal("");
                    setAddingProp(false);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: "600",
                      color: newPropKey.trim() ? theme.accentText : theme.textMuted,
                    }}
                  >
                    Add Property
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </ScrollView>
      </BottomSheet>

      {/* Edit / Manage Property Bottom Sheet (Collection Schema OR Custom Property Rename/Delete) */}
      <BottomSheet
        visible={editingPropSpec !== null}
        onClose={() => setEditingPropSpec(null)}
        title={editingPropSpec ? `Edit "${editingPropSpec.key}"` : "Edit Property"}
        heightFraction={editingPropSpec?.source === "collection" ? 0.85 : 0.48}
      >
        {editingPropSpec && (
          <ScrollView
            contentContainerStyle={styles.propModalBody}
            keyboardShouldPersistTaps="handled"
          >
            {editingPropSpec.source === "collection" && editingPropSpec.collectionBlock ? (
              <CollectionPropertyEditorForm
                mode="edit"
                initialSpec={
                  editingPropSpec.fieldSpec ?? {
                    name: editingPropSpec.key,
                    type: editingPropSpec.widget,
                    choices: editingPropSpec.choices,
                    choiceColors: editingPropSpec.choiceColors,
                    relationTarget: editingPropSpec.relationTarget,
                    currencySymbol: editingPropSpec.currencySymbol,
                  }
                }
                existingChoices={editingPropSpec.choices}
                availableModels={models}
                onSubmit={(spec, prevName, choiceRenames) => {
                  handleSaveParentCollectionField(
                    editingPropSpec.collectionBlock!,
                    spec,
                    prevName,
                    choiceRenames,
                  );
                  setEditingPropSpec(null);
                }}
                onCancel={() => setEditingPropSpec(null)}
                onDelete={() => {
                  const blk = editingPropSpec.collectionBlock!;
                  const targetKey = editingPropSpec.key;
                  Alert.alert(
                    `Delete "${targetKey}"?`,
                    "This removes the property from the parent collection and all of its items.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Delete",
                        style: "destructive",
                        onPress: () => {
                          handleDeleteParentCollectionField(blk, targetKey);
                          setEditingPropSpec(null);
                        },
                      },
                    ],
                  );
                }}
              />
            ) : editingPropSpec.source === "custom" ? (
              <View style={{ gap: 12 }}>
                <View style={{ gap: 6 }}>
                  <Text style={[styles.propModalLabel, { color: theme.textMuted }]}>
                    RENAME PROPERTY
                  </Text>
                  <TextInput
                    style={[
                      styles.addPropField,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.borderStrong,
                        color: theme.text,
                      },
                    ]}
                    value={renameCustomKeyDraft}
                    onChangeText={setRenameCustomKeyDraft}
                    placeholder="Property name"
                    placeholderTextColor={theme.textDim}
                    returnKeyType="done"
                  />
                </View>

                <View style={styles.addPropBtns}>
                  <Pressable
                    style={[
                      styles.smallBtn,
                      { borderColor: theme.err, backgroundColor: theme.errBg },
                    ]}
                    onPress={() => {
                      const targetKey = editingPropSpec.key;
                      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                      handlePropUpdate(targetKey, null);
                      setEditingPropSpec(null);
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: "600", color: theme.err }}>
                      Delete
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.smallBtn,
                      {
                        flex: 1,
                        alignItems: "center",
                        backgroundColor: theme.accent,
                        borderColor: theme.accent,
                      },
                    ]}
                    onPress={() => {
                      handleRenameCustomProp(editingPropSpec.key, renameCustomKeyDraft);
                      setEditingPropSpec(null);
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: "600", color: theme.accentText }}>
                      Save Name
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                <Text style={{ fontSize: 13, color: theme.textMuted }}>
                  This property is defined by a shared model. You can clear its value on this page.
                </Text>
                <Pressable
                  style={[
                    styles.smallBtn,
                    {
                      alignItems: "center",
                      borderColor: theme.borderStrong,
                      backgroundColor: theme.bgElevated,
                    },
                  ]}
                  onPress={() => {
                    handlePropUpdate(editingPropSpec.key, null);
                    setEditingPropSpec(null);
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "600", color: theme.text }}>
                    Clear value on this page
                  </Text>
                </Pressable>
              </View>
            )}
          </ScrollView>
        )}
      </BottomSheet>

      {/* Page Menu (⋯) Bottom Sheet — full desktop PageMenu parity */}
      <BottomSheet
        visible={actionsOpen}
        onClose={() => setActionsOpen(false)}
        title={node.title || "Untitled"}
        maxHeightFraction={0.85}
      >
        <ScrollView contentContainerStyle={styles.sheetList}>
          {!isTemplateNode(node) && (
            <>
              <Text style={[styles.menuSectionLabel, { color: theme.textMuted }]}>View</Text>
              {(
                [
                  { id: "text", label: "Text", Icon: IconFileText },
                  { id: "canvas", label: "Canvas", Icon: IconCanvas },
                  { id: "collection", label: "Collection", Icon: IconDatabase },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = currentView === id;
                const blocked = viewBlockedReason(id);
                return (
                  <Pressable
                    key={id}
                    disabled={blocked !== null}
                    style={[
                      styles.sheetRow,
                      active && { backgroundColor: theme.accentBg },
                      blocked !== null && { opacity: 0.45 },
                    ]}
                    onPress={() => {
                      if (active || blocked) return;
                      setActionsOpen(false);
                      void Haptics.selectionAsync();
                      void onChangePageView(node, id);
                    }}
                  >
                    <Icon size={16} color={active ? theme.accent : theme.textSoft} />
                    <Text
                      style={[
                        styles.sheetRowTxt,
                        { color: active ? theme.accent : theme.text },
                      ]}
                    >
                      {label}
                    </Text>
                    {active && <IconCheck size={15} color={theme.accent} />}
                  </Pressable>
                );
              })}
              <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />
            </>
          )}

          <Text style={[styles.menuSectionLabel, { color: theme.textMuted }]}>Page</Text>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              void Haptics.selectionAsync();
              onOpenPageSettings(node);
            }}
          >
            <IconSettings size={16} color={theme.accent} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Page settings</Text>
            {settingsCount > 0 && (
              <Text style={[styles.menuMetaTxt, { color: theme.textMuted }]}>{settingsCount}</Text>
            )}
          </Pressable>

          {!isFullCollection && !isCanvas && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setActionsOpen(false);
                if (editing) void exitEditMode();
                else enterEditMode();
              }}
            >
              {editing ? (
                <IconEye size={16} color={theme.textSoft} />
              ) : (
                <IconEdit size={16} color={theme.textSoft} />
              )}
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                {editing ? "Finish editing" : "Edit page"}
              </Text>
            </Pressable>
          )}

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              void Haptics.selectionAsync();
              onOpenNodeNewTab(node);
            }}
          >
            <IconExternalLink size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Open in new tab</Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              void Haptics.selectionAsync();
              onToggleFavorite(node.id);
            }}
          >
            <IconStar
              size={16}
              color={isFavorite ? theme.warn : theme.textSoft}
              filled={isFavorite}
            />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
              {isFavorite ? "Unpin from Favorites" : "Pin to Favorites"}
            </Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              onAddChildPage(node);
            }}
          >
            <IconFolderPlus size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>New subpage</Text>
          </Pressable>

          {!isFullCollection && !isCanvas && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setActionsOpen(false);
                setAddBlockOpen(true);
              }}
            >
              <IconPlus size={16} color={theme.accent} />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Add block…</Text>
            </Pressable>
          )}

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              setCoverSheetOpen(true);
            }}
          >
            <IconImage size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
              {node.props?.cover ? "Change cover & icon" : "Add cover & icon"}
            </Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              setOutlineOpen(true);
            }}
          >
            <IconList size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Page outline</Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              setBacklinksOpen(true);
            }}
          >
            <IconLink size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Backlinks</Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              setHistoryOpen(true);
            }}
          >
            <IconClock size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Page history</Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              onOpenGraph();
            }}
          >
            <IconGraph size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Knowledge graph</Text>
          </Pressable>

          <Pressable style={styles.sheetRow} onPress={() => void handleAttachPhoto()}>
            <IconImage size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Attach photo</Text>
          </Pressable>

          <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />

          <Pressable style={styles.sheetRow} onPress={() => void openShareSheet()}>
            <IconShare size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Share read-only link…</Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              setExportOpen(true);
            }}
          >
            <IconDownload size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Export (MD / JSON / CSV)…</Text>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              void Clipboard.setStringAsync(`# ${titleDraft}\n\n${bodyDraft}`);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              onNotify?.("Copied Markdown to clipboard");
            }}
          >
            <IconCopy size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Copy Markdown</Text>
          </Pressable>

          {!isTemplateNode(node) && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setActionsOpen(false);
                void onSaveAsTemplate(node);
              }}
            >
              <IconLayers size={16} color={theme.textSoft} />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Save as template</Text>
            </Pressable>
          )}

          <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />

          <Pressable
            style={styles.sheetRow}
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
            <IconTrash size={16} color={theme.err} />
            <Text style={[styles.sheetRowTxt, { color: theme.err }]}>Move to Trash</Text>
          </Pressable>
        </ScrollView>
      </BottomSheet>

      {/* Public Read-Only Share Sheet */}
      <BottomSheet
        visible={shareSheetOpen}
        onClose={() => setShareSheetOpen(false)}
        title="Share read-only link"
      >
        <View style={{ padding: 14, gap: 12 }}>
          {shareLoading ? (
            <ActivityIndicator size="small" color={theme.accent} />
          ) : shareUrl ? (
            <>
              <Text style={{ fontSize: 13, color: theme.textMuted }}>
                Anyone with this link can view a read-only copy of this page without signing in.
              </Text>
              <View
                style={[
                  styles.shareUrlBox,
                  { backgroundColor: theme.bgInput, borderColor: theme.border },
                ]}
              >
                <IconLink size={14} color={theme.textMuted} />
                <Text style={{ flex: 1, fontSize: 12.5, color: theme.text }} numberOfLines={2}>
                  {shareUrl}
                </Text>
              </View>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Pressable
                  style={[
                    styles.sharePrimaryBtn,
                    { flex: 1, backgroundColor: theme.accent },
                  ]}
                  onPress={() => {
                    void Clipboard.setStringAsync(shareUrl);
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    onNotify?.("Share link copied");
                  }}
                >
                  <IconCopy size={14} color={theme.accentText} />
                  <Text style={{ color: theme.accentText, fontWeight: "600", fontSize: 13.5 }}>
                    Copy link
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.shareDangerBtn, { borderColor: theme.err }]}
                  onPress={() => void handleRevokeShare()}
                >
                  <Text style={{ color: theme.err, fontWeight: "600", fontSize: 13.5 }}>Revoke</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <Text style={{ fontSize: 13, color: theme.textMuted }}>
                Create a public read-only link for "{node.title || "Untitled"}".
              </Text>
              <Pressable
                style={[styles.sharePrimaryBtn, { backgroundColor: theme.accent }]}
                onPress={() => void handleCreateShare()}
              >
                <IconShare size={14} color={theme.accentText} />
                <Text style={{ color: theme.accentText, fontWeight: "600", fontSize: 13.5 }}>
                  Create & copy link
                </Text>
              </Pressable>
            </>
          )}
        </View>
      </BottomSheet>
      {/* Add Block & Block Settings Modals */}
      <AddBlockSheet
        visible={addBlockOpen}
        allNodes={allNodes}
        allBlocks={blocks}
        models={models}
        automations={blocks
          .filter((b) => b.kind === "automation")
          .map(parseAutomationBlock)
          .filter((a): a is NonNullable<typeof a> => a !== null)}
        reports={blocks
          .filter((b) => b.kind === "report")
          .map(parseReportBlock)
          .filter((r): r is NonNullable<typeof r> => r !== null)}
        currentPageId={node.id}
        onClose={() => setAddBlockOpen(false)}
        onCreateBlock={async (kind, configDcf) => {
          await onCreateBlock(node.id, kind, configDcf, true);
          setAddBlockOpen(false);
        }}
      />

      <BlockSettingsModal
        visible={editingBlock !== null}
        block={editingBlock}
        allNodes={allNodes}
        allBlocks={blocks}
        models={models}
        automations={blocks
          .filter((b) => b.kind === "automation")
          .map(parseAutomationBlock)
          .filter((a): a is NonNullable<typeof a> => a !== null)}
        reports={blocks
          .filter((b) => b.kind === "report")
          .map(parseReportBlock)
          .filter((r): r is NonNullable<typeof r> => r !== null)}
        onClose={() => setEditingBlock(null)}
        onSaveBlock={async (updated) => {
          await onUpdateBlock(updated);
          setEditingBlock(null);
          onNotify?.("Saved block settings");
        }}
        onDeleteBlock={(blk) => {
          setEditingBlock(null);
          onTrashBlock(blk);
        }}
      />

      {/* Page Extras Modals: Cover/Icon, History, Outline, Backlinks, Export */}
      <PageCoverIconSheet
        visible={coverSheetOpen}
        onClose={() => setCoverSheetOpen(false)}
        node={node}
        server={server}
        wsId={workspaceId}
        onSave={async (patch) => {
          await onSavePatch(node.id, { props: patch });
          onNotify?.("Updated cover & icon");
        }}
      />

      <PageHistoryModal
        visible={historyOpen}
        onClose={() => setHistoryOpen(false)}
        serverId={server.id}
        vault={server.activeVault}
        nodeId={node.id}
        currentTitle={titleDraft}
        currentBody={bodyDraft}
        onRestore={(restoredTitle, restoredBody) => {
          setTitleDraft(restoredTitle);
          setBodyDraft(restoredBody);
          void flushSave(restoredTitle, restoredBody);
          onNotify?.("Restored page snapshot");
        }}
      />

      <PageOutlineSheet
        visible={outlineOpen}
        onClose={() => setOutlineOpen(false)}
        title={titleDraft || "Untitled"}
        bodyMd={bodyDraft}
      />

      <PageBacklinksSheet
        visible={backlinksOpen}
        onClose={() => setBacklinksOpen(false)}
        node={node}
        allNodes={allNodes}
        onOpenNode={onSelectNode}
      />

      <PageExportSheet
        visible={exportOpen}
        onClose={() => setExportOpen(false)}
        node={node}
        allNodes={allNodes}
        collectionRows={
          isFullCollection && primaryCollectionBlock ? rowsForBlock(primaryCollectionBlock) : undefined
        }
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  pageScroll: {
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 90,
    gap: 8,
  },
  pageActionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 34,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  pageActionLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  pageActionRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  parentCrumb: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    maxWidth: "100%",
  },
  parentCrumbTxt: {
    fontSize: 12.5,
    fontWeight: "500",
    flexShrink: 1,
  },
  updatedHint: {
    fontSize: 11.5,
  },
  ghostTool: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  ghostToolTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  ghostIcon: {
    width: 30,
    height: 30,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineTitleInput: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.4,
    lineHeight: 32,
    paddingVertical: 2,
    paddingHorizontal: 0,
  },
  coverBanner: {
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 4,
  },
  titleLineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  pageIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pageIconTxt: {
    fontSize: 18,
    fontWeight: "700",
  },
  propsPanel: {
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  propsHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  propsHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 4,
  },
  propsHeaderTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  propsHeaderAddBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  propsHeaderAddTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  propsBody: {
    gap: 2,
  },
  propRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 36,
    gap: 8,
    paddingVertical: 2,
  },
  propKeyCol: {
    width: 118,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingRight: 4,
  },
  propTypeTag: {
    width: 22,
    height: 20,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  propTypeTagTxt: {
    fontSize: 9.5,
    fontWeight: "700",
  },
  propKeyTxt: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
  },
  propValCol: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  propCheckTap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingVertical: 4,
  },
  propValTxt: {
    fontSize: 13.5,
  },
  propSelectTap: {
    minHeight: 32,
    justifyContent: "center",
  },
  propPillsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  propPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 5,
    borderWidth: 1,
  },
  propPillTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  propPlaceholder: {
    fontSize: 13.5,
  },
  propInlineInput: {
    fontSize: 14,
    paddingVertical: 4,
    paddingHorizontal: 0,
  },
  addPropTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    marginTop: 2,
  },
  addPropTriggerTxt: {
    fontSize: 13,
    fontWeight: "500",
  },
  propModalBody: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 32,
    gap: 14,
  },
  propModeSeg: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 9,
    padding: 3,
    gap: 4,
  },
  propModeSegBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
  },
  propModalLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  customTypeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  customTypeChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  addPropForm: {
    borderRadius: 9,
    borderWidth: 1,
    padding: 10,
    gap: 8,
    marginTop: 4,
  },
  addPropInputs: {
    flexDirection: "row",
    gap: 8,
  },
  addPropField: {
    height: 40,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  addPropBtns: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 4,
  },
  smallBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 7,
    borderWidth: 1,
  },
  agendaBox: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  compactRowGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  compactRowCol: {
    flexBasis: "47%",
    flexGrow: 1,
    minWidth: 132,
    gap: 8,
  },
  rowStack: {
    gap: 10,
  },
  rowStackCol: {
    gap: 10,
  },
  orphanLinksWrap: {
    marginTop: 2,
  },
  orphanLinkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  orphanLinkTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "500",
    textDecorationLine: "underline",
    textDecorationColor: "rgba(148, 163, 184, 0.35)",
  },
  sectionHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  sectionHeadTxt: {
    fontSize: 12,
    fontWeight: "600",
    flex: 1,
  },
  childRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  childTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
  },
  loadingWrap: {
    paddingVertical: 36,
    alignItems: "center",
    gap: 8,
  },
  loadingTxt: { fontSize: 13 },
  emptyTapArea: {
    paddingVertical: 20,
    paddingHorizontal: 2,
  },
  emptyTapTxt: {
    fontSize: 15,
  },
  inlineBodyEditor: {
    fontSize: 15.5,
    lineHeight: 24,
    minHeight: 320,
    paddingVertical: 6,
    paddingHorizontal: 0,
  },
  formatBar: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 6,
  },
  formatBarInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  fmtBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minWidth: 36,
    height: 34,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 1,
  },
  fmtTxt: { fontSize: 12.5, fontWeight: "600" },
  fmtMono: { fontSize: 12.5, fontFamily: "monospace", fontWeight: "700" },
  fmtBold: { fontSize: 14, fontWeight: "800" },
  fmtItalic: { fontSize: 14, fontStyle: "italic", fontWeight: "700" },
  doneEditBtn: {
    height: 34,
    paddingHorizontal: 13,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  doneEditTxt: { fontSize: 13, fontWeight: "600" },
  sheetList: {
    padding: 10,
    gap: 2,
  },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 9,
  },
  sheetRowTxt: {
    flex: 1,
    fontSize: 15,
    fontWeight: "500",
  },
  menuSectionLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 2,
  },
  menuMetaTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  shareUrlBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  sharePrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 9,
  },
  shareDangerBtn: {
    alignItems: "center",
    justifyContent: "center",
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
  },
  sheetSep: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
    marginHorizontal: 10,
  },
  customChoiceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 10,
    marginTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
  },
  customChoiceInput: {
    flex: 1,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 14,
  },
});
