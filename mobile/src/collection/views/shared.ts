import type React from "react";
import { StyleSheet } from "react-native";
import { resolveBlobUrl } from "../../api";
import {
  pad2,
  type BaseViewStyle,
  type CollectionFieldSpec,
  type FormField,
  type ModelForm,
  type TagColor,
  type PageBlock,
  type PropValue,
  type SavedBaseView,
  type SavedServer,
  type TrackrNode,
} from "../../types";

export interface DerivedCollectionField {
  name: string;
  kind: "select" | "checkbox" | "date" | "number" | "text";
  fieldType?: string;
  choices: string[];
  choiceColors?: Record<string, TagColor>;
  computed?: boolean;
  modelField?: FormField;
}

export interface ExtraViewProps {
  mode: BaseViewStyle;
  rows: TrackrNode[];
  allNodes?: TrackrNode[];
  fields: DerivedCollectionField[];
  activeSavedView: SavedBaseView | null;
  primaryDateField: string;
  primarySelectField: DerivedCollectionField | null;
  server?: SavedServer | null;
  block?: PageBlock | null;
  modelForm?: ModelForm | null;
  formsByModel?: Record<string, ModelForm>;
  currentUsername?: string;
  collectionNameByNodeId?: ReadonlyMap<number, string>;
  resolveFieldValue?: (
    node: TrackrNode,
    field: string,
  ) => { raw: string; has: boolean } | undefined;
  onOpenRow: (node: TrackrNode) => void;
  onOpenActionMenu: (node: TrackrNode) => void;
  onUpdateRowProps: (node: TrackrNode, patch: Record<string, PropValue | null>) => void;
  onPatchProps?: (node: TrackrNode, patch: Record<string, PropValue | null>) => void;
  onEditCell?: (node: TrackrNode, field: DerivedCollectionField) => void;
  fieldSpecs?: CollectionFieldSpec[];
  onPatchActiveView?: (patch: Partial<SavedBaseView>) => void;
  onAddItem?: (block?: PageBlock | null, initialProps?: Record<string, PropValue>) => void;
  onEnsureNodeBody?: (nodeId: number) => void;
  renderRowActionPills?: (node: TrackrNode) => React.ReactNode;
  selectMode?: boolean;
  selectedRowIds?: Set<number>;
  onToggleSelectRow?: (id: number) => void;
  /** True when the collection owns the full-screen scroll viewport (enables FlatList virtualization). */
  primaryScroll?: boolean;
}

export const LIGHTBOX_EMBEDDED_PAGE_SIZE = 12;
export const MATRIX_COL_PAGE_SIZE = 16;
export const MATRIX_EMBEDDED_ROW_PAGE_SIZE = 16;
export const TREE_EMBEDDED_PAGE_SIZE = 40;
export const TRACKER_EMBEDDED_PAGE_SIZE = 25;
export const TIMELINE_EMBEDDED_PAGE_SIZE = 30;
export const TIMELINE_UNSCHEDULED_PAGE_SIZE = 24;


export const CHART_PALETTE = [
  "#7aa2e3",
  "#4dab7a",
  "#d9a45c",
  "#d884ac",
  "#a78bfa",
  "#5eb5c9",
  "#e06c75",
  "#8db96b",
];

export function readNumericProp(raw: PropValue | undefined): number | null {
  if (raw === undefined || raw === null || typeof raw === "boolean") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[$€£¥,%\s]/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatMetricNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
}

export function isoFromDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function addDays(base: Date, delta: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  next.setDate(next.getDate() + delta);
  return next;
}

export function extractIso(raw: PropValue | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const m = String(raw).trim().match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export function parseLocalIsoDayMs(iso: string | null): number | null {
  if (!iso) return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
}

export function extractDateRange(
  node: TrackrNode,
  startField: string,
  endField?: string,
): { start: string | null; end: string | null } {
  const rawStart =
    startField === "updated_at" ? node.updated_at : node.props?.[startField];
  const sStr = rawStart !== undefined && rawStart !== null ? String(rawStart).trim() : "";
  const rangeMatch = sStr.match(
    /(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\s*(?:\.\.|->|→|to|–|—)\s*(\d{4}-\d{2}-\d{2})/i,
  );
  if (rangeMatch) {
    return { start: rangeMatch[1], end: rangeMatch[2] };
  }
  const start = extractIso(rawStart);
  const rawEnd =
    endField && endField !== startField ? node.props?.[endField] : undefined;
  const end = extractIso(rawEnd) ?? start;
  return { start, end };
}

export function parseCompletedDates(node: TrackrNode): Set<string> {
  const raw = node.props?.completed_dates;
  const out = new Set<string>();
  if (typeof raw !== "string" || !raw.trim()) return out;
  for (const part of raw.split(",")) {
    const clean = part.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) out.add(clean);
  }
  return out;
}

export function computeStreak(dates: Set<string>, today: Date): number {
  let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!dates.has(isoFromDate(cursor))) {
    cursor = addDays(cursor, -1);
  }
  let streak = 0;
  while (dates.has(isoFromDate(cursor)) && streak < 3650) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function extractImageUrl(
  node: TrackrNode,
  imageField: string | undefined,
  server?: SavedServer | null,
): string | null {
  const candidates: string[] = [];
  if (imageField) {
    const v = node.props?.[imageField];
    if (typeof v === "string" && v.trim()) candidates.push(v.trim());
  }
  for (const k of ["cover", "image", "Image", "Photo", "photo", "Thumbnail", "thumbnail", "Attachment"]) {
    const v = node.props?.[k];
    if (typeof v === "string" && v.trim()) candidates.push(v.trim());
  }
  const mdMatch = (node.body_md || "").match(/!\[[^\]]*\]\(([^)\s]+)\)/);
  if (mdMatch?.[1]) candidates.push(mdMatch[1].trim());

  for (const raw of candidates) {
    if (/^(https?:|\/api\/v1\/blobs\/|\/|data:image\/)/i.test(raw)) {
      return server ? resolveBlobUrl(server, raw) : raw;
    }
  }
  return null;
}

export function extractSnippet(body: string, limit = 120): string {
  return (body || "")
    .replace(/:::trackr-[^:\n]+:::/g, " ")
    .replace(/[#*_`>\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}


export const styles = StyleSheet.create({
  chipRow: { flexDirection: "row", gap: 6, paddingVertical: 2 },
  splitTabChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    maxWidth: 180,
  },
  splitTabTxt: { fontSize: 13, fontWeight: "500" },
  detailCard: { borderRadius: 11, borderWidth: 1, padding: 13, gap: 10 },
  detailHeader: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  detailTitle: { fontSize: 16, fontWeight: "700" },
  metaTxt: { fontSize: 12 },
  openBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  openBtnTxt: { fontSize: 12, fontWeight: "600" },
  propGrid: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, gap: 5 },
  propPair: { flexDirection: "row", alignItems: "center", gap: 10 },
  propKey: { width: 92, fontSize: 12 },
  propVal: { flex: 1, fontSize: 12.5, fontWeight: "500" },
  detailBody: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  emptySmall: { fontSize: 12.5 },
  emptyCard: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 10,
    padding: 18,
    alignItems: "center",
  },
  viewInfoRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  timelineRangeTitle: { fontSize: 14, fontWeight: "700", flex: 1, minWidth: 0 },
  timelineControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  timelineSegmentWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  timelineSegmentBtn: {
    minHeight: 40,
    minWidth: 44,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  timelineSegmentTxt: { fontSize: 12.5, fontWeight: "600" },
  timelineNavGroup: { flexDirection: "row", alignItems: "center", gap: 6 },
  timelineNavBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  timelineTodayBtn: {
    minHeight: 40,
    minWidth: 52,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  timelineTodayTxt: { fontSize: 12.5, fontWeight: "700" },
  timelineHintRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  timelineScroll: { borderWidth: 1, borderRadius: 10, overflow: "hidden" },
  timelineHeader: {
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  timelineDayCell: {
    height: "100%",
    justifyContent: "center",
    paddingLeft: 5,
  },
  timelineDayTxt: { fontSize: 12 },
  todayLineWrap: {
    position: "absolute",
    top: 31,
    bottom: 0,
    alignItems: "center",
    zIndex: 3,
    transform: [{ translateX: -3.5 }],
  },
  todayDot: { width: 7, height: 7, borderRadius: 999 },
  todayLineBar: { flex: 1, width: 1.5 },
  timelineRow: { minHeight: 44, justifyContent: "center" },
  timelineRowTouch: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingRight: 10 },
  timelineBar: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    justifyContent: "center",
    gap: 2,
  },
  timelineMiniBarDot: { width: 7, height: 7, borderRadius: 999, alignSelf: "center" },
  timelineOutsideLabel: { marginLeft: 8, maxWidth: 200, gap: 2 },
  timelineBarTitle: { fontSize: 13, fontWeight: "600" },
  timelineBarDates: { fontSize: 12 },
  timelinePill: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  timelinePillTxt: { fontSize: 12.5, fontWeight: "600" },
  eraRulerCard: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  eraRulerTrack: {
    height: 4,
    borderRadius: 999,
    position: "relative",
    marginVertical: 8,
  },
  eraRulerDot: {
    position: "absolute",
    top: -5,
    width: 14,
    height: 14,
    borderRadius: 999,
    borderWidth: 2,
  },
  eraRulerLabels: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  eraYearHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  eraYearBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  eraYearBadgeTxt: { fontSize: 12, fontWeight: "700" },
  eraYearLine: { flex: 1, height: StyleSheet.hairlineWidth },
  eraItemCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  eraItemDot: { width: 8, height: 8, borderRadius: 999 },
  eraTagRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  eraSubTag: {
    fontSize: 12,
    fontWeight: "600",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    overflow: "hidden",
  },
  subCard: { borderRadius: 10, borderWidth: 1, overflow: "hidden" },
  subCardHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  subCardHead: { fontSize: 12.5, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 8 },
  schedSheetBody: { paddingHorizontal: 16, paddingBottom: 18, gap: 14 },
  schedSummaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  schedLabel: { fontSize: 11.5, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  schedPillRow: { flexDirection: "row", gap: 6 },
  schedQuickBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  schedQuickTxt: { fontSize: 12.5, fontWeight: "700" },
  schedInputRow: { flexDirection: "row", gap: 10 },
  schedInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 14,
    fontWeight: "600",
  },
  schedFooterRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 },
  schedActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 9,
    borderWidth: 1,
  },
  schedActionTxt: { fontSize: 13.5, fontWeight: "700" },
  unschedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 14, fontWeight: "500" },
  tinyBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  tinyBtnTxt: { fontSize: 11.5, fontWeight: "600" },
  eraBanner: { paddingVertical: 6, paddingLeft: 24 },
  eraBannerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 6,
    paddingBottom: 8,
  },
  eraBannerPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  eraTxt: { fontSize: 11.5, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.45 },
  chronicleStepBadge: {
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  chronicleStepTxt: { fontSize: 11.5, fontWeight: "700" },
  chronicleSearchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  chronicleSearchInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  chronicleEraPill: { flexDirection: "row", alignItems: "center", gap: 6 },
  chronicleEraDot: { width: 7, height: 7, borderRadius: 999 },
  chronicleRow: { flexDirection: "row", gap: 10 },
  chronicleRail: { width: 16, alignItems: "center" },
  chronicleDot: { width: 9, height: 9, borderRadius: 999, marginTop: 12 },
  chronicleLine: { flex: 1, width: 2, marginTop: 4 },
  chronicleVertGapRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  chronicleDashedLine: {
    width: 0,
    height: 18,
    borderLeftWidth: 1.5,
    borderStyle: "dashed",
  },
  chronicleGapPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  chronicleGapTxt: { fontSize: 10.5, fontWeight: "600" },
  chronicleCard: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    padding: 11,
    marginBottom: 8,
    gap: 5,
  },
  chronicleMetaRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  chronicleDate: { fontSize: 11.5, fontWeight: "700" },
  chronicleTitle: { fontSize: 14.5, fontWeight: "600" },
  chronicleSummary: { fontSize: 12.5, lineHeight: 17 },
  chroniclePillRow: { flexDirection: "row", flexWrap: "wrap", gap: 5, paddingTop: 2 },
  chronicleMetaPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    maxWidth: 150,
  },
  chronicleMetaPillTxt: { fontSize: 11, fontWeight: "600" },
  chronicleClusterCount: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  chronicleClusterCountTxt: { fontSize: 10.5, fontWeight: "700" },
  chronicleClusterItem: { gap: 4 },
  chronicleHorizContent: { paddingVertical: 4, paddingHorizontal: 2, alignItems: "flex-start" },
  chronicleHorizCol: { alignItems: "center" },
  chronicleHorizEra: {
    fontSize: 10.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    maxWidth: 220,
  },
  chronicleHorizSpineRow: {
    width: 248,
    flexDirection: "row",
    alignItems: "center",
    height: 28,
  },
  chronicleHorizLineHalf: { flex: 1, height: 2 },
  chronicleHorizGap: {
    height: 28,
    marginTop: 20,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  chronicleHorizRailSeg: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 2,
  },
  chronicleSpineDatePill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    maxWidth: 180,
  },
  chronicleSpineDateTxt: { fontSize: 11, fontWeight: "700" },
  chronicleHorizStem: { width: 2, height: 12 },
  atlasCanvas: {
    height: 210,
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  atlasGridBg: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  atlasPin: {
    position: "absolute",
    width: 22,
    height: 22,
    borderRadius: 999,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  atlasCallout: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  segWrap: { flexDirection: "row", gap: 4 },
  segBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1 },
  segTxt: { fontSize: 11.5, fontWeight: "600" },
  matrixBox: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 7, overflow: "hidden" },
  matrixRow: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  matrixRowHead: {
    width: 108,
    padding: 8,
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
  },
  matrixCell: {
    width: 132,
    minHeight: 44,
    padding: 7,
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
  },
  matrixHeadTxt: { fontSize: 12, fontWeight: "500" },
  matrixChip: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  matrixChipTxt: { fontSize: 12, fontWeight: "500" },
  pivotNum: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  treeRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 10,
    gap: 4,
  },
  treeToggle: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  treeDot: { width: 5, height: 5, borderRadius: 999 },
  svgCard: { borderRadius: 11, borderWidth: 1, padding: 8, gap: 4 },
  heatGrid: { flexDirection: "row", gap: 3, paddingTop: 8 },
  heatCol: { gap: 3 },
  heatCell: { width: 13, height: 13, borderRadius: 3 },
  lightboxGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  lightboxColumnWrap: { justifyContent: "space-between", gap: 8 },
  lightboxCard: {
    width: "48.5%",
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  lightboxThumb: { width: "100%", height: 124 },
  lightboxThumbPlaceholder: {
    width: "100%",
    height: 124,
    alignItems: "center",
    justifyContent: "center",
  },
  lightboxCaption: { paddingHorizontal: 8, paddingVertical: 7 },
  lightboxTitle: { fontSize: 13, fontWeight: "500" },
  lightboxModal: {
    flex: 1,
    backgroundColor: "#141414",
    justifyContent: "space-between",
    paddingVertical: 44,
  },
  lightboxSlide: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  showMoreBtn: {
    borderWidth: 1,
    borderRadius: 9,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  lightboxModalTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  lightboxModalTitle: { color: "#ffffff", fontSize: 15, fontWeight: "600", flex: 1 },
  lightboxModalBtn: {
    width: 36,
    height: 36,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  lightboxFullImg: { width: "100%", height: "86%" },
  lightboxNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
  trackerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  trackerTodayCount: {
    fontSize: 11.5,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  trackerColsHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  trackerDayGroup: { flexDirection: "row", gap: 4 },
  trackerDayHead: { width: 26, alignItems: "center" },
  trackerDow: { fontSize: 10, fontWeight: "500" },
  trackerNum: { fontSize: 10, fontVariant: ["tabular-nums"] },
  trackerRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  trackerNameCol: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 },
  streakPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
  },
  streakTxt: { fontSize: 10, fontWeight: "600", fontVariant: ["tabular-nums"] },
  trackerCell: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  chartLabel: { fontSize: 12.5, fontWeight: "500", flex: 1 },
  chartVal: { fontSize: 12, fontWeight: "600" },
  hbarTrack: { height: 10, borderRadius: 999, overflow: "hidden" },
  hbarFill: { height: "100%", borderRadius: 999 },
  donutWrap: { flexDirection: "row", alignItems: "center", gap: 14 },
  donutLegend: { flex: 1, gap: 6 },
  legendRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { width: 9, height: 9, borderRadius: 999 },
  legendTxt: { flex: 1, fontSize: 12.5, fontWeight: "500" },
  splitRelChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  matrixAddCellBtn: {
    alignSelf: "flex-start",
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  matrixMoveConfirmBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    borderRadius: 10,
    marginTop: 4,
  },
  lightboxSelectBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    padding: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
});
