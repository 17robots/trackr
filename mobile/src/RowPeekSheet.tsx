import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { openSafeExternalUrl } from "./api";
import { BottomSheet } from "./BottomSheet";
import { resolveNodeBodyState, useNodeBody } from "./nodeBodyStore";
import {
  pillColorsForOption,
  stripWikilinkBrackets,
} from "./CollectionPropertiesSheet";
import { RichPropertyWidget } from "./CollectionViewConfigSheet";
import {
  buildPageRenderFlow,
  collectPeekCollectionBlockIds,
  findPeekBacklinks,
  formatPeekDateDisplay,
  isTextItem,
  mergeBodyPreservingEmbedMarkers,
  partitionPeekFields,
  resolvePeekBreadcrumb,
  resolvePeekLiveCollectionBlock,
  stripAllEmbedMarkers,
  type PeekLiveCollection,
} from "./docBlocks";
import { PAGE_VIEW_LABELS } from "./filterEval";
import type { ComputedResult } from "./formulas";
import {
  IconCalendar,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconDatabase,
  IconEdit,
  IconExternalLink,
  IconEye,
  IconFileText,
  IconHash,
  IconLink,
  IconList,
  IconMaximize,
  IconPlus,
  IconSquare,
  IconStar,
  IconTag,
  IconX,
  IconZap,
} from "./Icons";
import { MarkdownView, toggleTaskCheckboxInMarkdown } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  isPageTile,
  pageTileTargetId,
  pageViewOf,
  parseCheckboxValue,
  parseFlatDcf,
  parseRelationIds,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type TagColor,
  type PageBlock,
  type PropValue,
  type SavedServer,
  type TrackrNode,
} from "./types";

export interface PeekFieldSpec {
  name: string;
  kind: "select" | "checkbox" | "date" | "number" | "text";
  fieldType: CollectionFieldType;
  choices: string[];
  choiceColors?: Record<string, TagColor>;
  currencySymbol?: string;
  relationTarget?: string;
  computed?: boolean;
  localComputedSpec?: CollectionFieldSpec;
}

export interface RowPeekSheetProps {
  visible: boolean;
  row: TrackrNode | null;
  siblingRows?: TrackrNode[];
  onSelectSibling?: (next: TrackrNode) => void;
  fields: PeekFieldSpec[];
  rows: TrackrNode[];
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  nodesById: ReadonlyMap<number, TrackrNode>;
  hostBlockId?: number | null;
  server?: SavedServer | null;
  canEdit: boolean;
  getComputedResult: (row: TrackrNode, field: PeekFieldSpec) => ComputedResult | null;
  onUpdateRowProps: (row: TrackrNode, patch: Record<string, PropValue | null>) => void;
  onUpdateRow?: (
    row: TrackrNode,
    patch: { title?: string; body_md?: string; props?: Record<string, PropValue | null> },
  ) => Promise<void> | void;
  onOpenFull: (row: TrackrNode) => void;
  onOpenNewTab?: (row: TrackrNode) => void;
  onOpenNode: (node: TrackrNode) => void;
  onHydrateNode?: (nodeId: number) => Promise<TrackrNode | null>;
  hasLoadedCollectionRows?: (blockId: number) => boolean;
  onLoadCollectionRows?: (blockId: number) => void;
  onClose: () => void;
  renderInlineCollection: (args: {
    live: PeekLiveCollection;
    peekRow: TrackrNode;
    key: string;
    closePeek: () => void;
    closePeekAndRun: (fn: () => void) => void;
  }) => React.ReactNode;
}

function isTagFieldName(name: string): boolean {
  const low = name.trim().toLowerCase();
  return low === "tags" || low === "tag";
}

function formatCurrencyInline(raw: PropValue | undefined, symbol = "$"): string {
  if (raw === undefined || raw === null) return "";
  const cleaned = String(raw).replace(/^[^\d.-]+/, "").replace(/,/g, "").trim();
  if (!cleaned) return "";
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return String(raw);
  return `${num < 0 ? "-" : ""}${symbol}${Math.abs(num).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function renderPropertyIcon(f: PeekFieldSpec, color: string) {
  const size = 13;
  if (f.computed || f.fieldType === "formula" || f.fieldType === "rollup") {
    return <IconZap size={size} color={color} strokeWidth={1.7} />;
  }
  switch (f.fieldType) {
    case "date":
      return <IconCalendar size={size} color={color} strokeWidth={1.7} />;
    case "select":
      return <IconTag size={size} color={color} strokeWidth={1.7} />;
    case "multiselect":
      return isTagFieldName(f.name) ? (
        <IconTag size={size} color={color} strokeWidth={1.7} />
      ) : (
        <IconList size={size} color={color} strokeWidth={1.7} />
      );
    case "number":
    case "currency":
    case "progress":
      return <IconHash size={size} color={color} strokeWidth={1.7} />;
    case "rating":
      return <IconStar size={size} color={color} strokeWidth={1.7} />;
    case "checkbox":
      return <IconCheckSquare size={size} color={color} strokeWidth={1.7} />;
    case "relation":
    case "url":
    case "email":
    case "phone":
      return <IconLink size={size} color={color} strokeWidth={1.7} />;
    default:
      return <IconFileText size={size} color={color} strokeWidth={1.7} />;
  }
}

export function RowPeekSheet({
  visible,
  row: rawRow,
  siblingRows,
  onSelectSibling,
  fields,
  rows,
  allNodes,
  allBlocks,
  nodesById,
  hostBlockId = null,
  server,
  canEdit,
  getComputedResult,
  onUpdateRowProps,
  onUpdateRow,
  onOpenFull,
  onOpenNewTab,
  onOpenNode,
  onHydrateNode,
  hasLoadedCollectionRows,
  onLoadCollectionRows,
  onClose,
  renderInlineCollection,
}: RowPeekSheetProps) {
  const { theme, editorFont, lineHeightMult, scaleFactor } = useTheme();
  const bodyStoreEntry = useNodeBody(rawRow?.id);
  const row = useMemo(() => {
    if (!rawRow) return null;
    const { body, bodyOmitted } = resolveNodeBodyState(rawRow, bodyStoreEntry);
    if (body === rawRow.body_md && bodyOmitted === Boolean(rawRow.body_omitted)) {
      return rawRow;
    }
    return { ...rawRow, body_md: body, body_omitted: bodyOmitted };
  }, [rawRow, bodyStoreEntry]);
  const [titleDraft, setTitleDraft] = useState("");
  const [bodyDraft, setBodyDraft] = useState("");
  const [initialBodyDraft, setInitialBodyDraft] = useState("");
  const [editingBody, setEditingBody] = useState(false);
  const [propDrafts, setPropDrafts] = useState<Record<string, string>>({});
  const propDraftsRef = useRef<Record<string, string>>({});
  propDraftsRef.current = propDrafts;
  const bodySelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const [programmaticBodySel, setProgrammaticBodySel] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  const [propsExpandedOverride, setPropsExpandedOverride] = useState<boolean | null>(null);
  const [showEmptyProps, setShowEmptyProps] = useState(false);
  const [backlinksExpanded, setBacklinksExpanded] = useState(false);
  const [selectPickerField, setSelectPickerField] = useState<PeekFieldSpec | null>(null);
  const [selectQuery, setSelectQuery] = useState("");
  const [richEditorField, setRichEditorField] = useState<PeekFieldSpec | null>(null);

  const editorFontFamily = useMemo(() => {
    if (editorFont === "serif") return Platform.OS === "ios" ? "Georgia" : "serif";
    if (editorFont === "mono") return Platform.OS === "ios" ? "Menlo" : "monospace";
    return undefined;
  }, [editorFont]);

  useEffect(() => {
    if (!row) return;
    setTitleDraft(row.title || "");
    setBodyDraft("");
    setInitialBodyDraft("");
    setEditingBody(false);
    propDraftsRef.current = {};
    setPropDrafts({});
    bodySelectionRef.current = { start: 0, end: 0 };
    setProgrammaticBodySel(undefined);
    setPropsExpandedOverride(null);
    setShowEmptyProps(false);
    setBacklinksExpanded(false);
    setSelectPickerField(null);
    setSelectQuery("");
    setRichEditorField(null);
  }, [row?.id]);

  const peekBodyFlow = useMemo(() => {
    if (!row) return null;
    return buildPageRenderFlow(row.body_md || "", allBlocks ?? [], row.id);
  }, [row, allBlocks]);

  const peekLiveCollectionIds = useMemo(() => {
    if (!row) return [];
    return collectPeekCollectionBlockIds(
      row.body_md || "",
      row.id,
      allBlocks ?? [],
      nodesById,
      hostBlockId,
    );
  }, [row, allBlocks, nodesById, hostBlockId]);

  useEffect(() => {
    if (!visible || !onLoadCollectionRows || peekLiveCollectionIds.length === 0) return;
    for (const colId of peekLiveCollectionIds) {
      if (!hasLoadedCollectionRows?.(colId)) {
        onLoadCollectionRows(colId);
      }
    }
  }, [visible, peekLiveCollectionIds, hasLoadedCollectionRows, onLoadCollectionRows]);

  const siblingIdx = useMemo(() => {
    if (!row || !siblingRows || siblingRows.length <= 1) return -1;
    return siblingRows.findIndex((n) => n.id === row.id);
  }, [row, siblingRows]);

  const breadcrumbs = useMemo(() => {
    if (!row) return [];
    return resolvePeekBreadcrumb(row, nodesById, 2);
  }, [row, nodesById]);

  const backlinks = useMemo(() => {
    if (!visible || !row) return [];
    return findPeekBacklinks(row, allNodes, 12);
  }, [visible, row, allNodes]);

  const { primary: primaryFields, hiddenEmpty: hiddenEmptyFields, hasAnyPopulated } = useMemo(() => {
    if (!row) {
      return {
        primary: [] as PeekFieldSpec[],
        hiddenEmpty: [] as PeekFieldSpec[],
        hasAnyPopulated: false,
      };
    }
    const part = partitionPeekFields(fields, row, (f) => {
      const comp = getComputedResult(row, f);
      return Boolean(comp && (comp.error || (comp.display && comp.display !== "—")));
    });
    const populatedExists = fields.some((f) => {
      if (f.computed) {
        const comp = getComputedResult(row, f);
        return Boolean(comp && (comp.error || (comp.display && comp.display !== "—")));
      }
      const v = row.props?.[f.name];
      if (f.kind === "checkbox") return parseCheckboxValue(v);
      if (v === undefined || v === null) return false;
      if (typeof v === "string") return v.trim().length > 0;
      if (Array.isArray(v)) return v.length > 0;
      return true;
    });
    return { ...part, hasAnyPopulated: populatedExists };
  }, [fields, row, getComputedResult]);

  const propsExpanded = propsExpandedOverride ?? hasAnyPopulated;
  const visibleFields = showEmptyProps
    ? [...primaryFields, ...hiddenEmptyFields]
    : primaryFields;

  const commitPropField = (field: PeekFieldSpec, explicitText?: string) => {
    if (!row || !canEdit) return;
    const hasDraft =
      explicitText !== undefined ||
      Object.prototype.hasOwnProperty.call(propDraftsRef.current, field.name);
    if (!hasDraft) return;
    const nextRaw = explicitText !== undefined ? explicitText : propDraftsRef.current[field.name];
    const trimmed = nextRaw.trim();
    const rawVal = row.props?.[field.name];
    const cur = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : "";
    if (Object.prototype.hasOwnProperty.call(propDraftsRef.current, field.name)) {
      const nextMap = { ...propDraftsRef.current };
      delete nextMap[field.name];
      propDraftsRef.current = nextMap;
      setPropDrafts(nextMap);
    }
    if (trimmed === cur) return;
    const typed: PropValue | null = !trimmed
      ? null
      : field.kind === "number" && !Number.isNaN(Number(trimmed))
        ? Number(trimmed)
        : trimmed;
    onUpdateRowProps(row, { [field.name]: typed });
  };

  const commitDirtyProps = () => {
    if (!row || !canEdit) return;
    const drafts = propDraftsRef.current;
    const keys = Object.keys(drafts);
    if (keys.length === 0) return;
    const patch: Record<string, PropValue | null> = {};
    let hasChanges = false;
    for (const name of keys) {
      const field = fields.find((f) => f.name === name);
      const trimmed = drafts[name].trim();
      const rawVal = row.props?.[name];
      const cur = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : "";
      if (trimmed === cur) continue;
      patch[name] = !trimmed
        ? null
        : field?.kind === "number" && !Number.isNaN(Number(trimmed))
          ? Number(trimmed)
          : trimmed;
      hasChanges = true;
    }
    propDraftsRef.current = {};
    setPropDrafts({});
    if (hasChanges) {
      onUpdateRowProps(row, patch);
    }
  };

  const commitTitleIfDirty = () => {
    if (!row || !canEdit || !onUpdateRow) return;
    const next = titleDraft.trim();
    if (next && next !== (row.title || "").trim()) {
      void onUpdateRow(row, { title: next });
    }
  };

  const commitBodyIfEditing = () => {
    if (!row || !editingBody || !onUpdateRow) return;
    const nextBody = mergeBodyPreservingEmbedMarkers(row.body_md || "", bodyDraft);
    if (nextBody !== (row.body_md || "")) {
      void onUpdateRow(row, { body_md: nextBody });
    }
    setEditingBody(false);
  };

  const handleClose = () => {
    commitDirtyProps();
    commitTitleIfDirty();
    commitBodyIfEditing();
    setSelectPickerField(null);
    setRichEditorField(null);
    onClose();
  };

  const closePeekAndRun = (fn: () => void) => {
    commitDirtyProps();
    commitTitleIfDirty();
    commitBodyIfEditing();
    setSelectPickerField(null);
    setRichEditorField(null);
    onClose();
    if (Platform.OS === "ios") {
      setTimeout(fn, 180);
    } else {
      fn();
    }
  };

  const stepSibling = (delta: -1 | 1) => {
    if (siblingIdx < 0 || !siblingRows || !onSelectSibling) return;
    commitDirtyProps();
    commitTitleIfDirty();
    commitBodyIfEditing();
    const next = siblingRows[(siblingIdx + delta + siblingRows.length) % siblingRows.length];
    if (next && row && next.id !== row.id) {
      void Haptics.selectionAsync();
      onSelectSibling(next);
    }
  };

  const startBodyEdit = () => {
    if (!row || !canEdit || !onUpdateRow || row.body_omitted) return;
    void Haptics.selectionAsync();
    const rawBody = row.body_md || "";
    const hasEmbeds = (peekBodyFlow?.ownedBlocks.length ?? 0) > 0;
    const initial = hasEmbeds ? stripAllEmbedMarkers(rawBody) : rawBody;
    setBodyDraft(initial);
    setInitialBodyDraft(initial);
    bodySelectionRef.current = { start: initial.length, end: initial.length };
    setProgrammaticBodySel(undefined);
    setEditingBody(true);
  };

  const handleCancelBodyEdit = () => {
    void Haptics.selectionAsync();
    if (bodyDraft !== initialBodyDraft) {
      Alert.alert(
        "Discard changes?",
        "You have unsaved edits to this note's body.",
        [
          { text: "Keep Editing", style: "cancel" },
          {
            text: "Discard",
            style: "destructive",
            onPress: () => {
              setBodyDraft(initialBodyDraft);
              setEditingBody(false);
            },
          },
        ],
      );
      return;
    }
    setEditingBody(false);
  };

  const handleToggleTask = (realLine: number) => {
    if (!row || !canEdit || !onUpdateRow || row.body_omitted) return;
    const next = toggleTaskCheckboxInMarkdown(row.body_md || "", realLine);
    if (next !== (row.body_md || "")) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      void onUpdateRow(row, { body_md: next });
    }
  };

  const insertMarkdownAtCursor = (before: string, after = "") => {
    void Haptics.selectionAsync();
    setBodyDraft((prev) => {
      const len = prev.length;
      const rawStart = bodySelectionRef.current.start;
      const rawEnd = bodySelectionRef.current.end;
      const start = Math.max(0, Math.min(len, Math.min(rawStart, rawEnd)));
      const end = Math.max(start, Math.min(len, Math.max(rawStart, rawEnd)));
      const selected = prev.slice(start, end);
      const isLinePrefix = after === "" && (before === "- [ ] " || before === "## ");
      const needsLeadingNewline = isLinePrefix && start > 0 && prev[start - 1] !== "\n";
      const prefix = needsLeadingNewline ? `\n${before}` : before;
      const next = `${prev.slice(0, start)}${prefix}${selected}${after}${prev.slice(end)}`;
      const nextCursor = start + prefix.length + selected.length;
      const nextSel = { start: nextCursor, end: nextCursor };
      bodySelectionRef.current = nextSel;
      setProgrammaticBodySel(nextSel);
      return next;
    });
  };

  const allOptionsForField = (f: PeekFieldSpec, curTokens: string[]): string[] =>
    Array.from(
      new Set([
        ...f.choices,
        ...curTokens,
        ...rows.flatMap((x) => {
          const v = String(x.props?.[f.name] ?? "").trim();
          if (!v) return [];
          return f.fieldType === "multiselect"
            ? v.split(",").map((s) => s.trim()).filter(Boolean)
            : [v];
        }),
      ]),
    );

  // Minimal top bar: quiet breadcrumb + sibling stepper on left, ghost icons on right
  const headerLeft = row ? (
    <View style={styles.topLeftGroup}>
      {siblingIdx >= 0 && siblingRows && onSelectSibling && (
        <View style={[styles.siblingNav, { backgroundColor: theme.surfaceHover }]}>
          <Pressable
            accessibilityLabel="Previous item"
            hitSlop={6}
            style={styles.siblingArrowBtn}
            onPress={() => stepSibling(-1)}
          >
            <IconChevronLeft size={14} color={theme.textMuted} />
          </Pressable>
          <Text style={[styles.siblingCountTxt, { color: theme.textMuted }]}>
            {siblingIdx + 1}/{siblingRows.length}
          </Text>
          <Pressable
            accessibilityLabel="Next item"
            hitSlop={6}
            style={styles.siblingArrowBtn}
            onPress={() => stepSibling(1)}
          >
            <IconChevronRight size={14} color={theme.textMuted} />
          </Pressable>
        </View>
      )}
      {breadcrumbs.length > 0 && (
        <View style={styles.breadcrumbRow}>
          {breadcrumbs.map((anc, i) => (
            <React.Fragment key={anc.id}>
              {i > 0 && (
                <Text style={[styles.breadcrumbSep, { color: theme.textDim }]}>/</Text>
              )}
              <Pressable
                hitSlop={4}
                style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1, flexShrink: 1 })}
                onPress={() => {
                  handleClose();
                  onOpenNode(anc);
                }}
              >
                <Text
                  style={[styles.breadcrumbTxt, { color: theme.textMuted }]}
                  numberOfLines={1}
                >
                  {anc.title || "Untitled"}
                </Text>
              </Pressable>
            </React.Fragment>
          ))}
        </View>
      )}
    </View>
  ) : undefined;

  const headerRight = row ? (
    <View style={styles.topActionGroup}>
      {canEdit && onUpdateRow && !row.body_omitted && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={editingBody ? "Switch to reading view" : "Edit note"}
          hitSlop={6}
          style={({ pressed }) => [
            styles.topIconBtn,
            {
              backgroundColor: editingBody
                ? theme.accentBg
                : pressed
                  ? theme.surfaceHover
                  : "transparent",
            },
          ]}
          onPress={() => {
            if (editingBody) {
              void Haptics.selectionAsync();
              commitBodyIfEditing();
            } else {
              startBodyEdit();
            }
          }}
        >
          {editingBody ? (
            <IconEye size={15} color={theme.accent} />
          ) : (
            <IconEdit size={15} color={theme.textMuted} />
          )}
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open full note"
        hitSlop={6}
        style={({ pressed }) => [
          styles.topIconBtn,
          { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
        ]}
        onPress={() => {
          const target = row;
          handleClose();
          onOpenFull(target);
        }}
      >
        <IconMaximize size={15} color={theme.textMuted} />
      </Pressable>
      {onOpenNewTab && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open in new tab"
          hitSlop={6}
          style={({ pressed }) => [
            styles.topIconBtn,
            { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
          ]}
          onPress={() => {
            const target = row;
            handleClose();
            onOpenNewTab(target);
          }}
        >
          <IconExternalLink size={15} color={theme.textMuted} />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close peek"
        hitSlop={6}
        style={({ pressed }) => [
          styles.topIconBtn,
          { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
        ]}
        onPress={handleClose}
      >
        <IconX size={16} color={theme.textMuted} />
      </Pressable>
    </View>
  ) : undefined;

  const rawIcon = typeof row?.props?._icon === "string" ? row.props._icon.trim() : "";

  const renderPeekBlock = (blk: PageBlock, key: string) => {
    if (!row) return null;
    const liveCol = resolvePeekLiveCollectionBlock(
      blk,
      allBlocks ?? [],
      nodesById,
      hostBlockId,
    );
    if (liveCol) {
      return renderInlineCollection({
        live: liveCol,
        peekRow: row,
        key,
        closePeek: handleClose,
        closePeekAndRun,
      });
    }

    const blkCfg = parseFlatDcf(blk.config_dcf);
    if (isPageTile(blk)) {
      const targetId = pageTileTargetId(blkCfg);
      const targetNode = targetId > 0 ? nodesById.get(targetId) ?? null : null;
      const tileTitle = targetNode?.title || blkCfg.title || "Note";
      const tileMeta = targetNode
        ? PAGE_VIEW_LABELS[pageViewOf(targetNode)] ?? "Note"
        : "Note";
      return (
        <Pressable
          key={key}
          disabled={!targetNode}
          style={({ pressed }) => [
            styles.blockChip,
            {
              backgroundColor: pressed ? theme.surfaceHover : "transparent",
              borderColor: theme.border,
            },
          ]}
          onPress={() => {
            if (!targetNode) return;
            handleClose();
            onOpenNode(targetNode);
          }}
        >
          <IconFileText size={13} color={theme.accent} />
          <Text style={[styles.blockChipTitle, { color: theme.accent }]} numberOfLines={1}>
            {tileTitle}
          </Text>
          <Text style={[styles.blockChipMeta, { color: theme.textDim }]}>{tileMeta}</Text>
        </Pressable>
      );
    }

    const chipTitle = blkCfg.title || blkCfg.label || blk.kind || "Block";
    const chipMeta = blk.kind ? blk.kind[0].toUpperCase() + blk.kind.slice(1) : "Block";
    return (
      <View
        key={key}
        style={[
          styles.blockChip,
          { backgroundColor: "transparent", borderColor: theme.border },
        ]}
      >
        <IconDatabase size={13} color={theme.textMuted} />
        <Text style={[styles.blockChipTitle, { color: theme.textSoft }]} numberOfLines={1}>
          {chipTitle}
        </Text>
        <Text style={[styles.blockChipMeta, { color: theme.textDim }]}>{chipMeta}</Text>
      </View>
    );
  };

  const renderProseSegment = (mdText: string, key: string, sourceLines?: number[]) => {
    if (!row) return null;
    return (
      <Pressable
        key={key}
        disabled={!canEdit || !onUpdateRow}
        onPress={startBodyEdit}
        style={styles.proseBlock}
      >
        <MarkdownView
          text={mdText}
          server={server}
          allNodes={allNodes}
          currentNode={row}
          sourceLines={sourceLines}
          onToggleTask={
            canEdit && onUpdateRow && !row.body_omitted ? handleToggleTask : undefined
          }
          onHydrateNode={onHydrateNode}
          onOpenNode={(n) => {
            handleClose();
            onOpenNode(n);
          }}
        />
      </Pressable>
    );
  };

  const renderCompactPropertyValue = (f: PeekFieldSpec) => {
    if (!row) return null;
    const rawVal = row.props?.[f.name];
    const strVal = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : "";

    if (f.computed) {
      const comp = getComputedResult(row, f);
      const isRollup = comp?.kind === "rollup" || f.localComputedSpec?.type === "rollup";
      return (
        <Text
          style={{
            fontSize: 13,
            fontWeight: "500",
            color: comp?.error ? theme.err : theme.accent,
          }}
          numberOfLines={1}
        >
          {isRollup ? "Σ " : "ƒ "}
          {comp?.error ? `! ${comp.error}` : comp?.display || "—"}
        </Text>
      );
    }

    if (f.kind === "checkbox") {
      const checked = parseCheckboxValue(rawVal);
      return (
        <Pressable
          disabled={!canEdit}
          hitSlop={6}
          style={styles.checkboxHit}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onUpdateRowProps(row, { [f.name]: !checked });
          }}
        >
          {checked ? (
            <IconCheckSquare size={16} color={theme.accent} />
          ) : (
            <IconSquare size={16} color={theme.textDim} />
          )}
        </Pressable>
      );
    }

    if (f.kind === "select") {
      const isMulti = f.fieldType === "multiselect";
      const isTags = isTagFieldName(f.name);
      const curTokens = isMulti
        ? strVal.split(",").map((s) => s.trim()).filter(Boolean)
        : strVal
          ? [strVal]
          : [];
      return (
        <Pressable
          disabled={!canEdit}
          style={({ pressed }) => [
            styles.inlineValueHit,
            pressed && { backgroundColor: theme.surfaceHover },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setSelectQuery("");
            setSelectPickerField(f);
          }}
        >
          {curTokens.length > 0 ? (
            <View style={styles.pillWrap}>
              {curTokens.map((tok) => {
                const label = stripWikilinkBrackets(tok);
                if (isTags) {
                  const tagText = label.startsWith("#") ? label : `#${label}`;
                  return (
                    <View
                      key={tok}
                      style={[styles.obsPill, { backgroundColor: theme.accentBg }]}
                    >
                      <Text style={[styles.obsPillTxt, { color: theme.accent }]}>
                        {tagText}
                      </Text>
                    </View>
                  );
                }
                const c = pillColorsForOption(tok, theme.mode, f.choiceColors);
                return (
                  <View key={tok} style={[styles.obsPill, { backgroundColor: c.bg }]}>
                    <Text style={[styles.obsPillTxt, { color: c.fg }]}>{label}</Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text style={[styles.emptyPropTxt, { color: theme.textDim }]}>Empty</Text>
          )}
        </Pressable>
      );
    }

    if (f.fieldType === "date") {
      const formatted = formatPeekDateDisplay(strVal);
      return (
        <Pressable
          disabled={!canEdit}
          style={({ pressed }) => [
            styles.inlineValueHit,
            pressed && { backgroundColor: theme.surfaceHover },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setRichEditorField(f);
          }}
        >
          <Text
            style={[
              styles.inlineValueTxt,
              { color: formatted ? theme.text : theme.textDim },
            ]}
            numberOfLines={1}
          >
            {formatted || "Empty"}
          </Text>
        </Pressable>
      );
    }

    if (f.fieldType === "rating") {
      const rawNum = Number(strVal);
      const rating = Number.isFinite(rawNum)
        ? Math.max(0, Math.min(5, Math.round(rawNum)))
        : 0;
      return (
        <View style={styles.compactStarsRow}>
          {[1, 2, 3, 4, 5].map((star) => {
            const filled = star <= rating;
            return (
              <Pressable
                key={star}
                disabled={!canEdit}
                hitSlop={4}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onUpdateRowProps(row, { [f.name]: star === rating ? 0 : star });
                }}
              >
                <IconStar
                  size={15}
                  filled={filled}
                  color={filled ? theme.warn : theme.textDim}
                />
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (f.fieldType === "progress") {
      const cleaned = Number(strVal.replace(/%/g, "").trim());
      const hasVal = strVal.length > 0 && Number.isFinite(cleaned);
      const pct = hasVal ? Math.max(0, Math.min(100, Math.round(cleaned))) : 0;
      return (
        <Pressable
          disabled={!canEdit}
          style={({ pressed }) => [
            styles.inlineProgressHit,
            pressed && { backgroundColor: theme.surfaceHover },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setRichEditorField(f);
          }}
        >
          {hasVal ? (
            <>
              <View style={[styles.miniProgressTrack, { backgroundColor: theme.pillBg }]}>
                <View
                  style={[
                    styles.miniProgressFill,
                    {
                      width: `${pct}%`,
                      backgroundColor: pct >= 100 ? theme.ok : theme.accent,
                    },
                  ]}
                />
              </View>
              <Text style={[styles.miniProgressTxt, { color: theme.textSoft }]}>{pct}%</Text>
            </>
          ) : (
            <Text style={[styles.emptyPropTxt, { color: theme.textDim }]}>Empty</Text>
          )}
        </Pressable>
      );
    }

    if (f.fieldType === "currency") {
      const formatted = formatCurrencyInline(rawVal, f.currencySymbol || "$");
      return (
        <Pressable
          disabled={!canEdit}
          style={({ pressed }) => [
            styles.inlineValueHit,
            pressed && { backgroundColor: theme.surfaceHover },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setRichEditorField(f);
          }}
        >
          <Text
            style={[
              styles.inlineValueTxt,
              {
                color: formatted ? theme.text : theme.textDim,
                fontVariant: ["tabular-nums"],
              },
            ]}
            numberOfLines={1}
          >
            {formatted || "Empty"}
          </Text>
        </Pressable>
      );
    }

    if (f.fieldType === "relation") {
      const ids = parseRelationIds(rawVal);
      return (
        <View style={styles.relationInlineWrap}>
          {ids.map((id) => {
            const target = nodesById.get(id);
            const label = target?.title || `#${id}`;
            return (
              <Pressable
                key={id}
                style={({ pressed }) => [
                  styles.wikilinkChip,
                  { backgroundColor: pressed ? theme.accentBg : "transparent" },
                ]}
                onPress={() => {
                  if (!target) return;
                  handleClose();
                  onOpenNode(target);
                }}
              >
                <Text
                  style={[styles.wikilinkTxt, { color: theme.accent }]}
                  numberOfLines={1}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
          {canEdit ? (
            <Pressable
              hitSlop={6}
              style={({ pressed }) => [
                styles.relInlineAddBtn,
                pressed && { backgroundColor: theme.surfaceHover },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setRichEditorField(f);
              }}
            >
              {ids.length === 0 ? (
                <Text style={[styles.emptyPropTxt, { color: theme.textDim }]}>Empty</Text>
              ) : (
                <IconPlus size={12} color={theme.textDim} />
              )}
            </Pressable>
          ) : ids.length === 0 ? (
            <Text style={[styles.emptyPropTxt, { color: theme.textDim }]}>Empty</Text>
          ) : null}
        </View>
      );
    }

    if (f.fieldType === "url" || f.fieldType === "email" || f.fieldType === "phone") {
      const trimmed = strVal.trim();
      const actionLabel =
        f.fieldType === "email" ? "Mail" : f.fieldType === "phone" ? "Call" : "Open";
      const handleLaunchExternal = () => {
        if (!trimmed) return;
        void Haptics.selectionAsync();
        if (f.fieldType === "email") {
          void openSafeExternalUrl(`mailto:${trimmed}`);
        } else if (f.fieldType === "phone") {
          const cleaned = trimmed.replace(/[^\d+*#().\s-]/g, "");
          if (cleaned) void openSafeExternalUrl(`tel:${cleaned.replace(/\s+/g, "")}`);
        } else {
          const target = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
            ? trimmed
            : `https://${trimmed}`;
          void openSafeExternalUrl(target);
        }
      };
      return (
        <View style={styles.linkActionRow}>
          <Pressable
            disabled={!canEdit && !trimmed}
            style={({ pressed }) => [
              styles.inlineValueHit,
              { flex: 1, minWidth: 0 },
              pressed && { backgroundColor: theme.surfaceHover },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setRichEditorField(f);
            }}
          >
            <Text
              style={[
                styles.inlineValueTxt,
                trimmed
                  ? { color: theme.accent, textDecorationLine: "underline" }
                  : { color: theme.textDim },
              ]}
              numberOfLines={1}
            >
              {trimmed || "Empty"}
            </Text>
          </Pressable>
          {trimmed ? (
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`${actionLabel} ${trimmed}`}
              style={({ pressed }) => [
                styles.linkLaunchPill,
                {
                  backgroundColor: theme.accentBg,
                  borderColor: theme.accentBorder,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
              onPress={handleLaunchExternal}
            >
              <IconExternalLink size={11} color={theme.accent} />
              <Text style={[styles.linkLaunchTxt, { color: theme.accent }]}>
                {actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      );
    }

    const basePropStr = rawVal !== undefined && rawVal !== null ? String(rawVal) : "";
    const controlledPropVal = Object.prototype.hasOwnProperty.call(propDrafts, f.name)
      ? propDrafts[f.name]
      : basePropStr;

    return (
      <TextInput
        key={`peek-${row.id}-${f.name}`}
        editable={canEdit}
        style={[styles.propTextInput, { color: theme.text }]}
        value={controlledPropVal}
        onChangeText={(text) => {
          propDraftsRef.current = { ...propDraftsRef.current, [f.name]: text };
          setPropDrafts((prev) => ({ ...prev, [f.name]: text }));
        }}
        keyboardType={
          f.kind === "number"
            ? Platform.OS === "ios"
              ? "numbers-and-punctuation"
              : "numeric"
            : "default"
        }
        keyboardAppearance={theme.mode}
        placeholder="Empty"
        placeholderTextColor={theme.textDim}
        returnKeyType="done"
        onBlur={() => commitPropField(f)}
        onEndEditing={(e) => commitPropField(f, e.nativeEvent.text)}
        onSubmitEditing={(e) => commitPropField(f, e.nativeEvent.text)}
      />
    );
  };

  const hasProseSegment = Boolean(
    peekBodyFlow?.segments.some(
      (s) =>
        s.kind === "prose" ||
        (s.kind === "row" &&
          s.row.some((c) => c.items.some((it) => isTextItem(it) && it.text.trim()))),
    ),
  );
  const hasAnySegment = Boolean(peekBodyFlow && peekBodyFlow.segments.length > 0);

  const titleFontSize = Math.round(24 * scaleFactor);
  const titleLineHeight = Math.round(31 * scaleFactor);
  const editorBodySize = Math.round(15 * scaleFactor);
  const editorBodyLineHeight = Math.round(editorBodySize * lineHeightMult);

  return (
    <BottomSheet
      visible={visible && row !== null}
      onClose={handleClose}
      headerLeft={headerLeft}
      headerRight={headerRight}
      headerBorderless
      heightFraction={0.89}
      contentStyle={{ backgroundColor: theme.bg }}
    >
      {row && (
        <>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Inline Title */}
            <View style={styles.titleWrap}>
              {rawIcon ? <Text style={styles.titleIcon}>{rawIcon}</Text> : null}
              {canEdit && onUpdateRow ? (
                <TextInput
                  style={[
                    styles.titleInput,
                    {
                      color: theme.text,
                      fontSize: titleFontSize,
                      lineHeight: titleLineHeight,
                      fontFamily: editorFontFamily,
                    },
                  ]}
                  value={titleDraft}
                  onChangeText={(t) => setTitleDraft(t.replace(/[\r\n]+/g, " "))}
                  placeholder="Untitled"
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                  multiline
                  blurOnSubmit
                  returnKeyType="done"
                  onBlur={commitTitleIfDirty}
                  onSubmitEditing={commitTitleIfDirty}
                />
              ) : (
                <Text
                  style={[
                    styles.titleInput,
                    {
                      color: theme.text,
                      fontSize: titleFontSize,
                      lineHeight: titleLineHeight,
                      fontFamily: editorFontFamily,
                    },
                  ]}
                >
                  {row.title || "Untitled"}
                </Text>
              )}
            </View>

            {/* Collapsible Properties (Frontmatter) */}
            {fields.length > 0 && (
              <View style={styles.propsBlock}>
                <Pressable
                  hitSlop={6}
                  style={styles.disclosureRow}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPropsExpandedOverride(!propsExpanded);
                  }}
                >
                  {propsExpanded ? (
                    <IconChevronDown size={13} color={theme.textDim} />
                  ) : (
                    <IconChevronRight size={13} color={theme.textDim} />
                  )}
                  <Text style={[styles.disclosureLabel, { color: theme.textMuted }]}>
                    Properties
                  </Text>
                  {!propsExpanded && (
                    <Text style={[styles.disclosureMeta, { color: theme.textDim }]}>
                      {hasAnyPopulated
                        ? `${primaryFields.length}`
                        : `0/${fields.length}`}
                    </Text>
                  )}
                </Pressable>

                {propsExpanded && (
                  <View style={styles.propsList}>
                    {visibleFields.map((f, idx) => (
                      <View
                        key={f.name}
                        style={[
                          styles.propRow,
                          idx < visibleFields.length - 1 && {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: theme.rowSep,
                          },
                        ]}
                      >
                        <View style={styles.propKeyCol}>
                          {renderPropertyIcon(f, theme.textDim)}
                          <Text
                            style={[styles.propLabel, { color: theme.textMuted }]}
                            numberOfLines={1}
                          >
                            {f.name}
                          </Text>
                        </View>
                        <View style={styles.propValCol}>{renderCompactPropertyValue(f)}</View>
                      </View>
                    ))}

                    {hiddenEmptyFields.length > 0 && (
                      <Pressable
                        hitSlop={6}
                        style={styles.morePropsBtn}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setShowEmptyProps((v) => !v);
                        }}
                      >
                        <Text style={[styles.morePropsTxt, { color: theme.textDim }]}>
                          {showEmptyProps
                            ? "Hide empty properties"
                            : `+ ${hiddenEmptyFields.length} empty`}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )}
              </View>
            )}

            {/* Document Body: Reading View + Live Collections + Frameless Editor */}
            <View style={styles.bodySection}>
              {row.body_omitted ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator size="small" color={theme.accent} />
                  <Text style={{ fontSize: 13, color: theme.textMuted }}>Loading…</Text>
                </View>
              ) : editingBody ? (
                <>
                  <View
                    style={[
                      styles.editToolbar,
                      {
                        borderBottomColor: theme.rowSep,
                      },
                    ]}
                  >
                    <View style={styles.editQuickChips}>
                      <Pressable
                        hitSlop={4}
                        style={[styles.mdChip, { backgroundColor: theme.surfaceHover }]}
                        onPress={() => insertMarkdownAtCursor("- [ ] ")}
                      >
                        <Text style={[styles.mdChipTxt, { color: theme.textSoft }]}>- [ ]</Text>
                      </Pressable>
                      <Pressable
                        hitSlop={4}
                        style={[styles.mdChip, { backgroundColor: theme.surfaceHover }]}
                        onPress={() => insertMarkdownAtCursor("## ")}
                      >
                        <Text style={[styles.mdChipTxt, { color: theme.textSoft }]}>H2</Text>
                      </Pressable>
                      <Pressable
                        hitSlop={4}
                        style={[styles.mdChip, { backgroundColor: theme.surfaceHover }]}
                        onPress={() => insertMarkdownAtCursor("[[", "]]")}
                      >
                        <Text style={[styles.mdChipTxt, { color: theme.textSoft }]}>[[]]</Text>
                      </Pressable>
                    </View>
                    <View style={styles.editActions}>
                      <Pressable
                        hitSlop={6}
                        onPress={handleCancelBodyEdit}
                      >
                        <Text style={{ fontSize: 12.5, color: theme.textMuted }}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        hitSlop={6}
                        style={[styles.editDoneBtn, { backgroundColor: theme.accentBg }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          commitBodyIfEditing();
                        }}
                      >
                        <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                          Done
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                  <TextInput
                    style={[
                      styles.bodyEditor,
                      {
                        color: theme.text,
                        fontFamily: editorFontFamily,
                        fontSize: editorBodySize,
                        lineHeight: editorBodyLineHeight,
                      },
                    ]}
                    multiline
                    textAlignVertical="top"
                    value={bodyDraft}
                    selection={programmaticBodySel}
                    onSelectionChange={(e) => {
                      bodySelectionRef.current = e.nativeEvent.selection;
                      if (programmaticBodySel) setProgrammaticBodySel(undefined);
                    }}
                    onChangeText={setBodyDraft}
                    placeholder="Write in Markdown…"
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                    autoFocus
                  />
                  {peekBodyFlow?.ownedBlocks.map((blk) =>
                    renderPeekBlock(blk, `peek-edit-blk-${blk.id}`),
                  )}
                </>
              ) : hasAnySegment && peekBodyFlow ? (
                <>
                  {peekBodyFlow.segments.map((seg, sIdx) => {
                    if (seg.kind === "prose") {
                      return renderProseSegment(
                        seg.text,
                        `peek-prose-${sIdx}`,
                        seg.sourceLines,
                      );
                    }
                    const items: React.ReactNode[] = [];
                    seg.row.forEach((col, ci) => {
                      col.items.forEach((item, ii) => {
                        if (isTextItem(item)) {
                          if (item.text.trim()) {
                            items.push(
                              renderProseSegment(
                                item.text,
                                `peek-row-${sIdx}-c${ci}-t${ii}`,
                                item.sourceLines,
                              ),
                            );
                          }
                          return;
                        }
                        const blk = peekBodyFlow.blocksById.get(item);
                        if (blk) {
                          items.push(
                            renderPeekBlock(blk, `peek-row-${sIdx}-c${ci}-b${blk.id}-${ii}`),
                          );
                        }
                      });
                    });
                    if (items.length === 0) return null;
                    return (
                      <View key={`peek-row-wrap-${sIdx}`} style={{ gap: 12 }}>
                        {items}
                      </View>
                    );
                  })}

                  {!hasProseSegment && canEdit && onUpdateRow && (
                    <Pressable style={styles.addNoteGhost} onPress={startBodyEdit}>
                      <IconPlus size={13} color={theme.textDim} />
                      <Text style={{ fontSize: 13, color: theme.textDim }}>Add notes…</Text>
                    </Pressable>
                  )}
                </>
              ) : canEdit && onUpdateRow ? (
                <Pressable style={styles.emptyBodyBtn} onPress={startBodyEdit}>
                  <Text
                    style={{
                      fontSize: editorBodySize,
                      color: theme.textDim,
                      fontFamily: editorFontFamily,
                    }}
                  >
                    Start writing…
                  </Text>
                </Pressable>
              ) : (
                <Text style={{ fontSize: 13.5, color: theme.textDim, fontStyle: "italic" }}>
                  No notes
                </Text>
              )}
            </View>

            {/* Collapsible Backlinks Footer */}
            {backlinks.length > 0 && (
              <View style={[styles.backlinksSection, { borderTopColor: theme.rowSep }]}>
                <Pressable
                  hitSlop={6}
                  style={styles.disclosureRow}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setBacklinksExpanded((v) => !v);
                  }}
                >
                  {backlinksExpanded ? (
                    <IconChevronDown size={13} color={theme.textDim} />
                  ) : (
                    <IconChevronRight size={13} color={theme.textDim} />
                  )}
                  <Text style={[styles.disclosureLabel, { color: theme.textMuted }]}>
                    Backlinks
                  </Text>
                  <Text style={[styles.disclosureMeta, { color: theme.textDim }]}>
                    {backlinks.length}
                  </Text>
                </Pressable>

                {backlinksExpanded && (
                  <View style={styles.backlinksList}>
                    {backlinks.map((item) => (
                      <Pressable
                        key={item.node.id}
                        style={({ pressed }) => [
                          styles.backlinkRow,
                          pressed && { backgroundColor: theme.surfaceHover },
                        ]}
                        onPress={() => {
                          handleClose();
                          onOpenNode(item.node);
                        }}
                      >
                        <Text
                          style={[styles.backlinkTitle, { color: theme.accent }]}
                          numberOfLines={1}
                        >
                          {item.node.title || "Untitled"}
                        </Text>
                        {item.snippet ? (
                          <Text
                            style={[styles.backlinkSnippet, { color: theme.textMuted }]}
                            numberOfLines={1}
                          >
                            {item.snippet}
                          </Text>
                        ) : null}
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
            )}
          </ScrollView>

          {/* Select / Multi-Select / Tags Picker (hosted inside Peek's single Modal) */}
          <BottomSheet
            visible={selectPickerField !== null}
            onClose={() => {
              setSelectPickerField(null);
              setSelectQuery("");
            }}
            title={selectPickerField?.name || "Select"}
            maxHeightFraction={0.62}
          >
            {selectPickerField &&
              (() => {
                const f = selectPickerField;
                const isMulti = f.fieldType === "multiselect";
                const isTags = isTagFieldName(f.name);
                const rawVal = row.props?.[f.name];
                const curStr = String(rawVal ?? "").trim();
                const curTokens = isMulti
                  ? curStr.split(",").map((s) => s.trim()).filter(Boolean)
                  : curStr
                    ? [curStr]
                    : [];
                const allOpts = allOptionsForField(f, curTokens);
                const q = selectQuery.trim().toLowerCase();
                const filtered = q
                  ? allOpts.filter((o) =>
                      stripWikilinkBrackets(o).toLowerCase().includes(q),
                    )
                  : allOpts;
                const exactMatch =
                  q.length > 0 &&
                  allOpts.some((o) => stripWikilinkBrackets(o).toLowerCase() === q);

                const toggleOpt = (opt: string) => {
                  void Haptics.selectionAsync();
                  if (isMulti) {
                    const active = curTokens.includes(opt);
                    const next = active
                      ? curTokens.filter((t) => t !== opt)
                      : [...curTokens, opt];
                    onUpdateRowProps(row, {
                      [f.name]: next.length > 0 ? next.join(", ") : null,
                    });
                  } else {
                    const active = curTokens.includes(opt);
                    onUpdateRowProps(row, { [f.name]: active ? null : opt });
                    setSelectPickerField(null);
                    setSelectQuery("");
                  }
                };

                return (
                  <View style={{ padding: 14, gap: 10 }}>
                    <TextInput
                      style={[
                        styles.pickerSearch,
                        {
                          backgroundColor: theme.bgInput,
                          borderColor: theme.border,
                          color: theme.text,
                        },
                      ]}
                      value={selectQuery}
                      onChangeText={setSelectQuery}
                      placeholder={isTags ? "Search or add #tag…" : "Search or create option…"}
                      placeholderTextColor={theme.textDim}
                      keyboardAppearance={theme.mode}
                      returnKeyType="done"
                      onSubmitEditing={() => {
                        const trimmed = selectQuery.trim();
                        if (trimmed && !exactMatch) {
                          toggleOpt(trimmed);
                          setSelectQuery("");
                        }
                      }}
                    />
                    <ScrollView
                      style={{ maxHeight: 300 }}
                      contentContainerStyle={{ gap: 4, paddingBottom: 8 }}
                      keyboardShouldPersistTaps="handled"
                    >
                      {filtered.map((opt) => {
                        const active = curTokens.includes(opt);
                        const label = stripWikilinkBrackets(opt);
                        const c = pillColorsForOption(opt, theme.mode, f.choiceColors);
                        return (
                          <Pressable
                            key={opt}
                            style={({ pressed }) => [
                              styles.pickerRow,
                              {
                                backgroundColor: pressed
                                  ? theme.surfaceHover
                                  : active
                                    ? theme.accentBg
                                    : "transparent",
                              },
                            ]}
                            onPress={() => toggleOpt(opt)}
                          >
                            {isTags ? (
                              <View
                                style={[styles.obsPill, { backgroundColor: theme.accentBg }]}
                              >
                                <Text style={[styles.obsPillTxt, { color: theme.accent }]}>
                                  {label.startsWith("#") ? label : `#${label}`}
                                </Text>
                              </View>
                            ) : (
                              <View style={[styles.obsPill, { backgroundColor: c.bg }]}>
                                <Text style={[styles.obsPillTxt, { color: c.fg }]}>{label}</Text>
                              </View>
                            )}
                            <View style={{ flex: 1 }} />
                            {active && <IconCheck size={15} color={theme.accent} />}
                          </Pressable>
                        );
                      })}
                      {selectQuery.trim().length > 0 && !exactMatch && (
                        <Pressable
                          style={styles.pickerRow}
                          onPress={() => {
                            const trimmed = selectQuery.trim();
                            if (trimmed) {
                              toggleOpt(trimmed);
                              setSelectQuery("");
                            }
                          }}
                        >
                          <IconPlus size={14} color={theme.accent} />
                          <Text
                            style={{ fontSize: 13.5, fontWeight: "600", color: theme.accent }}
                          >
                            Create "{selectQuery.trim()}"
                          </Text>
                        </Pressable>
                      )}
                      {curTokens.length > 0 && (
                        <Pressable
                          style={[
                            styles.pickerRow,
                            {
                              marginTop: 4,
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: theme.rowSep,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            onUpdateRowProps(row, { [f.name]: null });
                            setSelectPickerField(null);
                            setSelectQuery("");
                          }}
                        >
                          <Text style={{ fontSize: 13, color: theme.textMuted }}>Clear</Text>
                        </Pressable>
                      )}
                    </ScrollView>
                  </View>
                );
              })()}
          </BottomSheet>

          {/* Compact Tap-to-Edit Sheet for Rich Properties (Date calendar, Progress, Currency, Relation, Links) */}
          <BottomSheet
            visible={richEditorField !== null}
            onClose={() => setRichEditorField(null)}
            title={richEditorField?.name || "Edit property"}
            maxHeightFraction={0.76}
          >
            {richEditorField && (
              <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
                keyboardShouldPersistTaps="handled"
              >
                <RichPropertyWidget
                  field={{
                    name: richEditorField.name,
                    type: richEditorField.fieldType,
                    relationTarget: richEditorField.relationTarget,
                    currencySymbol: richEditorField.currencySymbol,
                    choices: richEditorField.choices,
                  }}
                  value={row.props?.[richEditorField.name]}
                  allNodes={allNodes}
                  excludeNodeId={row.id}
                  readonly={!canEdit}
                  inlineRelationPicker
                  onChange={(nextVal) =>
                    onUpdateRowProps(row, { [richEditorField.name]: nextVal })
                  }
                  onOpenNode={(n) => {
                    setRichEditorField(null);
                    handleClose();
                    onOpenNode(n);
                  }}
                />
              </ScrollView>
            )}
          </BottomSheet>
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  topLeftGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
    maxWidth: "60%",
  },
  topActionGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  topIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  siblingNav: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 7,
    paddingHorizontal: 2,
    height: 26,
  },
  siblingArrowBtn: {
    width: 22,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  siblingCountTxt: {
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
    minWidth: 24,
    textAlign: "center",
  },
  breadcrumbRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 1,
  },
  breadcrumbSep: {
    fontSize: 12,
  },
  breadcrumbTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 38,
    gap: 14,
  },
  titleWrap: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  titleIcon: {
    fontSize: 22,
    lineHeight: 30,
    paddingTop: 1,
  },
  titleInput: {
    flex: 1,
    fontWeight: "700",
    letterSpacing: -0.4,
    paddingVertical: 0,
  },
  propsBlock: {
    gap: 4,
  },
  disclosureRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 3,
    alignSelf: "flex-start",
  },
  disclosureLabel: {
    fontSize: 12.5,
    fontWeight: "600",
    letterSpacing: 0.1,
  },
  disclosureMeta: {
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
    marginLeft: 2,
  },
  propsList: {
    paddingLeft: 2,
  },
  propRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 35,
    paddingVertical: 5,
    gap: 10,
  },
  propKeyCol: {
    width: 112,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  propLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: "400",
  },
  propValCol: {
    flex: 1,
    minWidth: 0,
  },
  propTextInput: {
    fontSize: 13.5,
    paddingVertical: 2,
  },
  checkboxHit: {
    alignSelf: "flex-start",
    paddingVertical: 2,
    paddingRight: 10,
  },
  inlineValueHit: {
    paddingVertical: 3,
    paddingHorizontal: 3,
    marginHorizontal: -3,
    borderRadius: 6,
    minHeight: 26,
    justifyContent: "center",
  },
  inlineValueTxt: {
    fontSize: 13.5,
  },
  linkActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  linkLaunchPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  linkLaunchTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  pillWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  obsPill: {
    paddingHorizontal: 9,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  obsPillTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  emptyPropTxt: {
    fontSize: 13,
  },
  compactStarsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 2,
  },
  inlineProgressHit: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 3,
    paddingHorizontal: 3,
    marginHorizontal: -3,
    borderRadius: 6,
  },
  miniProgressTrack: {
    flex: 1,
    height: 5,
    borderRadius: 999,
    overflow: "hidden",
    maxWidth: 110,
  },
  miniProgressFill: {
    height: "100%",
    borderRadius: 999,
  },
  miniProgressTxt: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  relationInlineWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  wikilinkChip: {
    paddingVertical: 2,
    paddingHorizontal: 3,
    borderRadius: 5,
  },
  wikilinkTxt: {
    fontSize: 13.5,
    textDecorationLine: "underline",
  },
  relInlineAddBtn: {
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderRadius: 5,
  },
  morePropsBtn: {
    alignSelf: "flex-start",
    paddingVertical: 5,
    marginTop: 1,
  },
  morePropsTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  bodySection: {
    gap: 12,
    marginTop: 2,
  },
  proseBlock: {
    paddingVertical: 1,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
  },
  editToolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  editQuickChips: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  mdChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  mdChipTxt: {
    fontSize: 11.5,
    fontWeight: "600",
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  editActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  editDoneBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  bodyEditor: {
    minHeight: 170,
    paddingVertical: 4,
    paddingHorizontal: 0,
  },
  addNoteGhost: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
  },
  emptyBodyBtn: {
    paddingVertical: 8,
  },
  blockChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  blockChipTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "500",
  },
  blockChipMeta: {
    fontSize: 11.5,
  },
  backlinksSection: {
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  backlinksList: {
    gap: 2,
    paddingLeft: 2,
  },
  backlinkRow: {
    paddingVertical: 6,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: 6,
    gap: 2,
  },
  backlinkTitle: {
    fontSize: 13,
    fontWeight: "500",
  },
  backlinkSnippet: {
    fontSize: 12,
  },
  pickerSearch: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 8,
  },
});
