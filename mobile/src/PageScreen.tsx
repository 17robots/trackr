import * as Clipboard from "expo-clipboard";
import type { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  authenticatedImageSource,
  openSafeExternalUrl,
  trackrApi,
  vaultApiBase,
} from "./api";
import { AddBlockSheet, BlockSettingsModal, type StudioBlockKind } from "./BlockStudioModals";
import { AiComposeSheet } from "./AiComposeSheet";
import { nodeCoversIsoDate, parseDateRangeStr, shiftIsoDay } from "./calendarSpan";
import {
  ButtonBlockWidget,
  FormBlockCard,
  MetricBlockCard,
  PageTileBlock,
  QueryBlockCard,
  TasksBlockCard,
} from "./BlockWidgets";
import { BottomSheet, useSheetMounted } from "./BottomSheet";
import { setActiveHeadingSlugStore, setPageHeaderStateStore } from "./pageScrollStore";
import {
  cleanupTempExportFile,
  stageOfflineAttachmentFile,
  writeTempExportFile,
} from "./cache";
import { enqueueOfflineAttachment } from "./syncEngine";
import { canvasHasCards, CanvasEditor } from "./CanvasEditor";
import {
  CollectionPropertyEditorForm,
  extractWikilinkTarget,
  parseModelFieldDocAnnotations,
  pillColorsForOption,
  removeFieldFromSavedViews,
  renameFieldInSavedViews,
  stripWikilinkBrackets,
} from "./CollectionPropertiesSheet";
import {
  CollectionView,
  resolveDynamicSourceChoicesMobile,
  type NewRowTemplateData,
} from "./CollectionView";
import { RichPropertyWidget } from "./CollectionViewConfigSheet";
import {
  addTextCell,
  addTextCellBelow,
  buildPageRenderFlow,
  equalizeRow,
  formatPeekDateDisplay,
  insertTextRow,
  isCompactMultiColRow,
  isPureTextRow,
  isTextItem,
  removeTextCell,
  resizeRowColumns,
  setTextCell,
  stripAllEmbedMarkers,
  type BlockRow,
  type RowText,
} from "./docBlocks";
import { evaluateComputedField, evaluateLocalFieldSpec, getNodeTreeIndex, isComputedField } from "./formulas";
import { isLocalServer } from "./hosts";
import {
  IconArrowLeft,
  IconBell,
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
  IconExternalLink,
  IconFileText,
  IconFolder,
  IconFolderPlus,
  IconHash,
  IconImage,
  IconInspector,
  IconLayers,
  IconLink,
  IconList,
  IconMinimize,
  IconPlus,
  IconSearch,
  IconSettings,
  IconShare,
  IconSplit,
  IconSquare,
  IconStar,
  IconTag,
  IconTrash,
  IconX,
  IconZap,
} from "./Icons";
import {
  CachedAuthImage,
  EMPTY_FLATTENED_DOC,
  EMPTY_LIGHTBOX_IMAGES,
  EMPTY_MD_BLOCKS,
  findHeadingFlatListIndex,
  flattenPageSegmentsForFlatList,
  ImageLightboxModal,
  MarkdownBlockRow,
  MarkdownFootnotesSection,
  MarkdownView,
  slugifyHeading,
  toggleTaskCheckboxInMarkdown,
  useMarkdownRenderContext,
  VIRTUALIZED_DOC_BLOCK_THRESHOLD,
  type LightboxImageItem,
  type VirtualizedDocItem,
} from "./MarkdownView";
import {
  getNodeBodyStoreVersion,
  hasNodeBody,
  resolveEffectiveNodeBody,
  resolveNodeBodyState,
  useNodeBody,
} from "./nodeBodyStore";
import {
  applySmartUrlPaste,
  continueListOnEnter,
  expandTemplateContent,
  extractHeadingSectionToNote,
  extractNestedTagTree,
  extractNoteHeadings,
  extractSelectionToNote,
  extractTemplatePrompts,
  getAdjacentDailyTitles,
  getSlashFilterContext,
  getTagAutocompleteContext,
  indentLines,
  insertCalloutAtCursor,
  mergeTemplateProperties,
  moveLines,
  parseDailyTitle,
  toggleCheckboxLines,
  wrapSelectionMarkdown,
  type TagTreeNode,
  type TemplatePrompt,
} from "./markdownUtils";
import { resolveCollectionBlockRows } from "./filterEval";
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
import {
  getEditorFontFamily,
  MONO_FONT_FAMILY,
  scaledFont,
  useTheme,
} from "./theme";
import {
  canUserEditRow,
  encodeFlatDcf,
  formatModelDisplayName,
  formatTemplateNodeDisplayName,
  isBackingList,
  isCanvasPage,
  isCollectionBlock,
  isCollectionPage,
  isCollectionRow,
  isInternalPropKey,
  isPageTile,
  isTemplateDescendantId,
  isTemplateNode,
  isTemplatesFolderNode,
  isTrashedNode,
  listSelectableTemplates,
  pageTileTargetId,
  pageViewOf,
  parseAutomationBlock,
  parseCheckboxValue,
  parseCollectionFields,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  parseNodeAliases,
  parsePagePolicy,
  parseReportBlock,
  parseSavedViews,
  resolveModelsForScope,
  resolvePagePolicy,
  todayIso,
  type Attachment,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type FormField,
  type Model,
  type ModelForm,
  type TagColor,
  type PageBlock,
  type PageView,
  type PresenceViewer,
  type PropValue,
  type SavedServer,
  type TrackrNode,
  type VaultMetaIndex,
} from "./types";
import { buildVaultMetaIndex } from "./vaultIndex";

interface PropRowSpec {
  key: string;
  widget: CollectionFieldType;
  choices: string[];
  choiceColors?: Record<string, TagColor>;
  relationTarget?: string;
  currencySymbol?: string;
  source: "model" | "collection" | "custom";
  collectionBlock?: PageBlock;
  fieldSpec?: CollectionFieldSpec;
  computedField?: FormField;
  localComputedSpec?: CollectionFieldSpec;
}

function isTagPropKey(name: string): boolean {
  const low = name.trim().toLowerCase();
  return low === "tags" || low === "tag";
}

function parsePageRelationIds(raw: PropValue | undefined): number[] {
  if (raw === undefined || raw === null) return [];
  return String(raw)
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function formatPageCurrencyInline(raw: PropValue | undefined, symbol = "$"): string {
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

function renderPagePropIcon(spec: PropRowSpec, color: string) {
  const size = 13;
  if (spec.computedField || spec.localComputedSpec) {
    return <IconZap size={size} color={color} strokeWidth={1.7} />;
  }
  switch (spec.widget) {
    case "date":
      return <IconCalendar size={size} color={color} strokeWidth={1.7} />;
    case "select":
      return <IconTag size={size} color={color} strokeWidth={1.7} />;
    case "multiselect":
      return isTagPropKey(spec.key) ? (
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
      return isTagPropKey(spec.key) ? (
        <IconTag size={size} color={color} strokeWidth={1.7} />
      ) : (
        <IconFileText size={size} color={color} strokeWidth={1.7} />
      );
  }
}

export interface PageHeaderActions {
  toggleEdit: () => void;
  openMenu: () => void;
  scrollToTop: () => void;
  retrySave: () => void;
  getDraftContent: () => string;
}

export interface PageHeaderState {
  canEditToggle: boolean;
  bodyUnavailable: boolean;
  uploading: boolean;
  viewerCount: number;
  singleViewerName?: string;
  titleScrolledPast?: boolean;
}

const SLASH_COMMANDS: {
  id: string;
  label: string;
  desc: string;
  kind: "snippet" | "row" | "template" | "callout" | "block" | "photo" | "date";
  snippet?: string;
  blockKind?: StudioBlockKind;
  cols?: number;
  rows?: number;
}[] = [
  { id: "collection", label: "/collection", desc: "Embedded database view", kind: "block", blockKind: "collection" },
  { id: "metric", label: "/metric", desc: "Live KPI metric card", kind: "block", blockKind: "metric" },
  { id: "query", label: "/query", desc: "Saved search query block", kind: "block", blockKind: "query" },
  { id: "button", label: "/button", desc: "Action or automation button", kind: "block", blockKind: "button" },
  { id: "photo", label: "/photo", desc: "Camera or library photo", kind: "photo" },
  { id: "date", label: "/date", desc: "Insert today's @date chip", kind: "date" },
  { id: "mermaid", label: "/mermaid", desc: "Mermaid flowchart diagram", kind: "snippet", snippet: "\n```mermaid\ngraph TD\n  A[Start] --> B[End]\n```\n" },
  { id: "callout", label: "/callout", desc: "Callout block", kind: "callout" },
  { id: "template", label: "/template", desc: "Insert template with tokens", kind: "template" },
  { id: "heading", label: "/heading", desc: "Section heading (##)", kind: "snippet", snippet: "\n## " },
  { id: "todo", label: "/todo", desc: "Checklist item", kind: "snippet", snippet: "\n- [ ] " },
  { id: "bullet", label: "/bullet", desc: "Bullet list item", kind: "snippet", snippet: "\n- " },
  { id: "quote", label: "/quote", desc: "Blockquote", kind: "snippet", snippet: "\n> " },
  { id: "2col", label: "/2col", desc: "2-column side-by-side text layout", kind: "row", cols: 2, rows: 1 },
  { id: "3col", label: "/3col", desc: "3-column side-by-side text layout", kind: "row", cols: 3, rows: 1 },
  { id: "grid", label: "/grid", desc: "2×2 multi-row text grid", kind: "row", cols: 2, rows: 2 },
  { id: "toggle", label: "/toggle", desc: "Lightweight toggle list", kind: "snippet", snippet: "\n<details open>\n<summary>Toggle title</summary>\n\nDetails here\n</details>\n" },
  { id: "toc", label: "/toc", desc: "Table of contents", kind: "snippet", snippet: "\n[[_TOC_]]\n" },
  { id: "table", label: "/table", desc: "Markdown table", kind: "snippet", snippet: "\n| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |\n" },
  { id: "code", label: "/code", desc: "Code block", kind: "snippet", snippet: "\n```\n\n```\n" },
  { id: "embed", label: "/embed", desc: "YouTube, Spotify, Figma, or web embed", kind: "snippet", snippet: "\n![embed](https://)\n" },
  { id: "bookmark", label: "/bookmark", desc: "Rich Web Bookmark link card", kind: "snippet", snippet: "\n![bookmark](https://)\n" },
  { id: "math", label: "/math", desc: "LaTeX math block", kind: "snippet", snippet: "\n$$\nE = mc^2\n$$\n" },
  { id: "divider", label: "/divider", desc: "Horizontal rule", kind: "snippet", snippet: "\n---\n" },
];

function flattenTagTree(nodes: TagTreeNode[]): Array<{ fullTag: string; totalCount: number }> {
  const out: Array<{ fullTag: string; totalCount: number }> = [];
  const walk = (list: TagTreeNode[]) => {
    for (const item of list) {
      out.push({ fullTag: item.fullTag, totalCount: item.totalCount });
      if (item.children.length > 0) walk(item.children);
    }
  };
  walk(nodes);
  return out;
}

const CLIENT_PRESENCE_ID = `mob_${Math.random().toString(36).slice(2, 10)}`;

const FENCE_OPEN_RE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const TASK_ANY_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+/;
const TASK_BULLET_RE = /^(\s*)[-*+]\s+\[([ xX])\]\s+/;
const FENCE_CLOSE_RE_CACHE = new Map<string, RegExp>();

function getFenceCloseRe(ch: string, len: number): RegExp {
  const key = `${ch}:${len}`;
  let re = FENCE_CLOSE_RE_CACHE.get(key);
  if (!re) {
    re = new RegExp(`^\\${ch}{${len},}$`);
    FENCE_CLOSE_RE_CACHE.set(key, re);
  }
  return re;
}

function updateFenceState(
  line: string,
  fence: { char: string; len: number } | null,
): { nextFence: { char: string; len: number } | null; isFenceLine: boolean } {
  if (!fence) {
    const m = FENCE_OPEN_RE.exec(line);
    if (m) {
      const marker = m[2];
      const ch = marker[0];
      const info = m[3] || "";
      // CommonMark: backtick fence info string cannot contain backticks (excludes inline ```code```)
      if (ch === "`" && info.includes("`")) {
        return { nextFence: null, isFenceLine: false };
      }
      return { nextFence: { char: ch, len: marker.length }, isFenceLine: true };
    }
    return { nextFence: null, isFenceLine: false };
  }
  const trimmed = line.trim();
  if (
    trimmed.length >= fence.len &&
    trimmed[0] === fence.char &&
    getFenceCloseRe(fence.char, fence.len).test(trimmed)
  ) {
    return { nextFence: null, isFenceLine: true };
  }
  return { nextFence: fence, isFenceLine: false };
}

function indentWidth(line: string): number {
  let w = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === " ") w += 1;
    else if (ch === "\t") w += 4;
    else break;
  }
  return w;
}

export function countMarkdownChecklist(md: string): { total: number; done: number } {
  if (!md || !md.includes("[")) return { total: 0, done: 0 };
  const lines = md.split("\n");
  let total = 0;
  let done = 0;
  let fence: { char: string; len: number } | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const f = updateFenceState(l, fence);
    fence = f.nextFence;
    if (f.isFenceLine || fence) continue;
    const m = TASK_ANY_RE.exec(l);
    if (m) {
      total++;
      if (m[2] === "x" || m[2] === "X") done++;
    }
  }
  return { total, done };
}

const EMPTY_WORD_STATS = { words: 0, chars: 0, readMins: 0 };

function isAgendaItemDone(n: TrackrNode): boolean {
  const p = n.props;
  if (!p) return false;
  for (const key of ["Done", "done", "Completed", "completed", "Checked", "checked"]) {
    if (p[key] !== undefined && parseCheckboxValue(p[key])) return true;
  }
  const status = String(p.Status ?? p.status ?? "").trim().toLowerCase();
  return status === "done" || status === "completed" || status === "closed" || status === "cancelled";
}

function findAgendaPrimaryDateProp(n: TrackrNode): { key: string; iso: string } | null {
  const p = n.props;
  if (!p) return null;
  const preferredKeys = ["Due", "due", "Due Date", "due_date", "Date", "date", "Scheduled", "scheduled", "Deadline", "deadline"];
  for (const key of preferredKeys) {
    const v = p[key];
    if (typeof v === "string") {
      const span = parseDateRangeStr(v);
      if (span?.start) return { key, iso: span.end || span.start };
    }
  }
  for (const [k, v] of Object.entries(p)) {
    if (k.startsWith("_") || typeof v !== "string") continue;
    const span = parseDateRangeStr(v);
    if (span?.start) return { key: k, iso: span.end || span.start };
  }
  return null;
}

function extractAgendaTimeMinutes(n: TrackrNode): { minutes: number | null; label: string } {
  const p = n.props;
  if (!p) return { minutes: null, label: "" };
  const rawTime = p.Time ?? p.time ?? p["Start Time"] ?? p.start_time;
  if (typeof rawTime === "string" && rawTime.trim()) {
    const t = rawTime.trim();
    const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(t);
    if (m) {
      let hr = Number(m[1]);
      const min = m[2] ? Number(m[2]) : 0;
      const ap = m[3]?.toLowerCase();
      if (ap === "pm" && hr < 12) hr += 12;
      if (ap === "am" && hr === 12) hr = 0;
      if (hr >= 0 && hr <= 23 && min >= 0 && min <= 59) {
        return {
          minutes: hr * 60 + min,
          label: `${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}`,
        };
      }
    }
    return { minutes: null, label: t };
  }
  for (const key of ["Date", "date", "Due", "due", "Scheduled", "scheduled"]) {
    const v = p[key];
    if (typeof v === "string") {
      const tm = /[T ](\d{2}):(\d{2})/.exec(v);
      if (tm) {
        const hr = Number(tm[1]);
        const min = Number(tm[2]);
        if (hr >= 0 && hr <= 23 && min >= 0 && min <= 59) {
          return { minutes: hr * 60 + min, label: `${tm[1]}:${tm[2]}` };
        }
      }
    }
  }
  return { minutes: null, label: "" };
}

export function sortMarkdownChecklist(md: string): string {
  const lines = (md || "").split("\n");
  const out: string[] = [];
  let i = 0;
  let fence: { char: string; len: number } | null = null;
  while (i < lines.length) {
    const f = updateFenceState(lines[i], fence);
    fence = f.nextFence;
    if (f.isFenceLine || fence) {
      out.push(lines[i]);
      i++;
      continue;
    }
    const startMatch = TASK_BULLET_RE.exec(lines[i]);
    if (startMatch) {
      const baseIndent = indentWidth(lines[i]);
      const items: Array<{ checked: boolean; lines: string[] }> = [];
      while (i < lines.length) {
        const m = TASK_BULLET_RE.exec(lines[i]);
        if (!m || indentWidth(lines[i]) !== baseIndent) break;
        const checked = m[2] === "x" || m[2] === "X";
        const entryLines = [lines[i]];
        i++;
        // Keep contiguous indented subtasks / continuation lines attached to their parent task
        while (i < lines.length && lines[i].trim() !== "" && indentWidth(lines[i]) > baseIndent) {
          entryLines.push(lines[i]);
          i++;
        }
        items.push({ checked, lines: entryLines });
      }
      const unchecked = items.filter((it) => !it.checked);
      const checked = items.filter((it) => it.checked);
      for (const it of [...unchecked, ...checked]) {
        out.push(...it.lines);
      }
    } else {
      out.push(lines[i]);
      i++;
    }
  }
  return out.join("\n");
}

export function clearCompletedMarkdownTasks(md: string): string {
  const lines = (md || "").split("\n");
  const out: string[] = [];
  let i = 0;
  let fence: { char: string; len: number } | null = null;
  while (i < lines.length) {
    const f = updateFenceState(lines[i], fence);
    fence = f.nextFence;
    if (f.isFenceLine || fence) {
      out.push(lines[i]);
      i++;
      continue;
    }
    const m = TASK_ANY_RE.exec(lines[i]);
    if (m && (m[2] === "x" || m[2] === "X")) {
      const baseIndent = indentWidth(lines[i]);
      i++;
      // Drop indented subtasks/continuations belonging to the cleared completed task
      while (i < lines.length && lines[i].trim() !== "" && indentWidth(lines[i]) > baseIndent) {
        i++;
      }
      continue;
    }
    out.push(lines[i]);
    i++;
  }
  return out.join("\n");
}

/** Zero-allocation newline counter (charCode 10) for per-keystroke undo boundary checks. */
export function countNewlines(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

export interface WikilinkSuggestionItem {
  key: string;
  title: string;
  insertValue?: string;
  unresolved?: boolean;
}

interface NodeWikilinkCacheEntry {
  bodyMd: string;
  props: TrackrNode["props"];
  title: string;
  aliases: Array<{ alias: string; aliasLower: string }>;
  rawTargets: string[];
}

export interface WikilinkIndexNodeEntry {
  id: number;
  title: string;
  titleLower: string;
  aliases: Array<{ alias: string; aliasLower: string }>;
}

export interface WikilinkUnresolvedEntry {
  key: string;
  title: string;
  titleLower: string;
  count: number;
}

export interface WikilinkAutocompleteIndex {
  entries: WikilinkIndexNodeEntry[];
  nodeByNameLower: Map<string, TrackrNode>;
  unresolved: WikilinkUnresolvedEntry[];
}

const WIKILINK_SCAN_RE = /\[\[([^\[\]|\n]+)(?:\|[^\]\n]*)?\]\]/g;
const WIKILINK_ATTACHMENT_EXT_RE =
  /\.(png|jpe?g|gif|webp|svg|pdf|mp3|wav|mp4|webm|mov|csv|json|zip)$/i;
const BLOCK_ID_LINE_RE = /(?:^|\s)\^([A-Za-z0-9][A-Za-z0-9_-]{1,31})\s*$/;
const EMPTY_WIKILINK_SUGGESTIONS: WikilinkSuggestionItem[] = [];

const nodeWikilinkCache = new WeakMap<TrackrNode, NodeWikilinkCacheEntry>();
const vaultWikilinkIndexCache = new WeakMap<
  TrackrNode[],
  { length: number; bodyVersion: number; index: WikilinkAutocompleteIndex }
>();

function extractNodeWikilinkCache(n: TrackrNode): NodeWikilinkCacheEntry {
  const cached = nodeWikilinkCache.get(n);
  const bodyMd = resolveEffectiveNodeBody(n);
  if (
    cached &&
    cached.bodyMd === bodyMd &&
    cached.props === n.props &&
    cached.title === n.title
  ) {
    return cached;
  }

  const aliases = parseNodeAliases(n).map((alias) => ({
    alias,
    aliasLower: alias.toLowerCase(),
  }));

  const rawTargets: string[] = [];
  const scanText = (txt: string) => {
    if (!txt || !txt.includes("[[")) return;
    WIKILINK_SCAN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKILINK_SCAN_RE.exec(txt)) !== null) {
      const rawTarget = m[1].split("#")[0].trim();
      if (!rawTarget || WIKILINK_ATTACHMENT_EXT_RE.test(rawTarget)) continue;
      rawTargets.push(rawTarget);
    }
  };

  if (bodyMd) scanText(bodyMd);
  if (n.props) {
    for (const [k, v] of Object.entries(n.props)) {
      if (!k.startsWith("_") && typeof v === "string") scanText(v);
    }
  }

  const entry: NodeWikilinkCacheEntry = {
    bodyMd,
    props: n.props,
    title: n.title,
    aliases,
    rawTargets,
  };
  nodeWikilinkCache.set(n, entry);
  return entry;
}

/**
 * Builds (or returns a cached) lightweight wikilink autocomplete index for `allNodes`.
 * Per-node regex extraction is cached in a WeakMap so editing a single note avoids
 * rescanning unchanged notes, and typing inside `[[...` performs zero vault regex scans.
 */
export function getCachedWikilinkAutocompleteIndex(
  allNodes: TrackrNode[],
): WikilinkAutocompleteIndex {
  const bodyVersion = getNodeBodyStoreVersion();
  const cached = vaultWikilinkIndexCache.get(allNodes);
  if (cached && cached.length === allNodes.length && cached.bodyVersion === bodyVersion) {
    return cached.index;
  }

  const entries: WikilinkIndexNodeEntry[] = [];
  const nodeByNameLower = new Map<string, TrackrNode>();
  const existingTitlesLower = new Set<string>();
  const eligibleCaches: NodeWikilinkCacheEntry[] = [];

  for (const n of allNodes) {
    if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
    const meta = extractNodeWikilinkCache(n);
    eligibleCaches.push(meta);

    const title = (n.title || "").trim();
    if (!title) continue;
    const titleLower = title.toLowerCase();
    existingTitlesLower.add(titleLower);
    if (!nodeByNameLower.has(titleLower)) {
      nodeByNameLower.set(titleLower, n);
    }
    for (const a of meta.aliases) {
      if (!nodeByNameLower.has(a.aliasLower)) {
        nodeByNameLower.set(a.aliasLower, n);
      }
    }
    entries.push({ id: n.id, title, titleLower, aliases: meta.aliases });
  }

  const unresolvedMap = new Map<string, { title: string; count: number }>();
  for (const meta of eligibleCaches) {
    for (const rawTarget of meta.rawTargets) {
      const low = rawTarget.toLowerCase();
      if (existingTitlesLower.has(low)) continue;
      const prev = unresolvedMap.get(low);
      if (prev) prev.count += 1;
      else unresolvedMap.set(low, { title: rawTarget, count: 1 });
    }
  }

  const unresolved: WikilinkUnresolvedEntry[] = Array.from(unresolvedMap.entries())
    .map(([titleLower, u]) => ({
      key: `unres-${titleLower}`,
      title: u.title,
      titleLower,
      count: u.count,
    }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));

  const index: WikilinkAutocompleteIndex = { entries, nodeByNameLower, unresolved };
  vaultWikilinkIndexCache.set(allNodes, { length: allNodes.length, bodyVersion, index });
  return index;
}

export function queryWikilinkSuggestions(
  index: WikilinkAutocompleteIndex,
  wikilinkQuery: string | null,
  currentNodeId: number,
  currentBodyDraft: string,
): WikilinkSuggestionItem[] {
  if (wikilinkQuery === null) return EMPTY_WIKILINK_SUGGESTIONS;
  const rawQ = wikilinkQuery.trim();
  const hashIdx = rawQ.indexOf("#");

  // `[[Page#Heading]]` and `[[Page#^block-id]]` autocomplete on mobile!
  if (hashIdx >= 0) {
    const pagePart = rawQ.slice(0, hashIdx).trim();
    const frag = rawQ.slice(hashIdx + 1).trim();
    const isBlock = frag.startsWith("^");
    const subQ = (isBlock ? frag.slice(1) : frag).toLowerCase();
    const targetNode = pagePart ? index.nodeByNameLower.get(pagePart.toLowerCase()) : undefined;
    const srcBody = targetNode ? resolveEffectiveNodeBody(targetNode) : currentBodyDraft;
    const prefix = targetNode ? targetNode.title : pagePart;
    const out: WikilinkSuggestionItem[] = [];
    if (isBlock) {
      for (const ln of srcBody.split(/\r?\n/)) {
        const m = BLOCK_ID_LINE_RE.exec(ln);
        if (!m) continue;
        const id = m[1];
        const preview = ln.replace(BLOCK_ID_LINE_RE, "").trim() || `^${id}`;
        if (!subQ || id.toLowerCase().includes(subQ) || preview.toLowerCase().includes(subQ)) {
          out.push({
            key: `blk-${id}`,
            title: `^${id} · ${preview.slice(0, 28)}`,
            insertValue: `${prefix}#^${id}`,
          });
          if (out.length >= 8) break;
        }
      }
      return out;
    }
    for (const ln of srcBody.split(/\r?\n/)) {
      const hm = /^(#{1,6})\s+(.+)$/.exec(ln.trim());
      if (!hm) continue;
      const hText = hm[2].trim();
      if (!subQ || hText.toLowerCase().includes(subQ)) {
        out.push({
          key: `hdg-${hText}`,
          title: `#${hText}`,
          insertValue: `${prefix}#${hText}`,
        });
        if (out.length >= 8) break;
      }
    }
    return out;
  }

  const q = rawQ.toLowerCase();
  const out: WikilinkSuggestionItem[] = [];
  const seen = new Set<string>();

  for (const entry of index.entries) {
    if (entry.id === currentNodeId) continue;
    if (!seen.has(entry.titleLower)) {
      seen.add(entry.titleLower);
      if (!q || entry.titleLower.includes(q)) {
        out.push({ key: `node-${entry.id}`, title: entry.title, insertValue: entry.title });
        if (out.length >= 8) return out;
      }
    }
    if (q) {
      for (const a of entry.aliases) {
        if (!a.aliasLower.includes(q) || a.aliasLower === entry.titleLower) continue;
        const k = `alias-${entry.id}-${a.aliasLower}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({
          key: k,
          title: `${a.alias} → ${entry.title}`,
          insertValue: `${entry.title}|${a.alias}`,
        });
        if (out.length >= 8) return out;
      }
    }
  }

  for (const u of index.unresolved) {
    if (q && !u.titleLower.includes(q)) continue;
    out.push({ key: u.key, title: u.title, insertValue: u.title, unresolved: true });
    if (out.length >= 8) break;
  }

  return out;
}

/**
 * Resolves owning parent collection blocks for a page. Returns `[]` for pages inside
 * the `Templates` folder (or any template subfolder) so independent templates never
 * inherit collection schemas.
 */
export function resolveParentCollectionBlocks(
  node: Pick<TrackrNode, "parent_id" | "props">,
  blocks: readonly PageBlock[],
): PageBlock[] {
  if (!node.parent_id) return [];
  if (isTemplatesFolderNode(node.parent_id) || isTemplateDescendantId(node.parent_id)) {
    return [];
  }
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
}

/**
 * Determines whether `GET /blobs?node_id=...` should be issued for a page.
 * Skips negative temp IDs, local-only vaults, offline sessions, and pages confirmed
 * to have zero attachments via bootstrap's `attachment_node_ids`.
 */
export function shouldFetchNodeAttachments(opts: {
  nodeId: number;
  isLocal: boolean;
  connected: boolean;
  knownAttachmentNodeIds?: ReadonlySet<number> | null;
}): boolean {
  if (opts.nodeId < 0 || opts.isLocal || !opts.connected) return false;
  if (opts.knownAttachmentNodeIds != null && !opts.knownAttachmentNodeIds.has(opts.nodeId)) {
    return false;
  }
  return true;
}

export interface PageScreenProps {
  server: SavedServer;
  workspaceId: number;
  node: TrackrNode;
  allNodes: TrackrNode[];
  vaultMetaIndex?: VaultMetaIndex;
  blocks: PageBlock[];
  models: Model[];
  formsByModelId: Record<string, ModelForm>;
  collectionRowsByBlockId: Record<number, TrackrNode[]>;
  loadingBody: boolean;
  bodyFetchFailed?: boolean;
  connected?: boolean;
  refreshing: boolean;
  isFavorite: boolean;
  isViewer?: boolean;
  registerFlushRef?: React.MutableRefObject<(() => void) | null>;
  runningAutomationKey?: string | null;
  onRefresh: () => void;
  onSelectNode: (node: TrackrNode) => void;
  onOpenNodeNewTab: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onToggleFavorite: (nodeId: number) => void;
  onSavePatch: (
    nodeId: number,
    patch: { title?: string; body_md?: string; models?: string[]; props?: Record<string, PropValue | null> },
  ) => Promise<void>;
  onTrashNode: (node: TrackrNode) => void;
  onAddChildPage: (parent: TrackrNode) => void;
  onAddCollectionItem: (
    block?: PageBlock | null,
    initialProps?: Record<string, PropValue>,
    templateData?: NewRowTemplateData,
  ) => void;
  onLoadCollectionRows: (blockId: number) => void;
  onEnsureNodeBody: (nodeId: number) => void;
  onEnsureNodeBodies?: (nodeIds: number[]) => void;
  onHydrateNode?: (nodeId: number) => Promise<TrackrNode | null>;
  onSaveLinkedNode?: (nodeId: number, patch: { title?: string; body?: string }) => Promise<void>;
  onSaveSyncedBody?: (nodeId: number, nextBody: string) => Promise<void>;
  scrollToHeadingRequest?: { slug: string; text: string; nonce: number } | null;
  onActiveHeadingChange?: (slug: string) => void;
  onOpenOrCreatePeriodicNote?: (
    title: string,
    opts?: { body_md?: string; props?: Record<string, PropValue> },
  ) => Promise<void>;
  onCreateExtractedNote?: (
    title: string,
    bodyMd: string,
    parentId: number | null,
  ) => Promise<TrackrNode | null>;
  onMergeIntoTarget?: (sourceNode: TrackrNode, targetNode: TrackrNode) => Promise<void>;
  onRunButtonBlock: (block: PageBlock) => void;
  onRunRowAutomation: (automationId: number, rowNode: TrackrNode) => void;
  onRunBulkAutomation?: (automationId: number, rowIds: number[]) => void;
  onBulkUpdateRowProps?: (rowIds: number[], patch: Record<string, PropValue | null>) => Promise<void>;
  onBulkMoveRows?: (rowIds: number[], targetPageId: number | null) => Promise<void>;
  onBulkTrashRows?: (rowIds: number[]) => Promise<void>;
  onSaveSchemaAsModel?: (name: string, schemaDcf: string, scopeNodeId?: number | null) => Promise<void>;
  onPromoteBlock?: (block: PageBlock) => Promise<void>;
  expandedBlockId?: number | null;
  onExpandBlock?: (blockId: number | null) => void;
  onCreateCanvasChild?: (parent: TrackrNode, title?: string) => Promise<void>;
  onOpenTag?: (tag: string) => void;
  onUpdateBlock: (block: PageBlock) => Promise<void> | void;
  onCreateBlock: (containerId: number, kind: string, configDcf: string, embedInBody?: boolean) => Promise<void>;
  onTrashBlock: (block: PageBlock) => void;
  onOpenPageSettings: (node: TrackrNode) => void;
  onOpenGraph: () => void;
  onChangePageView: (node: TrackrNode, target: PageView) => Promise<void>;
  onSaveAsTemplate: (node: TrackrNode) => Promise<void>;
  onUseTemplate?: (node: TrackrNode) => Promise<void> | void;
  onInsertTemplate?: (node: TrackrNode, templateId: number) => Promise<void>;
  isDefaultTemplate?: boolean;
  onToggleDefaultTemplate?: (node: TrackrNode) => Promise<void> | void;
  knownAttachmentNodeIds?: ReadonlySet<number> | null;
  onAttachmentPresenceChange?: (nodeId: number, hasAttachments: boolean) => void;
  onOpenModelsManager?: (initialModelName?: string) => void;
  onNotify?: (message: string) => void;
  onEditingChange?: (editing: boolean) => void;
  onSaveStatusChange?: (status: SaveStatus, errorMessage?: string) => void;
  onOpenInspector?: () => void;
  onOpenNotifications?: () => void;
  unreadNotifications?: number;
  pageHeaderActionsRef?: React.MutableRefObject<PageHeaderActions | null>;
  onHeaderStateChange?: (state: PageHeaderState) => void;
  onOpenAiSettings?: () => void;
  extraTopOffset?: number;
  autoEdit?: boolean;
  onAutoEditConsumed?: () => void;
  isQuickCapture?: boolean;
  onDismissQuickCapture?: () => void;
}

const InlineBlockEditorCard = memo(function InlineBlockEditorCard({
  initialDraft,
  pageFont,
  onDraftSync,
  onFullMarkdown,
  onCancel,
  onDone,
  onCopy,
}: {
  initialDraft: string;
  pageFont?: "sans" | "serif" | "mono";
  onDraftSync: (draft: string) => void;
  onFullMarkdown: (draft: string) => void;
  onCancel: () => void;
  onDone: (draft: string) => void;
  onCopy: (draft: string) => void;
}) {
  const { theme, editorFont, lineHeightMult, scaleFactor } = useTheme();
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);

  useEffect(() => {
    setDraft(initialDraft);
    draftRef.current = initialDraft;
  }, [initialDraft]);

  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: theme.accent,
        backgroundColor: theme.bgElevated,
        borderRadius: 10,
        padding: 10,
        gap: 8,
      }}
    >
      <TextInput
        autoFocus
        multiline
        keyboardAppearance={theme.mode}
        value={draft}
        onChangeText={(t) => {
          draftRef.current = t;
          setDraft(t);
          onDraftSync(t);
        }}
        style={{
          color: theme.text,
          fontFamily: getEditorFontFamily(pageFont ?? editorFont),
          fontSize: scaledFont(15, scaleFactor),
          lineHeight: Math.round(scaledFont(15, scaleFactor) * lineHeightMult),
          minHeight: 44,
          textAlignVertical: "top",
        }}
      />
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            onPress={() => onFullMarkdown(draftRef.current)}
            style={{
              paddingVertical: 5,
              paddingHorizontal: 8,
              borderRadius: 6,
              backgroundColor: theme.surface,
            }}
          >
            <Text style={{ fontSize: 12, color: theme.textMuted, fontWeight: "600" }}>
              Full Markdown
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onCopy(draftRef.current)}
            style={{
              paddingVertical: 5,
              paddingHorizontal: 8,
              borderRadius: 6,
              backgroundColor: theme.surface,
            }}
          >
            <Text style={{ fontSize: 12, color: theme.textSoft, fontWeight: "600" }}>
              Copy
            </Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable
            onPress={onCancel}
            style={{ paddingVertical: 5, paddingHorizontal: 10, borderRadius: 6 }}
          >
            <Text style={{ fontSize: 12.5, color: theme.textMuted }}>Cancel</Text>
          </Pressable>
          <Pressable
            onPress={() => onDone(draftRef.current)}
            style={{
              paddingVertical: 5,
              paddingHorizontal: 12,
              borderRadius: 6,
              backgroundColor: theme.accent,
            }}
          >
            <Text style={{ fontSize: 12.5, color: theme.accentText, fontWeight: "600" }}>
              Done
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const DocItemSeparator = memo(function DocItemSeparator() {
  return <View style={{ height: 10 }} />;
});

const NOOP_HEADING_MEASURED = (_slug: string, _y: number) => {};

function mapDocBlockRange(
  sourceLines: number[] | undefined,
  startLine?: number,
  endLine?: number,
): [number, number] | null {
  if (startLine === undefined || endLine === undefined) return null;
  if (!sourceLines) return [startLine, endLine];
  const rs = sourceLines[startLine];
  const re = sourceLines[endLine];
  if (typeof rs !== "number" || rs < 0 || typeof re !== "number" || re < 0) return null;
  return [rs, re];
}

const docFlatListKeyExtractor = (item: VirtualizedDocItem) => item.key;

const PageScreenInner = function PageScreen({
  server,
  workspaceId,
  node: rawNode,
  allNodes,
  vaultMetaIndex,
  blocks,
  models,
  formsByModelId,
  collectionRowsByBlockId,
  loadingBody,
  bodyFetchFailed = false,
  connected = true,
  refreshing,
  isFavorite,
  isViewer = false,
  registerFlushRef,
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
  onEnsureNodeBodies,
  onHydrateNode,
  onSaveLinkedNode,
  onSaveSyncedBody,
  scrollToHeadingRequest,
  onActiveHeadingChange,
  onOpenOrCreatePeriodicNote,
  onCreateExtractedNote,
  onMergeIntoTarget,
  onRunButtonBlock,
  onRunRowAutomation,
  onRunBulkAutomation,
  onBulkUpdateRowProps,
  onBulkMoveRows,
  onBulkTrashRows,
  onSaveSchemaAsModel,
  onPromoteBlock,
  expandedBlockId = null,
  onExpandBlock,
  onCreateCanvasChild,
  onOpenTag,
  onUpdateBlock,
  onCreateBlock,
  onTrashBlock,
  onOpenPageSettings,
  onOpenGraph,
  onChangePageView,
  onSaveAsTemplate,
  onUseTemplate,
  onInsertTemplate,
  isDefaultTemplate = false,
  onToggleDefaultTemplate,
  knownAttachmentNodeIds = null,
  onAttachmentPresenceChange,
  onOpenModelsManager,
  onNotify,
  onEditingChange,
  onSaveStatusChange,
  onOpenInspector,
  onOpenNotifications,
  unreadNotifications = 0,
  pageHeaderActionsRef,
  onHeaderStateChange,
  onOpenAiSettings,
  extraTopOffset = 0,
  autoEdit = false,
  onAutoEditConsumed,
  isQuickCapture = false,
  onDismissQuickCapture,
}: PageScreenProps) {
  const { theme, editorFont, lineHeightMult, scaleFactor } = useTheme();
  const bodyStoreEntry = useNodeBody(rawNode.id);
  const node = useMemo(() => {
    const { body, bodyOmitted } = resolveNodeBodyState(rawNode, bodyStoreEntry);
    if (body === rawNode.body_md && bodyOmitted === Boolean(rawNode.body_omitted)) {
      return rawNode;
    }
    return { ...rawNode, body_md: body, body_omitted: bodyOmitted };
  }, [rawNode, bodyStoreEntry]);
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const isWideLayout = winWidth >= 680;
  const [canvasGestureActive, setCanvasGestureActive] = useState(false);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  editingRef.current = editing;
  const attachmentsCacheRef = useRef<Map<string, Attachment[]>>(new Map());
  const [inlineBlockEdit, setInlineBlockEdit] = useState<{
    startLine: number;
    endLine: number;
    draft: string;
  } | null>(null);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [bodyDraft, setBodyDraft] = useState(node.body_md);
  const [descDraft, setDescDraft] = useState(
    typeof node.props?.description === "string" ? node.props.description : "",
  );
  const [editingDesc, setEditingDesc] = useState(false);
  const descInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const [uploading, setUploading] = useState(false);
  const [downloadingAttId, setDownloadingAttId] = useState<number | null>(null);

  // Presence, Attachments, Model picker, Text-cell editor, Template picker, Find bar, Undo/Redo
  const [presenceViewers, setPresenceViewers] = useState<PresenceViewer[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [attachTemplateModels, setAttachTemplateModels] = useState(true);
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [editingTextCell, setEditingTextCell] = useState<{ cellId: number; text: string } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findMatchIndex, setFindMatchIndex] = useState(0);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceQuery, setReplaceQuery] = useState("");
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [slashDismissedKey, setSlashDismissedKey] = useState<string | null>(null);
  const [kbVisible, setKbVisible] = useState(false);
  const titleScrolledPastRef = useRef(false);
  const headerBaseStateRef = useRef<PageHeaderState>({
    canEditToggle: false,
    bodyUnavailable: false,
    uploading: false,
    viewerCount: 0,
    titleScrolledPast: false,
  });
  const [headingFlushNonce, setHeadingFlushNonce] = useState(0);
  const [programmaticSelection, setProgrammaticSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  const programmaticSelectionRef = useRef<{ start: number; end: number } | undefined>(undefined);
  const savingExitRef = useRef(false);
  const inlineBlockEditRef = useRef<{
    nodeId: number;
    startLine: number;
    endLine: number;
    draft: string;
  } | null>(null);
  const editingTextCellRef = useRef<{ nodeId: number; cellId: number; text: string } | null>(null);
  const pageBlocksByIdRef = useRef<Map<number, PageBlock>>(new Map());
  const lastPageFlowRef = useRef<{
    nodeId: number;
    blocks: PageBlock[];
    result: ReturnType<typeof buildPageRenderFlow>;
  } | null>(null);
  const [undoDepth, setUndoDepth] = useState(0);
  const [redoDepth, setRedoDepth] = useState(0);
  const undoStackRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const undoBurstActiveRef = useRef(false);
  const undoBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const docFlatListRef = useRef<FlatList<VirtualizedDocItem> | null>(null);
  const [docCollapsedHeadings, setDocCollapsedHeadings] = useState<Record<string, boolean>>({});
  const [docToggleOpenMap, setDocToggleOpenMap] = useState<Record<string, boolean>>({});
  const [docLightboxState, setDocLightboxState] = useState<{
    items: LightboxImageItem[];
    index: number;
  } | null>(null);
  const useVirtualizedDocRef = useRef(false);
  const flattenedDocRef = useRef(EMPTY_FLATTENED_DOC);
  const currentScrollYRef = useRef(0);
  const preExpandScrollYRef = useRef(0);
  const prevExpandedBlockIdRef = useRef<number | null>(null);
  const headingYMapRef = useRef<Record<string, number>>({});
  const segmentHeadingsRef = useRef<Record<number, Record<string, number>>>({});
  const bodyContainerYRef = useRef<number>(0);
  const segmentYMapRef = useRef<Record<number, number>>({});
  const measuredHeadingsCacheRef = useRef<Array<{ slug: string; y: number }> | null>(null);
  const lastReportedActiveHeadingRef = useRef<string>("");
  const handledHeadingNonceRef = useRef<number>(0);
  const pendingHeadingReqRef = useRef<{ slug: string; text: string; nonce: number } | null>(null);
  const pendingTemplateCursorRef = useRef<number | null>(null);
  const prevSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const [templatePromptModal, setTemplatePromptModal] = useState<{
    tpl: TrackrNode;
    tplBody: string;
    prompts: TemplatePrompt[];
    values: Record<string, string>;
    insertCursor: number | null;
  } | null>(null);
  const [extractModal, setExtractModal] = useState<{
    mode: "selection" | "heading";
    selStart: number;
    selEnd: number;
    headingLineIndex: number;
    title: string;
    preview: string;
  } | null>(null);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergeSearch, setMergeSearch] = useState("");
  const deferredActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const descDraftRef = useRef<string>(
    typeof node.props?.description === "string" ? node.props.description : "",
  );
  const savedDescRef = useRef<string>(
    typeof node.props?.description === "string" ? node.props.description : "",
  );

  const closeActionsThen = useCallback((fn: () => void) => {
    setActionsOpen(false);
    if (deferredActionTimerRef.current) clearTimeout(deferredActionTimerRef.current);
    deferredActionTimerRef.current = setTimeout(() => {
      deferredActionTimerRef.current = null;
      fn();
    }, 260);
  }, []);

  // Inline properties panel state
  const [propsExpanded, setPropsExpanded] = useState(true);
  const [showEmptyProps, setShowEmptyProps] = useState(false);
  const [richPropEditSpec, setRichPropEditSpec] = useState<PropRowSpec | null>(null);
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
  const [templatesMenuOpen, setTemplatesMenuOpen] = useState(false);
  const [organizeMenuOpen, setOrganizeMenuOpen] = useState(false);
  const [shareExportMenuOpen, setShareExportMenuOpen] = useState(false);
  const [formatMoreOpen, setFormatMoreOpen] = useState(false);
  const [quickLocationOpen, setQuickLocationOpen] = useState(false);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [addBlockOpen, setAddBlockOpen] = useState(false);
  const [addBlockInitialKind, setAddBlockInitialKind] = useState<StudioBlockKind>("collection");
  const [editingBlock, setEditingBlock] = useState<PageBlock | null>(null);
  const [coverSheetOpen, setCoverSheetOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  // Ref-based cursor selection avoids triggering a 2nd full PageScreen render on every keystroke;
  // selectionTick only increments when autocomplete triggers or programmatic selection change.
  const [selectionTick, setSelectionTick] = useState(0);
  const lastAutocompleteSigRef = useRef<string>("");

  // Conditionally mount all 12 BottomSheets in PageScreen only when open (+ close-animation grace)
  const pickerSheetMounted = useSheetMounted(pickerSpec !== null);
  const addingPropMounted = useSheetMounted(addingProp);
  const editingPropMounted = useSheetMounted(editingPropSpec !== null);
  const actionsSheetMounted = useSheetMounted(actionsOpen);
  const quickLocationMounted = useSheetMounted(quickLocationOpen);
  const richPropSheetMounted = useSheetMounted(richPropEditSpec !== null);
  const shareSheetMounted = useSheetMounted(shareSheetOpen);
  const modelPickerMounted = useSheetMounted(modelPickerOpen);
  const templatePickerMounted = useSheetMounted(templatePickerOpen);
  const templatePromptMounted = useSheetMounted(templatePromptModal !== null);
  const extractModalMounted = useSheetMounted(extractModal !== null);
  const mergeModalMounted = useSheetMounted(mergeModalOpen);
  const editingTextCellMounted = useSheetMounted(editingTextCell !== null);

  // Lazily parse automation & report DCF blocks only while AddBlockSheet or BlockSettingsModal is open
  const blockStudioOpen = addBlockOpen || editingBlock !== null;
  const parsedStudioAutomations = useMemo(() => {
    if (!blockStudioOpen) return [];
    return blocks
      .filter((b) => b.kind === "automation")
      .map(parseAutomationBlock)
      .filter((a): a is NonNullable<typeof a> => a !== null);
  }, [blockStudioOpen, blocks]);

  const parsedStudioReports = useMemo(() => {
    if (!blockStudioOpen) return [];
    return blocks
      .filter((b) => b.kind === "report")
      .map(parseReportBlock)
      .filter((r): r is NonNullable<typeof r> => r !== null);
  }, [blockStudioOpen, blocks]);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const draftVersionRef = useRef(0);
  const inFlightFlushRef = useRef<{ nodeId: number; ver: number } | null>(null);
  const latestDraftRef = useRef<{
    nodeId: number;
    title: string;
    body: string;
    bodyOmitted: boolean;
  }>({
    nodeId: node.id,
    title: node.title,
    body: node.body_md,
    bodyOmitted: Boolean(node.body_omitted),
  });
  const lastNodeIdRef = useRef<number>(node.id);
  // Synchronously derive display values on the exact render frame node.id changes so
  // switching pages never flashes 1 frame of the previous page's title/body/attachments.
  const isSwitchingNode = lastNodeIdRef.current !== node.id;
  const displayTitle = isSwitchingNode ? node.title : titleDraft;
  const displayBody = isSwitchingNode ? node.body_md : bodyDraft;
  const displayDesc = isSwitchingNode
    ? (typeof node.props?.description === "string" ? node.props.description : "")
    : descDraft;
  const displayEditing = isSwitchingNode ? false : editing;
  const displayAttachments = isSwitchingNode
    ? (attachmentsCacheRef.current.get(`${server.id}::${workspaceId}::${node.id}`) ?? [])
    : attachments;
  const bodyInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const onSavePatchRef = useRef(onSavePatch);
  onSavePatchRef.current = onSavePatch;

  const flushPendingDraftsSync = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const curId = lastNodeIdRef.current;

    // Flush any in-progress inline block edit or layout text-cell edit so navigating away
    // or backgrounding never silently drops edits.
    if (
      inlineBlockEditRef.current &&
      inlineBlockEditRef.current.nodeId === curId &&
      latestDraftRef.current.nodeId === curId &&
      !latestDraftRef.current.bodyOmitted
    ) {
      const ib = inlineBlockEditRef.current;
      inlineBlockEditRef.current = null;
      const lines = (latestDraftRef.current.body || "").replace(/\r\n/g, "\n").split("\n");
      const count = Math.max(0, ib.endLine - ib.startLine + 1);
      if (ib.startLine >= 0 && ib.startLine <= lines.length) {
        lines.splice(ib.startLine, count, ...ib.draft.split("\n"));
        const merged = lines.join("\n");
        if (merged !== latestDraftRef.current.body) {
          draftVersionRef.current += 1;
          latestDraftRef.current = { ...latestDraftRef.current, body: merged };
          dirtyRef.current = true;
        }
      }
    }
    if (
      editingTextCellRef.current &&
      editingTextCellRef.current.nodeId === curId &&
      latestDraftRef.current.nodeId === curId &&
      !latestDraftRef.current.bodyOmitted
    ) {
      const tc = editingTextCellRef.current;
      editingTextCellRef.current = null;
      const merged = setTextCell(
        latestDraftRef.current.body,
        tc.cellId,
        tc.text,
        (id) => pageBlocksByIdRef.current.has(id),
      );
      if (merged !== latestDraftRef.current.body) {
        draftVersionRef.current += 1;
        latestDraftRef.current = { ...latestDraftRef.current, body: merged };
        dirtyRef.current = true;
      }
    }

    const patch: { title?: string; body_md?: string; props?: Record<string, PropValue | null> } = {};
    let hasChanges = false;
    let flushingDraft = false;
    const flushVer = draftVersionRef.current;
    const snapTitle = latestDraftRef.current.title;
    const snapBody = latestDraftRef.current.body;
    const snapBodyOmitted = latestDraftRef.current.bodyOmitted;
    if (
      dirtyRef.current &&
      latestDraftRef.current.nodeId === curId &&
      !(inFlightFlushRef.current?.nodeId === curId && inFlightFlushRef.current?.ver === flushVer)
    ) {
      patch.title = snapTitle;
      if (!snapBodyOmitted) {
        patch.body_md = snapBody;
      }
      hasChanges = true;
      flushingDraft = true;
      inFlightFlushRef.current = { nodeId: curId, ver: flushVer };
    }
    const trimmedDesc = descDraftRef.current.trim();
    const prevSavedDesc = savedDescRef.current;
    let flushingDesc = false;
    if (trimmedDesc !== prevSavedDesc) {
      patch.props = { description: trimmedDesc || null };
      savedDescRef.current = trimmedDesc;
      hasChanges = true;
      flushingDesc = true;
    }
    if (hasChanges) {
      void onSavePatchRef.current(curId, patch)
        .then(() => {
          if (flushingDraft && !snapBodyOmitted) {
            void saveLocalPageSnapshot(
              server.id,
              server.activeVault,
              curId,
              snapTitle,
              snapBody,
            );
          }
          if (
            flushingDraft &&
            inFlightFlushRef.current?.nodeId === curId &&
            inFlightFlushRef.current?.ver === flushVer
          ) {
            inFlightFlushRef.current = null;
          }
          if (
            flushingDraft &&
            lastNodeIdRef.current === curId &&
            draftVersionRef.current === flushVer
          ) {
            dirtyRef.current = false;
          }
        })
        .catch(() => {
          if (
            flushingDraft &&
            inFlightFlushRef.current?.nodeId === curId &&
            inFlightFlushRef.current?.ver === flushVer
          ) {
            inFlightFlushRef.current = null;
          }
          if (flushingDesc && lastNodeIdRef.current === curId && savedDescRef.current === trimmedDesc) {
            savedDescRef.current = prevSavedDesc;
          }
        });
    }
  }, [server.id, server.activeVault]);

  useEffect(() => {
    if (!registerFlushRef) return;
    registerFlushRef.current = flushPendingDraftsSync;
    return () => {
      if (registerFlushRef.current === flushPendingDraftsSync) {
        registerFlushRef.current = null;
      }
    };
  }, [registerFlushRef, flushPendingDraftsSync]);

  // Flush unsaved title, body, canvas, and description drafts whenever the app backgrounds
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        flushPendingDraftsSync();
      }
    });
    return () => sub.remove();
  }, [flushPendingDraftsSync]);

  // MOB-BUG-03: Flush previous page's pending edits on navigation instead of discarding them!
  useEffect(() => {
    if (lastNodeIdRef.current !== node.id) {
      flushPendingDraftsSync();
      lastNodeIdRef.current = node.id;
      dirtyRef.current = false;
      draftVersionRef.current += 1;
      latestDraftRef.current = {
        nodeId: node.id,
        title: node.title,
        body: node.body_md,
        bodyOmitted: Boolean(node.body_omitted),
      };
      const nextDesc = typeof node.props?.description === "string" ? node.props.description : "";
      descDraftRef.current = nextDesc;
      savedDescRef.current = nextDesc;
      undoStackRef.current = [];
      redoStackRef.current = [];
      undoBurstActiveRef.current = false;
      if (undoBurstTimerRef.current) {
        clearTimeout(undoBurstTimerRef.current);
        undoBurstTimerRef.current = null;
      }
      headingYMapRef.current = {};
      segmentHeadingsRef.current = {};
      segmentYMapRef.current = {};
      measuredHeadingsCacheRef.current = null;
      if (lastReportedActiveHeadingRef.current !== "") {
        lastReportedActiveHeadingRef.current = "";
        setActiveHeadingSlugStore("");
        onActiveHeadingChange?.("");
      }
      setCanvasGestureActive(false);
      setUndoDepth(0);
      setRedoDepth(0);
      const wasEditing = editingRef.current;
      setEditing(false);
      inlineBlockEditRef.current = null;
      setInlineBlockEdit(null);
      editingTextCellRef.current = null;
      setEditingTextCell(null);
      titleScrolledPastRef.current = false;
      headerBaseStateRef.current = {
        ...headerBaseStateRef.current,
        titleScrolledPast: false,
      };
      setPageHeaderStateStore(headerBaseStateRef.current);
      programmaticSelectionRef.current = undefined;
      setProgrammaticSelection(undefined);
      setSlashDismissedKey(null);
      setFindMatchIndex(0);
      setReplaceOpen(false);
      setReplaceQuery("");
      setTemplatePromptModal(null);
      setExtractModal(null);
      setMergeModalOpen(false);
      setMergeSearch("");
      if (wasEditing) onEditingChange?.(false);
      setTitleDraft(node.title);
      setBodyDraft(node.body_md);
      setDescDraft(nextDesc);
      setEditingDesc(false);
      setShowEmptyProps(false);
      setRichPropEditSpec(null);
      setAddingProp(false);
      setPickerSpec(null);
      setEditingPropSpec(null);
      setEditingBlock(null);
      setAddBlockOpen(false);
      setShareSheetOpen(false);
      setShareUrl(null);
      const attKey = `${server.id}::${workspaceId}::${node.id}`;
      const cachedAtts = attachmentsCacheRef.current.get(attKey);
      setAttachments((prev) =>
        cachedAtts ? cachedAtts : prev.length === 0 ? prev : [],
      );
      setPresenceViewers((prev) => (prev.length === 0 ? prev : []));
      setCoverSheetOpen(false);
      setHistoryOpen(false);
      setOutlineOpen(false);
      setBacklinksOpen(false);
      setExportOpen(false);
      setModelPickerOpen(false);
      setTemplatePickerOpen(false);
      setFindOpen(false);
      setFindQuery("");
      setSlashMenuOpen(false);
      setFormatMoreOpen(false);
      setQuickLocationOpen(false);
      setTemplatesMenuOpen(false);
      setOrganizeMenuOpen(false);
      setShareExportMenuOpen(false);
      return;
    }
    if (!dirtyRef.current) {
      latestDraftRef.current = {
        nodeId: node.id,
        title: node.title,
        body: node.body_md,
        bodyOmitted: Boolean(node.body_omitted),
      };
      setTitleDraft(node.title);
      setBodyDraft(node.body_md);
      const nextDesc = typeof node.props?.description === "string" ? node.props.description : "";
      if (descDraftRef.current.trim() === savedDescRef.current) {
        descDraftRef.current = nextDesc;
        savedDescRef.current = nextDesc;
        setDescDraft(nextDesc);
      }
    } else if (latestDraftRef.current.bodyOmitted && !node.body_omitted) {
      // Body finished lazy-loading while only title was edited
      latestDraftRef.current = {
        ...latestDraftRef.current,
        body: node.body_md,
        bodyOmitted: false,
      };
      setBodyDraft(node.body_md);
    }
  }, [
    node.id,
    node.title,
    node.body_md,
    node.body_omitted,
    node.props?.description,
    flushPendingDraftsSync,
    onEditingChange,
  ]);

  // Track keyboard visibility for safe-area bottom padding on formatBar
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, () => setKbVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKbVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Keep refs in sync with inlineBlockEdit & editingTextCell for synchronous flush on nav/background
  useEffect(() => {
    inlineBlockEditRef.current = inlineBlockEdit
      ? { nodeId: node.id, ...inlineBlockEdit }
      : null;
  }, [inlineBlockEdit, node.id]);

  useEffect(() => {
    editingTextCellRef.current = editingTextCell
      ? { nodeId: node.id, ...editingTextCell }
      : null;
  }, [editingTextCell, node.id]);

  // Reset scroll offset before paint on page switch to eliminate 1-frame stale scroll jumps.
  const lastScrolledNodeIdRef = useRef<number>(node.id);
  useLayoutEffect(() => {
    if (lastScrolledNodeIdRef.current !== node.id) {
      lastScrolledNodeIdRef.current = node.id;
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      docFlatListRef.current?.scrollToOffset({ offset: 0, animated: false });
      setDocCollapsedHeadings({});
      setDocToggleOpenMap({});
      setDocLightboxState(null);
    }
  }, [node.id]);

  // Delay the "Loading page..." spinner by 120ms so fast LAN/Tailscale hydrations never flash a spinner
  // or transiently flash the offline-unavailable card before loadingBody flips true.
  // If we already have a cached local body (`displayBody`), render it immediately while refreshing silently.
  const bodyPendingLoad =
    !displayBody && (loadingBody || (Boolean(node.body_omitted) && connected && !bodyFetchFailed));
  const [showBodySpinner, setShowBodySpinner] = useState(false);
  useEffect(() => {
    setShowBodySpinner(false);
    if (!bodyPendingLoad) return;
    const t = setTimeout(() => setShowBodySpinner(true), 120);
    return () => clearTimeout(t);
  }, [bodyPendingLoad, node.id]);

  useEffect(() => {
    return () => {
      if (deferredActionTimerRef.current) {
        clearTimeout(deferredActionTimerRef.current);
        deferredActionTimerRef.current = null;
      }
      if (undoBurstTimerRef.current) {
        clearTimeout(undoBurstTimerRef.current);
        undoBurstTimerRef.current = null;
      }
      flushPendingDraftsSync();
      onEditingChange?.(false);
    };
  }, [flushPendingDraftsSync, onEditingChange]);

  // Live Presence heartbeat (debounced 500ms on page switch so rapid Back/Forward never floods HTTP,
  // and paused while offline, local-only, or backgrounded/inactive so it never drains battery or sockets).
  useEffect(() => {
    if (node.id < 0 || isLocalServer(server) || !connected) {
      setPresenceViewers((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let cancelled = false;
    let iv: ReturnType<typeof setInterval> | null = null;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    const stopLoop = () => {
      if (startTimer) {
        clearTimeout(startTimer);
        startTimer = null;
      }
      if (iv) {
        clearInterval(iv);
        iv = null;
      }
    };
    const ping = () => {
      if (cancelled || AppState.currentState !== "active") return;
      void trackrApi
        .sendPresence(server, workspaceId, node.id, CLIENT_PRESENCE_ID, server.username || "Mobile")
        .then((res) => {
          if (!cancelled && Array.isArray(res.viewers)) {
            const next = res.viewers.filter((v) => v.client_id !== CLIENT_PRESENCE_ID);
            setPresenceViewers((prev) => {
              if (prev.length === 0 && next.length === 0) return prev;
              if (
                prev.length === next.length &&
                prev.every((v, i) => v.client_id === next[i].client_id && v.name === next[i].name)
              ) {
                return prev;
              }
              return next;
            });
          }
        })
        .catch(() => {});
    };
    const startLoop = (delayMs: number) => {
      stopLoop();
      if (cancelled || AppState.currentState !== "active") return;
      startTimer = setTimeout(() => {
        startTimer = null;
        if (cancelled || AppState.currentState !== "active") return;
        ping();
        iv = setInterval(ping, 15000);
      }, delayMs);
    };
    startLoop(500);
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        startLoop(300);
      } else {
        stopLoop();
      }
    });
    return () => {
      cancelled = true;
      stopLoop();
      appStateSub.remove();
    };
  }, [server, workspaceId, node.id, connected]);

  // Load page attachments list (`GET /workspaces/:ws/blobs?node_id=...`) with bounded LRU cache,
  // skipping local vaults, offline sessions, and 0-attachment pages via `knownAttachmentNodeIds`.
  useEffect(() => {
    const isLocal = isLocalServer(server);
    if (
      node.id < 0 ||
      isLocal ||
      (knownAttachmentNodeIds != null && !knownAttachmentNodeIds.has(node.id))
    ) {
      setAttachments((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const cacheKey = `${server.id}::${workspaceId}::${node.id}`;
    const cached = attachmentsCacheRef.current.get(cacheKey);
    if (cached) {
      setAttachments((prev) => (prev === cached || (prev.length === 0 && cached.length === 0) ? prev : cached));
    }
    if (
      !shouldFetchNodeAttachments({
        nodeId: node.id,
        isLocal,
        connected,
        knownAttachmentNodeIds,
      })
    ) {
      if (!cached) setAttachments((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let cancelled = false;
    const fetchTimer = setTimeout(() => {
      if (cancelled) return;
      void trackrApi
        .listBlobs(server, workspaceId, node.id)
        .then((res) => {
          if (cancelled) return;
          const next = Array.isArray(res.attachments) ? res.attachments : [];
          const map = attachmentsCacheRef.current;
          if (map.size >= 64 && !map.has(cacheKey)) {
            const oldest = map.keys().next().value;
            if (oldest !== undefined) map.delete(oldest);
          }
          map.set(cacheKey, next);
          setAttachments((prev) => {
            if (prev.length === 0 && next.length === 0) return prev;
            if (
              prev.length === next.length &&
              prev.every((a, i) => a.id === next[i].id && a.filename === next[i].filename)
            ) {
              return prev;
            }
            return next;
          });
        })
        .catch(() => {
          if (!cancelled && !cached) {
            setAttachments((prev) => (prev.length === 0 ? prev : []));
          }
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(fetchTimer);
    };
  }, [server, workspaceId, node.id, connected, knownAttachmentNodeIds]);

  const fallbackVaultIndex = useMemo(
    () => (vaultMetaIndex ? null : buildVaultMetaIndex(allNodes)),
    [vaultMetaIndex, allNodes],
  );
  const effectiveVaultIndex = vaultMetaIndex ?? fallbackVaultIndex!;
  const nodesById = effectiveVaultIndex.byId;

  const pageFlow = useMemo(() => {
    if (displayEditing) {
      const cached = lastPageFlowRef.current;
      if (cached && cached.nodeId === node.id && cached.blocks === blocks) {
        return cached.result;
      }
      const light = buildPageRenderFlow("", blocks, node.id);
      lastPageFlowRef.current = { nodeId: node.id, blocks, result: light };
      return light;
    }
    const next = buildPageRenderFlow(displayBody, blocks, node.id);
    lastPageFlowRef.current = { nodeId: node.id, blocks, result: next };
    return next;
  }, [displayEditing, displayBody, blocks, node.id]);

  pageBlocksByIdRef.current = pageFlow.blocksById;

  const collectionBlocks = useMemo(
    () => pageFlow.ownedBlocks.filter(isCollectionBlock),
    [pageFlow.ownedBlocks],
  );

  const expandedBlock = useMemo(() => {
    if (expandedBlockId == null) return null;
    return collectionBlocks.find((b) => b.id === expandedBlockId) ?? null;
  }, [collectionBlocks, expandedBlockId]);

  useEffect(() => {
    const prevId = prevExpandedBlockIdRef.current;
    const nextId = expandedBlock?.id ?? null;
    prevExpandedBlockIdRef.current = nextId;
    if (prevId === null && nextId !== null) {
      preExpandScrollYRef.current = currentScrollYRef.current;
      setInlineBlockEdit(null);
      requestAnimationFrame(() => {
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
        docFlatListRef.current?.scrollToOffset({ offset: 0, animated: false });
      });
    } else if (prevId !== null && nextId === null) {
      const restoreY = preExpandScrollYRef.current;
      requestAnimationFrame(() => {
        scrollViewRef.current?.scrollTo({ y: restoreY, animated: false });
        docFlatListRef.current?.scrollToOffset({ offset: restoreY, animated: false });
      });
    }
  }, [expandedBlock?.id]);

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

  const childPages = useMemo(() => {
    const direct = effectiveVaultIndex.byParent.get(node.id) ?? [];
    return direct
      .filter(
        (n) =>
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          !isBackingList(n) &&
          !isCollectionRow(n),
      )
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  }, [effectiveVaultIndex.byParent, node.id]);

  const isDailyNote = parseDailyTitle(displayTitle) !== null;
  const adjacentDailyTitles = useMemo(
    () => getAdjacentDailyTitles(displayTitle),
    [displayTitle],
  );

  // Word / character / reading-time stats gated behind actionsOpen so typing does zero extra regex work
  const wordStats = useMemo(() => {
    if (!actionsOpen) return EMPTY_WORD_STATS;
    const clean = stripAllEmbedMarkers(displayBody || "");
    const chars = clean.length;
    const trimmed = clean.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const readMins = words > 0 ? Math.max(1, Math.ceil(words / 225)) : 0;
    return { words, chars, readMins };
  }, [actionsOpen, displayBody]);

  // Compute merged absolute Y positions for all measured headings across prose segments.
  // Cached in measuredHeadingsCacheRef and invalidated ONLY when heading/segment layout changes,
  // avoiding Map/Array/sort allocations on every scroll frame.
  const getMeasuredHeadingsAbs = useCallback((): Array<{ slug: string; y: number }> => {
    if (measuredHeadingsCacheRef.current !== null) {
      return measuredHeadingsCacheRef.current;
    }
    const combined = new Map<string, number>();
    for (const [segIdxStr, map] of Object.entries(segmentHeadingsRef.current)) {
      const segIdx = Number(segIdxStr);
      const segOffset = bodyContainerYRef.current + (segmentYMapRef.current[segIdx] ?? 0);
      for (const [slug, relY] of Object.entries(map)) {
        const absY = segOffset + relY;
        combined.set(slug, absY);
        headingYMapRef.current[slug] = absY;
      }
    }
    const sorted = Array.from(combined.entries())
      .map(([slug, y]) => ({ slug, y }))
      .sort((a, b) => a.y - b.y);
    measuredHeadingsCacheRef.current = sorted;
    return sorted;
  }, []);

  const tryScrollToHeadingTarget = useCallback(
    (req: { slug: string; text: string; nonce: number }): boolean => {
      if (useVirtualizedDocRef.current) {
        const hit = findHeadingFlatListIndex(flattenedDocRef.current.headingEntries, req);
        if (!hit) return false;
        handledHeadingNonceRef.current = req.nonce;
        pendingHeadingReqRef.current = null;
        docFlatListRef.current?.scrollToIndex({
          index: hit.index,
          animated: true,
          viewPosition: 0.08,
        });
        if (hit.slug !== lastReportedActiveHeadingRef.current) {
          lastReportedActiveHeadingRef.current = hit.slug;
          setActiveHeadingSlugStore(hit.slug);
          onActiveHeadingChange?.(hit.slug);
        }
        return true;
      }
      const entries = getMeasuredHeadingsAbs();
      if (entries.length === 0) return false;
      const candidates = [
        req.slug,
        slugifyHeading(req.text),
        req.text.replace(/^#/, "").trim().toLowerCase(),
      ].filter(Boolean);
      let match = entries.find((e) => candidates.includes(e.slug));
      if (!match) {
        match = entries.find((e) =>
          candidates.some((c) => e.slug.includes(c) || c.includes(e.slug)),
        );
      }
      if (!match) return false;
      handledHeadingNonceRef.current = req.nonce;
      pendingHeadingReqRef.current = null;
      scrollViewRef.current?.scrollTo({ y: Math.max(0, match.y - 12), animated: true });
      return true;
    },
    [getMeasuredHeadingsAbs, onActiveHeadingChange],
  );

  // Fulfill cross-page or RightInspectorDrawer scroll-to-heading requests
  useEffect(() => {
    if (!scrollToHeadingRequest) return;
    if (handledHeadingNonceRef.current === scrollToHeadingRequest.nonce) return;
    pendingHeadingReqRef.current = scrollToHeadingRequest;
    // Flush progressive block rendering immediately so distant headings measure right away
    setHeadingFlushNonce((n) => n + 1);
    if (tryScrollToHeadingTarget(scrollToHeadingRequest)) return;
    const t1 = setTimeout(() => {
      if (pendingHeadingReqRef.current?.nonce === scrollToHeadingRequest.nonce) {
        tryScrollToHeadingTarget(scrollToHeadingRequest);
      }
    }, 140);
    const t2 = setTimeout(() => {
      if (pendingHeadingReqRef.current?.nonce === scrollToHeadingRequest.nonce) {
        tryScrollToHeadingTarget(scrollToHeadingRequest);
      }
    }, 420);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [scrollToHeadingRequest, node.id, displayBody, loadingBody, tryScrollToHeadingTarget]);

  const handlePageScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const scrollY = e.nativeEvent.contentOffset.y;
      currentScrollYRef.current = scrollY;
      const past = scrollY > 56;
      if (past !== titleScrolledPastRef.current) {
        titleScrolledPastRef.current = past;
        const nextHeader = { ...headerBaseStateRef.current, titleScrolledPast: past };
        headerBaseStateRef.current = nextHeader;
        setPageHeaderStateStore(nextHeader);
        onHeaderStateChange?.(nextHeader);
      }
      if (expandedBlock) return;
      const entries = getMeasuredHeadingsAbs();
      if (entries.length === 0) return;
      let activeSlug = entries[0].slug;
      for (const entry of entries) {
        if (entry.y <= scrollY + 48) {
          activeSlug = entry.slug;
        } else {
          break;
        }
      }
      if (activeSlug !== lastReportedActiveHeadingRef.current) {
        lastReportedActiveHeadingRef.current = activeSlug;
        setActiveHeadingSlugStore(activeSlug);
        onActiveHeadingChange?.(activeSlug);
      }
    },
    [expandedBlock, getMeasuredHeadingsAbs, onActiveHeadingChange, onHeaderStateChange],
  );

  const dailyAgendaItems = useMemo(() => {
    if (!isDailyNote) return [];
    const target = node.title.trim();
    const today = todayIso();
    const isToday = target === today;
    const entries: Array<{
      node: TrackrNode;
      isOverdue: boolean;
      done: boolean;
      dateKey: string;
      dueIso: string;
      timeMinutes: number | null;
      timeLabel: string;
    }> = [];

    for (const n of allNodes) {
      if (n.id === node.id || isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      const done = isAgendaItemDone(n);
      const primaryDate = findAgendaPrimaryDateProp(n);
      const coversTarget = nodeCoversIsoDate(n.props, target);
      let isOverdue = false;
      if (!coversTarget) {
        if (!isToday || done || !primaryDate || primaryDate.iso >= today) continue;
        isOverdue = true;
      }
      const { minutes, label } = extractAgendaTimeMinutes(n);
      entries.push({
        node: n,
        isOverdue,
        done,
        dateKey: primaryDate?.key ?? "Due",
        dueIso: primaryDate?.iso ?? target,
        timeMinutes: minutes,
        timeLabel: label,
      });
    }

    entries.sort((a, b) => {
      // Timed items first chronologically, then untimed items (overdue first, then title)
      const aTimed = a.timeMinutes !== null ? 0 : 1;
      const bTimed = b.timeMinutes !== null ? 0 : 1;
      if (aTimed !== bTimed) return aTimed - bTimed;
      if (a.timeMinutes !== null && b.timeMinutes !== null && a.timeMinutes !== b.timeMinutes) {
        return a.timeMinutes - b.timeMinutes;
      }
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      if (a.done !== b.done) return a.done ? 1 : -1;
      return (a.node.title || "").localeCompare(b.node.title || "");
    });

    return entries.slice(0, 20);
  }, [isDailyNote, node.id, node.title, allNodes]);

  const parentCollectionBlocks = useMemo(
    () => resolveParentCollectionBlocks(node, blocks),
    [blocks, node.parent_id, node.props?._collection],
  );

  const primaryParentCollectionBlock = parentCollectionBlocks[0] ?? null;

  // Lexical model scope resolution (replaces flat models.find())
  const scopedModels = useMemo(
    () => resolveModelsForScope(models, node.id, nodesById),
    [models, node.id, nodesById],
  );
  const scopedModelsByName = useMemo(() => {
    const map = new Map<string, Model>();
    for (const m of scopedModels) map.set(m.name, m);
    return map;
  }, [scopedModels]);
  const formsByModelName = useMemo(() => {
    const out: Record<string, ModelForm> = {};
    for (const m of scopedModels) {
      const f = formsByModelId[String(m.id)];
      if (f) out[m.name] = f;
    }
    return out;
  }, [scopedModels, formsByModelId]);

  // Row / Page Policy enforcement (resolvePagePolicy)
  const isVaultOwner = useMemo(() => {
    if (server.mode === "single") return true;
    const v = server.vaults.find((x) => x.name === server.activeVault);
    return !v?.role || v.role === "owner" || v.role === "admin";
  }, [server.mode, server.vaults, server.activeVault]);

  const pageEditPolicy = useMemo(() => {
    const { policy } = resolvePagePolicy(node.id, allNodes, nodesById);
    return canUserEditRow(policy, node, { isVaultOwner, username: server.username || "" });
  }, [node, allNodes, nodesById, isVaultOwner, server.username]);

  const userPageLocked = node.props?._page_locked === "true";
  const pageLocked = !pageEditPolicy.allowed || isViewer || userPageLocked;
  const bodyUnavailable = loadingBody || Boolean(node.body_omitted);

  const handleToggleAgendaDone = useCallback(
    (item: TrackrNode, currentlyDone: boolean) => {
      if (pageLocked) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const p = item.props ?? {};
      const nextDone = !currentlyDone;
      const patchProps: Record<string, PropValue | null> = {};
      if ("Done" in p) patchProps.Done = nextDone;
      else if ("done" in p) patchProps.done = nextDone;
      else if ("Completed" in p) patchProps.Completed = nextDone;
      else if ("completed" in p) patchProps.completed = nextDone;
      else if ("Status" in p) patchProps.Status = nextDone ? "Done" : "Open";
      else if ("status" in p) patchProps.status = nextDone ? "Done" : "Open";
      else patchProps.Done = nextDone;
      void onSavePatch(item.id, { props: patchProps });
    },
    [pageLocked, onSavePatch],
  );

  const handleDeferAgendaItem = useCallback(
    (item: TrackrNode, dateKey: string, deltaDays: number) => {
      if (pageLocked) return;
      void Haptics.selectionAsync();
      const nextIso = shiftIsoDay(todayIso(), deltaDays);
      void onSavePatch(item.id, { props: { [dateKey]: nextIso } });
      onNotify?.(
        `Deferred "${item.title || "Item"}" to ${deltaDays === 1 ? "tomorrow" : nextIso}`,
      );
    },
    [pageLocked, onSavePatch, onNotify],
  );

  // Combine model fields + parent collection schema fields + custom props for inline properties panel
  const propRows: PropRowSpec[] = useMemo(() => {
    const out: PropRowSpec[] = [];
    const seen = new Set<string>();

    const buildModelPropRow = (
      f: ModelForm["fields"][number],
      collectionBlock?: PageBlock,
    ): PropRowSpec => {
      const ann = parseModelFieldDocAnnotations(f.doc);
      let widget: PropRowSpec["widget"] =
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
                    : String(f.widget) === "phone" ||
                        f.format === "phone" ||
                        /@phone\b/i.test(f.doc || "")
                      ? "phone"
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
                        : "text";
      if (ann.isMultiSelect) widget = "multiselect";
      else if (ann.relationTarget !== null) widget = "relation";
      else if (ann.isRating) widget = "rating";
      else if (ann.isProgress) widget = "progress";
      else if (ann.isCurrency) widget = "currency";
      else if (ann.sourceCollectionId && widget === "text") widget = "select";

      const dynChoices = ann.sourceCollectionId
        ? resolveDynamicSourceChoicesMobile(ann.sourceCollectionId, allNodes, blocks)
        : [];
      const baseChoices =
        ann.multiSelectChoices.length > 0
          ? ann.multiSelectChoices
          : f.choices ?? [];
      const choices = dynChoices.length > 0 ? dynChoices : baseChoices;

      return {
        key: f.name,
        widget,
        choices,
        choiceColors: Object.keys(ann.choiceColors).length > 0 ? ann.choiceColors : undefined,
        relationTarget: ann.relationTarget ?? f.relation_model,
        currencySymbol: ann.isCurrency ? ann.currencySymbol : undefined,
        source: "model",
        collectionBlock,
        computedField: isComputedField(f) ? f : undefined,
      };
    };

    // 1. Page's own models (lexically resolved)
    for (const modelName of node.models ?? []) {
      const m = scopedModelsByName.get(modelName) ?? models.find((x) => x.name === modelName);
      const form = m ? formsByModelId[String(m.id)] : undefined;
      if (!form) continue;
      for (const f of form.fields) {
        if (isInternalPropKey(f.name) || seen.has(f.name)) continue;
        seen.add(f.name);
        out.push(buildModelPropRow(f));
      }
    }

    // 2. Parent collection block schema (if this page is a collection item)
    for (const pb of parentCollectionBlocks) {
      const cfg = parseFlatDcf(pb.config_dcf);
      if (cfg.model) {
        const m = scopedModelsByName.get(cfg.model) ?? models.find((x) => x.name === cfg.model);
        const form = m ? formsByModelId[String(m.id)] : undefined;
        if (form) {
          for (const f of form.fields) {
            if (isInternalPropKey(f.name) || seen.has(f.name)) continue;
            seen.add(f.name);
            out.push(buildModelPropRow(f, pb));
          }
        }
      }
      for (const cf of parseCollectionFields(cfg)) {
        if (isInternalPropKey(cf.name) || seen.has(cf.name)) continue;
        seen.add(cf.name);
        const dynChoices = cf.sourceCollectionId
          ? resolveDynamicSourceChoicesMobile(cf.sourceCollectionId, allNodes, blocks)
          : [];
        const isLocalComp = cf.type === "formula" || cf.type === "rollup";
        out.push({
          key: cf.name,
          widget: cf.type,
          choices: dynChoices.length > 0 ? dynChoices : cf.choices ?? [],
          choiceColors: cf.choiceColors,
          relationTarget: cf.relationTarget,
          currencySymbol: cf.currencySymbol,
          source: "collection",
          collectionBlock: pb,
          fieldSpec: cf,
          localComputedSpec: isLocalComp ? cf : undefined,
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
  }, [
    node.models,
    node.props,
    models,
    scopedModelsByName,
    formsByModelId,
    parentCollectionBlocks,
    allNodes,
    blocks,
  ]);

  const flushSave = useCallback(
    async (nextTitle: string, nextBody: string, targetNodeId = node.id, expectedVersion?: number) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const ver = expectedVersion ?? draftVersionRef.current;
      inFlightFlushRef.current = { nodeId: targetNodeId, ver };
      const omitBody =
        targetNodeId === node.id
          ? Boolean(node.body_omitted)
          : Boolean(
              latestDraftRef.current.nodeId === targetNodeId && latestDraftRef.current.bodyOmitted,
            );
      const patch: { title: string; body_md?: string } = omitBody
        ? { title: nextTitle }
        : { title: nextTitle, body_md: nextBody };
      onSaveStatusChange?.("saving");
      try {
        await onSavePatch(targetNodeId, patch);
        if (!omitBody) {
          void saveLocalPageSnapshot(server.id, server.activeVault, targetNodeId, nextTitle, nextBody);
        }
        // MOB-BUG-03: Only clear dirtyRef if no newer keystrokes arrived while save was in flight
        if (lastNodeIdRef.current === targetNodeId && draftVersionRef.current === ver) {
          dirtyRef.current = false;
        }
        onSaveStatusChange?.("saved");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || "Could not save changes.");
        onSaveStatusChange?.("error", msg);
      } finally {
        if (
          inFlightFlushRef.current?.nodeId === targetNodeId &&
          inFlightFlushRef.current?.ver === ver
        ) {
          inFlightFlushRef.current = null;
        }
      }
    },
    [node.id, node.body_omitted, server.id, server.activeVault, onSavePatch, onSaveStatusChange],
  );

  const scheduleAutosave = useCallback(
    (nextTitle: string, nextBody: string) => {
      const targetId = node.id;
      dirtyRef.current = true;
      draftVersionRef.current += 1;
      const ver = draftVersionRef.current;
      latestDraftRef.current = {
        nodeId: targetId,
        title: nextTitle,
        body: nextBody,
        bodyOmitted: Boolean(node.body_omitted),
      };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void flushSave(nextTitle, nextBody, targetId, ver);
      }, 750);
    },
    [node.id, node.body_omitted, flushSave],
  );

  const applyBodyChange = useCallback(
    (
      nextBody: string,
      recordUndoOrOpts: boolean | { recordUndo?: boolean; immediate?: boolean } = true,
    ) => {
      if (bodyUnavailable) return;
      const recordUndo =
        typeof recordUndoOrOpts === "boolean"
          ? recordUndoOrOpts
          : (recordUndoOrOpts.recordUndo ?? true);
      const immediate =
        typeof recordUndoOrOpts === "boolean"
          ? true
          : (recordUndoOrOpts.immediate ?? true);

      if (recordUndo && nextBody !== bodyDraft) {
        const stack = undoStackRef.current;
        const delta = Math.abs(nextBody.length - bodyDraft.length);
        const isBoundary =
          immediate ||
          delta > 1 ||
          (nextBody.length === bodyDraft.length + 1 &&
            countNewlines(nextBody) !== countNewlines(bodyDraft));

        if (isBoundary) {
          if (undoBurstTimerRef.current) {
            clearTimeout(undoBurstTimerRef.current);
            undoBurstTimerRef.current = null;
          }
          undoBurstActiveRef.current = false;
          if (stack[stack.length - 1] !== bodyDraft) {
            stack.push(bodyDraft);
            if (stack.length > 80) stack.shift();
          }
        } else {
          // Coalesce consecutive single-character typing bursts (~700ms window)
          if (!undoBurstActiveRef.current) {
            if (stack[stack.length - 1] !== bodyDraft) {
              stack.push(bodyDraft);
              if (stack.length > 80) stack.shift();
            }
            undoBurstActiveRef.current = true;
          }
          if (undoBurstTimerRef.current) clearTimeout(undoBurstTimerRef.current);
          undoBurstTimerRef.current = setTimeout(() => {
            undoBurstTimerRef.current = null;
            undoBurstActiveRef.current = false;
          }, 700);
        }

        redoStackRef.current = [];
        setUndoDepth(stack.length);
        setRedoDepth(0);
      }
      setBodyDraft(nextBody);
      scheduleAutosave(titleDraft, nextBody);
    },
    [bodyUnavailable, bodyDraft, titleDraft, scheduleAutosave],
  );

  const handleUndo = () => {
    const prev = undoStackRef.current.pop();
    if (prev === undefined) return;
    if (undoBurstTimerRef.current) {
      clearTimeout(undoBurstTimerRef.current);
      undoBurstTimerRef.current = null;
    }
    undoBurstActiveRef.current = false;
    redoStackRef.current.push(bodyDraft);
    setUndoDepth(undoStackRef.current.length);
    setRedoDepth(redoStackRef.current.length);
    setBodyDraft(prev);
    scheduleAutosave(titleDraft, prev);
  };

  const handleRedo = () => {
    const next = redoStackRef.current.pop();
    if (next === undefined) return;
    if (undoBurstTimerRef.current) {
      clearTimeout(undoBurstTimerRef.current);
      undoBurstTimerRef.current = null;
    }
    undoBurstActiveRef.current = false;
    undoStackRef.current.push(bodyDraft);
    setUndoDepth(undoStackRef.current.length);
    setRedoDepth(redoStackRef.current.length);
    setBodyDraft(next);
    scheduleAutosave(titleDraft, next);
  };

  const enterEditMode = () => {
    if (isCollectionPage(node)) return;
    if (bodyUnavailable) {
      Alert.alert(
        loadingBody ? "Still Loading" : "Content Unavailable Offline",
        loadingBody
          ? "Wait for the page content to finish loading before editing."
          : "This page's content hasn't been fetched yet. Reconnect and retry before editing.",
      );
      return;
    }
    if (pageLocked) {
      Alert.alert("Page Locked", pageEditPolicy.reason || "You do not have permission to edit this page.");
      return;
    }
    void Haptics.selectionAsync();
    setEditing(true);
    onEditingChange?.(true);
    setTimeout(() => bodyInputRef.current?.focus(), 60);
  };

  // Auto-enter edit mode on freshly created pages (Daily Note, Wikilink, Search/Palette Create)
  useEffect(() => {
    if (!autoEdit || isCollectionPage(node) || pageLocked || bodyUnavailable) return;
    onAutoEditConsumed?.();
    setEditing(true);
    onEditingChange?.(true);
    const timer = setTimeout(() => bodyInputRef.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, [autoEdit, node.id, pageLocked, bodyUnavailable, onAutoEditConsumed, onEditingChange]);

  const exitEditMode = async () => {
    if (savingExitRef.current) return;
    savingExitRef.current = true;
    try {
      void Haptics.selectionAsync();
      if (dirtyRef.current) {
        await flushSave(titleDraft, bodyDraft);
      }
      setEditing(false);
      setSlashMenuOpen(false);
      setSlashDismissedKey(null);
      setFormatMoreOpen(false);
      onEditingChange?.(false);
    } finally {
      savingExitRef.current = false;
    }
  };

  const updateEditorSelection = useCallback((nextSel: { start: number; end: number }) => {
    prevSelectionRef.current = nextSel;
    setSelectionTick((n) => n + 1);
    programmaticSelectionRef.current = nextSel;
    setProgrammaticSelection(nextSel);
  }, []);

  const insertSnippet = (before: string, after = "") => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const sel = prevSelectionRef.current;
    const start = Math.min(sel.start, bodyDraft.length);
    const end = Math.min(sel.end, bodyDraft.length);
    const selected = bodyDraft.slice(start, end);
    const next =
      bodyDraft.slice(0, start) + before + selected + after + bodyDraft.slice(end);
    applyBodyChange(next, { immediate: true });
    const nextCursor = start + before.length + selected.length;
    updateEditorSelection({ start: nextCursor, end: nextCursor });
  };

  const applySelectionTransform = (
    res: { text: string; selStart: number; selEnd: number },
  ) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    applyBodyChange(res.text, { immediate: true });
    updateEditorSelection({ start: res.selStart, end: res.selEnd });
  };

  // Live `/command` filter context at cursor
  const slashFilterCtx = useMemo(
    () => (editing ? getSlashFilterContext(bodyDraft, prevSelectionRef.current.start) : null),
    [editing, bodyDraft, selectionTick],
  );

  const slashTokenKey = slashFilterCtx ? String(slashFilterCtx.start) : null;
  useEffect(() => {
    if (slashTokenKey === null && slashDismissedKey !== null) {
      setSlashDismissedKey(null);
    }
  }, [slashTokenKey, slashDismissedKey]);

  const filteredSlashCommands = useMemo(() => {
    const q = (slashFilterCtx?.query ?? "").trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (cmd) =>
        cmd.id.toLowerCase().includes(q) ||
        cmd.label.toLowerCase().includes(q) ||
        cmd.desc.toLowerCase().includes(q),
    );
  }, [slashFilterCtx?.query]);

  // Live `#tag` autocomplete context & suggestions from vault nested tag tree
  const tagAutocompleteCtx = useMemo(
    () => (editing ? getTagAutocompleteContext(bodyDraft, prevSelectionRef.current.start) : null),
    [editing, bodyDraft, selectionTick],
  );

  const hasTagAutocomplete = tagAutocompleteCtx !== null;
  const allVaultTags = useMemo(() => {
    if (!editing || !hasTagAutocomplete) return [];
    const activeNodes = allNodes.filter(
      (n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n),
    );
    return flattenTagTree(extractNestedTagTree(activeNodes)).sort(
      (a, b) => b.totalCount - a.totalCount || a.fullTag.localeCompare(b.fullTag),
    );
  }, [editing, hasTagAutocomplete, allNodes]);

  const tagSuggestions = useMemo(() => {
    if (!tagAutocompleteCtx) return [];
    const q = tagAutocompleteCtx.query.trim().toLowerCase();
    return allVaultTags
      .filter((t) => !q || t.fullTag.toLowerCase().includes(q))
      .slice(0, 16);
  }, [tagAutocompleteCtx, allVaultTags]);

  const applyExpandedTemplate = useCallback(
    async (
      tpl: TrackrNode,
      tplBody: string,
      promptValues: Record<string, string>,
      insertCursor: number | null,
    ) => {
      const expanded = expandTemplateContent(tplBody, {
        title: titleDraft || node.title,
        promptValues,
      });

      let nextBody: string;
      let nextCursor: number | null = null;
      if (insertCursor !== null) {
        const pos = Math.max(0, Math.min(bodyDraft.length, insertCursor));
        nextBody = bodyDraft.slice(0, pos) + expanded.body + bodyDraft.slice(pos);
        nextCursor = pos + expanded.body.length;
      } else if (editing) {
        const sel = prevSelectionRef.current;
        const start = Math.max(0, Math.min(bodyDraft.length, sel.start));
        const end = Math.max(start, Math.min(bodyDraft.length, sel.end));
        nextBody = bodyDraft.slice(0, start) + expanded.body + bodyDraft.slice(end);
        nextCursor = start + expanded.body.length;
      } else {
        const base = (bodyDraft || "").trimEnd();
        nextBody = base ? `${base}\n\n${expanded.body}` : expanded.body;
      }

      applyBodyChange(nextBody, { immediate: true });
      if (nextCursor !== null) {
        updateEditorSelection({ start: nextCursor, end: nextCursor });
      }

      // Merge extracted frontmatter properties without clobbering populated existing values
      const existingProps = (node.props ?? {}) as Record<string, unknown>;
      const mergedProps = mergeTemplateProperties(existingProps, expanded.props);
      const propsDelta: Record<string, PropValue | null> = {};
      for (const [k, v] of Object.entries(mergedProps)) {
        if (existingProps[k] !== v) {
          if (Array.isArray(v)) {
            propsDelta[k] = v.map((item) => String(item)).join(", ");
          } else if (
            typeof v === "string" ||
            typeof v === "number" ||
            typeof v === "boolean"
          ) {
            propsDelta[k] = v;
          } else if (v !== null && v !== undefined) {
            propsDelta[k] = String(v);
          }
        }
      }

      const patchPayload: {
        body_md: string;
        props?: Record<string, PropValue | null>;
        models?: string[];
      } = { body_md: nextBody };
      if (Object.keys(propsDelta).length > 0) {
        patchPayload.props = propsDelta;
      }
      if (attachTemplateModels && (tpl.models?.length ?? 0) > 0) {
        const curModels = node.models ?? [];
        const mergedModels = Array.from(new Set([...curModels, ...tpl.models]));
        if (mergedModels.length > curModels.length) {
          patchPayload.models = mergedModels;
        }
      }

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const versionAtStart = draftVersionRef.current;
      const nodeIdAtStart = node.id;
      try {
        await onSavePatch(nodeIdAtStart, patchPayload);
        if (
          draftVersionRef.current === versionAtStart &&
          lastNodeIdRef.current === nodeIdAtStart
        ) {
          dirtyRef.current = false;
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onNotify?.(`Inserted template "${tpl.title || "Template"}"`);
      } catch (err) {
        Alert.alert("Template failed", err instanceof Error ? err.message : String(err));
      }
    },
    [
      titleDraft,
      node.id,
      node.title,
      node.props,
      node.models,
      attachTemplateModels,
      bodyDraft,
      editing,
      applyBodyChange,
      updateEditorSelection,
      onSavePatch,
      onNotify,
    ],
  );

  const handleSelectTemplate = useCallback(
    async (tpl: TrackrNode) => {
      setTemplatePickerOpen(false);
      void Haptics.selectionAsync();
      const insertCursor = pendingTemplateCursorRef.current;
      pendingTemplateCursorRef.current = null;

      let tplBody = resolveEffectiveNodeBody(tpl);
      if (tpl.body_omitted && !hasNodeBody(tpl.id, tpl.updated_at) && onHydrateNode) {
        const hydrated = await onHydrateNode(tpl.id).catch(() => null);
        if (hydrated && typeof hydrated.body_md === "string") {
          tplBody = hydrated.body_md;
        }
      }

      // If template has no body text at all, fall back to server-side structural template insertion
      if (!tplBody.trim() && onInsertTemplate) {
        if (dirtyRef.current) {
          await flushSave(
            latestDraftRef.current.title,
            latestDraftRef.current.body,
            node.id,
            draftVersionRef.current,
          );
        }
        await onInsertTemplate(node, tpl.id);
        if (attachTemplateModels && (tpl.models?.length ?? 0) > 0) {
          const curModels = node.models ?? [];
          const mergedModels = Array.from(new Set([...curModels, ...tpl.models]));
          if (mergedModels.length > curModels.length) {
            await onSavePatch(node.id, { models: mergedModels }).catch(() => {});
          }
        }
        return;
      }

      const prompts = extractTemplatePrompts(tplBody);
      if (prompts.length > 0) {
        const defaults: Record<string, string> = {};
        for (const p of prompts) defaults[p.key] = p.defaultValue;
        setTemplatePromptModal({
          tpl,
          tplBody,
          prompts,
          values: defaults,
          insertCursor,
        });
        return;
      }

      await applyExpandedTemplate(tpl, tplBody, {}, insertCursor);
    },
    [
      onHydrateNode,
      onInsertTemplate,
      flushSave,
      node,
      applyExpandedTemplate,
      attachTemplateModels,
      onSavePatch,
    ],
  );

  const executeSlashCommand = (cmd: (typeof SLASH_COMMANDS)[number]) => {
    setSlashMenuOpen(false);
    setSlashDismissedKey(null);
    const curPos = Math.min(prevSelectionRef.current.start, bodyDraft.length);
    const ctx = getSlashFilterContext(bodyDraft, curPos);
    const insertAt = ctx ? ctx.start : curPos;
    const baseBody = ctx
      ? bodyDraft.slice(0, ctx.start) + bodyDraft.slice(ctx.end)
      : bodyDraft;

    if (cmd.kind === "block") {
      if (ctx) {
        applyBodyChange(baseBody, { immediate: true });
        updateEditorSelection({ start: insertAt, end: insertAt });
      }
      setAddBlockInitialKind(cmd.blockKind ?? "collection");
      setAddBlockOpen(true);
      return;
    }

    if (cmd.kind === "photo") {
      if (ctx) {
        applyBodyChange(baseBody, { immediate: true });
        updateEditorSelection({ start: insertAt, end: insertAt });
      }
      handleAttachPhoto();
      return;
    }

    if (cmd.kind === "date") {
      const token = `@${todayIso()} `;
      const next = baseBody.slice(0, insertAt) + token + baseBody.slice(insertAt);
      applyBodyChange(next, { immediate: true });
      const nextPos = insertAt + token.length;
      updateEditorSelection({ start: nextPos, end: nextPos });
      return;
    }

    if (cmd.kind === "template") {
      if (ctx) {
        applyBodyChange(baseBody, { immediate: true });
        updateEditorSelection({ start: insertAt, end: insertAt });
      }
      pendingTemplateCursorRef.current = insertAt;
      setTemplatePickerOpen(true);
      return;
    }

    if (cmd.kind === "callout") {
      const res = insertCalloutAtCursor(baseBody, insertAt, "note");
      applyBodyChange(res.text, { immediate: true });
      updateEditorSelection({ start: res.cursor, end: res.cursor });
      return;
    }

    if (cmd.kind === "row") {
      const atLine = baseBody.slice(0, insertAt).split("\n").length - 1;
      const res = insertTextRow(
        baseBody,
        cmd.cols ?? 2,
        cmd.rows ?? 1,
        atLine,
        (id) => pageFlow.blocksById.has(id),
      );
      applyBodyChange(res.body, { immediate: true });
      onNotify?.(`Inserted ${cmd.label} layout`);
    } else if (cmd.snippet) {
      const next = baseBody.slice(0, insertAt) + cmd.snippet + baseBody.slice(insertAt);
      applyBodyChange(next, { immediate: true });
      const nextPos = insertAt + cmd.snippet.length;
      updateEditorSelection({ start: nextPos, end: nextPos });
    }
  };

  // Note Composer: open Extract to New Note modal (selection or current heading section)
  const openExtractComposer = useCallback(() => {
    const sel = prevSelectionRef.current;
    const start = Math.max(0, Math.min(bodyDraft.length, Math.min(sel.start, sel.end)));
    const end = Math.max(0, Math.min(bodyDraft.length, Math.max(sel.start, sel.end)));
    const selectedText = bodyDraft.slice(start, end).trim();

    if (editing && end > start && selectedText.length > 0) {
      const firstLine = selectedText
        .split("\n")[0]
        .replace(/^#+\s*/, "")
        .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, "")
        .trim()
        .slice(0, 60);
      setExtractModal({
        mode: "selection",
        selStart: start,
        selEnd: end,
        headingLineIndex: -1,
        title: firstLine || "Extracted Note",
        preview: selectedText.slice(0, 200),
      });
      return;
    }

    const headings = extractNoteHeadings(bodyDraft);
    if (headings.length === 0) {
      Alert.alert(
        "Nothing to Extract",
        "Select text while editing or add a Markdown heading (# Section) to extract into a new note.",
      );
      return;
    }

    // Default to heading at or immediately preceding current cursor line
    const cursorLine = editing ? bodyDraft.slice(0, start).split("\n").length - 1 : 0;
    let chosen = headings[0];
    for (const h of headings) {
      if (h.lineIndex <= cursorLine) chosen = h;
      else break;
    }
    const secPreview =
      extractHeadingSectionToNote(bodyDraft, chosen.lineIndex, chosen.text)?.extractedBody ?? "";
    setExtractModal({
      mode: "heading",
      selStart: 0,
      selEnd: 0,
      headingLineIndex: chosen.lineIndex,
      title: chosen.text,
      preview: secPreview.slice(0, 200),
    });
  }, [bodyDraft, editing]);

  const handleConfirmExtract = useCallback(async () => {
    if (!extractModal || !onCreateExtractedNote) return;
    const cleanTitle = extractModal.title.trim();
    if (!cleanTitle) {
      Alert.alert("Title required", "Enter a title for the new note.");
      return;
    }

    let updatedSourceBody = bodyDraft;
    let extractedBody = "";
    if (extractModal.mode === "selection") {
      const res = extractSelectionToNote(
        bodyDraft,
        extractModal.selStart,
        extractModal.selEnd,
        cleanTitle,
      );
      updatedSourceBody = res.updatedSourceBody;
      extractedBody = res.extractedBody;
    } else {
      const res = extractHeadingSectionToNote(
        bodyDraft,
        extractModal.headingLineIndex,
        cleanTitle,
      );
      if (!res) {
        Alert.alert("Extract failed", "Could not locate that heading section.");
        return;
      }
      updatedSourceBody = res.updatedSourceBody;
      extractedBody = res.extractedBody;
    }

    setExtractModal(null);
    try {
      const created = await onCreateExtractedNote(cleanTitle, extractedBody, node.parent_id);
      if (created) {
        applyBodyChange(updatedSourceBody, { immediate: true });
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        const versionAtStart = draftVersionRef.current;
        const nodeIdAtStart = node.id;
        await onSavePatch(nodeIdAtStart, { body_md: updatedSourceBody });
        if (
          draftVersionRef.current === versionAtStart &&
          lastNodeIdRef.current === nodeIdAtStart
        ) {
          dirtyRef.current = false;
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (err) {
      Alert.alert("Extract failed", err instanceof Error ? err.message : String(err));
    }
  }, [extractModal, onCreateExtractedNote, bodyDraft, node.id, node.parent_id, applyBodyChange, onSavePatch]);

  // Detect active `[[query` autocomplete at cursor while editing
  const wikilinkQuery = useMemo(() => {
    if (!editing) return null;
    const pos = Math.min(prevSelectionRef.current.start, bodyDraft.length);
    const before = bodyDraft.slice(Math.max(0, pos - 60), pos);
    const m = /\[\[([^\]\n]*)$/.exec(before);
    return m ? m[1] : null;
  }, [editing, selectionTick, bodyDraft]);

  // Keep autocomplete signature ref in sync so onSelectionChange skips re-renders when unchanged
  lastAutocompleteSigRef.current = editing
    ? `${slashFilterCtx ? `${slashFilterCtx.start}:${slashFilterCtx.query}` : ""}|${tagAutocompleteCtx ? `${tagAutocompleteCtx.start}:${tagAutocompleteCtx.query}` : ""}|${wikilinkQuery ?? ""}`
    : "";

  const wikilinkActive = wikilinkQuery !== null;
  const wikilinkIndex = useMemo(
    () => (wikilinkActive ? getCachedWikilinkAutocompleteIndex(allNodes) : null),
    [wikilinkActive, allNodes],
  );

  const wikilinkSuggestions = useMemo(() => {
    if (wikilinkQuery === null || !wikilinkIndex) return EMPTY_WIKILINK_SUGGESTIONS;
    return queryWikilinkSuggestions(wikilinkIndex, wikilinkQuery, node.id, bodyDraft);
  }, [wikilinkQuery, wikilinkIndex, node.id, bodyDraft]);

  // Checklist statistics & controls (debounced 300ms while editing, immediate when reading)
  const [debouncedChecklistBody, setDebouncedChecklistBody] = useState(displayBody);
  useEffect(() => {
    if (!editing) {
      setDebouncedChecklistBody(displayBody);
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedChecklistBody(displayBody);
    }, 300);
    return () => clearTimeout(timer);
  }, [displayBody, editing, node.id]);

  const effectiveChecklistBody = editing ? debouncedChecklistBody : displayBody;
  const checklistStats = useMemo(
    () => countMarkdownChecklist(effectiveChecklistBody),
    [effectiveChecklistBody],
  );

  const handleSortChecklist = () => {
    if (pageLocked || bodyUnavailable) return;
    const next = sortMarkdownChecklist(bodyDraft);
    if (next !== bodyDraft) {
      applyBodyChange(next);
      onNotify?.("Sorted unchecked tasks first");
    }
  };

  const handleClearCompletedTasks = () => {
    if (pageLocked || bodyUnavailable) return;
    const next = clearCompletedMarkdownTasks(bodyDraft);
    if (next !== bodyDraft) {
      applyBodyChange(next);
      onNotify?.("Cleared completed tasks");
    }
  };

  const findMatches = useMemo<Array<{ start: number; end: number }>>(() => {
    const q = findQuery.trim().toLowerCase();
    if (!findOpen || !q) return [];
    const hay = (bodyDraft || "").toLowerCase();
    const out: Array<{ start: number; end: number }> = [];
    let idx = 0;
    while ((idx = hay.indexOf(q, idx)) !== -1) {
      out.push({ start: idx, end: idx + q.length });
      idx += q.length;
    }
    return out;
  }, [findOpen, findQuery, bodyDraft]);

  const findMatchCount = findMatches.length;

  useEffect(() => {
    setFindMatchIndex(0);
  }, [findQuery, node.id]);

  useEffect(() => {
    if (findMatchIndex >= findMatches.length && findMatches.length > 0) {
      setFindMatchIndex(0);
    }
  }, [findMatchIndex, findMatches.length]);

  const focusFindMatch = useCallback(
    (targetIdx: number) => {
      if (findMatches.length === 0) return;
      const safeIdx = ((targetIdx % findMatches.length) + findMatches.length) % findMatches.length;
      const m = findMatches[safeIdx];
      setFindMatchIndex(safeIdx);
      void Haptics.selectionAsync();

      const totalChars = Math.max(1, bodyDraft.length);
      const lineBefore = bodyDraft.slice(0, m.start).split("\n").length - 1;
      const approxY = Math.max(0, lineBefore * Math.round(scaledFont(15, scaleFactor) * lineHeightMult) - 60);

      if (!editing && !pageLocked && !bodyUnavailable && !isCollectionPage(node) && !isCanvasPage(node)) {
        enterEditMode();
        setTimeout(() => {
          updateEditorSelection({ start: m.start, end: m.end });
          bodyInputRef.current?.focus();
          scrollViewRef.current?.scrollTo({ y: approxY, animated: true });
        }, 80);
      } else if (editing) {
        updateEditorSelection({ start: m.start, end: m.end });
        bodyInputRef.current?.focus();
        scrollViewRef.current?.scrollTo({ y: approxY, animated: true });
      } else {
        const ratio = m.start / totalChars;
        scrollViewRef.current?.scrollTo({ y: Math.max(0, Math.round(ratio * 1200)), animated: true });
      }
    },
    [findMatches, bodyDraft, scaleFactor, lineHeightMult, editing, pageLocked, bodyUnavailable, node, enterEditMode, updateEditorSelection],
  );

  const handleReplaceCurrentMatch = useCallback(() => {
    if (pageLocked || bodyUnavailable || findMatches.length === 0) return;
    const safeIdx = Math.max(0, Math.min(findMatches.length - 1, findMatchIndex));
    const m = findMatches[safeIdx];
    const next = bodyDraft.slice(0, m.start) + replaceQuery + bodyDraft.slice(m.end);
    applyBodyChange(next, { immediate: true });
    const nextSelEnd = m.start + replaceQuery.length;
    if (editing) {
      updateEditorSelection({ start: m.start, end: nextSelEnd });
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [pageLocked, bodyUnavailable, findMatches, findMatchIndex, bodyDraft, replaceQuery, applyBodyChange, editing, updateEditorSelection]);

  const handleReplaceAllMatches = useCallback(() => {
    const q = findQuery.trim();
    if (pageLocked || bodyUnavailable || !q || findMatches.length === 0) return;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const count = findMatches.length;
    const next = bodyDraft.replace(new RegExp(escaped, "gi"), () => replaceQuery);
    if (next !== bodyDraft) {
      applyBodyChange(next, { immediate: true });
      setFindMatchIndex(0);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.(`Replaced ${count} match${count === 1 ? "" : "es"}`);
    }
  }, [pageLocked, bodyUnavailable, findQuery, findMatches.length, bodyDraft, replaceQuery, applyBodyChange, onNotify]);

  const processPickedPhotoAsset = async (
    asset: ImagePicker.ImagePickerAsset,
    targetNodeId: number,
  ) => {
    setUploading(true);
    onSaveStatusChange?.("saving");
    try {
      const mime = asset.mimeType || "image/jpeg";
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const fname = asset.fileName || `photo-${Date.now()}.${ext}`;

      const insertMarkdownImage = async (altName: string, url: string) => {
        if (lastNodeIdRef.current !== targetNodeId) {
          onNotify?.(`Attached ${altName}`);
          return;
        }
        const curBody =
          latestDraftRef.current.nodeId === targetNodeId ? latestDraftRef.current.body : bodyDraft;
        const curTitle =
          latestDraftRef.current.nodeId === targetNodeId ? latestDraftRef.current.title : titleDraft;

        let nextBody: string;
        let nextCursor: number | null = null;
        if (displayEditing) {
          const pos = Math.max(0, Math.min(curBody.length, prevSelectionRef.current.start));
          const lead = pos > 0 && curBody[pos - 1] !== "\n" ? "\n" : "";
          const trail = pos < curBody.length && curBody[pos] !== "\n" ? "\n" : "";
          const snippet = `${lead}![${altName}](${url})${trail}`;
          nextBody = curBody.slice(0, pos) + snippet + curBody.slice(pos);
          nextCursor = pos + snippet.length;
        } else {
          const mdImg = `\n![${altName}](${url})\n`;
          nextBody = `${curBody}${mdImg}`;
        }

        draftVersionRef.current += 1;
        const ver = draftVersionRef.current;
        latestDraftRef.current = {
          nodeId: targetNodeId,
          title: curTitle,
          body: nextBody,
          bodyOmitted: false,
        };
        setBodyDraft(nextBody);
        if (nextCursor !== null) {
          updateEditorSelection({ start: nextCursor, end: nextCursor });
        }
        await flushSave(curTitle, nextBody, targetNodeId, ver);
      };

      if (!connected || targetNodeId < 0) {
        const staged = await stageOfflineAttachmentFile(asset.uri, fname, mime);
        await enqueueOfflineAttachment({
          attId: staged.attId,
          serverId: server.id,
          vault: server.activeVault,
          wsId: workspaceId,
          nodeId: targetNodeId,
          filename: fname,
          mimeType: mime,
          localUri: staged.localUri,
          offlineUrl: staged.offlineUrl,
        });
        await insertMarkdownImage(fname, staged.offlineUrl);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onNotify?.("Photo staged offline — will upload when connected");
        return;
      }

      const { attachment } = await trackrApi.uploadBlob(
        server,
        workspaceId,
        asset.uri,
        fname,
        mime,
        targetNodeId,
      );
      onAttachmentPresenceChange?.(targetNodeId, true);
      const cacheKey = `${server.id}::${workspaceId}::${targetNodeId}`;
      const existingCached = attachmentsCacheRef.current.get(cacheKey);
      attachmentsCacheRef.current.set(
        cacheKey,
        existingCached ? [attachment, ...existingCached.filter((a) => a.id !== attachment.id)] : [attachment],
      );
      if (lastNodeIdRef.current === targetNodeId) {
        setAttachments((prev) => [attachment, ...prev.filter((a) => a.id !== attachment.id)]);
      }
      await insertMarkdownImage(attachment.filename, attachment.url);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not upload image.";
      onSaveStatusChange?.("error", msg);
      Alert.alert("Upload failed", msg);
    } finally {
      setUploading(false);
    }
  };

  const launchPhotoSource = async (source: "camera" | "library", targetNodeId: number) => {
    if (source === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Permission needed", "Allow camera access to take a photo.");
        return;
      }
      const picked = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        quality: 0.8,
        exif: false,
      });
      if (picked.canceled || !picked.assets?.length) return;
      await processPickedPhotoAsset(picked.assets[0], targetNodeId);
    } else {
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
      await processPickedPhotoAsset(picked.assets[0], targetNodeId);
    }
  };

  const handleAttachPhoto = () => {
    setActionsOpen(false);
    if (pageLocked) {
      Alert.alert("Page Locked", pageEditPolicy.reason || "Cannot attach photo to a locked page.");
      return;
    }
    if (bodyUnavailable) {
      Alert.alert(
        "Page Not Ready",
        loadingBody
          ? "Wait for the page content to finish loading before attaching a photo."
          : "This page's content hasn't been loaded yet.",
      );
      return;
    }
    const targetNodeId = node.id;
    Alert.alert("Add Photo", "Choose a photo source", [
      {
        text: "Take Photo",
        onPress: () => void launchPhotoSource("camera", targetNodeId),
      },
      {
        text: "Choose from Library",
        onPress: () => void launchPhotoSource("library", targetNodeId),
      },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const handleToggleTask = (lineIndex: number) => {
    if (pageLocked || bodyUnavailable || lineIndex < 0) return;
    const next = toggleTaskCheckboxInMarkdown(bodyDraft, lineIndex);
    if (next === bodyDraft) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    draftVersionRef.current += 1;
    const ver = draftVersionRef.current;
    latestDraftRef.current = {
      nodeId: node.id,
      title: titleDraft,
      body: next,
      bodyOmitted: false,
    };
    dirtyRef.current = true;
    setBodyDraft(next);
    void flushSave(titleDraft, next, node.id, ver);
  };

  const handlePropUpdate = (key: string, val: PropValue | null) => {
    if (pageLocked) return;
    onSaveStatusChange?.("saving");
    void onSavePatch(node.id, { props: { [key]: val } })
      .then(() => onSaveStatusChange?.("saved"))
      .catch((err) =>
        onSaveStatusChange?.(
          "error",
          err instanceof Error ? err.message : `Could not update property "${key}".`,
        ),
      );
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
      .catch((err) =>
        onSaveStatusChange?.(
          "error",
          err instanceof Error ? err.message : `Could not rename property "${oldKey}".`,
        ),
      );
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
    const m = scopedModelsByName.get(cfg.model) ?? models.find((x) => x.name === cfg.model);
    return m ? formsByModelId[String(m.id)] ?? null : null;
  };

  const rowsForBlock = useCallback(
    (blk: PageBlock): TrackrNode[] => {
      const loaded = collectionRowsByBlockId[blk.id];
      if (loaded) return loaded;

      const cfg = parseFlatDcf(blk.config_dcf);
      const scope = (cfg.scope || "local").trim();
      const srcCols = parseCsvIds(cfg.source_collections);
      const explicitPages = parseCsvIds(cfg.source_containers || cfg.source_ids);
      const modelFilter = parseCsvStrings(cfg.models || cfg.model);
      const tag = (cfg.collection_tag || cfg.tag || "").trim();

      let list: TrackrNode[];
      if (srcCols.length > 0) {
        list = resolveCollectionBlockRows(blk, allNodes, blocks);
      } else if (explicitPages.length > 0) {
        const pageSet = new Set(explicitPages);
        list = allNodes.filter((n) => n.parent_id !== null && pageSet.has(n.parent_id));
      } else if (scope === "none") {
        list = [];
      } else if (scope === "global") {
        list = allNodes;
      } else if (scope === "subtree") {
        const { byParent } = getNodeTreeIndex(allNodes);
        const descendants: TrackrNode[] = [];
        const visited = new Set<number>();
        const queue = [blk.container_id];
        for (let head = 0; head < queue.length; head++) {
          const cid = queue[head];
          const children = byParent.get(cid);
          if (!children) continue;
          for (const child of children) {
            if (!visited.has(child.id)) {
              visited.add(child.id);
              descendants.push(child);
              queue.push(child.id);
            }
          }
        }
        list = descendants;
      } else {
        list = allNodes.filter((n) => n.parent_id === blk.container_id);
      }

      const inTemplatesSubtree =
        scope !== "global" &&
        explicitPages.length === 0 &&
        (isTemplatesFolderNode(blk.container_id) || isTemplateDescendantId(blk.container_id));

      return list.filter((n) => {
        if (isTrashedNode(n) || (!inTemplatesSubtree && isTemplateNode(n)) || isBackingList(n)) return false;
        if (pinnedTileNodeIds.has(n.id)) return false;
        if (modelFilter.length > 0 && !modelFilter.some((m) => n.models.includes(m))) return false;
        if (tag && scope === "local" && explicitPages.length === 0 && srcCols.length === 0) {
          return String(n.props?._collection ?? "") === tag;
        }
        return true;
      });
    },
    [collectionRowsByBlockId, allNodes, blocks, pinnedTileNodeIds],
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

  const toggleEditRef = useRef<() => void>(() => {});
  toggleEditRef.current = () => {
    if (editing) void exitEditMode();
    else enterEditMode();
  };

  const retrySaveRef = useRef<() => void>(() => {});
  retrySaveRef.current = () => {
    const targetId = latestDraftRef.current.nodeId === node.id ? node.id : latestDraftRef.current.nodeId;
    const nextTitle = latestDraftRef.current.nodeId === node.id ? latestDraftRef.current.title : titleDraft;
    const nextBody = latestDraftRef.current.nodeId === node.id ? latestDraftRef.current.body : bodyDraft;
    void flushSave(nextTitle, nextBody, targetId);
  };

  const getDraftContentRef = useRef<() => string>(() => "");
  getDraftContentRef.current = () => {
    const curTitle = latestDraftRef.current.nodeId === node.id ? latestDraftRef.current.title : titleDraft;
    const curBody = latestDraftRef.current.nodeId === node.id ? latestDraftRef.current.body : bodyDraft;
    return curTitle ? `# ${curTitle}\n\n${curBody}` : curBody;
  };

  useEffect(() => {
    if (!pageHeaderActionsRef) return;
    pageHeaderActionsRef.current = {
      toggleEdit: () => toggleEditRef.current(),
      openMenu: () => setActionsOpen(true),
      scrollToTop: () => {
        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
        docFlatListRef.current?.scrollToOffset({ offset: 0, animated: true });
      },
      retrySave: () => retrySaveRef.current(),
      getDraftContent: () => getDraftContentRef.current(),
    };
    return () => {
      pageHeaderActionsRef.current = null;
    };
  }, [pageHeaderActionsRef]);

  const canEditToggle = !isFullCollection && !isCanvas && !pageLocked && !expandedBlock;
  const viewerCount = presenceViewers.length;
  const singleViewerName = viewerCount === 1 ? presenceViewers[0]?.name : undefined;

  useEffect(() => {
    const nextHeader: PageHeaderState = {
      canEditToggle,
      bodyUnavailable,
      uploading,
      viewerCount,
      singleViewerName,
      titleScrolledPast: titleScrolledPastRef.current,
    };
    headerBaseStateRef.current = nextHeader;
    setPageHeaderStateStore(nextHeader);
    onHeaderStateChange?.(nextHeader);
  }, [
    onHeaderStateChange,
    canEditToggle,
    bodyUnavailable,
    uploading,
    viewerCount,
    singleViewerName,
  ]);

  // Stable callbacks for CollectionView (memo) and MarkdownView (memo)
  const handleCollectionUpdateRowProps = useCallback(
    (row: TrackrNode, patch: Record<string, PropValue | null>) => {
      void onSavePatchRef.current(row.id, { props: patch });
    },
    [],
  );
  const handleCollectionUpdateRow = useCallback(
    (
      row: TrackrNode,
      patch: { title?: string; body_md?: string; props?: Record<string, PropValue | null> },
    ) => onSavePatchRef.current(row.id, patch),
    [],
  );
  const handleCollectionEditBlock = useCallback((b: PageBlock) => setEditingBlock(b), []);

  const bodyDraftRef = useRef(bodyDraft);
  bodyDraftRef.current = bodyDraft;
  const applyBodyChangeRef = useRef(applyBodyChange);
  applyBodyChangeRef.current = applyBodyChange;
  const enterEditModeRef = useRef(enterEditMode);
  enterEditModeRef.current = enterEditMode;
  const handleToggleTaskRef = useRef(handleToggleTask);
  handleToggleTaskRef.current = handleToggleTask;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const stableEditingBlockRange = useMemo(
    () =>
      inlineBlockEdit && !pageLocked
        ? { startLine: inlineBlockEdit.startLine, endLine: inlineBlockEdit.endLine }
        : null,
    [inlineBlockEdit?.startLine, inlineBlockEdit?.endLine, pageLocked],
  );

  const handleTapMarkdownBlock = useCallback((realStart: number, realEnd: number) => {
    let baseBody = bodyDraftRef.current || "";
    const activeInline = inlineBlockEditRef.current;
    if (activeInline) {
      const prevLines = baseBody.replace(/\r\n/g, "\n").split("\n");
      prevLines.splice(
        activeInline.startLine,
        activeInline.endLine - activeInline.startLine + 1,
        ...activeInline.draft.split("\n"),
      );
      baseBody = prevLines.join("\n");
      applyBodyChangeRef.current(baseBody);
    }
    const lines = baseBody.replace(/\r\n/g, "\n").split("\n");
    const slice = lines.slice(realStart, realEnd + 1).join("\n");
    void Haptics.selectionAsync();
    setInlineBlockEdit({
      startLine: realStart,
      endLine: realEnd,
      draft: slice,
    });
  }, []);

  const handleInlineDraftSync = useCallback((nextDraft: string) => {
    if (inlineBlockEditRef.current) {
      inlineBlockEditRef.current = { ...inlineBlockEditRef.current, draft: nextDraft };
    }
  }, []);

  const handleInlineFullMarkdown = useCallback((draftText: string) => {
    const cur = inlineBlockEditRef.current;
    if (cur) {
      const lines = (bodyDraftRef.current || "").replace(/\r\n/g, "\n").split("\n");
      lines.splice(cur.startLine, cur.endLine - cur.startLine + 1, ...draftText.split("\n"));
      applyBodyChangeRef.current(lines.join("\n"));
    }
    inlineBlockEditRef.current = null;
    setInlineBlockEdit(null);
    enterEditModeRef.current();
  }, []);

  const handleInlineCancel = useCallback(() => {
    inlineBlockEditRef.current = null;
    setInlineBlockEdit(null);
  }, []);

  const handleInlineDone = useCallback((draftText: string) => {
    const cur = inlineBlockEditRef.current;
    if (cur) {
      const lines = (bodyDraftRef.current || "").replace(/\r\n/g, "\n").split("\n");
      lines.splice(cur.startLine, cur.endLine - cur.startLine + 1, ...draftText.split("\n"));
      applyBodyChangeRef.current(lines.join("\n"));
    }
    inlineBlockEditRef.current = null;
    setInlineBlockEdit(null);
    void Haptics.selectionAsync();
  }, []);

  const handleInlineCopy = useCallback((draftText: string) => {
    void Clipboard.setStringAsync(draftText);
    void Haptics.selectionAsync();
    onNotifyRef.current?.("Copied block");
  }, []);

  const pageFontProp =
    node.props?._page_font === "serif" ||
    node.props?._page_font === "mono" ||
    node.props?._page_font === "sans"
      ? (node.props._page_font as "sans" | "serif" | "mono")
      : undefined;

  const renderInlineBlockEditorStable = useMemo(() => {
    if (!inlineBlockEdit || pageLocked) return undefined;
    const initialDraft = inlineBlockEdit.draft;
    return () => (
      <InlineBlockEditorCard
        initialDraft={initialDraft}
        pageFont={pageFontProp}
        onDraftSync={handleInlineDraftSync}
        onFullMarkdown={handleInlineFullMarkdown}
        onCancel={handleInlineCancel}
        onDone={handleInlineDone}
        onCopy={handleInlineCopy}
      />
    );
  }, [
    inlineBlockEdit?.startLine,
    inlineBlockEdit?.endLine,
    inlineBlockEdit?.draft,
    pageLocked,
    pageFontProp,
    handleInlineDraftSync,
    handleInlineFullMarkdown,
    handleInlineCancel,
    handleInlineDone,
    handleInlineCopy,
  ]);

  const handleJumpToHeadingStable = useCallback(
    (slug: string) => {
      if (useVirtualizedDocRef.current) {
        const hit = findHeadingFlatListIndex(flattenedDocRef.current.headingEntries, {
          slug,
          text: slug,
        });
        if (hit) {
          docFlatListRef.current?.scrollToIndex({
            index: hit.index,
            animated: true,
            viewPosition: 0.08,
          });
          if (hit.slug !== lastReportedActiveHeadingRef.current) {
            lastReportedActiveHeadingRef.current = hit.slug;
            setActiveHeadingSlugStore(hit.slug);
            onActiveHeadingChange?.(hit.slug);
          }
        }
        return;
      }
      setHeadingFlushNonce((n) => n + 1);
      const entries = getMeasuredHeadingsAbs();
      const hit = entries.find((e) => e.slug === slug);
      const y = hit?.y ?? headingYMapRef.current[slug];
      if (typeof y === "number") {
        scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
      }
    },
    [getMeasuredHeadingsAbs, onActiveHeadingChange],
  );

  const handleToggleTaskStable = useCallback((realLine: number) => {
    handleToggleTaskRef.current(realLine);
  }, []);

  const tryScrollToHeadingTargetRef = useRef(tryScrollToHeadingTarget);
  tryScrollToHeadingTargetRef.current = tryScrollToHeadingTarget;
  const segmentHeadingHandlersRef = useRef<
    Map<
      number,
      {
        onHeadingLayout: (slug: string, relY: number) => void;
        onHeadingsMeasured: (positions: Record<string, number>) => void;
      }
    >
  >(new Map());
  const getSegmentHeadingHandlers = useCallback((idx: number) => {
    let entry = segmentHeadingHandlersRef.current.get(idx);
    if (!entry) {
      entry = {
        onHeadingLayout: (slug: string, relY: number) => {
          const segMap = segmentHeadingsRef.current[idx] ?? {};
          if (segMap[slug] !== relY) {
            segMap[slug] = relY;
            segmentHeadingsRef.current[idx] = segMap;
            measuredHeadingsCacheRef.current = null;
          }
          const absY = bodyContainerYRef.current + (segmentYMapRef.current[idx] ?? 0) + relY;
          headingYMapRef.current[slug] = absY;
          if (pendingHeadingReqRef.current) {
            tryScrollToHeadingTargetRef.current(pendingHeadingReqRef.current);
          }
        },
        onHeadingsMeasured: (positions: Record<string, number>) => {
          segmentHeadingsRef.current[idx] = { ...positions };
          measuredHeadingsCacheRef.current = null;
          const segOffset = bodyContainerYRef.current + (segmentYMapRef.current[idx] ?? 0);
          for (const [slug, relY] of Object.entries(positions)) {
            headingYMapRef.current[slug] = segOffset + relY;
          }
          if (pendingHeadingReqRef.current) {
            tryScrollToHeadingTargetRef.current(pendingHeadingReqRef.current);
          }
        },
      };
      segmentHeadingHandlersRef.current.set(idx, entry);
    }
    return entry;
  }, []);

  const { filledPropRows, emptyPropRows } = useMemo(() => {
    const filled: PropRowSpec[] = [];
    const empty: PropRowSpec[] = [];
    for (const spec of propRows) {
      if (spec.computedField || spec.localComputedSpec) {
        filled.push(spec);
        continue;
      }
      const v = node.props?.[spec.key];
      const hasVal =
        spec.widget === "checkbox"
          ? parseCheckboxValue(v)
          : v !== undefined && v !== null && String(v).trim() !== "";
      if (hasVal) filled.push(spec);
      else empty.push(spec);
    }
    return { filledPropRows: filled, emptyPropRows: empty };
  }, [propRows, node.props]);

  const lastPropsInitNodeIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (lastPropsInitNodeIdRef.current === node.id) return;
    lastPropsInitNodeIdRef.current = node.id;
    setPropsExpanded(filledPropRows.length > 0);
  }, [node.id, filledPropRows.length]);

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
    if (bodyUnavailable) return "Page content is still loading";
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
          onEditBlock={pageLocked ? undefined : (b) => setEditingBlock(b)}
        />
      );
    }

    if (kind === "metric") {
      return (
        <MetricBlockCard
          key={blk.id}
          block={blk}
          allNodes={allNodes}
          allBlocks={blocks}
          hostNodeId={node.id}
          currentUsername={server.username}
          onOpenNode={onSelectNode}
          onEditBlock={pageLocked ? undefined : (b) => setEditingBlock(b)}
        />
      );
    }

    if (kind === "query") {
      return (
        <QueryBlockCard
          key={blk.id}
          block={blk}
          allNodes={allNodes}
          allBlocks={blocks}
          hostNodeId={node.id}
          currentUsername={server.username}
          onOpenNode={onSelectNode}
          onEditBlock={pageLocked ? undefined : (b) => setEditingBlock(b)}
        />
      );
    }

    if (kind === "tasks") {
      return (
        <TasksBlockCard
          key={blk.id}
          block={blk}
          allNodes={allNodes}
          allBlocks={blocks}
          hostNode={node}
          currentUsername={server.username}
          readOnly={pageLocked || isViewer}
          onOpenNode={onSelectNode}
          onSaveBody={async (nodeId, bodyMd) => {
            await onSavePatch(nodeId, { body_md: bodyMd });
          }}
          onEditBlock={pageLocked ? undefined : (b) => setEditingBlock(b)}
        />
      );
    }

    if (kind === "form") {
      return (
        <FormBlockCard
          key={blk.id}
          block={blk}
          allNodes={allNodes}
          allBlocks={blocks}
          hostNode={node}
          server={server}
          workspaceId={workspaceId}
          formsByModel={formsByModelName}
          readOnly={pageLocked || isViewer}
          onSubmitted={onRefresh}
          onNotify={onNotify}
          onEditBlock={pageLocked ? undefined : (b) => setEditingBlock(b)}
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
          workspaceId={workspaceId}
          availableModels={scopedModels}
          formsByModel={formsByModelName}
          currentUsername={server.username}
          isViewer={isViewer}
          isVaultOwner={isVaultOwner}
          readOnly={pageLocked}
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
          onBulkUpdateRowProps={onBulkUpdateRowProps}
          onBulkMoveRows={onBulkMoveRows}
          onBulkTrashRows={onBulkTrashRows}
          onSaveSchemaAsModel={onSaveSchemaAsModel}
          onPromoteBlock={onPromoteBlock}
          onAddCollectionItem={onAddCollectionItem}
          onUpdateBlock={onUpdateBlock}
          onEditBlock={pageLocked ? undefined : (b) => setEditingBlock(b)}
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
          hostPage={node}
          rows={rowsForBlock(blk)}
          allNodes={allNodes}
          vaultMetaIndex={effectiveVaultIndex}
          allBlocks={blocks}
          availableModels={scopedModels}
          modelForm={resolveModelFormForBlock(blk)}
          formsByModel={formsByModelName}
          server={server}
          workspaceId={workspaceId}
          currentUsername={server.username}
          isVaultOwner={isVaultOwner}
          isViewer={isViewer}
          compact
          runningAutomationKey={runningAutomationKey}
          onExpandCollection={onExpandBlock ? () => onExpandBlock(blk.id) : undefined}
          onOpenRow={onSelectNode}
          onOpenRowNewTab={onOpenNodeNewTab}
          onUpdateRowProps={(row, patch) => void onSavePatch(row.id, { props: patch })}
          onUpdateRow={(row, patch) => onSavePatch(row.id, patch)}
          onRunRowAutomation={onRunRowAutomation}
          onRunBulkAutomation={onRunBulkAutomation}
          onBulkUpdateRowProps={onBulkUpdateRowProps}
          onBulkMoveRows={onBulkMoveRows}
          onBulkTrashRows={onBulkTrashRows}
          onSaveSchemaAsModel={onSaveSchemaAsModel}
          onPromoteBlock={onPromoteBlock}
          onUpdateBlock={onUpdateBlock}
          onEditBlock={pageLocked ? undefined : (b) => setEditingBlock(b)}
          onTrashRow={onTrashNode}
          onEnsureNodeBody={onEnsureNodeBody}
          onEnsureNodeBodies={onEnsureNodeBodies}
          onHydrateNode={onHydrateNode}
          rowsForBlock={rowsForBlock}
          hasLoadedCollectionRows={hasLoadedCollectionRows}
          onLoadCollectionRows={onLoadCollectionRows}
          resolveModelFormForBlock={resolveModelFormForBlock}
          onAddItem={onAddCollectionItem}
        />
      );
    }

    return null;
  };

  const renderBlockRow = (
    row: BlockRow,
    rowIdx: number,
    lead: number,
    cellIds: Map<RowText, number>,
  ) => {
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

    // v0.21.1–v0.21.4 Multi-column / multi-row pure-text (or mixed) layout
    const pureText = isPureTextRow(row);
    const hasMultiCols = row.length > 1;
    const useSideBySide = isWideLayout && hasMultiCols && pureText;
    const firstCellId = (() => {
      for (const c of row) {
        for (const it of c.items) {
          if (isTextItem(it)) return cellIds.get(it) ?? null;
        }
      }
      return null;
    })();

    return (
      <View
        key={`row-stack-${rowIdx}`}
        style={[
          styles.rowStack,
          pureText && {
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.border,
            borderRadius: 10,
            padding: 8,
            backgroundColor: theme.bgCard,
          },
        ]}
      >
        {pureText && !pageLocked && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
              paddingBottom: 6,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.border,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textMuted }}>
              {row.length} col{row.length === 1 ? "" : "s"} · {row.map((c) => c.w).join("/")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {row.length < 4 && firstCellId !== null && (
                <Pressable
                  style={[styles.layoutMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  onPress={() => {
                    const res = addTextCell(bodyDraft, firstCellId, (id) => pageFlow.blocksById.has(id));
                    applyBodyChange(res.body);
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "600", color: theme.accent }}>+ Col</Text>
                </Pressable>
              )}
              {row.length > 1 && (
                <Pressable
                  style={[styles.layoutMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    const valid = (id: number) => pageFlow.blocksById.has(id);
                    const widths = row.map((c) => c.w);
                    if (row.length === 2) {
                      const nextPair: [number, number] =
                        widths[0] === 6 && widths[1] === 6
                          ? [4, 8]
                          : widths[0] === 4 && widths[1] === 8
                            ? [8, 4]
                            : [6, 6];
                      applyBodyChange(resizeRowColumns(bodyDraft, lead, 0, nextPair[0], nextPair[1], valid));
                    } else if (row.length === 3) {
                      if (widths[0] === 4 && widths[1] === 4 && widths[2] === 4) {
                        const s1 = resizeRowColumns(bodyDraft, lead, 0, 6, 2, valid);
                        applyBodyChange(resizeRowColumns(s1, lead, 1, 3, 3, valid));
                      } else if (widths[0] === 6 && widths[1] === 3 && widths[2] === 3) {
                        applyBodyChange(resizeRowColumns(bodyDraft, lead, 0, 3, 6, valid));
                      } else if (widths[0] === 3 && widths[1] === 6 && widths[2] === 3) {
                        applyBodyChange(resizeRowColumns(bodyDraft, lead, 1, 3, 6, valid));
                      } else {
                        applyBodyChange(equalizeRow(bodyDraft, lead, valid));
                      }
                    } else {
                      if (widths[0] === 3 && widths[1] === 3) {
                        applyBodyChange(resizeRowColumns(bodyDraft, lead, 0, 4, 2, valid));
                      } else if (widths[0] === 4 && widths[1] === 2) {
                        const eq = equalizeRow(bodyDraft, lead, valid);
                        applyBodyChange(resizeRowColumns(eq, lead, 2, 4, 2, valid));
                      } else {
                        applyBodyChange(equalizeRow(bodyDraft, lead, valid));
                      }
                    }
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "600", color: theme.accent }}>
                    {row.length === 2
                      ? row[0].w === 6
                        ? "1/3 · 2/3"
                        : row[0].w === 4
                          ? "2/3 · 1/3"
                          : "1/2 · 1/2"
                      : "Ratio"}
                  </Text>
                </Pressable>
              )}
              {row.length > 1 && (
                <Pressable
                  style={[styles.layoutMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  onPress={() => {
                    const next = equalizeRow(bodyDraft, lead, (id) => pageFlow.blocksById.has(id));
                    applyBodyChange(next);
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }}>Equalize</Text>
                </Pressable>
              )}
            </View>
          </View>
        )}

        <View
          style={
            useSideBySide
              ? { flexDirection: "row", alignItems: "flex-start", gap: 10 }
              : { gap: 8 }
          }
        >
          {row.map((col, ci) => (
            <View
              key={`col-${ci}`}
              style={[
                styles.rowStackCol,
                useSideBySide && { flex: Math.max(1, col.w), minWidth: 0 },
                pureText &&
                  !useSideBySide && {
                    borderLeftWidth: 2,
                    borderLeftColor: theme.accentBorder,
                    paddingLeft: 8,
                  },
              ]}
            >
              {pureText && hasMultiCols && (
                <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textDim }}>
                  Column {ci + 1} ({col.w}/12)
                </Text>
              )}
              {col.items.map((item, ii) => {
                if (isTextItem(item)) {
                  const cid = cellIds.get(item) ?? null;
                  return (
                    <View
                      key={`txt-${ci}-${ii}`}
                      style={[
                        pureText && {
                          borderRadius: 8,
                          padding: 8,
                          backgroundColor: theme.bg,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: theme.border,
                          gap: 6,
                        },
                      ]}
                    >
                      <Pressable
                        onPress={() => {
                          if (pageLocked) return;
                          if (cid !== null) {
                            setEditingTextCell({ cellId: cid, text: item.text });
                          } else {
                            enterEditMode();
                          }
                        }}
                      >
                        {item.text.trim() ? (
                          <MarkdownView
                            text={item.text}
                            server={server}
                            allNodes={allNodes}
                            _resolvedLinkSet={effectiveVaultIndex.resolvedLinkSet}
                            currentNode={node}
                            onHydrateNode={onHydrateNode}
                            sourceLines={item.sourceLines}
                            onToggleTask={
                              !pageLocked && !bodyUnavailable ? handleToggleTask : undefined
                            }
                            onOpenNode={onSelectNode}
                            onOpenWikilink={onOpenWikilink}
                            onOpenTag={onOpenTag}
                            onSaveSyncedBody={pageLocked || isViewer ? undefined : onSaveSyncedBody}
                          />
                        ) : (
                          <Text style={{ fontSize: 13, color: theme.textDim, fontStyle: "italic" }}>
                            Tap to edit cell...
                          </Text>
                        )}
                      </Pressable>
                      {pureText && !pageLocked && cid !== null && (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                          <Pressable onPress={() => setEditingTextCell({ cellId: cid, text: item.text })}>
                            <Text style={{ fontSize: 11, color: theme.accent, fontWeight: "600" }}>Edit</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              const res = addTextCellBelow(bodyDraft, cid, (id) => pageFlow.blocksById.has(id));
                              applyBodyChange(res.body);
                            }}
                          >
                            <Text style={{ fontSize: 11, color: theme.textSoft, fontWeight: "600" }}>+ Below</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              const next = removeTextCell(bodyDraft, cid, (id) => pageFlow.blocksById.has(id));
                              applyBodyChange(next);
                            }}
                          >
                            <Text style={{ fontSize: 11, color: theme.err, fontWeight: "600" }}>Remove</Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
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
      </View>
    );
  };

  const renderInlineProperties = () => {
    if (propRows.length === 0) return null;
    const allEmpty = filledPropRows.length === 0;
    const visibleSpecs =
      showEmptyProps || allEmpty ? propRows : filledPropRows;
    const hiddenEmptyCount = showEmptyProps || allEmpty ? 0 : emptyPropRows.length;

    const renderCompactRichValue = (spec: PropRowSpec, rawVal: PropValue | undefined) => {
      const str = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : "";
      const openEditor = () => {
        if (pageLocked) return;
        void Haptics.selectionAsync();
        setRichPropEditSpec(spec);
      };

      if (spec.widget === "date") {
        const display = str ? formatPeekDateDisplay(str) : "";
        return (
          <Pressable disabled={pageLocked} style={styles.propRichValRow} onPress={openEditor}>
            <Text
              style={[
                styles.propRichValTxt,
                { color: display ? theme.text : theme.textDim },
              ]}
              numberOfLines={1}
            >
              {display || "Empty"}
            </Text>
          </Pressable>
        );
      }

      if (spec.widget === "currency") {
        const display = str ? formatPageCurrencyInline(rawVal, spec.currencySymbol || "$") : "";
        return (
          <Pressable disabled={pageLocked} style={styles.propRichValRow} onPress={openEditor}>
            <Text
              style={[
                styles.propRichValTxt,
                { color: display ? theme.text : theme.textDim },
              ]}
              numberOfLines={1}
            >
              {display || "Empty"}
            </Text>
          </Pressable>
        );
      }

      if (spec.widget === "rating") {
        const n = Math.max(0, Math.min(5, Math.round(Number(rawVal) || 0)));
        return (
          <Pressable disabled={pageLocked} style={styles.propRichValRow} onPress={openEditor}>
            {n > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                {[1, 2, 3, 4, 5].map((i) => (
                  <IconStar
                    key={i}
                    size={13}
                    color={i <= n ? theme.warn : theme.textDim}
                    filled={i <= n}
                  />
                ))}
              </View>
            ) : (
              <Text style={[styles.propPlaceholder, { color: theme.textDim }]}>Empty</Text>
            )}
          </Pressable>
        );
      }

      if (spec.widget === "progress") {
        const hasNum = str !== "" && Number.isFinite(Number(rawVal));
        const pct = hasNum ? Math.max(0, Math.min(100, Math.round(Number(rawVal)))) : null;
        return (
          <Pressable disabled={pageLocked} style={styles.propRichValRow} onPress={openEditor}>
            {pct !== null ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                <View
                  style={{
                    flex: 1,
                    maxWidth: 110,
                    height: 5,
                    borderRadius: 999,
                    backgroundColor: theme.bgElevated,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      width: `${pct}%`,
                      height: "100%",
                      borderRadius: 999,
                      backgroundColor: pct >= 100 ? theme.ok : theme.accent,
                    }}
                  />
                </View>
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.textSoft }}>
                  {pct}%
                </Text>
              </View>
            ) : (
              <Text style={[styles.propPlaceholder, { color: theme.textDim }]}>Empty</Text>
            )}
          </Pressable>
        );
      }

      if (spec.widget === "relation") {
        const ids = parsePageRelationIds(rawVal);
        const linkedNodes = ids
          .map((id) => nodesById.get(id))
          .filter((n): n is TrackrNode => Boolean(n && !isTrashedNode(n)));
        return (
          <Pressable disabled={pageLocked} style={styles.propSelectTap} onPress={openEditor}>
            {linkedNodes.length > 0 ? (
              <View style={styles.propPillsWrap}>
                {linkedNodes.map((ln) => (
                  <Pressable
                    key={ln.id}
                    style={[
                      styles.propRelChip,
                      { backgroundColor: theme.pillBg, borderColor: theme.border },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onSelectNode(ln);
                    }}
                  >
                    <Text style={[styles.propRelChipTxt, { color: theme.accent }]} numberOfLines={1}>
                      ↗ {ln.title || "Untitled"}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <Text style={[styles.propPlaceholder, { color: theme.textDim }]}>Empty</Text>
            )}
          </Pressable>
        );
      }

      // url / email / phone: clean single-line tap-to-edit (tap link icon to open)
      const openExternal = () => {
        if (!str) return;
        const target =
          spec.widget === "email"
            ? `mailto:${str}`
            : spec.widget === "phone"
              ? `tel:${str}`
              : /^https?:\/\//i.test(str)
                ? str
                : `https://${str}`;
        void openSafeExternalUrl(target);
      };
      return (
        <View style={styles.propRichValRow}>
          <Pressable
            disabled={pageLocked}
            style={{ flex: 1, minWidth: 0, paddingVertical: 4 }}
            onPress={openEditor}
          >
            <Text
              style={[
                styles.propRichValTxt,
                { color: str ? theme.accent : theme.textDim },
              ]}
              numberOfLines={1}
            >
              {str || "Empty"}
            </Text>
          </Pressable>
          {str ? (
            <Pressable hitSlop={8} onPress={openExternal} style={{ padding: 4 }}>
              <IconExternalLink size={13} color={theme.textMuted} />
            </Pressable>
          ) : null}
        </View>
      );
    };

    return (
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
              Properties
            </Text>
            {!propsExpanded && (
              <Text style={[styles.propsCountHint, { color: theme.textDim }]}>
                {filledPropRows.length}/{propRows.length}
              </Text>
            )}
          </Pressable>
        </View>

        {propsExpanded && (
          <View style={styles.propsBody}>
            {visibleSpecs.map((spec) => {
              const rawVal = node.props?.[spec.key];
              const isTagsField = isTagPropKey(spec.key);
              const canInspect =
                !pageLocked &&
                (spec.source === "custom" ||
                  (spec.source === "collection" && Boolean(spec.collectionBlock && onUpdateBlock)) ||
                  (rawVal !== undefined && rawVal !== null && rawVal !== ""));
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
                    <View style={styles.propIconSlot}>
                      {renderPagePropIcon(spec, theme.textDim)}
                    </View>
                    <Text style={[styles.propKeyTxt, { color: theme.textMuted }]} numberOfLines={1}>
                      {spec.key}
                    </Text>
                  </Pressable>
                  <View style={styles.propValCol}>
                    {spec.computedField || spec.localComputedSpec ? (
                      (() => {
                        const comp = spec.computedField
                          ? evaluateComputedField(
                              node,
                              spec.computedField,
                              allNodes,
                              formsByModelName,
                              server.username,
                            )
                          : spec.localComputedSpec
                            ? evaluateLocalFieldSpec(
                                node,
                                spec.localComputedSpec,
                                allNodes,
                                formsByModelName,
                                server.username,
                              )
                            : null;
                        const isRollup =
                          comp?.kind === "rollup" || spec.localComputedSpec?.type === "rollup";
                        const pct =
                          !comp?.error && typeof comp?.percent === "number" && Number.isFinite(comp.percent)
                            ? Math.max(0, Math.min(100, Math.round(comp.percent)))
                            : null;
                        return (
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                              paddingVertical: 4,
                              flexWrap: "wrap",
                            }}
                          >
                            <View
                              style={{
                                paddingHorizontal: 5,
                                paddingVertical: 1,
                                borderRadius: 4,
                                backgroundColor: comp?.error ? theme.errBg : theme.accentBg,
                                borderWidth: StyleSheet.hairlineWidth,
                                borderColor: comp?.error ? theme.err : theme.accentBorder,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: "700",
                                  color: comp?.error ? theme.err : theme.accent,
                                }}
                              >
                                {isRollup ? "Σ" : "ƒ"}
                              </Text>
                            </View>
                            {pct !== null ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 80 }}>
                                <View
                                  style={{
                                    flex: 1,
                                    maxWidth: 110,
                                    height: 6,
                                    borderRadius: 999,
                                    backgroundColor: theme.bgElevated,
                                    overflow: "hidden",
                                  }}
                                >
                                  <View
                                    style={{
                                      width: `${pct}%`,
                                      height: "100%",
                                      borderRadius: 999,
                                      backgroundColor: pct >= 100 ? theme.ok : theme.accent,
                                    }}
                                  />
                                </View>
                                <Text
                                  style={{
                                    fontSize: 12.5,
                                    fontWeight: "600",
                                    color: theme.textSoft,
                                  }}
                                >
                                  {comp?.display || `${pct}%`}
                                </Text>
                              </View>
                            ) : (
                              <Text
                                style={{
                                  fontSize: 13.5,
                                  fontWeight: "600",
                                  color: comp?.error ? theme.err : theme.accent,
                                  flexShrink: 1,
                                }}
                              >
                                {comp?.error ? `! ${comp.error}` : comp?.display || "—"}
                              </Text>
                            )}
                          </View>
                        );
                      })()
                    ) : spec.widget === "checkbox" ? (
                      <Pressable
                        disabled={pageLocked}
                        style={[styles.propCheckTap, pageLocked && { opacity: 0.7 }]}
                        onPress={() => {
                          if (pageLocked) return;
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          handlePropUpdate(spec.key, !parseCheckboxValue(rawVal));
                        }}
                      >
                        {parseCheckboxValue(rawVal) ? (
                          <IconCheckSquare size={17} color={theme.accent} />
                        ) : (
                          <IconSquare size={17} color={theme.textMuted} />
                        )}
                      </Pressable>
                    ) : spec.widget === "select" || spec.widget === "multiselect" ? (
                      <Pressable
                        disabled={pageLocked}
                        style={styles.propSelectTap}
                        onPress={() => {
                          if (pageLocked) return;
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
                                const linkedTarget = extractWikilinkTarget(tok);
                                const displayTok = stripWikilinkBrackets(tok);
                                if (linkedTarget) {
                                  return (
                                    <Pressable
                                      key={tok}
                                      style={[
                                        styles.propPill,
                                        { backgroundColor: c.bg, borderColor: c.border },
                                      ]}
                                      onPress={() => {
                                        const low = linkedTarget.toLowerCase();
                                        const match = effectiveVaultIndex.byTitleLower.get(low);
                                        if (match) onSelectNode(match);
                                        else onOpenWikilink(linkedTarget);
                                      }}
                                    >
                                      <Text style={[styles.propPillTxt, { color: c.fg }]}>
                                        ↗ {displayTok}
                                      </Text>
                                    </Pressable>
                                  );
                                }
                                if (isTagsField) {
                                  const cleanTag = displayTok.replace(/^#/, "");
                                  return (
                                    <View
                                      key={tok}
                                      style={[
                                        styles.propTagPill,
                                        { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                                      ]}
                                    >
                                      <Text style={[styles.propTagPillTxt, { color: theme.accent }]}>
                                        #{cleanTag}
                                      </Text>
                                    </View>
                                  );
                                }
                                return (
                                  <View
                                    key={tok}
                                    style={[
                                      styles.propPill,
                                      { backgroundColor: c.bg, borderColor: c.border },
                                    ]}
                                  >
                                    <Text style={[styles.propPillTxt, { color: c.fg }]}>
                                      {displayTok}
                                    </Text>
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
                      spec.widget === "phone" ||
                      spec.widget === "date" ||
                      spec.widget === "relation" ? (
                      renderCompactRichValue(spec, rawVal)
                    ) : (
                      <TextInput
                        key={`${node.id}-${spec.key}-${String(rawVal ?? "")}`}
                        style={[styles.propInlineInput, { color: theme.text }]}
                        editable={!pageLocked}
                        defaultValue={rawVal !== undefined && rawVal !== null ? String(rawVal) : ""}
                        placeholder="Empty"
                        placeholderTextColor={theme.textDim}
                        keyboardType={spec.widget === "number" ? "numeric" : "default"}
                        keyboardAppearance={theme.mode}
                        onEndEditing={(e) => {
                          if (pageLocked) return;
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

            <View style={styles.propsFooterRow}>
              {!pageLocked && (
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
                  <IconPlus size={12} color={theme.textDim} />
                  <Text style={[styles.addPropTriggerTxt, { color: theme.textDim }]}>
                    Add property
                  </Text>
                </Pressable>
              )}

              {hiddenEmptyCount > 0 && (
                <Pressable
                  style={styles.propEmptyToggle}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setShowEmptyProps(true);
                  }}
                >
                  <Text style={[styles.propEmptyToggleTxt, { color: theme.textDim }]}>
                    +{hiddenEmptyCount} empty
                  </Text>
                </Pressable>
              )}

              {showEmptyProps && emptyPropRows.length > 0 && filledPropRows.length > 0 && (
                <Pressable
                  style={styles.propEmptyToggle}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setShowEmptyProps(false);
                  }}
                >
                  <Text style={[styles.propEmptyToggleTxt, { color: theme.textDim }]}>
                    Hide empty
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        )}
      </View>
    );
  };

  const smallTextProp = node.props?._small_text === "true";

  const canPotentiallyVirtualizeDoc =
    !displayEditing &&
    !isFullCollection &&
    !expandedBlock &&
    !isCanvas &&
    !bodyPendingLoad &&
    !(!displayBody && node.body_omitted);

  const flattenedDoc = useMemo(() => {
    if (!canPotentiallyVirtualizeDoc) return EMPTY_FLATTENED_DOC;
    // Fast O(L) line-count pre-check: a note with <= 60 lines cannot exceed 60 MdBlocks
    let roughLines = 0;
    for (let i = 0; i < pageFlow.segments.length; i += 1) {
      const seg = pageFlow.segments[i];
      if (seg.kind === "row") {
        roughLines += 1;
      } else {
        const t = seg.text;
        let nl = 1;
        for (let j = 0; j < t.length; j += 1) {
          if (t.charCodeAt(j) === 10) nl += 1;
        }
        roughLines += nl;
      }
      if (roughLines > VIRTUALIZED_DOC_BLOCK_THRESHOLD) break;
    }
    if (roughLines <= VIRTUALIZED_DOC_BLOCK_THRESHOLD) return EMPTY_FLATTENED_DOC;
    return flattenPageSegmentsForFlatList(pageFlow.segments, {
      collapsedHeadings: docCollapsedHeadings,
      server,
    });
  }, [canPotentiallyVirtualizeDoc, pageFlow.segments, docCollapsedHeadings, server]);

  const useVirtualizedDoc =
    canPotentiallyVirtualizeDoc &&
    flattenedDoc.totalBlocks > VIRTUALIZED_DOC_BLOCK_THRESHOLD;

  useVirtualizedDocRef.current = useVirtualizedDoc;
  flattenedDocRef.current = flattenedDoc;

  const docMdCtx = useMarkdownRenderContext({
    allNodes,
    resolvedLinkSet: effectiveVaultIndex.resolvedLinkSet,
    pageFont: pageFontProp,
    smallText: smallTextProp,
    onJumpToHeading: handleJumpToHeadingStable,
    onOpenWikilink,
    onOpenTag,
  });

  const docSegToggleHandlersRef = useRef<
    Map<
      number,
      {
        onToggleHeadingFold: (bIdx: number) => void;
        onToggleDetails: (bIdx: number, nextOpen: boolean) => void;
      }
    >
  >(new Map());
  const getDocSegToggleHandlers = useCallback((segIdx: number) => {
    let entry = docSegToggleHandlersRef.current.get(segIdx);
    if (!entry) {
      entry = {
        onToggleHeadingFold: (bIdx: number) => {
          const k = `${segIdx}:${bIdx}`;
          setDocCollapsedHeadings((prev) => ({ ...prev, [k]: !prev[k] }));
        },
        onToggleDetails: (bIdx: number, nextOpen: boolean) => {
          const k = `${segIdx}:${bIdx}`;
          setDocToggleOpenMap((prev) => ({ ...prev, [k]: nextOpen }));
        },
      };
      docSegToggleHandlersRef.current.set(segIdx, entry);
    }
    return entry;
  }, []);

  const onActiveHeadingChangeRef = useRef(onActiveHeadingChange);
  onActiveHeadingChangeRef.current = onActiveHeadingChange;
  const docViewabilityConfigRef = useRef({ itemVisiblePercentThreshold: 15, minimumViewTime: 60 });
  const onDocViewableItemsChangedRef = useRef(
    ({ viewableItems }: { viewableItems: Array<{ index?: number | null }> }) => {
      if (!useVirtualizedDocRef.current) return;
      const headings = flattenedDocRef.current.headingEntries;
      if (headings.length === 0) return;
      let minIdx = Number.POSITIVE_INFINITY;
      for (const vt of viewableItems) {
        if (typeof vt.index === "number" && vt.index < minIdx) {
          minIdx = vt.index;
        }
      }
      if (!Number.isFinite(minIdx)) return;
      let activeSlug = headings[0].slug;
      for (const h of headings) {
        if (h.index <= minIdx) {
          activeSlug = h.slug;
        } else {
          break;
        }
      }
      if (activeSlug !== lastReportedActiveHeadingRef.current) {
        lastReportedActiveHeadingRef.current = activeSlug;
        setActiveHeadingSlugStore(activeSlug);
        onActiveHeadingChangeRef.current?.(activeSlug);
      }
    },
  );

  const renderBlockRowRef = useRef(renderBlockRow);
  renderBlockRowRef.current = renderBlockRow;

  const renderDocFlatListItem = useCallback(
    ({ item }: { item: VirtualizedDocItem }) => {
      if (item.kind === "embed-row") {
        const seg = item.segment;
        return <>{renderBlockRowRef.current(seg.row, item.segIdx, seg.lead, seg.cellIds)}</>;
      }
      if (item.kind === "md-footnotes") {
        return (
          <MarkdownFootnotesSection
            footnotes={item.footnotes}
            fontFamilyStyle={docMdCtx.fontFamilyStyle}
            scaleFactor={docMdCtx.scaleFactor}
            renderInline={docMdCtx.renderInline}
          />
        );
      }
      const { block, segIdx, bIdx, segText, sourceLines, segBlocks } = item;
      const range =
        "startLine" in block && "endLine" in block
          ? mapDocBlockRange(sourceLines, block.startLine, block.endLine)
          : null;
      const isEditing = Boolean(
        stableEditingBlockRange &&
          renderInlineBlockEditorStable &&
          range &&
          range[0] === stableEditingBlockRange.startLine &&
          range[1] === stableEditingBlockRange.endLine,
      );
      const toggleKey = `${segIdx}:${bIdx}`;
      const isToggleOpen =
        block.type === "toggle" ? (docToggleOpenMap[toggleKey] ?? block.defaultOpen) : false;
      const handlers = getDocSegToggleHandlers(segIdx);

      return (
        <MarkdownBlockRow
          block={block}
          bIdx={bIdx}
          allBlocks={block.type === "toc" ? segBlocks : EMPTY_MD_BLOCKS}
          text={block.type === "transclusion" ? segText : ""}
          server={server}
          allNodes={allNodes}
          currentNode={node}
          sourceLines={sourceLines}
          resolvedLinkSet={docMdCtx.resolvedLinkSet}
          galleryImages={
            block.type === "image" ? flattenedDoc.galleryImages : EMPTY_LIGHTBOX_IMAGES
          }
          pageFont={pageFontProp}
          smallText={smallTextProp}
          _nestDepth={0}
          fontFamilyStyle={docMdCtx.fontFamilyStyle}
          bodyTextStyle={docMdCtx.bodyTextStyle}
          bodyLineHeight={docMdCtx.bodyLineHeight}
          quoteTextStyle={docMdCtx.quoteTextStyle}
          scaleFactor={docMdCtx.scaleFactor}
          lineHeightMult={docMdCtx.lineHeightMult}
          isEditing={isEditing}
          isHeadingFoldable={item.isHeadingFoldable}
          isHeadingCollapsed={item.isHeadingCollapsed}
          isToggleOpen={isToggleOpen}
          rangeStart={range ? range[0] : null}
          rangeEnd={range ? range[1] : null}
          editingBlockRange={isEditing || block.type === "toggle" ? stableEditingBlockRange : null}
          renderInlineBlockEditor={
            isEditing || block.type === "toggle" ? renderInlineBlockEditorStable : undefined
          }
          renderInline={docMdCtx.renderInline}
          onToggleHeadingFold={handlers.onToggleHeadingFold}
          onToggleDetails={handlers.onToggleDetails}
          onHeadingMeasured={NOOP_HEADING_MEASURED}
          hasHeadingMeasureListener={false}
          onOpenLightbox={setDocLightboxState}
          onOpenNode={onSelectNode}
          onOpenWikilink={onOpenWikilink}
          onOpenTag={onOpenTag}
          onJumpToHeading={handleJumpToHeadingStable}
          onHydrateNode={onHydrateNode}
          onSaveSyncedBody={pageLocked || isViewer ? undefined : onSaveSyncedBody}
          onToggleTask={pageLocked ? undefined : handleToggleTaskStable}
          onTapBlock={pageLocked ? undefined : handleTapMarkdownBlock}
        />
      );
    },
    [
      docMdCtx,
      stableEditingBlockRange,
      renderInlineBlockEditorStable,
      docToggleOpenMap,
      getDocSegToggleHandlers,
      server,
      allNodes,
      node,
      flattenedDoc.galleryImages,
      pageFontProp,
      smallTextProp,
      onSelectNode,
      onOpenWikilink,
      onOpenTag,
      handleJumpToHeadingStable,
      onHydrateNode,
      pageLocked,
      isViewer,
      onSaveSyncedBody,
      handleToggleTaskStable,
      handleTapMarkdownBlock,
    ],
  );

  const quickCaptureParentTitle = useMemo(() => {
    if (!isQuickCapture || node.parent_id == null) return "Top level";
    return allNodes.find((n) => n.id === node.parent_id)?.title || "Folder";
  }, [isQuickCapture, node.parent_id, allNodes]);

  // Memoize pageHeaderEl so state updates in modals, sheets, or virtualized body blocks
  // do not recreate the entire cover/title/properties/agenda header subtree.
  const pageHeaderEl = useMemo(() => {
    const rawCover = typeof node.props?.cover === "string" ? node.props.cover.trim() : "";
    const rawIcon = typeof node.props?.icon === "string" ? node.props.icon.trim() : "";
    const gradPreset = rawCover.startsWith("gradient:")
      ? (COVER_GRADIENTS.find((g) => g.id === rawCover) ?? null)
      : null;
    const coverSource = !gradPreset && rawCover ? authenticatedImageSource(server, rawCover) : null;

    return (
      <View style={{ gap: 8 }}>
        {/* Quiet Borderless Daily Note Prev / Next Bar */}
        {adjacentDailyTitles && onOpenOrCreatePeriodicNote && (
          <View style={styles.dailyNavRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open yesterday ${adjacentDailyTitles.yesterday}`}
              hitSlop={8}
              style={styles.dailyNavBtn}
              onPress={() => {
                void Haptics.selectionAsync();
                void onOpenOrCreatePeriodicNote(adjacentDailyTitles.yesterday, {
                  body_md: `## ${adjacentDailyTitles.yesterday}\n\n- [ ] `,
                  props: { date: adjacentDailyTitles.yesterday },
                });
              }}
            >
              <Text style={[styles.dailyNavTxt, { color: theme.textMuted }]}>
                ← Yesterday
              </Text>
              <Text style={[styles.dailyNavDate, { color: theme.textDim }]}>
                {adjacentDailyTitles.yesterday}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open tomorrow ${adjacentDailyTitles.tomorrow}`}
              hitSlop={8}
              style={styles.dailyNavBtn}
              onPress={() => {
                void Haptics.selectionAsync();
                void onOpenOrCreatePeriodicNote(adjacentDailyTitles.tomorrow, {
                  body_md: `## ${adjacentDailyTitles.tomorrow}\n\n- [ ] `,
                  props: { date: adjacentDailyTitles.tomorrow },
                });
              }}
            >
              <Text style={[styles.dailyNavDate, { color: theme.textDim }]}>
                {adjacentDailyTitles.tomorrow}
              </Text>
              <Text style={[styles.dailyNavTxt, { color: theme.textMuted }]}>
                Tomorrow →
              </Text>
            </Pressable>
          </View>
        )}

        {/* Page Cover Banner & Optional Icon Badge */}
        {rawCover && (gradPreset || coverSource) ? (
          <Pressable
            disabled={pageLocked}
            style={[styles.coverBanner, { borderColor: theme.border }]}
            onPress={() => {
              if (!pageLocked) setCoverSheetOpen(true);
            }}
          >
            {gradPreset ? (
              <CoverGradientSvg preset={gradPreset} height={96} />
            ) : coverSource ? (
              <CachedAuthImage
                source={coverSource}
                alt="Cover"
                style={{ width: "100%", height: 96 }}
                resizeMode="cover"
                resizeMethod="resize"
              />
            ) : null}
          </Pressable>
        ) : null}

        {pageLocked && (
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 8,
              backgroundColor: theme.warnBg,
              borderWidth: 1,
              borderColor: theme.warn,
            }}
          >
            <Text style={{ fontSize: 12, color: theme.warn, fontWeight: "600" }}>
              {pageEditPolicy.reason
                ? `Read-only: ${pageEditPolicy.reason}`
                : "Read-only (viewer access)"}
            </Text>
          </View>
        )}

        <View style={styles.titleLineRow}>
          {rawIcon ? (
            <Pressable
              disabled={pageLocked}
              style={[
                styles.pageIconBadge,
                { backgroundColor: theme.bgElevated, borderColor: theme.border },
              ]}
              onPress={() => {
                if (!pageLocked) setCoverSheetOpen(true);
              }}
            >
              <Text style={[styles.pageIconTxt, { color: theme.text }]}>{rawIcon}</Text>
            </Pressable>
          ) : null}
          <TextInput
            style={[
              styles.inlineTitleInput,
              {
                flex: 1,
                color: theme.text,
                fontSize: scaledFont(26, scaleFactor),
                lineHeight: Math.round(scaledFont(26, scaleFactor) * 1.24),
                fontFamily: getEditorFontFamily(editorFont),
              },
            ]}
            value={displayTitle}
            editable={!pageLocked}
            placeholder="Untitled"
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            multiline
            blurOnSubmit
            returnKeyType="next"
            onSubmitEditing={() => {
              if (!isCollectionPage(node) && !pageLocked && !bodyUnavailable) {
                enterEditMode();
              }
            }}
            onChangeText={(t) => {
              const clean = t.replace(/[\r\n]+/g, " ");
              setTitleDraft(clean);
              scheduleAutosave(clean, bodyDraft);
            }}
            onBlur={() => {
              if (dirtyRef.current) {
                void flushSave(titleDraft, bodyDraft);
              }
            }}
          />
        </View>

        {/* Quick-Capture Inline Setup Pills (Location, Template, Type) on freshly instant-captured notes */}
        {isQuickCapture && !pageLocked && !isFullCollection && !isCanvas && (
          <View style={styles.quickCaptureBar}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              contentContainerStyle={styles.quickCapturePills}
            >
              {onBulkMoveRows && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Choose note location"
                  style={[
                    styles.quickCapturePill,
                    { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setQuickLocationOpen(true);
                  }}
                >
                  <IconFolder size={13} color={theme.accent} />
                  <Text style={[styles.quickCapturePillTxt, { color: theme.textSoft }]}>
                    {quickCaptureParentTitle}
                  </Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Apply a template"
                style={[
                  styles.quickCapturePill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  pendingTemplateCursorRef.current = editingRef.current
                    ? prevSelectionRef.current.start
                    : null;
                  setTemplatePickerOpen(true);
                }}
              >
                <IconLayers size={13} color={theme.accent} />
                <Text style={[styles.quickCapturePillTxt, { color: theme.textSoft }]}>
                  Template
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Switch note to Canvas"
                style={[
                  styles.quickCapturePill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onDismissQuickCapture?.();
                  void onChangePageView(node, "canvas");
                }}
              >
                <IconCanvas size={13} color={theme.textMuted} />
                <Text style={[styles.quickCapturePillTxt, { color: theme.textSoft }]}>
                  Canvas
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Switch note to Collection"
                style={[
                  styles.quickCapturePill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onDismissQuickCapture?.();
                  void onChangePageView(node, "collection");
                }}
              >
                <IconDatabase size={13} color={theme.textMuted} />
                <Text style={[styles.quickCapturePillTxt, { color: theme.textSoft }]}>
                  Collection
                </Text>
              </Pressable>
            </ScrollView>
            {onDismissQuickCapture && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss quick options"
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onDismissQuickCapture();
                }}
                style={{ paddingHorizontal: 4, paddingVertical: 4 }}
              >
                <IconX size={13} color={theme.textDim} />
              </Pressable>
            )}
          </View>
        )}

        {/* Editable Page Description (hidden when empty until triggered from ⋯ menu) */}
        {(displayDesc.trim().length > 0 || editingDesc) && (
          <TextInput
            ref={descInputRef}
            style={{
              fontSize: scaledFont(14, scaleFactor),
              lineHeight: Math.round(scaledFont(14, scaleFactor) * 1.45),
              fontFamily: getEditorFontFamily(editorFont),
              color: theme.textSoft,
              paddingVertical: 2,
              marginTop: -2,
            }}
            value={displayDesc}
            editable={!pageLocked}
            placeholder="Add a description..."
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            onChangeText={(t) => {
              descDraftRef.current = t;
              setDescDraft(t);
            }}
            onEndEditing={() => {
              const prev = savedDescRef.current;
              const next = descDraft.trim();
              if (next !== prev) {
                savedDescRef.current = next;
                handlePropUpdate("description", next || null);
              }
              if (!next) setEditingDesc(false);
            }}
          />
        )}

        {/* Inline Attached Model Chips (only shown when at least one model is attached) */}
        {(node.models?.length ?? 0) > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 2 }}>
            {(node.models ?? []).map((mName) => (
              <Pressable
                key={mName}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 999,
                  backgroundColor: theme.accentBg,
                  borderWidth: 1,
                  borderColor: theme.accentBorder,
                }}
                onPress={() => {
                  if (!pageLocked) setModelPickerOpen(true);
                }}
              >
                <IconLayers size={11} color={theme.accent} />
                <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                  {formatModelDisplayName(mName)}
                </Text>
              </Pressable>
            ))}
            {!pageLocked && scopedModels.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Manage models"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 999,
                  backgroundColor: theme.bgElevated,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
                onPress={() => setModelPickerOpen(true)}
              >
                <IconPlus size={11} color={theme.textMuted} />
              </Pressable>
            )}
          </View>
        )}

        {/* Checklist Progress + Sort/Clear Controls */}
        {!isFullCollection && !isCanvas && checklistStats.total > 0 && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 9,
              backgroundColor: theme.bgCard,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.border,
            }}
          >
            <IconCheckSquare size={14} color={theme.ok} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textSoft }}>
              {checklistStats.done}/{checklistStats.total} done
            </Text>
            <View
              style={{
                flex: 1,
                height: 5,
                borderRadius: 3,
                backgroundColor: theme.pillBg,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  width: `${Math.round((checklistStats.done / checklistStats.total) * 100)}%`,
                  height: "100%",
                  backgroundColor: theme.ok,
                }}
              />
            </View>
            {!pageLocked && checklistStats.done > 0 && (
              <>
                <Pressable onPress={handleSortChecklist}>
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>Sort</Text>
                </Pressable>
                <Pressable onPress={handleClearCompletedTasks}>
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.textMuted }}>Clear</Text>
                </Pressable>
              </>
            )}
          </View>
        )}

        {/* Inline Collapsible Properties Panel */}
        {renderInlineProperties()}

        {/* Actionable Daily Agenda Strip for YYYY-MM-DD Daily Notes */}
        {isDailyNote && dailyAgendaItems.length > 0 && (
          <View
            style={[
              styles.agendaBox,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
          >
            <View style={styles.sectionHeadRow}>
              <IconCalendar size={13} color={theme.accent} />
              <Text style={[styles.sectionHeadTxt, { color: theme.textMuted, flex: 1 }]}>
                Agenda · {node.title} ({dailyAgendaItems.length})
              </Text>
            </View>
            {dailyAgendaItems.map((entry) => {
              const item = entry.node;
              return (
                <View
                  key={item.id}
                  style={[
                    styles.childRow,
                    {
                      borderTopColor: theme.rowSep,
                      flexDirection: "column",
                      alignItems: "stretch",
                      gap: 6,
                      paddingVertical: 9,
                    },
                  ]}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Pressable
                      disabled={pageLocked}
                      hitSlop={8}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: entry.done }}
                      onPress={() => handleToggleAgendaDone(item, entry.done)}
                    >
                      {entry.done ? (
                        <IconCheckSquare size={17} color={theme.ok} />
                      ) : (
                        <IconSquare size={17} color={theme.textMuted} />
                      )}
                    </Pressable>
                    <Pressable
                      style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onSelectNode(item);
                      }}
                    >
                      {entry.timeLabel ? (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 1.5,
                            borderRadius: 5,
                            backgroundColor: theme.pillBg,
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                            {entry.timeLabel}
                          </Text>
                        </View>
                      ) : null}
                      <Text
                        style={[
                          styles.childTitle,
                          {
                            color: entry.done ? theme.textMuted : theme.text,
                            textDecorationLine: entry.done ? "line-through" : "none",
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {item.title || "Untitled"}
                      </Text>
                      {entry.isOverdue && (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 1.5,
                            borderRadius: 5,
                            backgroundColor: theme.warnBg,
                            borderWidth: StyleSheet.hairlineWidth,
                            borderColor: theme.warn,
                          }}
                        >
                          <Text style={{ fontSize: 10.5, fontWeight: "700", color: theme.warn }}>
                            Overdue
                          </Text>
                        </View>
                      )}
                    </Pressable>
                    <IconChevronRight size={14} color={theme.textDim} />
                  </View>
                  {!pageLocked && !entry.done && (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 25 }}>
                      <Pressable
                        onPress={() => handleDeferAgendaItem(item, entry.dateKey, 1)}
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 6,
                          backgroundColor: theme.bgElevated,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: theme.border,
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }}>
                          Tomorrow
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleDeferAgendaItem(item, entry.dateKey, 7)}
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 6,
                          backgroundColor: theme.bgElevated,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: theme.border,
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }}>
                          +7d
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </View>
    );
  }, [
    node,
    server,
    theme,
    scaleFactor,
    editorFont,
    adjacentDailyTitles,
    onOpenOrCreatePeriodicNote,
    pageLocked,
    pageEditPolicy.reason,
    displayTitle,
    titleDraft,
    bodyDraft,
    bodyUnavailable,
    displayDesc,
    descDraft,
    editingDesc,
    scopedModels.length,
    isFullCollection,
    isCanvas,
    checklistStats.done,
    checklistStats.total,
    propRows,
    filledPropRows,
    emptyPropRows,
    propsExpanded,
    showEmptyProps,
    primaryParentCollectionBlock,
    effectiveVaultIndex,
    isDailyNote,
    dailyAgendaItems,
    onSelectNode,
    onOpenWikilink,
    isQuickCapture,
    quickCaptureParentTitle,
    onDismissQuickCapture,
    onBulkMoveRows,
    onChangePageView,
  ]);

  // Memoize pageFooterEl (attachments strip + orphan child pages) so unrelated state updates
  // never recreate the footer subtree in ScrollView or virtualized FlatList mode.
  const pageFooterEl = useMemo(() => {
    if (displayAttachments.length === 0 && orphanChildPages.length === 0) return null;
    return (
      <View style={{ gap: 10 }}>
        {/* Page Attachments Strip (`listBlobs` / `deleteBlob`) */}
        {displayAttachments.length > 0 && (
          <View
            style={{
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: theme.border,
              paddingTop: 10,
              marginTop: 6,
              gap: 6,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.6, color: theme.textMuted }}>
              ATTACHMENTS ({displayAttachments.length})
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {displayAttachments.map((att) => (
                <View
                  key={att.id}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 9,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bgCard,
                  }}
                >
                  <Pressable
                    disabled={downloadingAttId === att.id}
                    onPress={() => {
                      void (async () => {
                        if (downloadingAttId === att.id) return;
                        setDownloadingAttId(att.id);
                        let out: File | null = null;
                        try {
                          if (server.token && server.token.trim()) {
                            const bytes = await trackrApi.downloadAuthenticatedBlob(server, att.url);
                            const filename = att.filename || "attachment";
                            out = await writeTempExportFile(
                              "att",
                              filename,
                              bytes,
                            );
                            if (await Sharing.isAvailableAsync()) {
                              await Sharing.shareAsync(out.uri, {
                                mimeType: att.mime_type || "application/octet-stream",
                                dialogTitle: filename,
                              });
                            } else {
                              await Share.share({ url: out.uri, title: filename });
                            }
                          } else {
                            const src = authenticatedImageSource(server, att.url);
                            if (src) await openSafeExternalUrl(src.uri);
                          }
                        } catch (err) {
                          Alert.alert(
                            "Attachment failed",
                            err instanceof Error ? err.message : "Could not open attachment.",
                          );
                        } finally {
                          cleanupTempExportFile(out);
                          setDownloadingAttId((cur) => (cur === att.id ? null : cur));
                        }
                      })();
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                      {downloadingAttId === att.id ? (
                        <ActivityIndicator size="small" color={theme.accent} />
                      ) : null}
                      <Text style={{ fontSize: 12.5, fontWeight: "500", color: theme.text }} numberOfLines={1}>
                        {att.filename}
                      </Text>
                    </View>
                  </Pressable>
                  {!pageLocked && (
                    <Pressable
                      hitSlop={6}
                      onPress={() => {
                        Alert.alert("Delete Attachment", `Delete "${att.filename}"?`, [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Delete",
                            style: "destructive",
                            onPress: () => {
                              void trackrApi
                                .deleteBlob(server, workspaceId, att.id)
                                .then(() => {
                                  const cacheKey = `${server.id}::${workspaceId}::${node.id}`;
                                  setAttachments((prev) => {
                                    const next = prev.filter((a) => a.id !== att.id);
                                    attachmentsCacheRef.current.set(cacheKey, next);
                                    if (next.length === 0) {
                                      onAttachmentPresenceChange?.(node.id, false);
                                    }
                                    return next;
                                  });
                                  onNotify?.("Deleted attachment");
                                })
                                .catch(() => Alert.alert("Error", "Could not delete attachment."));
                            },
                          },
                        ]);
                      }}
                    >
                      <IconX size={13} color={theme.err} />
                    </Pressable>
                  )}
                </View>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Lightweight inline page rows ONLY for unlinked orphan child pages */}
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
    );
  }, [
    displayAttachments,
    orphanChildPages,
    theme,
    downloadingAttId,
    server,
    workspaceId,
    pageLocked,
    onNotify,
    onSelectNode,
  ]);

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 44 + extraTopOffset : 0}
    >
      {/* Sticky In-Page Find & Replace Bar */}
      {!expandedBlock && findOpen && (
        <View
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            gap: 6,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.borderStrong,
            backgroundColor: theme.surface,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <IconSearch size={14} color={theme.textMuted} />
            <TextInput
              style={{
                flex: 1,
                fontSize: 13.5,
                color: theme.text,
                paddingVertical: 4,
                paddingHorizontal: 8,
                borderRadius: 7,
                backgroundColor: theme.bgInput,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.border,
              }}
              value={findQuery}
              onChangeText={setFindQuery}
              placeholder="Find in page..."
              placeholderTextColor={theme.textDim}
              keyboardAppearance={theme.mode}
              autoFocus
              returnKeyType="search"
              onSubmitEditing={() => focusFindMatch(findMatchIndex)}
            />
            {findQuery.trim().length > 0 && (
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: findMatchCount > 0 ? theme.ok : theme.err,
                  minWidth: 34,
                  textAlign: "center",
                }}
              >
                {findMatchCount > 0 ? `${findMatchIndex + 1}/${findMatchCount}` : "0/0"}
              </Text>
            )}
            <Pressable
              disabled={findMatchCount === 0}
              onPress={() => focusFindMatch(findMatchIndex - 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Previous match"
              style={{
                paddingHorizontal: 7,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: theme.bgElevated,
                opacity: findMatchCount > 0 ? 1 : 0.4,
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: "700", color: theme.text }}>‹</Text>
            </Pressable>
            <Pressable
              disabled={findMatchCount === 0}
              onPress={() => focusFindMatch(findMatchIndex + 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Next match"
              style={{
                paddingHorizontal: 7,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: theme.bgElevated,
                opacity: findMatchCount > 0 ? 1 : 0.4,
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: "700", color: theme.text }}>›</Text>
            </Pressable>
            {!pageLocked && !bodyUnavailable && !isFullCollection && !isCanvas && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setReplaceOpen((v) => !v);
                }}
                hitSlop={6}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 4,
                  borderRadius: 6,
                  backgroundColor: replaceOpen ? theme.accentBg : theme.bgElevated,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: replaceOpen ? theme.accentBorder : theme.border,
                }}
              >
                <Text
                  style={{
                    fontSize: 11.5,
                    fontWeight: "600",
                    color: replaceOpen ? theme.accent : theme.textSoft,
                  }}
                >
                  Replace
                </Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => {
                setFindOpen(false);
                setFindQuery("");
                setFindMatchIndex(0);
                setReplaceOpen(false);
                setReplaceQuery("");
              }}
              hitSlop={8}
            >
              <IconX size={16} color={theme.textMuted} />
            </Pressable>
          </View>

          {replaceOpen && !pageLocked && !bodyUnavailable && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 20 }}>
              <TextInput
                style={{
                  flex: 1,
                  fontSize: 13.5,
                  color: theme.text,
                  paddingVertical: 4,
                  paddingHorizontal: 8,
                  borderRadius: 7,
                  backgroundColor: theme.bgInput,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.border,
                }}
                value={replaceQuery}
                onChangeText={setReplaceQuery}
                placeholder="Replace with..."
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
                returnKeyType="done"
                onSubmitEditing={handleReplaceCurrentMatch}
              />
              <Pressable
                disabled={findMatchCount === 0}
                onPress={handleReplaceCurrentMatch}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: theme.bgElevated,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.borderStrong,
                  opacity: findMatchCount > 0 ? 1 : 0.4,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.text }}>Replace</Text>
              </Pressable>
              <Pressable
                disabled={findMatchCount === 0}
                onPress={handleReplaceAllMatches}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: theme.accent,
                  opacity: findMatchCount > 0 ? 1 : 0.4,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: theme.accentText }}>
                  Replace all
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {expandedBlock ? (
        <View style={[styles.pageScroll, { flex: 1, paddingBottom: 0 }]}>
          {/* Expanded Inline Collection Full-Mode Header Bar */}
          <View style={[styles.pageActionBar, { borderBottomColor: theme.border }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Back to ${node.title || "page"}`}
              hitSlop={8}
              style={({ pressed }) => [styles.expandedBackBtn, pressed && { opacity: 0.7 }]}
              onPress={() => {
                void Haptics.selectionAsync();
                onExpandBlock?.(null);
              }}
            >
              <IconArrowLeft size={14} color={theme.accent} />
              <Text style={[styles.expandedBackTxt, { color: theme.accent }]} numberOfLines={1}>
                Back to {node.title || "Untitled"}
              </Text>
            </Pressable>

            <View style={styles.pageActionRight}>
              {!pageLocked && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Collection settings"
                  hitSlop={8}
                  style={styles.ghostIcon}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setEditingBlock(expandedBlock);
                  }}
                >
                  <IconSettings size={15} color={theme.textSoft} />
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Exit full mode"
                hitSlop={8}
                style={styles.ghostIcon}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onExpandBlock?.(null);
                }}
              >
                <IconMinimize size={15} color={theme.textSoft} />
              </Pressable>
            </View>
          </View>

          <CollectionView
            key={`expanded-${expandedBlock.id}`}
            block={expandedBlock}
            hostPage={node}
            rows={rowsForBlock(expandedBlock)}
            allNodes={allNodes}
            vaultMetaIndex={effectiveVaultIndex}
            allBlocks={blocks}
            availableModels={scopedModels}
            modelForm={resolveModelFormForBlock(expandedBlock)}
            formsByModel={formsByModelName}
            server={server}
            workspaceId={workspaceId}
            currentUsername={server.username}
            isVaultOwner={isVaultOwner}
            isViewer={isViewer}
            primaryScroll
            runningAutomationKey={runningAutomationKey}
            onOpenRow={onSelectNode}
            onOpenRowNewTab={onOpenNodeNewTab}
            onUpdateRowProps={handleCollectionUpdateRowProps}
            onUpdateRow={handleCollectionUpdateRow}
            onRunRowAutomation={onRunRowAutomation}
            onRunBulkAutomation={onRunBulkAutomation}
            onBulkUpdateRowProps={onBulkUpdateRowProps}
            onBulkMoveRows={onBulkMoveRows}
            onBulkTrashRows={onBulkTrashRows}
            onSaveSchemaAsModel={onSaveSchemaAsModel}
            onPromoteBlock={onPromoteBlock}
            canPromoteBlock={!isViewer && Boolean(onPromoteBlock)}
            onUpdateBlock={onUpdateBlock}
            onEditBlock={pageLocked ? undefined : handleCollectionEditBlock}
            onTrashRow={onTrashNode}
            onEnsureNodeBody={onEnsureNodeBody}
            onEnsureNodeBodies={onEnsureNodeBodies}
            onHydrateNode={onHydrateNode}
            rowsForBlock={rowsForBlock}
            hasLoadedCollectionRows={hasLoadedCollectionRows}
            onLoadCollectionRows={onLoadCollectionRows}
            resolveModelFormForBlock={resolveModelFormForBlock}
            onAddItem={onAddCollectionItem}
          />
        </View>
      ) : isFullCollection ? (
        // Full-page collections own vertical scrolling via FlatList virtualization (primaryScroll)
        <CollectionView
          key={`fullcol-${node.id}-${primaryCollectionBlock?.id ?? 0}`}
          block={primaryCollectionBlock}
          hostPage={node}
          rows={primaryCollectionBlock ? rowsForBlock(primaryCollectionBlock) : childPages}
          allNodes={allNodes}
          vaultMetaIndex={effectiveVaultIndex}
          allBlocks={blocks}
          availableModels={scopedModels}
          modelForm={
            primaryCollectionBlock ? resolveModelFormForBlock(primaryCollectionBlock) : null
          }
          formsByModel={formsByModelName}
          server={server}
          workspaceId={workspaceId}
          currentUsername={server.username}
          isVaultOwner={isVaultOwner}
          isViewer={isViewer}
          primaryScroll
          listHeaderComponent={pageHeaderEl}
          primaryScrollContentStyle={styles.pageScroll}
          onScroll={handlePageScroll}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={theme.accent}
            />
          }
          runningAutomationKey={runningAutomationKey}
          onOpenRow={onSelectNode}
          onOpenRowNewTab={onOpenNodeNewTab}
          onUpdateRowProps={handleCollectionUpdateRowProps}
          onUpdateRow={handleCollectionUpdateRow}
          onRunRowAutomation={onRunRowAutomation}
          onRunBulkAutomation={onRunBulkAutomation}
          onBulkUpdateRowProps={onBulkUpdateRowProps}
          onBulkMoveRows={onBulkMoveRows}
          onBulkTrashRows={onBulkTrashRows}
          onSaveSchemaAsModel={onSaveSchemaAsModel}
          onPromoteBlock={onPromoteBlock}
          onUpdateBlock={onUpdateBlock}
          onEditBlock={
            primaryCollectionBlock && !pageLocked ? handleCollectionEditBlock : undefined
          }
          onTrashRow={onTrashNode}
          onEnsureNodeBody={onEnsureNodeBody}
          onEnsureNodeBodies={onEnsureNodeBodies}
          onHydrateNode={onHydrateNode}
          rowsForBlock={rowsForBlock}
          hasLoadedCollectionRows={hasLoadedCollectionRows}
          onLoadCollectionRows={onLoadCollectionRows}
          resolveModelFormForBlock={resolveModelFormForBlock}
          onAddItem={onAddCollectionItem}
        />
      ) : useVirtualizedDoc ? (
        // Long read-mode notes (>60 blocks): virtualized FlatList keeps native view count bounded
        <FlatList
          ref={docFlatListRef}
          data={flattenedDoc.items}
          keyExtractor={docFlatListKeyExtractor}
          renderItem={renderDocFlatListItem}
          ItemSeparatorComponent={DocItemSeparator}
          ListHeaderComponent={pageHeaderEl}
          ListHeaderComponentStyle={{ marginBottom: 10 }}
          ListFooterComponent={pageFooterEl ?? undefined}
          ListFooterComponentStyle={pageFooterEl ? { marginTop: 10 } : undefined}
          windowSize={7}
          initialNumToRender={24}
          maxToRenderPerBatch={16}
          removeClippedSubviews={true}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onScroll={handlePageScroll}
          scrollEventThrottle={120}
          onViewableItemsChanged={onDocViewableItemsChangedRef.current}
          viewabilityConfig={docViewabilityConfigRef.current}
          onScrollToIndexFailed={(info) => {
            const estimatedOffset = Math.max(0, info.averageItemLength * info.index - 24);
            docFlatListRef.current?.scrollToOffset({ offset: estimatedOffset, animated: false });
            setTimeout(() => {
              const targetIdx = Math.min(
                info.index,
                Math.max(0, flattenedDocRef.current.items.length - 1),
              );
              if (targetIdx >= 0) {
                docFlatListRef.current?.scrollToIndex({
                  index: targetIdx,
                  animated: true,
                  viewPosition: 0.08,
                });
              }
            }, 80);
          }}
          style={{ flex: 1 }}
          contentContainerStyle={[
            styles.pageScroll,
            winWidth >= 768 &&
              node.props?.full_width !== true &&
              node.props?.full_width !== "true" && {
                maxWidth: 740,
                alignSelf: "center",
                width: "100%",
              },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={theme.accent}
            />
          }
        />
      ) : (
        <ScrollView
          ref={scrollViewRef}
          style={{ flex: 1 }}
          scrollEnabled={!canvasGestureActive}
          keyboardDismissMode="interactive"
          onScroll={handlePageScroll}
          scrollEventThrottle={120}
          contentContainerStyle={[
            styles.pageScroll,
            winWidth >= 768 &&
              !isCanvas &&
              node.props?.full_width !== true &&
              node.props?.full_width !== "true" && {
                maxWidth: 740,
                alignSelf: "center",
                width: "100%",
              },
            editing && { paddingBottom: Math.max(36, insets.bottom + 24) },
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
          {pageHeaderEl}

        {/* Main Content: Canvas OR Inline Markdown Editor OR Unified Desktop-Parity Flow */}
        {bodyPendingLoad ? (
          showBodySpinner ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.loadingTxt, { color: theme.textMuted }]}>Loading page...</Text>
            </View>
          ) : (
            <View style={{ minHeight: 120 }} />
          )
        ) : !displayBody && node.body_omitted ? (
          <View style={styles.loadingWrap}>
            <Text style={[styles.loadingTxt, { color: theme.textMuted, textAlign: "center" }]}>
              Page content is not cached offline yet.
            </Text>
            <Pressable
              style={[
                styles.layoutMiniBtn,
                { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated, marginTop: 6 },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onEnsureNodeBody(node.id);
              }}
            >
              <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                Retry loading
              </Text>
            </Pressable>
          </View>
        ) : isCanvas ? (
          <CanvasEditor
            nodeId={node.id}
            wsId={workspaceId}
            body={displayBody}
            allNodes={allNodes}
            server={server}
            readOnly={pageLocked}
            onGestureActiveChange={setCanvasGestureActive}
            onOpenNode={onSelectNode}
            onOpenWikilink={onOpenWikilink}
            onEnsureNodeBody={onEnsureNodeBody}
            onHydrateNode={onHydrateNode}
            onSaveLinkedNode={onSaveLinkedNode}
            onSaveBody={(nextBody) => {
              applyBodyChange(nextBody, { immediate: true });
            }}
          />
        ) : displayEditing ? (
          <TextInput
            ref={bodyInputRef}
            style={[
              styles.inlineBodyEditor,
              {
                color: theme.text,
                fontFamily: getEditorFontFamily(editorFont),
                fontSize: scaledFont(15, scaleFactor),
                lineHeight: Math.round(scaledFont(15, scaleFactor) * lineHeightMult),
              },
            ]}
            placeholder="Write in Markdown... (type / for blocks, # for tags, or [[ to link)"
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            value={displayBody}
            selection={programmaticSelection}
            onChangeText={(t) => {
              if (programmaticSelectionRef.current !== undefined) {
                programmaticSelectionRef.current = undefined;
                setProgrammaticSelection(undefined);
              }
              const prevText = bodyDraft;
              const prevSel = prevSelectionRef.current;

              // 1. Smart URL paste over non-empty selection → [selected](url)
              if (prevSel.end > prevSel.start && prevSel.end <= prevText.length) {
                const prefix = prevText.slice(0, prevSel.start);
                const suffix = prevText.slice(prevSel.end);
                if (
                  t.startsWith(prefix) &&
                  t.endsWith(suffix) &&
                  t.length >= prefix.length + suffix.length
                ) {
                  const pasted = t.slice(prefix.length, t.length - suffix.length);
                  const smart = applySmartUrlPaste(prevText, prevSel.start, prevSel.end, pasted);
                  if (smart) {
                    applyBodyChange(smart.text, { immediate: true });
                    updateEditorSelection({ start: smart.selStart, end: smart.selEnd });
                    return;
                  }
                }
              }

              // 2. Smart list continuation on single Enter (\n) — O(1) cursor fast-path
              if (t.length === prevText.length + 1) {
                const pred = prevSel.start;
                const canFastPath =
                  prevSel.start === prevSel.end &&
                  pred >= 0 &&
                  pred <= prevText.length &&
                  (pred === 0 || prevText[pred - 1] === t[pred - 1]) &&
                  (pred === prevText.length || prevText[pred] === t[pred + 1]);
                if (canFastPath) {
                  if (t[pred] === "\n") {
                    const cont = continueListOnEnter(prevText, pred);
                    if (cont) {
                      applyBodyChange(cont.text, { immediate: true });
                      updateEditorSelection({ start: cont.cursor, end: cont.cursor });
                      return;
                    }
                  }
                  // Predict cursor position synchronously so onSelectionChange avoids a 2nd render
                  prevSelectionRef.current = { start: pred + 1, end: pred + 1 };
                } else {
                  let insIdx = 0;
                  while (insIdx < prevText.length && prevText[insIdx] === t[insIdx]) {
                    insIdx += 1;
                  }
                  if (
                    t[insIdx] === "\n" &&
                    prevText.slice(insIdx) === t.slice(insIdx + 1)
                  ) {
                    const cont = continueListOnEnter(prevText, insIdx);
                    if (cont) {
                      applyBodyChange(cont.text, { immediate: true });
                      updateEditorSelection({ start: cont.cursor, end: cont.cursor });
                      return;
                    }
                  }
                  prevSelectionRef.current = { start: insIdx + 1, end: insIdx + 1 };
                }
              } else if (
                t.length === prevText.length - 1 &&
                prevSel.start === prevSel.end &&
                prevSel.start > 0
              ) {
                prevSelectionRef.current = { start: prevSel.start - 1, end: prevSel.start - 1 };
              }

              // 3. Coalesced typing undo snapshot
              applyBodyChange(t, { immediate: false });
            }}
            onSelectionChange={(e) => {
              const sel = e.nativeEvent.selection;
              prevSelectionRef.current = sel;
              if (programmaticSelectionRef.current !== undefined) {
                programmaticSelectionRef.current = undefined;
                setProgrammaticSelection(undefined);
              }
              if (editingRef.current) {
                const curBody = bodyDraftRef.current;
                const pos = Math.min(sel.start, curBody.length);
                const nextSlash = getSlashFilterContext(curBody, pos);
                const nextTag = getTagAutocompleteContext(curBody, pos);
                const beforeWiki = curBody.slice(Math.max(0, pos - 60), pos);
                const wikiM = /\[\[([^\]\n]*)$/.exec(beforeWiki);
                const nextWiki = wikiM ? wikiM[1] : null;
                const nextSig = `${nextSlash ? `${nextSlash.start}:${nextSlash.query}` : ""}|${nextTag ? `${nextTag.start}:${nextTag.query}` : ""}|${nextWiki ?? ""}`;
                if (nextSig !== lastAutocompleteSigRef.current) {
                  lastAutocompleteSigRef.current = nextSig;
                  setSelectionTick((n) => n + 1);
                }
              }
            }}
            multiline
            textAlignVertical="top"
            autoCapitalize="sentences"
            scrollEnabled={false}
          />
        ) : (
          <View
            style={{ gap: 10 }}
            onLayout={(e) => {
              const nextY = e.nativeEvent.layout.y;
              if (bodyContainerYRef.current !== nextY) {
                bodyContainerYRef.current = nextY;
                measuredHeadingsCacheRef.current = null;
              }
            }}
          >
            {pageFlow.segments.length > 0 ? (
              pageFlow.segments.map((seg, idx) => {
                if (seg.kind === "row") {
                  return renderBlockRow(seg.row, idx, seg.lead, seg.cellIds);
                }
                const pageFont = pageFontProp;
                const smallText = node.props?._small_text === "true";
                const segHeadingHandlers = getSegmentHeadingHandlers(idx);

                return (
                  <View
                    key={`prose-${idx}`}
                    onLayout={(e) => {
                      const nextY = e.nativeEvent.layout.y;
                      if (segmentYMapRef.current[idx] !== nextY) {
                        segmentYMapRef.current[idx] = nextY;
                        measuredHeadingsCacheRef.current = null;
                      }
                    }}
                  >
                    <MarkdownView
                      text={seg.text}
                      server={server}
                      allNodes={allNodes}
                      _resolvedLinkSet={effectiveVaultIndex.resolvedLinkSet}
                      currentNode={node}
                      onHydrateNode={onHydrateNode}
                      sourceLines={seg.sourceLines}
                      pageFont={pageFont}
                      smallText={smallText}
                      flushRenderNonce={headingFlushNonce}
                      editingBlockRange={stableEditingBlockRange}
                      renderInlineBlockEditor={renderInlineBlockEditorStable}
                      onTapBlock={pageLocked ? undefined : handleTapMarkdownBlock}
                      onOpenNode={onSelectNode}
                      onOpenWikilink={onOpenWikilink}
                      onOpenTag={onOpenTag}
                      onSaveSyncedBody={pageLocked || isViewer ? undefined : onSaveSyncedBody}
                      onHeadingLayout={segHeadingHandlers.onHeadingLayout}
                      onHeadingsMeasured={segHeadingHandlers.onHeadingsMeasured}
                      onJumpToHeading={handleJumpToHeadingStable}
                      onToggleTask={pageLocked ? undefined : handleToggleTaskStable}
                    />
                  </View>
                );
              })
            ) : orphanChildPages.length === 0 ? (
              <Pressable style={styles.emptyTapArea} onPress={enterEditMode}>
                <Text style={[styles.emptyTapTxt, { color: theme.textMuted }]}>
                  Tap to start writing...
                </Text>
              </Pressable>
            ) : null}

            {pageFooterEl}
          </View>
        )}
        </ScrollView>
      )}

      {/* Virtualized Document Image Gallery Lightbox */}
      {docLightboxState ? (
        <ImageLightboxModal
          items={docLightboxState.items}
          initialIndex={docLightboxState.index}
          onClose={() => setDocLightboxState(null)}
        />
      ) : null}

      {/* [[ Wikilink Autocomplete Popup while editing */}
      {editing && wikilinkSuggestions.length > 0 && (
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.borderStrong,
            backgroundColor: theme.bgElevated,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
            {wikilinkSuggestions.map((cand) => (
              <Pressable
                key={cand.key}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 7,
                  backgroundColor: cand.unresolved ? theme.surface : theme.accentBg,
                  borderWidth: 1,
                  borderColor: cand.unresolved ? theme.borderStrong : theme.accentBorder,
                  borderStyle: cand.unresolved ? "dashed" : "solid",
                }}
                onPress={() => {
                  const pos = Math.min(prevSelectionRef.current.start, bodyDraft.length);
                  const before = bodyDraft.slice(0, pos);
                  const startIdx = before.lastIndexOf("[[");
                  if (startIdx >= 0) {
                    const insertVal = cand.insertValue ?? cand.title;
                    const inserted = `[[${insertVal}]]`;
                    const next = `${bodyDraft.slice(0, startIdx)}${inserted}${bodyDraft.slice(pos)}`;
                    applyBodyChange(next, { immediate: true });
                    const nextPos = startIdx + inserted.length;
                    updateEditorSelection({ start: nextPos, end: nextPos });
                    void Haptics.selectionAsync();
                  }
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: cand.unresolved ? theme.textMuted : theme.accent }}>
                  {cand.unresolved ? `◌ ${cand.title}` : cand.title || "Untitled"}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* #tag Autocomplete Strip while editing */}
      {editing && tagAutocompleteCtx !== null && tagSuggestions.length > 0 && (
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.borderStrong,
            backgroundColor: theme.bgElevated,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            contentContainerStyle={{ gap: 6 }}
          >
            {tagSuggestions.map((tag) => (
              <Pressable
                key={tag.fullTag}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: theme.accentBg,
                  borderWidth: 1,
                  borderColor: theme.accentBorder,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
                onPress={() => {
                  const ctx = tagAutocompleteCtx;
                  const inserted = `#${tag.fullTag} `;
                  const next =
                    bodyDraft.slice(0, ctx.start) + inserted + bodyDraft.slice(ctx.end);
                  applyBodyChange(next, { immediate: true });
                  const nextPos = ctx.start + inserted.length;
                  updateEditorSelection({ start: nextPos, end: nextPos });
                  void Haptics.selectionAsync();
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                  #{tag.fullTag}
                </Text>
                <Text style={{ fontSize: 10.5, color: theme.textMuted }}>{tag.totalCount}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* / Slash Command Strip (with live /query filtering) while editing */}
      {editing &&
        (slashMenuOpen ||
          (slashFilterCtx !== null &&
            slashDismissedKey !== String(slashFilterCtx.start) &&
            filteredSlashCommands.length > 0)) && (
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.borderStrong,
            backgroundColor: theme.bgElevated,
            paddingHorizontal: 10,
            paddingVertical: 8,
            gap: 6,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
              {slashFilterCtx?.query
                ? `SLASH COMMANDS · /${slashFilterCtx.query}`
                : "SLASH COMMANDS"}
            </Text>
            <Pressable
              onPress={() => {
                setSlashMenuOpen(false);
                if (slashFilterCtx) {
                  setSlashDismissedKey(String(slashFilterCtx.start));
                }
              }}
              hitSlop={8}
            >
              <IconX size={14} color={theme.textMuted} />
            </Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
            {filteredSlashCommands.length === 0 ? (
              <Text style={{ fontSize: 12, color: theme.textMuted, paddingVertical: 4 }}>
                No matching slash commands
              </Text>
            ) : (
              filteredSlashCommands.map((cmd) => (
                <Pressable
                  key={cmd.id}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bgCard,
                  }}
                  onPress={() => executeSlashCommand(cmd)}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.accent }}>{cmd.label}</Text>
                  <Text style={{ fontSize: 10.5, color: theme.textMuted }}>{cmd.desc}</Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      )}

      {/* Docked 2-Tier Formatting Toolbar above keyboard while editing */}
      {editing && (
        <View
          style={[
            styles.formatBarWrap,
            {
              backgroundColor: theme.surface,
              borderTopColor: theme.borderStrong,
              paddingBottom: kbVisible ? 6 : Math.max(6, insets.bottom),
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
        >
          {/* Expandable secondary formatting tray (15 secondary tools, zero horizontal hunting) */}
          {formatMoreOpen && (
            <View
              style={[
                styles.formatMoreTray,
                { borderBottomColor: theme.border, backgroundColor: theme.bgElevated },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Slash commands"
                style={[
                  styles.fmtBtn,
                  {
                    borderColor: slashMenuOpen || slashFilterCtx !== null ? theme.accent : theme.border,
                    backgroundColor: slashMenuOpen || slashFilterCtx !== null ? theme.accentBg : theme.bg,
                  },
                ]}
                onPress={() => {
                  setSlashDismissedKey(null);
                  setSlashMenuOpen((v) => !v);
                }}
              >
                <Text style={[styles.fmtBold, { color: slashMenuOpen || slashFilterCtx !== null ? theme.accent : theme.text }]}>/</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Undo"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg, opacity: undoDepth > 0 ? 1 : 0.4 }]}
                disabled={undoDepth === 0}
                onPress={handleUndo}
              >
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Undo</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Redo"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg, opacity: redoDepth > 0 ? 1 : 0.4 }]}
                disabled={redoDepth === 0}
                onPress={handleRedo}
              >
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Redo</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="AI Assistant"
                style={[
                  styles.fmtBtn,
                  { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setAiSheetOpen(true);
                }}
              >
                <Text style={[styles.fmtTxt, { color: theme.accent, fontWeight: "700" }]}>✦ AI</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Italic"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    wrapSelectionMarkdown(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "*",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtItalic, { color: theme.text }]}>I</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Highlight"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    wrapSelectionMarkdown(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "==",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtTxt, { color: theme.text, fontWeight: "700" }]}>==</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Strikethrough"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    wrapSelectionMarkdown(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "~~",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtTxt, { color: theme.text, textDecorationLine: "line-through" }]}>S</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Inline code"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    wrapSelectionMarkdown(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "`",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtMono, { color: theme.text }]}>`Code`</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Code block"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() => insertSnippet("```\n", "\n```")}
              >
                <IconCode size={14} color={theme.text} />
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Block</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Indent lines"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    indentLines(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "indent",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Indent</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Outdent lines"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    indentLines(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "outdent",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Outdent</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Move line up"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    moveLines(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "up",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Move ↑</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Move line down"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    moveLines(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "down",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Move ↓</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert callout"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  const res = insertCalloutAtCursor(bodyDraft, prevSelectionRef.current.start, "note");
                  applyBodyChange(res.text, { immediate: true });
                  updateEditorSelection({ start: res.cursor, end: res.cursor });
                }}
              >
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Callout</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert template"
                style={[styles.fmtBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  pendingTemplateCursorRef.current = prevSelectionRef.current.start;
                  setTemplatePickerOpen(true);
                }}
              >
                <IconLayers size={13} color={theme.accent} />
                <Text style={[styles.fmtTxt, { color: theme.text }]}>Template</Text>
              </Pressable>
            </View>
          )}

          {/* Primary row: 6 daily mobile tools pinned above the fold + More toggle + Done */}
          <View style={styles.formatBar}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.formatBarInner}
              keyboardShouldPersistTaps="always"
              style={{ flex: 1 }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toggle checkbox"
                style={[styles.fmtPrimaryBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    toggleCheckboxLines(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                    ),
                  )
                }
              >
                <IconCheckSquare size={15} color={theme.text} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert bullet list"
                style={[styles.fmtPrimaryBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() => insertSnippet("- ")}
              >
                <IconList size={15} color={theme.text} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert heading"
                style={[styles.fmtPrimaryBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() => insertSnippet("## ")}
              >
                <Text style={[styles.fmtBold, { color: theme.text }]}>H</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Bold"
                style={[styles.fmtPrimaryBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() =>
                  applySelectionTransform(
                    wrapSelectionMarkdown(
                      bodyDraft,
                      prevSelectionRef.current.start,
                      prevSelectionRef.current.end,
                      "**",
                    ),
                  )
                }
              >
                <Text style={[styles.fmtBold, { color: theme.text }]}>B</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert wikilink"
                style={[styles.fmtPrimaryBtn, { borderColor: theme.border, backgroundColor: theme.bg, paddingHorizontal: 7 }]}
                onPress={() => insertSnippet("[[", "]]")}
              >
                <Text style={[styles.fmtMono, { color: theme.text }]}>[[]]</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Attach photo"
                style={[styles.fmtPrimaryBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
                onPress={() => void handleAttachPhoto()}
                disabled={uploading}
              >
                <IconImage size={15} color={theme.text} />
              </Pressable>
            </ScrollView>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={formatMoreOpen ? "Hide more formatting tools" : "More formatting tools"}
              accessibilityState={{ expanded: formatMoreOpen }}
              style={[
                styles.fmtBtn,
                {
                  borderColor: formatMoreOpen ? theme.accentBorder : theme.border,
                  backgroundColor: formatMoreOpen ? theme.accentBg : theme.bg,
                  paddingHorizontal: 8,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setFormatMoreOpen((v) => !v);
              }}
            >
              <Text style={[styles.fmtTxt, { color: formatMoreOpen ? theme.accent : theme.text }]}>
                {formatMoreOpen ? "More ▴" : "More ▾"}
              </Text>
            </Pressable>

            {kbVisible && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss keyboard"
                hitSlop={6}
                style={[
                  styles.fmtPrimaryBtn,
                  { borderColor: theme.border, backgroundColor: theme.bg, minWidth: 32, paddingHorizontal: 6 },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  Keyboard.dismiss();
                }}
              >
                <IconChevronDown size={15} color={theme.textSoft} />
              </Pressable>
            )}

            <Pressable
              style={[styles.doneEditBtn, { backgroundColor: theme.accent }]}
              onPress={() => void exitEditMode()}
            >
              <Text style={[styles.doneEditTxt, { color: theme.accentText }]}>Done</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Property Option Picker Bottom Sheet */}
      {pickerSheetMounted && (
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
                          <Text style={[styles.propPillTxt, { color: c.fg }]}>
                            {stripWikilinkBrackets(opt)}
                          </Text>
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
                      keyboardAppearance={theme.mode}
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
      )}

      {/* Add Property Bottom Sheet (Collection Typed Property OR Page Custom Property) */}
      {addingPropMounted && (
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
                  keyboardAppearance={theme.mode}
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
                    keyboardAppearance={theme.mode}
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
      )}

      {/* Edit / Manage Property Bottom Sheet (Collection Schema OR Custom Property Rename/Delete) */}
      {editingPropMounted && (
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
                    keyboardAppearance={theme.mode}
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
      )}

      {/* Page Menu (⋯) Bottom Sheet — streamlined grouped unique actions */}
      {actionsSheetMounted && (
      <BottomSheet
        visible={actionsOpen}
        onClose={() => {
          setActionsOpen(false);
          setTemplatesMenuOpen(false);
          setOrganizeMenuOpen(false);
          setShareExportMenuOpen(false);
        }}
        title={node.title || "Untitled"}
        maxHeightFraction={0.85}
      >
        <ScrollView contentContainerStyle={styles.sheetList}>
          {!pageLocked && (
            <>
              <View style={styles.viewSegRow}>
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
                      accessibilityRole="button"
                      accessibilityState={{ selected: active, disabled: blocked !== null }}
                      style={[
                        styles.viewSegBtn,
                        {
                          borderColor: active ? theme.accentBorder : theme.border,
                          backgroundColor: active ? theme.accentBg : theme.bgElevated,
                        },
                        blocked !== null && { opacity: 0.45 },
                      ]}
                      onPress={() => {
                        if (active || blocked) return;
                        setActionsOpen(false);
                        void Haptics.selectionAsync();
                        void onChangePageView(node, id);
                      }}
                    >
                      <Icon size={14} color={active ? theme.accent : theme.textSoft} />
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: active ? "700" : "500",
                          color: active ? theme.accent : theme.text,
                        }}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />
            </>
          )}

          {onOpenInspector && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open Page Inspector"
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setActionsOpen(false);
                onOpenInspector();
              }}
            >
              <IconInspector size={16} color={theme.accent} />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Page Inspector</Text>
              <Text style={[styles.menuMetaTxt, { color: theme.textMuted }]}>
                Outline, Links, Graph, AI
              </Text>
            </Pressable>
          )}

          {onOpenNotifications && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                unreadNotifications > 0
                  ? `Notifications (${unreadNotifications} unread)`
                  : "Notifications"
              }
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                closeActionsThen(onOpenNotifications);
              }}
            >
              <IconBell
                size={16}
                color={unreadNotifications > 0 ? theme.accent : theme.textSoft}
              />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Notifications</Text>
              {unreadNotifications > 0 && (
                <Text style={[styles.menuMetaTxt, { color: theme.accent, fontWeight: "700" }]}>
                  {unreadNotifications} unread
                </Text>
              )}
            </Pressable>
          )}

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              setActionsOpen(false);
              setFindOpen(true);
            }}
          >
            <IconSearch size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Find in page</Text>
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

          {!isViewer && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => closeActionsThen(() => onAddChildPage(node))}
            >
              <IconFolderPlus size={16} color={theme.textSoft} />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>New subpage</Text>
            </Pressable>
          )}

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              void Haptics.selectionAsync();
              closeActionsThen(() => onOpenPageSettings(node));
            }}
          >
            <IconSettings size={16} color={theme.accent} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Page settings</Text>
            {settingsCount > 0 && (
              <Text style={[styles.menuMetaTxt, { color: theme.textMuted }]}>{settingsCount}</Text>
            )}
          </Pressable>

          <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />

          {/* Grouped Templates submenu */}
          {((!isFullCollection && !isCanvas && !pageLocked) ||
            (!isTemplateNode(node) && !isViewer) ||
            (isTemplateNode(node) && !isViewer && Boolean(onUseTemplate || onToggleDefaultTemplate))) && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: templatesMenuOpen }}
                style={styles.sheetRow}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setTemplatesMenuOpen((v) => !v);
                }}
              >
                <IconLayers size={16} color={theme.accent} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Templates</Text>
                {templatesMenuOpen ? (
                  <IconChevronDown size={15} color={theme.textMuted} />
                ) : (
                  <IconChevronRight size={15} color={theme.textMuted} />
                )}
              </Pressable>
              {templatesMenuOpen && (
                <View style={styles.sheetSubgroup}>
                  {!isFullCollection && !isCanvas && !pageLocked && (
                    <Pressable
                      style={styles.sheetSubRow}
                      onPress={() =>
                        closeActionsThen(() => {
                          pendingTemplateCursorRef.current = editing
                            ? prevSelectionRef.current.start
                            : null;
                          setTemplatePickerOpen(true);
                        })
                      }
                    >
                      <IconFileText size={15} color={theme.accent} />
                      <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Insert template…</Text>
                    </Pressable>
                  )}
                  {!isTemplateNode(node) && !isViewer && (
                    <Pressable
                      style={styles.sheetSubRow}
                      onPress={() => {
                        setActionsOpen(false);
                        void onSaveAsTemplate(node);
                      }}
                    >
                      <IconLayers size={15} color={theme.textSoft} />
                      <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Save as template</Text>
                    </Pressable>
                  )}
                  {isTemplateNode(node) && onUseTemplate && !isViewer && (
                    <Pressable
                      style={styles.sheetSubRow}
                      onPress={() => {
                        setActionsOpen(false);
                        void Haptics.selectionAsync();
                        void (async () => {
                          if (dirtyRef.current) {
                            await flushSave(titleDraft, bodyDraft);
                          }
                          await onUseTemplate(node);
                        })();
                      }}
                    >
                      <IconLayers size={15} color={theme.accent} />
                      <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Use template</Text>
                    </Pressable>
                  )}
                  {isTemplateNode(node) && onToggleDefaultTemplate && !isViewer && (
                    <Pressable
                      style={styles.sheetSubRow}
                      onPress={() => {
                        setActionsOpen(false);
                        void Haptics.selectionAsync();
                        void onToggleDefaultTemplate(node);
                      }}
                    >
                      <IconStar size={15} color={isDefaultTemplate ? theme.accent : theme.textSoft} />
                      <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                        {isDefaultTemplate ? "Remove default template" : "Set as default template"}
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
            </>
          )}

          {/* Grouped Customize & Organize submenu */}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: organizeMenuOpen }}
            style={styles.sheetRow}
            onPress={() => {
              void Haptics.selectionAsync();
              setOrganizeMenuOpen((v) => !v);
            }}
          >
            <IconPlus size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Customize & organize</Text>
            {organizeMenuOpen ? (
              <IconChevronDown size={15} color={theme.textMuted} />
            ) : (
              <IconChevronRight size={15} color={theme.textMuted} />
            )}
          </Pressable>
          {organizeMenuOpen && (
            <View style={styles.sheetSubgroup}>
              {!isFullCollection && !isCanvas && !pageLocked && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() =>
                    closeActionsThen(() => {
                      setAddBlockInitialKind("collection");
                      setAddBlockOpen(true);
                    })
                  }
                >
                  <IconPlus size={15} color={theme.accent} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Add block…</Text>
                </Pressable>
              )}
              {!pageLocked && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() =>
                    closeActionsThen(() => {
                      setAddPropMode(primaryParentCollectionBlock ? "collection" : "custom");
                      setNewPropKey("");
                      setNewPropVal("");
                      setNewPropType("text");
                      setAddingProp(true);
                    })
                  }
                >
                  <IconTag size={15} color={theme.textSoft} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Add property…</Text>
                </Pressable>
              )}
              {!pageLocked && scopedModels.length > 0 && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() => closeActionsThen(() => setModelPickerOpen(true))}
                >
                  <IconLayers size={15} color={theme.textSoft} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                    {(node.models?.length ?? 0) > 0 ? "Manage models…" : "Attach model…"}
                  </Text>
                </Pressable>
              )}
              {!pageLocked && !displayDesc.trim() && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() =>
                    closeActionsThen(() => {
                      setEditingDesc(true);
                      setTimeout(() => descInputRef.current?.focus(), 60);
                    })
                  }
                >
                  <IconFileText size={15} color={theme.textSoft} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Add description</Text>
                </Pressable>
              )}
              {!pageLocked && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() => closeActionsThen(() => setCoverSheetOpen(true))}
                >
                  <IconImage size={15} color={theme.textSoft} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                    {node.props?.cover ? "Change cover & icon" : "Add cover & icon"}
                  </Text>
                </Pressable>
              )}
              {!isFullCollection && !isCanvas && !pageLocked && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() => closeActionsThen(() => setAiSheetOpen(true))}
                >
                  <Text style={{ fontSize: 14, color: theme.accent, width: 15, textAlign: "center" }}>✦</Text>
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>AI assistant…</Text>
                </Pressable>
              )}
              {!isViewer && pageEditPolicy.allowed && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() => {
                    setActionsOpen(false);
                    void Haptics.selectionAsync();
                    void onSavePatch(node.id, {
                      props: { _page_locked: userPageLocked ? null : "true" },
                    });
                  }}
                >
                  <Text style={{ fontSize: 14, width: 15, textAlign: "center" }}>
                    {userPageLocked ? "🔓" : "🔒"}
                  </Text>
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                    {userPageLocked ? "Unlock page" : "Lock page (read-only)"}
                  </Text>
                </Pressable>
              )}
              <Pressable
                style={styles.sheetSubRow}
                onPress={() => {
                  setActionsOpen(false);
                  void Haptics.selectionAsync();
                  onOpenNodeNewTab(node);
                }}
              >
                <IconExternalLink size={15} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Open in new tab</Text>
              </Pressable>
              {!isFullCollection && !isCanvas && !pageLocked && !isViewer && onCreateExtractedNote && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() => closeActionsThen(() => openExtractComposer())}
                >
                  <IconSplit size={15} color={theme.textSoft} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                    Extract to new note…
                  </Text>
                </Pressable>
              )}
              {!isFullCollection && !isCanvas && !pageLocked && !isViewer && onMergeIntoTarget && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() =>
                    closeActionsThen(() => {
                      setMergeSearch("");
                      setMergeModalOpen(true);
                    })
                  }
                >
                  <IconLayers size={15} color={theme.textSoft} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Merge note into…</Text>
                </Pressable>
              )}
              <Pressable
                style={styles.sheetSubRow}
                onPress={() => closeActionsThen(() => setHistoryOpen(true))}
              >
                <IconClock size={15} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Page history</Text>
              </Pressable>
            </View>
          )}

          {/* Grouped Share & Export submenu */}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: shareExportMenuOpen }}
            style={styles.sheetRow}
            onPress={() => {
              void Haptics.selectionAsync();
              setShareExportMenuOpen((v) => !v);
            }}
          >
            <IconShare size={16} color={theme.textSoft} />
            <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Share & export</Text>
            {shareExportMenuOpen ? (
              <IconChevronDown size={15} color={theme.textMuted} />
            ) : (
              <IconChevronRight size={15} color={theme.textMuted} />
            )}
          </Pressable>
          {shareExportMenuOpen && (
            <View style={styles.sheetSubgroup}>
              {!isViewer && (
                <Pressable
                  style={styles.sheetSubRow}
                  onPress={() => closeActionsThen(() => void openShareSheet())}
                >
                  <IconShare size={15} color={theme.textSoft} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Share read-only link…</Text>
                </Pressable>
              )}
              <Pressable
                style={styles.sheetSubRow}
                onPress={() => closeActionsThen(() => setExportOpen(true))}
              >
                <IconDownload size={15} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Export (MD / JSON / CSV)…</Text>
              </Pressable>
              <Pressable
                style={styles.sheetSubRow}
                onPress={() => {
                  setActionsOpen(false);
                  const cleanMd = stripAllEmbedMarkers(bodyDraft || "").trim();
                  const payload = cleanMd
                    ? /^#\s+/.test(cleanMd)
                      ? cleanMd
                      : `# ${titleDraft}\n\n${cleanMd}`
                    : `# ${titleDraft}`;
                  void Clipboard.setStringAsync(payload);
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  onNotify?.("Copied Markdown to clipboard");
                }}
              >
                <IconCopy size={15} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Copy Markdown</Text>
              </Pressable>
            </View>
          )}

          {!isViewer && (
            <>
              <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />

              <Pressable
                style={styles.sheetRow}
                onPress={() =>
                  closeActionsThen(() => {
                    onTrashNode(node);
                  })
                }
              >
                <IconTrash size={16} color={theme.err} />
                <Text style={[styles.sheetRowTxt, { color: theme.err }]}>Move to Trash</Text>
              </Pressable>
            </>
          )}

          {!isFullCollection && !isCanvas && wordStats.chars > 0 && (
            <Text style={[styles.menuWordStats, { color: theme.textDim }]}>
              {wordStats.words} {wordStats.words === 1 ? "word" : "words"} · {wordStats.chars} chars
              {wordStats.readMins > 0 ? ` · ~${wordStats.readMins} min read` : ""}
            </Text>
          )}
        </ScrollView>
      </BottomSheet>
      )}

      {/* Quick Location Picker Sheet (from instant quick-capture Location pill) */}
      {quickLocationMounted && (
        <BottomSheet
          visible={quickLocationOpen}
          onClose={() => setQuickLocationOpen(false)}
          title="Move Note to Location"
          maxHeightFraction={0.72}
        >
          <ScrollView contentContainerStyle={styles.sheetList} keyboardShouldPersistTaps="handled">
            <Pressable
              style={[
                styles.sheetRow,
                node.parent_id == null && { backgroundColor: theme.accentBg },
              ]}
              onPress={() => {
                setQuickLocationOpen(false);
                if (node.parent_id != null && onBulkMoveRows) {
                  void Haptics.selectionAsync();
                  void onBulkMoveRows([node.id], null);
                }
              }}
            >
              <IconFolder size={16} color={node.parent_id == null ? theme.accent : theme.textSoft} />
              <Text
                style={[
                  styles.sheetRowTxt,
                  { color: node.parent_id == null ? theme.accent : theme.text },
                ]}
              >
                Top level (Workspace root)
              </Text>
              {node.parent_id == null && <IconCheck size={15} color={theme.accent} />}
            </Pressable>
            {allNodes
              .filter(
                (n) =>
                  n.id !== node.id &&
                  !isTrashedNode(n) &&
                  !isTemplateNode(n) &&
                  !isBackingList(n) &&
                  !isCollectionRow(n),
              )
              .sort((a, b) => (a.title || "").localeCompare(b.title || ""))
              .map((target) => {
                const selected = node.parent_id === target.id;
                return (
                  <Pressable
                    key={target.id}
                    style={[styles.sheetRow, selected && { backgroundColor: theme.accentBg }]}
                    onPress={() => {
                      setQuickLocationOpen(false);
                      if (!selected && onBulkMoveRows) {
                        void Haptics.selectionAsync();
                        void onBulkMoveRows([node.id], target.id);
                      }
                    }}
                  >
                    <IconFileText size={16} color={selected ? theme.accent : theme.textSoft} />
                    <Text
                      style={[
                        styles.sheetRowTxt,
                        { color: selected ? theme.accent : theme.text },
                      ]}
                      numberOfLines={1}
                    >
                      {target.title || "Untitled"}
                    </Text>
                    {selected && <IconCheck size={15} color={theme.accent} />}
                  </Pressable>
                );
              })}
          </ScrollView>
        </BottomSheet>
      )}

      {/* Focused Rich Property Editor Bottom Sheet (Date, Rating, Progress, Currency, URL, Email, Phone, Relation) */}
      {richPropSheetMounted && (
      <BottomSheet
        visible={richPropEditSpec !== null}
        onClose={() => setRichPropEditSpec(null)}
        title={richPropEditSpec?.key ?? "Edit property"}
        maxHeightFraction={0.72}
      >
        {richPropEditSpec && (
          <ScrollView contentContainerStyle={styles.propModalBody} keyboardShouldPersistTaps="handled">
            <RichPropertyWidget
              field={{
                name: richPropEditSpec.key,
                type: richPropEditSpec.widget,
                relationTarget: richPropEditSpec.relationTarget,
                currencySymbol: richPropEditSpec.currencySymbol,
                choices: richPropEditSpec.choices,
              }}
              value={node.props?.[richPropEditSpec.key]}
              allNodes={allNodes}
              excludeNodeId={node.id}
              readonly={pageLocked}
              onChange={(nextVal) => handlePropUpdate(richPropEditSpec.key, nextVal)}
              onOpenNode={(target) => {
                setRichPropEditSpec(null);
                onSelectNode(target);
              }}
            />
          </ScrollView>
        )}
      </BottomSheet>
      )}

      {/* Public Read-Only Share Sheet */}
      {shareSheetMounted && (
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
      )}
      {/* Add Block & Block Settings Modals (conditionally mounted so closed sheets do zero work on keystrokes) */}
      {addBlockOpen && (
        <AddBlockSheet
          visible={addBlockOpen}
          initialKind={addBlockInitialKind}
          allNodes={allNodes}
          allBlocks={blocks}
          models={scopedModels}
          automations={parsedStudioAutomations}
          reports={parsedStudioReports}
          currentPageId={node.id}
          onClose={() => setAddBlockOpen(false)}
          onCreateBlock={async (kind, configDcf) => {
            if (dirtyRef.current) {
              await flushSave(
                latestDraftRef.current.title,
                latestDraftRef.current.body,
                node.id,
                draftVersionRef.current,
              );
            }
            await onCreateBlock(node.id, kind, configDcf, true);
            setAddBlockOpen(false);
          }}
          onCreateCanvasDiagram={
            onCreateCanvasChild
              ? async (title) => {
                  setAddBlockOpen(false);
                  await onCreateCanvasChild(node, title);
                }
              : undefined
          }
        />
      )}

      {editingBlock !== null && (
        <BlockSettingsModal
          visible={editingBlock !== null}
          block={editingBlock}
          allNodes={allNodes}
          allBlocks={blocks}
          models={models}
          isVaultOwner={isVaultOwner}
          automations={parsedStudioAutomations}
          reports={parsedStudioReports}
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
      )}

      {/* Page Extras Modals: Cover/Icon, History, Outline, Backlinks, Export (conditionally mounted) */}
      {coverSheetOpen && (
        <PageCoverIconSheet
          visible={coverSheetOpen}
          onClose={() => setCoverSheetOpen(false)}
          node={node}
          server={server}
          wsId={workspaceId}
          onSave={async (patch) => {
            if (typeof patch.cover === "string" && patch.cover.includes("/api/v1/blobs/")) {
              onAttachmentPresenceChange?.(node.id, true);
            }
            await onSavePatch(node.id, { props: patch });
            onNotify?.("Updated cover & icon");
          }}
        />
      )}

      {historyOpen && (
        <PageHistoryModal
          visible={historyOpen}
          onClose={() => setHistoryOpen(false)}
          serverId={server.id}
          vault={server.activeVault}
          nodeId={node.id}
          currentTitle={titleDraft}
          currentBody={bodyDraft}
          readOnly={pageLocked || bodyUnavailable}
          onRestore={
            pageLocked || bodyUnavailable
              ? undefined
              : (restoredTitle, restoredBody) => {
                  draftVersionRef.current += 1;
                  const ver = draftVersionRef.current;
                  latestDraftRef.current = {
                    nodeId: node.id,
                    title: restoredTitle,
                    body: restoredBody,
                    bodyOmitted: false,
                  };
                  dirtyRef.current = true;
                  setTitleDraft(restoredTitle);
                  setBodyDraft(restoredBody);
                  void flushSave(restoredTitle, restoredBody, node.id, ver);
                  onNotify?.("Restored page snapshot");
                }
          }
        />
      )}

      {outlineOpen && (
        <PageOutlineSheet
          visible={outlineOpen}
          onClose={() => setOutlineOpen(false)}
          title={titleDraft || "Untitled"}
          bodyMd={bodyDraft}
          onSelectHeading={(h) => {
            setOutlineOpen(false);
            const slug = h.slug || slugifyHeading(h.text);
            tryScrollToHeadingTarget({ slug, text: h.text, nonce: Date.now() + Math.random() });
          }}
        />
      )}

      {backlinksOpen && (
        <PageBacklinksSheet
          visible={backlinksOpen}
          onClose={() => setBacklinksOpen(false)}
          node={node}
          allNodes={allNodes}
          onOpenNode={onSelectNode}
        />
      )}

      {exportOpen && (
        <PageExportSheet
          visible={exportOpen}
          onClose={() => setExportOpen(false)}
          node={node}
          titleOverride={titleDraft}
          bodyOverride={bodyDraft}
          allNodes={allNodes}
          collectionRows={
            isFullCollection && primaryCollectionBlock ? rowsForBlock(primaryCollectionBlock) : undefined
          }
          collectionFields={
            isFullCollection && primaryCollectionBlock
              ? (() => {
                  const cfg = parseFlatDcf(primaryCollectionBlock.config_dcf);
                  const schemaFields = parseCollectionFields(cfg);
                  const form = resolveModelFormForBlock(primaryCollectionBlock);
                  if (!form?.fields?.length) return schemaFields;
                  const seen = new Set(schemaFields.map((f) => f.name));
                  const modelSpecs: CollectionFieldSpec[] = form.fields
                    .filter((f) => !seen.has(f.name))
                    .map((f) => ({ name: f.name, type: "text" as CollectionFieldType }));
                  return [...modelSpecs, ...schemaFields];
                })()
              : undefined
          }
        />
      )}
      {/* Attach / Detach Models Bottom Sheet */}
      {modelPickerMounted && (
      <BottomSheet
        visible={modelPickerOpen}
        onClose={() => setModelPickerOpen(false)}
        title="Attach Models to Page"
      >
        <ScrollView contentContainerStyle={styles.sheetList}>
          {scopedModels.length === 0 ? (
            <Text style={{ fontSize: 13.5, color: theme.textMuted, padding: 14 }}>
              No models in this workspace yet.
            </Text>
          ) : (
            scopedModels.map((m) => {
              const attached = (node.models ?? []).includes(m.name);
              return (
                <Pressable
                  key={m.id}
                  style={[styles.sheetRow, attached && { backgroundColor: theme.accentBg }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    const cur = node.models ?? [];
                    const next = attached
                      ? cur.filter((x) => x !== m.name)
                      : [...cur, m.name];
                    void onSavePatch(node.id, { models: next });
                  }}
                >
                  <IconLayers size={15} color={attached ? theme.accent : theme.textMuted} />
                  <Text style={[styles.sheetRowTxt, { color: attached ? theme.accent : theme.text }]}>
                    {formatModelDisplayName(m.name)}
                  </Text>
                  {attached && <IconCheck size={15} color={theme.accent} />}
                </Pressable>
              );
            })
          )}
          {onOpenModelsManager ? (
            <>
              <View style={[styles.sheetSep, { backgroundColor: theme.border }]} />
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  setModelPickerOpen(false);
                  onOpenModelsManager();
                }}
              >
                <IconSettings size={15} color={theme.accent} />
                <Text style={[styles.sheetRowTxt, { color: theme.accent, fontWeight: "600" }]}>
                  Manage workspace models…
                </Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </BottomSheet>
      )}

      {/* AI Note Assistant Sheet */}
      {aiSheetOpen && (
        <AiComposeSheet
          visible={aiSheetOpen}
          server={server}
          workspaceId={workspaceId}
          noteTitle={titleDraft || node.title}
          noteBody={bodyDraft}
          selectedText={
            editing && prevSelectionRef.current.end > prevSelectionRef.current.start
              ? bodyDraft.slice(
                  Math.max(0, Math.min(bodyDraft.length, prevSelectionRef.current.start)),
                  Math.max(0, Math.min(bodyDraft.length, prevSelectionRef.current.end)),
                )
              : undefined
          }
          isEditing={editing}
          connected={connected}
          onClose={() => setAiSheetOpen(false)}
          onInsertText={(text) => {
            if (editing) {
              insertSnippet(text);
            } else {
              const sep = bodyDraft.trim().length > 0 ? "\n\n" : "";
              applyBodyChange(`${bodyDraft}${sep}${text}`);
            }
            onNotify?.("Inserted AI output");
          }}
          onReplaceSelection={(text) => {
            const sel = prevSelectionRef.current;
            const start = Math.max(0, Math.min(bodyDraft.length, Math.min(sel.start, sel.end)));
            const end = Math.max(start, Math.min(bodyDraft.length, Math.max(sel.start, sel.end)));
            const next = bodyDraft.slice(0, start) + text + bodyDraft.slice(end);
            applyBodyChange(next, { immediate: true });
            updateEditorSelection({ start, end: start + text.length });
            onNotify?.("Replaced selection with AI output");
          }}
          onReplaceBody={(text) => {
            applyBodyChange(text, { immediate: true });
            onNotify?.("Replaced note with AI output");
          }}
          onOpenAiSettings={onOpenAiSettings}
          onNotify={onNotify}
        />
      )}

      {/* Insert Template Bottom Sheet (with Token Expansion, Prompts, Cursor Insert & Property Merge) */}
      {templatePickerMounted && (
      <BottomSheet
        visible={templatePickerOpen}
        onClose={() => {
          setTemplatePickerOpen(false);
          pendingTemplateCursorRef.current = null;
        }}
        title="Insert Template"
      >
        <ScrollView contentContainerStyle={styles.sheetList}>
          {(() => {
            const templates = listSelectableTemplates(allNodes, blocks);
            if (templates.length === 0) {
              return (
                <Text style={{ fontSize: 13.5, color: theme.textMuted, padding: 14 }}>
                  No templates yet. Move any page into your Templates folder or use "Save as template" from the page menu.
                </Text>
              );
            }
            const anyHasModels = templates.some((t) => (t.models?.length ?? 0) > 0);
            return (
              <>
                {anyHasModels ? (
                  <Pressable
                    style={[
                      styles.sheetRow,
                      {
                        justifyContent: "space-between",
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                        marginBottom: 4,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setAttachTemplateModels((v) => !v);
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.sheetRowTxt, { color: theme.text, fontWeight: "600" }]}>
                        Attach template models
                      </Text>
                      <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                        Also attach any models defined on the chosen template
                      </Text>
                    </View>
                    <View
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 6,
                        borderWidth: 1.5,
                        borderColor: attachTemplateModels ? theme.accent : theme.borderStrong,
                        backgroundColor: attachTemplateModels ? theme.accent : "transparent",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {attachTemplateModels ? <IconCheck size={13} color={theme.accentText} /> : null}
                    </View>
                  </Pressable>
                ) : null}
                {templates.map((tpl) => {
                  const display = formatTemplateNodeDisplayName(tpl);
                  const modelSummary = (tpl.models ?? []).map(formatModelDisplayName).join(", ");
                  return (
                    <Pressable
                      key={tpl.id}
                      style={styles.sheetRow}
                      onPress={() => void handleSelectTemplate(tpl)}
                    >
                      <IconLayers size={15} color={theme.accent} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.sheetRowTxt, { color: theme.text }]} numberOfLines={1}>
                          {display}
                        </Text>
                        {modelSummary ? (
                          <Text style={{ fontSize: 11.5, color: theme.textMuted }} numberOfLines={1}>
                            ❖ {modelSummary}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </>
            );
          })()}
        </ScrollView>
      </BottomSheet>
      )}

      {/* Template Prompt Values Sheet */}
      {templatePromptMounted && (
      <BottomSheet
        visible={templatePromptModal !== null}
        onClose={() => setTemplatePromptModal(null)}
        title={templatePromptModal?.tpl.title || "Template Variables"}
      >
        {templatePromptModal && (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }} keyboardShouldPersistTaps="handled">
            {templatePromptModal.prompts.map((p) => (
              <View key={p.key} style={{ gap: 4 }}>
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.textSoft }}>
                  {p.label}
                </Text>
                <TextInput
                  style={[
                    styles.customChoiceInput,
                    {
                      borderColor: theme.borderStrong,
                      backgroundColor: theme.bgInput,
                      color: theme.text,
                    },
                  ]}
                  value={templatePromptModal.values[p.key] ?? ""}
                  placeholder={p.defaultValue || `Enter ${p.label}...`}
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                  onChangeText={(val) =>
                    setTemplatePromptModal((cur) =>
                      cur ? { ...cur, values: { ...cur.values, [p.key]: val } } : null,
                    )
                  }
                />
              </View>
            ))}
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <Pressable
                style={[styles.shareDangerBtn, { borderColor: theme.border }]}
                onPress={() => setTemplatePromptModal(null)}
              >
                <Text style={{ color: theme.textSoft, fontWeight: "600" }}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.sharePrimaryBtn, { backgroundColor: theme.accent }]}
                onPress={() => {
                  const modal = templatePromptModal;
                  setTemplatePromptModal(null);
                  void applyExpandedTemplate(
                    modal.tpl,
                    modal.tplBody,
                    modal.values,
                    modal.insertCursor,
                  );
                }}
              >
                <Text style={{ color: theme.accentText, fontWeight: "600" }}>Insert Template</Text>
              </Pressable>
            </View>
          </ScrollView>
        )}
      </BottomSheet>
      )}

      {/* Note Composer: Extract to New Note Sheet */}
      {extractModalMounted && (
      <BottomSheet
        visible={extractModal !== null}
        onClose={() => setExtractModal(null)}
        title="Extract to New Note"
      >
        {extractModal && (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }} keyboardShouldPersistTaps="handled">
            {extractModal.mode === "heading" && (() => {
              const headings = extractNoteHeadings(bodyDraft);
              if (headings.length <= 1) return null;
              return (
                <View style={{ gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textMuted }}>
                    Heading section to extract
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {headings.map((h) => {
                      const active = extractModal.headingLineIndex === h.lineIndex;
                      return (
                        <Pressable
                          key={`${h.lineIndex}-${h.slug}`}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: active ? theme.accent : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgCard,
                          }}
                          onPress={() => {
                            const sec = extractHeadingSectionToNote(bodyDraft, h.lineIndex, h.text);
                            setExtractModal((cur) =>
                              cur
                                ? {
                                    ...cur,
                                    headingLineIndex: h.lineIndex,
                                    title: h.text,
                                    preview: (sec?.extractedBody ?? "").slice(0, 200),
                                  }
                                : null,
                            );
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12.5,
                              fontWeight: "600",
                              color: active ? theme.accent : theme.textSoft,
                            }}
                          >
                            {"#".repeat(h.level)} {h.text}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              );
            })()}

            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.textSoft }}>
                New note title
              </Text>
              <TextInput
                style={[
                  styles.customChoiceInput,
                  {
                    borderColor: theme.borderStrong,
                    backgroundColor: theme.bgInput,
                    color: theme.text,
                  },
                ]}
                value={extractModal.title}
                onChangeText={(val) =>
                  setExtractModal((cur) => (cur ? { ...cur, title: val } : null))
                }
                placeholder="Note title..."
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => void handleConfirmExtract()}
              />
            </View>

            {extractModal.preview ? (
              <View
                style={{
                  padding: 10,
                  borderRadius: 8,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.border,
                  backgroundColor: theme.bgCard,
                }}
              >
                <Text style={{ fontSize: 11.5, color: theme.textMuted }} numberOfLines={4}>
                  {extractModal.preview}
                </Text>
              </View>
            ) : null}

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Pressable
                style={[styles.shareDangerBtn, { borderColor: theme.border }]}
                onPress={() => setExtractModal(null)}
              >
                <Text style={{ color: theme.textSoft, fontWeight: "600" }}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.sharePrimaryBtn, { backgroundColor: theme.accent }]}
                onPress={() => void handleConfirmExtract()}
              >
                <Text style={{ color: theme.accentText, fontWeight: "600" }}>Extract</Text>
              </Pressable>
            </View>
          </ScrollView>
        )}
      </BottomSheet>
      )}

      {/* Note Composer: Merge Note Into… Sheet */}
      {mergeModalMounted && (
      <BottomSheet
        visible={mergeModalOpen}
        onClose={() => setMergeModalOpen(false)}
        title="Merge Note Into…"
        maxHeightFraction={0.75}
      >
        <View style={{ padding: 12, gap: 10 }}>
          <TextInput
            style={[
              styles.customChoiceInput,
              {
                borderColor: theme.borderStrong,
                backgroundColor: theme.bgInput,
                color: theme.text,
                flex: 0,
              },
            ]}
            value={mergeSearch}
            onChangeText={setMergeSearch}
            placeholder="Filter target note..."
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            autoCorrect={false}
          />
          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={styles.sheetList} keyboardShouldPersistTaps="handled">
            {(() => {
              const q = mergeSearch.trim().toLowerCase();
              const targets = allNodes
                .filter(
                  (n) =>
                    n.id !== node.id &&
                    !isTrashedNode(n) &&
                    !isTemplateNode(n) &&
                    !isBackingList(n) &&
                    !isCollectionPage(n) &&
                    (!q || (n.title || "").toLowerCase().includes(q)),
                )
                .slice(0, 50);
              if (targets.length === 0) {
                return (
                  <Text style={{ fontSize: 13, color: theme.textMuted, padding: 12 }}>
                    No matching notes.
                  </Text>
                );
              }
              return targets.map((target) => (
                <Pressable
                  key={target.id}
                  style={styles.sheetRow}
                  onPress={() => {
                    setMergeModalOpen(false);
                    Alert.alert(
                      "Merge Note",
                      `Append "${titleDraft || node.title || "Untitled"}" into "${target.title || "Untitled"}" and update incoming links?`,
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Merge",
                          onPress: () => {
                            void (async () => {
                              if (dirtyRef.current) {
                                await flushSave(
                                  latestDraftRef.current.title,
                                  latestDraftRef.current.body,
                                  node.id,
                                  draftVersionRef.current,
                                );
                              }
                              const latestSource: TrackrNode = {
                                ...node,
                                title: titleDraft || node.title,
                                body_md: bodyDraft,
                              };
                              await onMergeIntoTarget?.(latestSource, target);
                            })();
                          },
                        },
                      ],
                    );
                  }}
                >
                  <IconFileText size={15} color={theme.textMuted} />
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]} numberOfLines={1}>
                    {target.title || "Untitled"}
                  </Text>
                </Pressable>
              ));
            })()}
          </ScrollView>
        </View>
      </BottomSheet>
      )}

      {/* Multi-Column Text Cell Editor Bottom Sheet */}
      {editingTextCellMounted && (
      <BottomSheet
        visible={editingTextCell !== null}
        onClose={() => setEditingTextCell(null)}
        title="Edit Layout Cell"
        headerRight={
          <Pressable
            onPress={() => {
              if (!editingTextCell) return;
              const nextBody = setTextCell(
                bodyDraft,
                editingTextCell.cellId,
                editingTextCell.text,
                (id) => pageFlow.blocksById.has(id),
              );
              applyBodyChange(nextBody);
              setEditingTextCell(null);
            }}
            hitSlop={8}
          >
            <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.accent }}>Save</Text>
          </Pressable>
        }
      >
        {editingTextCell && (
          <View style={{ padding: 14, gap: 10 }}>
            <TextInput
              style={{
                minHeight: 160,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                backgroundColor: theme.bgInput,
                color: theme.text,
                padding: 12,
                fontSize: 14.5,
                lineHeight: 21,
                textAlignVertical: "top",
              }}
              multiline
              autoFocus
              keyboardAppearance={theme.mode}
              value={editingTextCell.text}
              onChangeText={(t) =>
                setEditingTextCell((prev) => (prev ? { ...prev, text: t } : null))
              }
              placeholder="Write Markdown for this column cell..."
              placeholderTextColor={theme.textDim}
            />
          </View>
        )}
      </BottomSheet>
      )}
    </KeyboardAvoidingView>
  );
};

export const PageScreen = memo(PageScreenInner);

const styles = StyleSheet.create({
  layoutMiniBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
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
  pageActionRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  expandedBackBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
  },
  expandedBackTxt: {
    fontSize: 13.5,
    fontWeight: "600",
    flexShrink: 1,
  },
  ghostIcon: {
    width: 34,
    height: 34,
    borderRadius: 8,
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
  propsCountHint: {
    fontSize: 11.5,
    fontWeight: "500",
    marginLeft: 2,
  },
  propsBody: {
    gap: 1,
  },
  propRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 34,
    gap: 8,
    paddingVertical: 1,
  },
  propKeyCol: {
    width: 116,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingRight: 4,
  },
  propIconSlot: {
    width: 16,
    alignItems: "center",
    justifyContent: "center",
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
  propRichValRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 32,
    gap: 4,
  },
  propRichValTxt: {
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
  propTagPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  propTagPillTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  propRelChip: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  propRelChipTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  propPlaceholder: {
    fontSize: 13.5,
  },
  propInlineInput: {
    fontSize: 13.5,
    paddingVertical: 4,
    paddingHorizontal: 0,
  },
  propsFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginTop: 2,
  },
  addPropTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 5,
  },
  addPropTriggerTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  propEmptyToggle: {
    paddingVertical: 5,
  },
  propEmptyToggleTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  menuWordStats: {
    fontSize: 11.5,
    textAlign: "center",
    paddingTop: 10,
    paddingBottom: 6,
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
  formatBarWrap: {
    borderTopWidth: 1,
  },
  formatMoreTray: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingTop: 7,
    paddingBottom: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  formatBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingTop: 6,
    gap: 5,
  },
  formatBarInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  fmtPrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minWidth: 34,
    height: 34,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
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
    borderWidth: StyleSheet.hairlineWidth,
  },
  viewSegRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  viewSegBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
  },
  sheetSubgroup: {
    paddingLeft: 18,
    gap: 1,
    paddingBottom: 4,
  },
  sheetSubRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  quickCaptureBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: -2,
    marginBottom: 2,
  },
  quickCapturePills: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  quickCapturePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  quickCapturePillTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  fmtTxt: { fontSize: 12.5, fontWeight: "600" },
  fmtMono: { fontSize: 12.5, fontFamily: MONO_FONT_FAMILY, fontWeight: "700" },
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
  dailyNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 2,
    marginBottom: 2,
  },
  dailyNavBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 3,
  },
  dailyNavTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  dailyNavDate: {
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
});
