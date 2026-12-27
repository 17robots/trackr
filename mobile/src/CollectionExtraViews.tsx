import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Circle, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { authenticatedImageSource, resolveBlobUrl } from "./api";
import { BottomSheet } from "./BottomSheet";
import { ChronicleView } from "./ChronicleView";
import { pillColorsForOption, stripWikilinkBrackets } from "./CollectionPropertiesSheet";
import { PAGE_VIEW_LABELS } from "./filterEval";
import {
  evaluateComputedField,
  evaluateLocalFieldSpec,
  resolveFieldValueForFilter,
  type LocalComputedFieldSpecLike,
} from "./formulas";
import {
  IconCalendar,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconExternalLink,
  IconImage,
  IconMapPin,
  IconMoreHorizontal,
  IconMove,
  IconPlus,
  IconSquare,
  IconTrash,
  IconX,
} from "./Icons";
import { MarkdownView } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  formatRelativeDate,
  isInternalPropKey,
  pageViewOf,
  parseCheckboxValue,
  parseRelationIds,
  pillColorsForValue,
  todayIso,
  type BaseViewStyle,
  type ChartKind,
  type ChartMetric,
  type CollectionFieldSpec,
  type FormField,
  type ModelForm,
  type NotionColor,
  type PageBlock,
  type PropValue,
  type SavedBaseView,
  type SavedServer,
  type TimelineZoom,
  type TrackrNode,
} from "./types";

export interface DerivedCollectionField {
  name: string;
  kind: "select" | "checkbox" | "date" | "number" | "text";
  fieldType?: string;
  choices: string[];
  choiceColors?: Record<string, NotionColor>;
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

/**
 * Evenly samples timeline era ruler groups when there are many unique years so the
 * compact ruler track never mounts hundreds of overlapping native Pressable dots.
 */
export function sampleTimelineEraRulerGroups<T>(groups: readonly T[], maxDots = 60): T[] {
  if (groups.length <= maxDots) return [...groups];
  const safeMax = Math.max(2, maxDots);
  const out: T[] = [];
  const lastIdx = groups.length - 1;
  for (let i = 0; i < safeMax; i += 1) {
    const idx = Math.round((i / (safeMax - 1)) * lastIdx);
    out.push(groups[idx]);
  }
  return out;
}

/**
 * Order chart buckets appropriately by chart type:
 * - For `line` charts, preserves chronological (ISO dates), numeric, or natural X-axis order.
 * - For `bar` / `hbar` / `donut`, sorts descending by value.
 */
export function sortChartSeries<T extends { label: string; value: number }>(
  entries: readonly T[],
  chartKind: ChartKind,
): T[] {
  const out = [...entries];
  if (chartKind !== "line") {
    out.sort((a, b) => b.value - a.value);
    return out;
  }
  const nonEmpty = out.filter((e) => e.label !== "Unassigned");
  if (nonEmpty.length === 0) return out;

  const isoRe = /^\d{4}-\d{2}(?:-\d{2})?(?:[T ]\d{2}:\d{2})?$/;
  if (nonEmpty.every((e) => isoRe.test(e.label.trim()))) {
    out.sort((a, b) => {
      if (a.label === "Unassigned") return 1;
      if (b.label === "Unassigned") return -1;
      return a.label.localeCompare(b.label);
    });
    return out;
  }

  const nums = nonEmpty.map((e) => Number(e.label.trim()));
  if (nums.every((n) => Number.isFinite(n))) {
    out.sort((a, b) => {
      if (a.label === "Unassigned") return 1;
      if (b.label === "Unassigned") return -1;
      return Number(a.label.trim()) - Number(b.label.trim());
    });
    return out;
  }

  // Otherwise preserve natural bucket insertion order
  return out;
}

const CHART_PALETTE = [
  "#7aa2e3",
  "#4dab7a",
  "#d9a45c",
  "#d884ac",
  "#a78bfa",
  "#5eb5c9",
  "#e06c75",
  "#8db96b",
];

function readNumericProp(raw: PropValue | undefined): number | null {
  if (raw === undefined || raw === null || typeof raw === "boolean") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[$€£¥,%\s]/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatMetricNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isoFromDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDays(base: Date, delta: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  next.setDate(next.getDate() + delta);
  return next;
}

function extractIso(raw: PropValue | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const m = String(raw).trim().match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function parseIsoDayMs(iso: string | null): number | null {
  if (!iso) return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
}

function extractDateRange(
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

function parseCompletedDates(node: TrackrNode): Set<string> {
  const raw = node.props?.completed_dates;
  const out = new Set<string>();
  if (typeof raw !== "string" || !raw.trim()) return out;
  for (const part of raw.split(",")) {
    const clean = part.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) out.add(clean);
  }
  return out;
}

function computeStreak(dates: Set<string>, today: Date): number {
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

function extractImageUrl(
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

function extractSnippet(body: string, limit = 120): string {
  return (body || "")
    .replace(/:::trackr-[^:\n]+:::/g, " ")
    .replace(/[#*_`>\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

/* ============================================================================
 * 1. SPLIT VIEW (Master-Detail list + expandable inline preview)
 * ============================================================================ */
function SplitCollectionView({
  rows,
  allNodes,
  fields,
  fieldSpecs,
  activeSavedView,
  server,
  modelForm,
  formsByModel,
  currentUsername,
  collectionNameByNodeId,
  resolveFieldValue,
  onOpenRow,
  onOpenActionMenu,
  onUpdateRowProps,
  onPatchProps,
  onEditCell,
  onEnsureNodeBody,
  renderRowActionPills,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const [selectedId, setSelectedId] = useState<number | null>(rows[0]?.id ?? null);
  const [editingFieldName, setEditingFieldName] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const selected = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;
  const applyPatch = onPatchProps ?? onUpdateRowProps;

  useEffect(() => {
    setEditingFieldName(null);
  }, [selected?.id]);

  useEffect(() => {
    if (selected?.body_omitted) {
      onEnsureNodeBody?.(selected.id);
    }
  }, [selected?.id, selected?.body_omitted, onEnsureNodeBody]);

  const effectiveAllNodes = useMemo(() => allNodes ?? rows, [allNodes, rows]);
  const nodesById = useMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of effectiveAllNodes) m.set(n.id, n);
    return m;
  }, [effectiveAllNodes]);

  const specByName = useMemo(() => {
    const m = new Map<string, CollectionFieldSpec>();
    for (const s of fieldSpecs ?? []) m.set(s.name, s);
    return m;
  }, [fieldSpecs]);

  const visibleFields = useMemo(() => {
    const hidden = new Set(activeSavedView?.hiddenCols ?? []);
    const order = activeSavedView?.colOrder ?? [];
    const byName = new Map(fields.map((f) => [f.name, f]));
    const ordered: DerivedCollectionField[] = [];
    const seen = new Set<string>();
    for (const col of order) {
      const f = byName.get(col);
      if (f && !hidden.has(f.name) && !seen.has(f.name)) {
        seen.add(f.name);
        ordered.push(f);
      }
    }
    for (const f of fields) {
      if (!hidden.has(f.name) && !seen.has(f.name)) {
        seen.add(f.name);
        ordered.push(f);
      }
    }
    return ordered;
  }, [fields, activeSavedView?.colOrder, activeSavedView?.hiddenCols]);

  return (
    <View style={{ gap: 10 }}>
      {/* Horizontal pill strip of items for rapid switching */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {rows.map((r) => {
          const active = selected?.id === r.id;
          const isChecked = Boolean(selectMode && selectedRowIds?.has(r.id));
          return (
            <Pressable
              key={r.id}
              style={[
                styles.splitTabChip,
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  backgroundColor: isChecked
                    ? theme.accentBg
                    : active
                      ? theme.accentBg
                      : theme.bgCard,
                  borderColor: isChecked || active ? theme.accent : theme.border,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                if (selectMode && onToggleSelectRow) {
                  onToggleSelectRow(r.id);
                } else {
                  setSelectedId(r.id);
                }
              }}
            >
              {selectMode &&
                (isChecked ? (
                  <IconCheckSquare size={13} color={theme.accent} />
                ) : (
                  <IconSquare size={13} color={theme.textDim} />
                ))}
              <Text
                style={[
                  styles.splitTabTxt,
                  { color: isChecked || active ? theme.accent : theme.text },
                ]}
                numberOfLines={1}
              >
                {r.title || "Untitled"}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Active Detail Pane */}
      {selected && (
        <View
          style={[
            styles.detailCard,
            {
              backgroundColor: theme.bgCard,
              borderColor:
                selectMode && selectedRowIds?.has(selected.id) ? theme.accent : theme.border,
            },
          ]}
        >
          <View style={styles.detailHeader}>
            {selectMode && onToggleSelectRow && (
              <Pressable
                hitSlop={6}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleSelectRow(selected.id);
                }}
              >
                {selectedRowIds?.has(selected.id) ? (
                  <IconCheckSquare size={18} color={theme.accent} />
                ) : (
                  <IconSquare size={18} color={theme.textDim} />
                )}
              </Pressable>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.detailTitle, { color: theme.text }]}>
                {selected.title || "Untitled"}
              </Text>
              <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                Updated {formatRelativeDate(selected.updated_at)}
              </Text>
            </View>
            <Pressable
              style={[
                styles.openBtn,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                if (selectMode && onToggleSelectRow) onToggleSelectRow(selected.id);
                else onOpenRow(selected);
              }}
            >
              <IconExternalLink size={13} color={theme.accent} />
              <Text style={[styles.openBtnTxt, { color: theme.accent }]}>
                {selectMode ? (selectedRowIds?.has(selected.id) ? "Selected" : "Select") : "Open"}
              </Text>
            </Pressable>
            <Pressable
              hitSlop={8}
              onPress={() => onOpenActionMenu(selected)}
              style={{ padding: 4 }}
            >
              <IconMoreHorizontal size={16} color={theme.textMuted} />
            </Pressable>
          </View>

          {/* Properties (respects colOrder/hiddenCols, computed formulas/rollups, tappable relations, inline edit) */}
          {visibleFields.length > 0 && (
            <View style={[styles.propGrid, { borderTopColor: theme.rowSep }]}>
              {visibleFields.map((f) => {
                const rawProp = selected.props?.[f.name];
                const localSpec = specByName.get(f.name) as
                  | (CollectionFieldSpec & LocalComputedFieldSpecLike)
                  | undefined;
                const isLocalComputed =
                  f.fieldType === "formula" ||
                  f.fieldType === "rollup" ||
                  (localSpec?.type as string) === "formula" ||
                  (localSpec?.type as string) === "rollup";
                const isComp = Boolean(f.computed || isLocalComputed);

                if (isComp) {
                  let display = "";
                  if (f.modelField) {
                    const res = evaluateComputedField(
                      selected,
                      f.modelField,
                      effectiveAllNodes,
                      formsByModel,
                      currentUsername,
                    );
                    display = res?.display ?? "";
                  } else if (localSpec && isLocalComputed) {
                    const res = evaluateLocalFieldSpec(
                      selected,
                      localSpec,
                      effectiveAllNodes,
                      formsByModel,
                      currentUsername,
                    );
                    display = res?.display ?? "";
                  } else {
                    const resolved =
                      resolveFieldValue?.(selected, f.name) ??
                      resolveFieldValueForFilter(selected, f.name, {
                        allNodes: effectiveAllNodes,
                        nodesById,
                        modelForm,
                        formsByModel,
                        collectionNameByNodeId,
                        currentUsername,
                      });
                    display = resolved?.raw ?? "";
                  }
                  return (
                    <View key={f.name} style={styles.propPair}>
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      <Text style={[styles.propVal, { color: theme.accent }]} numberOfLines={1}>
                        {display || "—"}
                      </Text>
                    </View>
                  );
                }

                const isRelation =
                  f.fieldType === "relation" ||
                  localSpec?.type === "relation" ||
                  Boolean(f.modelField?.relation_model) ||
                  Boolean(f.modelField && /@relation\b/i.test(f.modelField.doc || ""));

                if (isRelation) {
                  const relIds = parseRelationIds(rawProp);
                  const linkedNodes = relIds
                    .map((id) => nodesById.get(id))
                    .filter((n): n is TrackrNode => Boolean(n));
                  return (
                    <View key={f.name} style={styles.propPair}>
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      {linkedNodes.length > 0 ? (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                          {linkedNodes.map((target) => (
                            <Pressable
                              key={target.id}
                              style={[
                                styles.splitRelChip,
                                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                onOpenRow(target);
                              }}
                            >
                              <Text
                                style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}
                                numberOfLines={1}
                              >
                                {target.title || `#${target.id}`}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      ) : (
                        <Pressable
                          disabled={!onEditCell}
                          onPress={() => onEditCell?.(selected, f)}
                        >
                          <Text style={[styles.propVal, { color: theme.textDim }]}>
                            {rawProp !== undefined && rawProp !== null && String(rawProp).trim()
                              ? stripWikilinkBrackets(String(rawProp))
                              : onEditCell
                                ? "+ Link"
                                : "—"}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                }

                if (f.kind === "checkbox") {
                  const checked = parseCheckboxValue(rawProp);
                  return (
                    <Pressable
                      key={f.name}
                      style={styles.propPair}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (onEditCell) onEditCell(selected, f);
                        else applyPatch(selected, { [f.name]: !checked });
                      }}
                    >
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                        {checked ? (
                          <IconCheckSquare size={14} color={theme.accent} />
                        ) : (
                          <IconSquare size={14} color={theme.textDim} />
                        )}
                        <Text style={[styles.propVal, { color: theme.text }]}>
                          {checked ? "Yes" : "No"}
                        </Text>
                      </View>
                    </Pressable>
                  );
                }

                const isInlineEditing = editingFieldName === f.name;
                const valStr =
                  rawProp === undefined || rawProp === null ? "" : String(rawProp).trim();

                if (isInlineEditing) {
                  return (
                    <View key={f.name} style={[styles.propPair, { width: "100%" }]}>
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      {f.kind === "select" && f.choices.length > 0 ? (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 2 }}>
                          {f.choices.map((ch) => {
                            const active = ch === valStr;
                            const c = pillColorsForOption(ch, theme.mode, f.choiceColors);
                            return (
                              <Pressable
                                key={ch}
                                style={[
                                  styles.splitRelChip,
                                  {
                                    backgroundColor: active ? c.bg : theme.bgElevated,
                                    borderColor: active ? c.border : theme.border,
                                  },
                                ]}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  applyPatch(selected, { [f.name]: active ? null : ch });
                                  setEditingFieldName(null);
                                }}
                              >
                                <Text style={{ fontSize: 11.5, fontWeight: "600", color: active ? c.fg : theme.textSoft }}>
                                  {ch}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <TextInput
                            style={[
                              styles.schedInput,
                              {
                                flex: 1,
                                color: theme.text,
                                backgroundColor: theme.bgInput,
                                borderColor: theme.accentBorder,
                                paddingVertical: 5,
                              },
                            ]}
                            autoFocus
                            value={editDraft}
                            onChangeText={setEditDraft}
                            keyboardType={f.kind === "number" ? "numeric" : "default"}
                            returnKeyType="done"
                            onSubmitEditing={() => {
                              const cleaned = editDraft.trim();
                              const nextVal =
                                !cleaned
                                  ? null
                                  : f.kind === "number" && Number.isFinite(Number(cleaned))
                                    ? Number(cleaned)
                                    : cleaned;
                              applyPatch(selected, { [f.name]: nextVal });
                              setEditingFieldName(null);
                            }}
                          />
                          <Pressable
                            style={[
                              styles.tinyBtn,
                              { backgroundColor: theme.accent, borderColor: theme.accent },
                            ]}
                            onPress={() => {
                              const cleaned = editDraft.trim();
                              const nextVal =
                                !cleaned
                                  ? null
                                  : f.kind === "number" && Number.isFinite(Number(cleaned))
                                    ? Number(cleaned)
                                    : cleaned;
                              applyPatch(selected, { [f.name]: nextVal });
                              setEditingFieldName(null);
                            }}
                          >
                            <IconCheck size={12} color={theme.accentText} />
                          </Pressable>
                        </View>
                      )}
                    </View>
                  );
                }

                return (
                  <Pressable
                    key={f.name}
                    style={styles.propPair}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      if (onEditCell) {
                        onEditCell(selected, f);
                      } else {
                        setEditDraft(valStr);
                        setEditingFieldName(f.name);
                      }
                    }}
                  >
                    <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                    <Text
                      style={[styles.propVal, { color: valStr ? theme.text : theme.textDim }]}
                      numberOfLines={1}
                    >
                      {valStr || "—"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {renderRowActionPills?.(selected)}

          {/* Markdown preview */}
          {selected.body_omitted ? (
            <Text style={[styles.emptySmall, { color: theme.textDim }]}>Loading page…</Text>
          ) : selected.body_md?.trim() ? (
            <View style={[styles.detailBody, { borderTopColor: theme.rowSep }]}>
              <MarkdownView
                text={selected.body_md.split("\n").slice(0, 24).join("\n")}
                server={server}
              />
            </View>
          ) : (
            <Text style={[styles.emptySmall, { color: theme.textDim }]}>No page body yet.</Text>
          )}
        </View>
      )}
    </View>
  );
}

/* ============================================================================
 * 2. TIMELINE VIEW (Mobile-first Gantt with zoom, pan, quick-reschedule & numeric era mode)
 * ============================================================================ */
const TIMELINE_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const TIMELINE_SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const TIMELINE_ZOOM_CONFIG: Record<
  TimelineZoom,
  { dayW: number; windowDays: number; shiftDays: number; label: string }
> = {
  week: { dayW: 46, windowDays: 21, shiftDays: 7, label: "Week" },
  month: { dayW: 26, windowDays: 45, shiftDays: 14, label: "Month" },
  quarter: { dayW: 11, windowDays: 112, shiftDays: 28, label: "Quarter" },
};

function parseIsoDateLocal(iso: string | null): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (
    d.getFullYear() !== parts[0] ||
    d.getMonth() !== parts[1] - 1 ||
    d.getDate() !== parts[2]
  ) {
    return null;
  }
  return d;
}

function diffDaysLocal(aMs: number, bMs: number): number {
  return Math.round((aMs - bMs) / 86_400_000);
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const d = parseIsoDateLocal(iso);
  if (!d) return iso;
  return isoFromDate(addDays(d, deltaDays));
}

function TimelineCollectionView({
  rows,
  activeSavedView,
  primaryDateField,
  primarySelectField,
  onOpenRow,
  onUpdateRowProps,
  onPatchActiveView,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const handleRowTap = (node: TrackrNode) => {
    if (selectMode && onToggleSelectRow) {
      void Haptics.selectionAsync();
      onToggleSelectRow(node.id);
    } else {
      onOpenRow(node);
    }
  };
  const startField = activeSavedView?.startDateField || primaryDateField;
  const endField = activeSavedView?.endDateField;
  const canSchedule = startField !== "updated_at";
  const today = todayIso();
  const todayDate = useMemo(() => parseIsoDateLocal(today) ?? new Date(), [today]);
  const todayMs = todayDate.getTime();

  const [zoom, setZoom] = useState<TimelineZoom>(activeSavedView?.timelineZoom ?? "month");
  useEffect(() => {
    if (activeSavedView?.timelineZoom) {
      setZoom(activeSavedView.timelineZoom);
    }
  }, [activeSavedView?.timelineZoom]);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<number | null>(null);
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const [unschedLimit, setUnschedLimit] = useState(12);
  const [embeddedChronoLimit, setEmbeddedChronoLimit] = useState(TIMELINE_EMBEDDED_PAGE_SIZE);
  const [embeddedGanttLimit, setEmbeddedGanttLimit] = useState(TIMELINE_EMBEDDED_PAGE_SIZE);

  // Partition ISO-dated items
  const { scheduled, unscheduled } = useMemo(() => {
    const sched: Array<{
      node: TrackrNode;
      startIso: string;
      endIso: string;
      sMs: number;
      eMs: number;
    }> = [];
    const unsched: TrackrNode[] = [];
    for (const r of rows) {
      const { start, end } = extractDateRange(r, startField, endField);
      const sMs = parseIsoDayMs(start);
      if (sMs === null || !start) {
        unsched.push(r);
        continue;
      }
      const rawEMs = parseIsoDayMs(end);
      const eMs = rawEMs !== null && rawEMs >= sMs ? rawEMs : sMs;
      sched.push({
        node: r,
        startIso: start,
        endIso: rawEMs !== null && rawEMs >= sMs && end ? end : start,
        sMs,
        eMs,
      });
    }
    sched.sort((a, b) => a.sMs - b.sMs || (a.node.title || "").localeCompare(b.node.title || ""));
    return { scheduled: sched, unscheduled: unsched };
  }, [rows, startField, endField]);

  // Numeric / era year mode detection (matches desktop TimelineView)
  const numericAxisField = useMemo(() => {
    if (startField && startField !== "updated_at") {
      const hasNumeric = rows.some((n) => {
        const v = n.props?.[startField];
        if (v === undefined || v === null || v === "" || typeof v === "boolean") return false;
        const s = String(v).trim();
        return !/^\d{4}-\d{2}-\d{2}/.test(s) && Number.isFinite(Number(s));
      });
      if (hasNumeric) return startField;
    }
    for (const candidate of ["year", "wy", "era_year", "age", "order"]) {
      const hasNumeric = rows.some((n) => {
        const v = n.props?.[candidate];
        return (
          v !== undefined &&
          v !== null &&
          v !== "" &&
          typeof v !== "boolean" &&
          Number.isFinite(Number(v))
        );
      });
      if (hasNumeric) return candidate;
    }
    return null;
  }, [rows, startField]);

  const numericData = useMemo(() => {
    if (!numericAxisField) {
      return {
        field: "",
        entries: [] as Array<{ node: TrackrNode; start: number; end: number | null }>,
        unscheduled: rows,
        min: 0,
        max: 1,
        groups: [] as Array<[number, Array<{ node: TrackrNode; start: number; end: number | null }>]>,
      };
    }
    const entries: Array<{ node: TrackrNode; start: number; end: number | null }> = [];
    const unsched: TrackrNode[] = [];
    for (const n of rows) {
      const raw = n.props?.[numericAxisField];
      if (raw === undefined || raw === null || raw === "" || typeof raw === "boolean") {
        unsched.push(n);
        continue;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        unsched.push(n);
        continue;
      }
      const rawEnd = n.props?.["end-year"] ?? n.props?.end_year;
      const endNum =
        rawEnd !== undefined && rawEnd !== null && rawEnd !== "" && typeof rawEnd !== "boolean"
          ? Number(rawEnd)
          : NaN;
      entries.push({ node: n, start: num, end: Number.isFinite(endNum) ? endNum : null });
    }
    entries.sort((a, b) => a.start - b.start || (a.node.title || "").localeCompare(b.node.title || ""));
    const min = entries.length > 0 ? entries[0].start : 0;
    const max = entries.length > 0 ? entries[entries.length - 1].start : 1;
    const byYear = new Map<number, Array<{ node: TrackrNode; start: number; end: number | null }>>();
    for (const e of entries) {
      if (!byYear.has(e.start)) byYear.set(e.start, []);
      byYear.get(e.start)!.push(e);
    }
    return {
      field: numericAxisField,
      entries,
      unscheduled: unsched,
      min,
      max,
      groups: Array.from(byYear.entries()),
    };
  }, [rows, numericAxisField]);

  const isNumericMode = useMemo(() => {
    if (numericData.entries.length === 0) return false;
    if (startField === numericData.field) return true;
    return scheduled.length === 0;
  }, [numericData, startField, scheduled.length]);

  const [chronoTypeFilter, setChronoTypeFilter] = useState<string>("all");
  const [selectedEraYear, setSelectedEraYear] = useState<number | null>(null);
  const [showUnscheduled, setShowUnscheduled] = useState(
    () => scheduled.length === 0 || unscheduled.length <= 5,
  );

  const chronoTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of numericData.entries) {
      const t = String(e.node.props?.type ?? "").trim().toLowerCase() || "other";
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [numericData.entries]);

  const filteredChronoGroups = useMemo(() => {
    let groups = numericData.groups;
    if (chronoTypeFilter !== "all") {
      groups = groups
        .map(
          ([yr, list]) =>
            [
              yr,
              list.filter(
                (e) =>
                  (String(e.node.props?.type ?? "").trim().toLowerCase() || "other") ===
                  chronoTypeFilter,
              ),
            ] as [number, typeof list],
        )
        .filter(([, list]) => list.length > 0);
    }
    if (selectedEraYear !== null) {
      const exact = groups.filter(([yr]) => yr === selectedEraYear);
      if (exact.length > 0) return exact;
    }
    return groups;
  }, [numericData.groups, chronoTypeFilter, selectedEraYear]);

  type FlatChronoRow =
    | { kind: "year"; year: number }
    | { kind: "item"; item: { node: TrackrNode; start: number; end: number | null } };

  const flatChronoRows = useMemo<FlatChronoRow[]>(() => {
    const out: FlatChronoRow[] = [];
    for (const [yr, list] of filteredChronoGroups) {
      out.push({ kind: "year", year: yr });
      for (const item of list) {
        out.push({ kind: "item", item });
      }
    }
    return out;
  }, [filteredChronoGroups]);

  const sampledRulerGroups = useMemo(
    () => sampleTimelineEraRulerGroups(numericData.groups, 60),
    [numericData.groups],
  );

  // Smart initial anchor date: center near today if items overlap near today, else jump to earliest scheduled item
  const computeSmartAnchor = () => {
    const defaultStart = isoFromDate(addDays(todayDate, -2));
    if (scheduled.length === 0) return defaultStart;
    const nearMin = addDays(todayDate, -14).getTime();
    const nearMax = addDays(todayDate, 35).getTime();
    const hasNearToday = scheduled.some((s) => s.eMs >= nearMin && s.sMs <= nearMax);
    if (hasNearToday) return defaultStart;
    const earliest = parseIsoDateLocal(scheduled[0].startIso);
    return earliest ? isoFromDate(addDays(earliest, -2)) : defaultStart;
  };

  const [anchorIso, setAnchorIso] = useState<string>(() => computeSmartAnchor());
  const anchorDate = useMemo(() => parseIsoDateLocal(anchorIso) ?? todayDate, [anchorIso, todayDate]);
  const anchorMs = anchorDate.getTime();

  const zoomCfg = TIMELINE_ZOOM_CONFIG[zoom];
  const dayW = zoomCfg.dayW;
  const windowDays = zoomCfg.windowDays;
  const trackWidth = Math.max(320, windowDays * dayW);
  const windowEndDate = useMemo(() => addDays(anchorDate, windowDays - 1), [anchorDate, windowDays]);
  const windowEndMs = windowEndDate.getTime();

  const days = useMemo(() => {
    const out: Array<{
      iso: string;
      dayNum: number;
      weekday: number;
      monthIdx: number;
      isToday: boolean;
      isWeekend: boolean;
      isMonthStart: boolean;
      label: string;
    }> = [];
    for (let i = 0; i < windowDays; i++) {
      const d = addDays(anchorDate, i);
      const iso = isoFromDate(d);
      const dow = d.getDay();
      const dayNum = d.getDate();
      const isMonthStart = dayNum === 1 || i === 0;
      const label =
        zoom === "week"
          ? `${TIMELINE_SHORT_DAYS[dow]} ${dayNum}`
          : zoom === "month"
            ? isMonthStart
              ? `${TIMELINE_SHORT_MONTHS[d.getMonth()]} ${dayNum}`
              : String(dayNum)
            : `${d.getMonth() + 1}/${dayNum}`;
      out.push({
        iso,
        dayNum,
        weekday: dow,
        monthIdx: d.getMonth(),
        isToday: iso === today,
        isWeekend: dow === 0 || dow === 6,
        isMonthStart,
        label,
      });
    }
    return out;
  }, [anchorDate, windowDays, zoom, today]);

  const visibleScheduled = useMemo(
    () => scheduled.filter((item) => item.eMs >= anchorMs && item.sMs <= windowEndMs),
    [scheduled, anchorMs, windowEndMs],
  );
  const outsideCount = scheduled.length - visibleScheduled.length;

  const rangeTitle = useMemo(() => {
    const s = anchorDate;
    const e = windowEndDate;
    if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
      return `${TIMELINE_SHORT_MONTHS[s.getMonth()]} ${s.getFullYear()}`;
    }
    if (s.getFullYear() === e.getFullYear()) {
      return `${TIMELINE_SHORT_MONTHS[s.getMonth()]} – ${TIMELINE_SHORT_MONTHS[e.getMonth()]} ${e.getFullYear()}`;
    }
    return `${TIMELINE_SHORT_MONTHS[s.getMonth()]} ${s.getFullYear()} – ${TIMELINE_SHORT_MONTHS[e.getMonth()]} ${e.getFullYear()}`;
  }, [anchorDate, windowEndDate]);

  const todayOffsetDays = diffDaysLocal(todayMs, anchorMs);
  const todayOffsetPx =
    todayOffsetDays >= 0 && todayOffsetDays < windowDays
      ? Math.round((todayOffsetDays + 0.5) * dayW)
      : null;

  const handleChangeZoom = (next: TimelineZoom) => {
    if (next === zoom) return;
    void Haptics.selectionAsync();
    setZoom(next);
    onPatchActiveView?.({ timelineZoom: next });
  };

  const shiftWindow = (dir: -1 | 1) => {
    void Haptics.selectionAsync();
    setAnchorIso((cur) => shiftIsoDate(cur, dir * zoomCfg.shiftDays));
  };

  const jumpToday = () => {
    void Haptics.selectionAsync();
    setAnchorIso(isoFromDate(addDays(todayDate, -2)));
    scrollRef.current?.scrollTo({ x: 0, animated: true });
  };

  const jumpToEarliest = () => {
    if (scheduled.length === 0) return;
    void Haptics.selectionAsync();
    setAnchorIso(shiftIsoDate(scheduled[0].startIso, -2));
    scrollRef.current?.scrollTo({ x: 0, animated: true });
  };

  // Write dates back using either separate endDateField or single-field inline range (YYYY-MM-DD..YYYY-MM-DD)
  const commitDateRange = (node: TrackrNode, startIso: string, endIso: string) => {
    if (!canSchedule) return;
    const sMs = parseIsoDayMs(startIso);
    const eMs = parseIsoDayMs(endIso);
    if (sMs === null) return;
    const safeEnd = eMs !== null && eMs >= sMs ? endIso : startIso;
    if (endField && endField !== startField) {
      onUpdateRowProps(node, { [startField]: startIso, [endField]: safeEnd });
    } else {
      onUpdateRowProps(node, {
        [startField]: safeEnd === startIso ? startIso : `${startIso}..${safeEnd}`,
      });
    }
  };

  const clearDateRange = (node: TrackrNode) => {
    if (!canSchedule) return;
    if (endField && endField !== startField) {
      onUpdateRowProps(node, { [startField]: null, [endField]: null });
    } else {
      onUpdateRowProps(node, { [startField]: null });
    }
  };

  const openQuickSchedule = (node: TrackrNode) => {
    if (!canSchedule) {
      onOpenRow(node);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const { start, end } = extractDateRange(node, startField, endField);
    setEditingNodeId(node.id);
    setDraftStart(start ?? today);
    setDraftEnd(end ?? start ?? today);
  };

  const editingNode = useMemo(
    () => (editingNodeId !== null ? rows.find((r) => r.id === editingNodeId) ?? null : null),
    [editingNodeId, rows],
  );

  const nudgeEditingRange = (deltaStart: number, deltaEnd: number) => {
    if (!editingNode) return;
    const curS = parseIsoDateLocal(draftStart) ? draftStart : today;
    const curE = parseIsoDateLocal(draftEnd) ? draftEnd : curS;
    const nextS = shiftIsoDate(curS, deltaStart);
    let nextE = shiftIsoDate(curE, deltaEnd);
    const nsMs = parseIsoDayMs(nextS) ?? todayMs;
    const neMs = parseIsoDayMs(nextE) ?? nsMs;
    if (neMs < nsMs) nextE = nextS;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraftStart(nextS);
    setDraftEnd(nextE);
    commitDateRange(editingNode, nextS, nextE);
  };

  const moveEditingToToday = () => {
    if (!editingNode) return;
    const sMs = parseIsoDayMs(draftStart);
    const eMs = parseIsoDayMs(draftEnd);
    const dur = sMs !== null && eMs !== null && eMs >= sMs ? diffDaysLocal(eMs, sMs) : 0;
    const nextS = today;
    const nextE = shiftIsoDate(today, dur);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraftStart(nextS);
    setDraftEnd(nextE);
    commitDateRange(editingNode, nextS, nextE);
  };

  const editingDurationDays = useMemo(() => {
    const sMs = parseIsoDayMs(draftStart);
    const eMs = parseIsoDayMs(draftEnd);
    if (sMs === null) return 0;
    if (eMs === null || eMs < sMs) return 1;
    return diffDaysLocal(eMs, sMs) + 1;
  }, [draftStart, draftEnd]);

  // Numeric / Era Year Timeline Mode (matching desktop TimelineView)
  if (isNumericMode) {
    const span = Math.max(1, numericData.max - numericData.min);
    const yearPrefix =
      numericData.field === "wy" || numericData.field === "year" ? "WY" : numericData.field;

    const chronoHeader = (
      <View style={{ gap: 10 }}>
        <View style={styles.viewInfoRow}>
          <Text style={[styles.timelineRangeTitle, { color: theme.text }]} numberOfLines={1}>
            {yearPrefix} {numericData.min} → {numericData.max}
          </Text>
          <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
            {numericData.entries.length} milestones · {numericData.field}
          </Text>
        </View>

        {/* Type filter pills */}
        {chronoTypes.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <Pressable
              style={[
                styles.timelinePill,
                {
                  backgroundColor: chronoTypeFilter === "all" ? theme.accentBg : theme.bgCard,
                  borderColor: chronoTypeFilter === "all" ? theme.accent : theme.border,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setChronoTypeFilter("all");
                setSelectedEraYear(null);
                setEmbeddedChronoLimit(TIMELINE_EMBEDDED_PAGE_SIZE);
              }}
            >
              <Text
                style={[
                  styles.timelinePillTxt,
                  { color: chronoTypeFilter === "all" ? theme.accent : theme.text },
                ]}
              >
                All ({numericData.entries.length})
              </Text>
            </Pressable>
            {chronoTypes.map(([tName, cnt]) => {
              const active = chronoTypeFilter === tName;
              return (
                <Pressable
                  key={tName}
                  style={[
                    styles.timelinePill,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgCard,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setChronoTypeFilter(tName);
                    setSelectedEraYear(null);
                    setEmbeddedChronoLimit(TIMELINE_EMBEDDED_PAGE_SIZE);
                  }}
                >
                  <Text
                    style={[
                      styles.timelinePillTxt,
                      { color: active ? theme.accent : theme.text },
                    ]}
                  >
                    {tName} ({cnt})
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Interactive Proportional Era Ruler */}
        <View
          style={[
            styles.eraRulerCard,
            { backgroundColor: theme.bgCard, borderColor: theme.border },
          ]}
        >
          <View style={[styles.eraRulerTrack, { backgroundColor: theme.border }]}>
            {sampledRulerGroups.map(([yr, items]) => {
              const pct = Math.max(2, Math.min(98, ((yr - numericData.min) / span) * 100));
              const active = selectedEraYear === yr;
              const statusVal = primarySelectField
                ? String(items[0]?.node.props?.[primarySelectField.name] ?? "")
                : "";
              const c = statusVal
                ? pillColorsForValue(statusVal, theme.mode)
                : { bg: theme.accent, fg: theme.accent, border: theme.accent };
              return (
                <Pressable
                  key={yr}
                  hitSlop={8}
                  style={[
                    styles.eraRulerDot,
                    {
                      left: `${pct}%`,
                      backgroundColor: active ? theme.accent : c.fg,
                      borderColor: theme.bgCard,
                      transform: [{ translateX: -7 }, { scale: active ? 1.25 : 1 }],
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSelectedEraYear((prev) => (prev === yr ? null : yr));
                  }}
                />
              );
            })}
          </View>
          <View style={styles.eraRulerLabels}>
            <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
              {yearPrefix} {numericData.min}
            </Text>
            {selectedEraYear !== null ? (
              <Pressable onPress={() => setSelectedEraYear(null)}>
                <Text style={[styles.metaTxt, { color: theme.accent, fontWeight: "700" }]}>
                  Showing {yearPrefix} {selectedEraYear} · Show all
                </Text>
              </Pressable>
            ) : (
              <Text style={[styles.metaTxt, { color: theme.textDim }]}>
                Tap a dot to focus year
              </Text>
            )}
            <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
              {yearPrefix} {numericData.max}
            </Text>
          </View>
        </View>
      </View>
    );

    const renderChronoRow = (entry: FlatChronoRow) => {
      if (entry.kind === "year") {
        return (
          <View key={`yr-${entry.year}`} style={[styles.eraYearHeader, { marginTop: 4 }]}>
            <View
              style={[
                styles.eraYearBadge,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
            >
              <Text style={[styles.eraYearBadgeTxt, { color: theme.accent }]}>
                {yearPrefix} {entry.year}
              </Text>
            </View>
            <View style={[styles.eraYearLine, { backgroundColor: theme.border }]} />
          </View>
        );
      }
      const { item } = entry;
      const statusVal = primarySelectField
        ? String(item.node.props?.[primarySelectField.name] ?? "")
        : "";
      const c = statusVal
        ? pillColorsForValue(statusVal, theme.mode)
        : { bg: theme.accentBg, fg: theme.accent, border: theme.accentBorder };
      const typeTag = item.node.props?.type ? String(item.node.props.type) : "";
      const subTag = item.node.props?.subtype ? String(item.node.props.subtype) : "";
      const creators = item.node.props?.creators
        ? String(item.node.props.creators).replace(/\[\[|\]\]/g, "")
        : "";
      const isSel = Boolean(selectMode && selectedRowIds?.has(item.node.id));
      return (
        <Pressable
          key={`it-${item.node.id}`}
          style={[
            styles.eraItemCard,
            {
              backgroundColor: isSel ? theme.accentBg : theme.bgCard,
              borderColor: isSel ? theme.accent : theme.border,
            },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            handleRowTap(item.node);
          }}
        >
          {selectMode ? (
            isSel ? (
              <IconCheckSquare size={16} color={theme.accent} />
            ) : (
              <IconSquare size={16} color={theme.textDim} />
            )
          ) : (
            <View style={[styles.eraItemDot, { backgroundColor: c.fg }]} />
          )}
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={2}>
              {item.node.title || "Untitled"}
            </Text>
            {(item.end !== null || typeTag || subTag || creators) && (
              <View style={styles.eraTagRow}>
                {item.end !== null && (
                  <Text
                    style={[
                      styles.eraSubTag,
                      { backgroundColor: theme.bgElevated, color: theme.textMuted },
                    ]}
                  >
                    {yearPrefix} {item.start}–{item.end}
                  </Text>
                )}
                {typeTag ? (
                  <Text
                    style={[
                      styles.eraSubTag,
                      { backgroundColor: c.bg, color: c.fg },
                    ]}
                  >
                    {typeTag}
                  </Text>
                ) : null}
                {subTag ? (
                  <Text style={[styles.metaTxt, { color: theme.textDim }]}>{subTag}</Text>
                ) : null}
                {creators ? (
                  <Text
                    style={[styles.metaTxt, { color: theme.textDim }]}
                    numberOfLines={1}
                  >
                    {creators}
                  </Text>
                ) : null}
              </View>
            )}
          </View>
          <IconChevronRight size={14} color={theme.textDim} />
        </Pressable>
      );
    };

    const undatedCard = numericData.unscheduled.length > 0 ? (
      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, marginTop: 4 }]}>
        <Pressable
          style={styles.subCardHeadRow}
          onPress={() => setShowUnscheduled((v) => !v)}
        >
          <Text style={[styles.subCardHead, { color: theme.textMuted, paddingHorizontal: 0, paddingVertical: 0 }]}>
            Undated ({numericData.unscheduled.length})
          </Text>
          {showUnscheduled ? (
            <IconChevronDown size={14} color={theme.textMuted} />
          ) : (
            <IconChevronRight size={14} color={theme.textMuted} />
          )}
        </Pressable>
        {showUnscheduled && (
          <>
            {numericData.unscheduled.slice(0, unschedLimit).map((n) => {
              const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
              return (
                <Pressable
                  key={n.id}
                  style={[
                    styles.unschedRow,
                    {
                      borderTopColor: theme.rowSep,
                      backgroundColor: isSel ? theme.accentBg : "transparent",
                    },
                  ]}
                  onPress={() => handleRowTap(n)}
                >
                  {selectMode &&
                    (isSel ? (
                      <IconCheckSquare size={15} color={theme.accent} />
                    ) : (
                      <IconSquare size={15} color={theme.textDim} />
                    ))}
                  <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                    {n.title || "Untitled"}
                  </Text>
                  <IconChevronRight size={14} color={theme.textDim} />
                </Pressable>
              );
            })}
            {numericData.unscheduled.length > unschedLimit && (
              <Pressable
                style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
                onPress={() => setUnschedLimit((prev) => prev + TIMELINE_UNSCHEDULED_PAGE_SIZE)}
              >
                <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                  Show {Math.min(TIMELINE_UNSCHEDULED_PAGE_SIZE, numericData.unscheduled.length - unschedLimit)} more undated ({unschedLimit} of {numericData.unscheduled.length})
                </Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    ) : null;

    if (primaryScroll) {
      return (
        <FlatList
          data={flatChronoRows}
          keyExtractor={(entry) =>
            entry.kind === "year" ? `yr-${entry.year}` : `it-${entry.item.node.id}`
          }
          renderItem={({ item }) => renderChronoRow(item)}
          ListHeaderComponent={chronoHeader}
          ListFooterComponent={undatedCard ?? undefined}
          windowSize={7}
          initialNumToRender={16}
          maxToRenderPerBatch={12}
          removeClippedSubviews
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 6, paddingBottom: 28 }}
          keyboardShouldPersistTaps="handled"
        />
      );
    }

    const visibleChronoRows = flatChronoRows.slice(0, embeddedChronoLimit);
    return (
      <View style={{ gap: 10 }}>
        {chronoHeader}
        <View style={{ gap: 6 }}>
          {visibleChronoRows.map((entry) => renderChronoRow(entry))}
        </View>
        {flatChronoRows.length > visibleChronoRows.length && (
          <Pressable
            style={[
              styles.showMoreBtn,
              { borderColor: theme.border, backgroundColor: theme.bgCard },
            ]}
            onPress={() => setEmbeddedChronoLimit((prev) => prev + TIMELINE_EMBEDDED_PAGE_SIZE)}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
              Show {Math.min(TIMELINE_EMBEDDED_PAGE_SIZE, flatChronoRows.length - visibleChronoRows.length)} more ({visibleChronoRows.length} of {flatChronoRows.length})
            </Text>
          </Pressable>
        )}
        {undatedCard}
      </View>
    );
  }

  const renderGanttRow = (item: (typeof visibleScheduled)[number]) => {
    const startOffsetDays = diffDaysLocal(item.sMs, anchorMs);
    const endOffsetDays = diffDaysLocal(item.eMs, anchorMs);
    const startsBefore = startOffsetDays < 0;
    const endsAfter = endOffsetDays >= windowDays;
    const clampedStart = Math.max(0, startOffsetDays);
    const clampedEnd = Math.min(windowDays - 1, endOffsetDays);
    const leftPx = Math.max(2, Math.round(clampedStart * dayW) + 2);
    const rawWidth = Math.round((clampedEnd - clampedStart + 1) * dayW) - 4;
    const barWidth = Math.max(18, Math.min(trackWidth - leftPx - 4, rawWidth));
    const showInsideLabel = barWidth >= 92;

    const statusVal = primarySelectField
      ? String(item.node.props?.[primarySelectField.name] ?? "")
      : "";
    const colors = statusVal
      ? pillColorsForValue(statusVal, theme.mode)
      : { bg: theme.accentBg, fg: theme.accent, border: theme.accentBorder };
    const dateLabel =
      item.startIso === item.endIso
        ? item.startIso.slice(5)
        : `${item.startIso.slice(5)}–${item.endIso.slice(5)}`;

    const isSel = Boolean(selectMode && selectedRowIds?.has(item.node.id));
    return (
      <View key={item.node.id} style={styles.timelineRow}>
        <Pressable
          style={[styles.timelineRowTouch, { paddingLeft: leftPx }]}
          onPress={() => {
            void Haptics.selectionAsync();
            handleRowTap(item.node);
          }}
          onLongPress={() => {
            if (selectMode) return;
            openQuickSchedule(item.node);
          }}
          delayLongPress={280}
        >
          {selectMode && (
            <View style={{ marginRight: 6 }}>
              {isSel ? (
                <IconCheckSquare size={15} color={theme.accent} />
              ) : (
                <IconSquare size={15} color={theme.textDim} />
              )}
            </View>
          )}
          <View
            style={[
              styles.timelineBar,
              {
                width: barWidth,
                minHeight: showInsideLabel ? 36 : 26,
                backgroundColor: isSel ? theme.accentBg : colors.bg,
                borderColor: isSel ? theme.accent : colors.border,
                borderWidth: isSel ? 1.5 : 1,
                borderLeftWidth: startsBefore ? 3 : 1,
                borderRightWidth: endsAfter ? 3 : 1,
                borderTopLeftRadius: startsBefore ? 2 : 7,
                borderBottomLeftRadius: startsBefore ? 2 : 7,
                borderTopRightRadius: endsAfter ? 2 : 7,
                borderBottomRightRadius: endsAfter ? 2 : 7,
              },
            ]}
          >
            {showInsideLabel ? (
              <>
                <Text
                  style={[styles.timelineBarTitle, { color: colors.fg }]}
                  numberOfLines={1}
                >
                  {item.node.title || "Untitled"}
                </Text>
                <Text
                  style={[styles.timelineBarDates, { color: theme.textMuted }]}
                  numberOfLines={1}
                >
                  {dateLabel}
                </Text>
              </>
            ) : (
              <View style={[styles.timelineMiniBarDot, { backgroundColor: colors.fg }]} />
            )}
          </View>
          {!showInsideLabel && (
            <View style={styles.timelineOutsideLabel}>
              <Text
                style={[styles.timelineBarTitle, { color: theme.text }]}
                numberOfLines={1}
              >
                {item.node.title || "Untitled"}
              </Text>
              <Text
                style={[styles.timelineBarDates, { color: theme.textMuted }]}
                numberOfLines={1}
              >
                {dateLabel}
              </Text>
            </View>
          )}
        </Pressable>
      </View>
    );
  };

  const embeddedVisibleScheduled = primaryScroll
    ? visibleScheduled
    : visibleScheduled.slice(0, embeddedGanttLimit);

  return (
    <View style={[{ gap: 10 }, primaryScroll && { flex: 1 }]}>
      {/* Top Info Row: Range title + field metadata */}
      <View style={styles.viewInfoRow}>
        <Text style={[styles.timelineRangeTitle, { color: theme.text }]} numberOfLines={1}>
          {rangeTitle}
        </Text>
        <Text style={[styles.metaTxt, { color: theme.textMuted }]} numberOfLines={1}>
          {startField}
          {endField && endField !== startField ? ` → ${endField}` : ""} · {scheduled.length}
        </Text>
      </View>

      {/* Mobile Controls Bar: Zoom segmented switcher + Pan/Today controls */}
      <View style={styles.timelineControlsRow}>
        <View
          style={[
            styles.timelineSegmentWrap,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
        >
          {(["week", "month", "quarter"] as TimelineZoom[]).map((z) => {
            const active = zoom === z;
            return (
              <Pressable
                key={z}
                style={[
                  styles.timelineSegmentBtn,
                  active && {
                    backgroundColor: theme.bgCard,
                    borderColor: theme.borderStrong,
                  },
                ]}
                onPress={() => handleChangeZoom(z)}
              >
                <Text
                  style={[
                    styles.timelineSegmentTxt,
                    { color: active ? theme.text : theme.textMuted },
                  ]}
                >
                  {TIMELINE_ZOOM_CONFIG[z].label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.timelineNavGroup}>
          <Pressable
            style={[
              styles.timelineNavBtn,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
            onPress={() => shiftWindow(-1)}
            hitSlop={4}
          >
            <IconChevronLeft size={14} color={theme.text} />
          </Pressable>
          <Pressable
            style={[
              styles.timelineTodayBtn,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
            onPress={jumpToday}
          >
            <Text style={[styles.timelineTodayTxt, { color: theme.accent }]}>Today</Text>
          </Pressable>
          <Pressable
            style={[
              styles.timelineNavBtn,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
            onPress={() => shiftWindow(1)}
            hitSlop={4}
          >
            <IconChevronRight size={14} color={theme.text} />
          </Pressable>
        </View>
      </View>

      {/* Off-screen items helper bar */}
      {outsideCount > 0 && visibleScheduled.length > 0 && (
        <View style={styles.timelineHintRow}>
          <Text style={[styles.metaTxt, { color: theme.textDim }]}>
            {visibleScheduled.length} in range · {outsideCount} outside
          </Text>
          {canSchedule && (
            <Text style={[styles.metaTxt, { color: theme.textDim }]}>
              Hold bar to reschedule
            </Text>
          )}
        </View>
      )}
      {outsideCount === 0 && visibleScheduled.length > 0 && canSchedule && (
        <Text style={[styles.metaTxt, { color: theme.textDim }]}>
          Tap to open · Hold a bar to shift or resize dates
        </Text>
      )}

      {/* Horizontally Scrollable Mobile Gantt */}
      {visibleScheduled.length > 0 ? (
        <>
          <ScrollView
            ref={scrollRef}
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator
            style={[
              styles.timelineScroll,
              { borderColor: theme.border, backgroundColor: theme.bgCard },
              primaryScroll && { flex: 1 },
            ]}
            contentContainerStyle={primaryScroll ? { flexGrow: 1 } : undefined}
          >
            <View
              style={[
                { width: trackWidth, paddingBottom: 12, position: "relative" },
                primaryScroll && { flex: 1 },
              ]}
            >
              {/* Subtle weekend shading & gridlines behind bars */}
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { top: 30, flexDirection: "row" }]}
              >
                {days.map((d, idx) => (
                  <View
                    key={d.iso}
                    style={{
                      width: dayW,
                      height: "100%",
                      backgroundColor: d.isWeekend
                        ? theme.mode === "dark"
                          ? "rgba(255,255,255,0.025)"
                          : "rgba(0,0,0,0.025)"
                        : "transparent",
                      borderLeftWidth:
                        d.isMonthStart
                          ? 1
                          : zoom === "week" || (zoom === "month" && idx % 7 === 0) || (zoom === "quarter" && idx % 7 === 0)
                            ? StyleSheet.hairlineWidth
                            : 0,
                      borderLeftColor: d.isMonthStart ? theme.borderStrong : theme.rowSep,
                    }}
                  />
                ))}
              </View>

              {/* Date Header */}
              <View
                style={[
                  styles.timelineHeader,
                  { borderBottomColor: theme.border, backgroundColor: theme.bgElevated },
                ]}
              >
                {days.map((d, idx) => {
                  const showTick =
                    zoom === "week" ||
                    (zoom === "month" && (d.isMonthStart || idx % 2 === 0)) ||
                    (zoom === "quarter" && (d.isMonthStart || idx % 7 === 0));
                  return (
                    <View
                      key={d.iso}
                      style={[
                        styles.timelineDayCell,
                        {
                          width: dayW,
                          borderLeftWidth: d.isMonthStart ? 1 : 0,
                          borderLeftColor: theme.borderStrong,
                        },
                      ]}
                    >
                      {showTick && (
                        <Text
                          style={[
                            styles.timelineDayTxt,
                            {
                              color: d.isToday
                                ? theme.err
                                : d.isMonthStart
                                  ? theme.text
                                  : theme.textMuted,
                              fontWeight: d.isToday || d.isMonthStart ? "700" : "500",
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {d.label}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>

              {/* Today vertical indicator */}
              {todayOffsetPx !== null && (
                <View
                  pointerEvents="none"
                  style={[styles.todayLineWrap, { left: todayOffsetPx }]}
                >
                  <View style={[styles.todayDot, { backgroundColor: theme.err }]} />
                  <View style={[styles.todayLineBar, { backgroundColor: theme.err }]} />
                </View>
              )}

              {/* Scheduled Bars (FlatList when primaryScroll, paginated when embedded) */}
              {primaryScroll ? (
                <FlatList
                  data={visibleScheduled}
                  keyExtractor={(item) => String(item.node.id)}
                  renderItem={({ item }) => renderGanttRow(item)}
                  windowSize={7}
                  initialNumToRender={16}
                  maxToRenderPerBatch={12}
                  removeClippedSubviews
                  style={{ flex: 1 }}
                  contentContainerStyle={{ paddingTop: 10, paddingBottom: 16, gap: 7 }}
                  keyboardShouldPersistTaps="handled"
                />
              ) : (
                <View style={{ paddingTop: 10, gap: 7 }}>
                  {embeddedVisibleScheduled.map((item) => renderGanttRow(item))}
                </View>
              )}
            </View>
          </ScrollView>
          {!primaryScroll && visibleScheduled.length > embeddedVisibleScheduled.length && (
            <Pressable
              style={[
                styles.showMoreBtn,
                { borderColor: theme.border, backgroundColor: theme.bgCard },
              ]}
              onPress={() => setEmbeddedGanttLimit((prev) => prev + TIMELINE_EMBEDDED_PAGE_SIZE)}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Show {Math.min(TIMELINE_EMBEDDED_PAGE_SIZE, visibleScheduled.length - embeddedVisibleScheduled.length)} more ({embeddedVisibleScheduled.length} of {visibleScheduled.length})
              </Text>
            </Pressable>
          )}
        </>
      ) : (
        <View style={[styles.emptyCard, { borderColor: theme.border, gap: 8 }]}>
          <Text style={[styles.emptySmall, { color: theme.textMuted, textAlign: "center" }]}>
            {scheduled.length > 0
              ? `No items scheduled in ${rangeTitle} (${scheduled.length} in other dates).`
              : `No items have dates in "${startField}".`}
          </Text>
          {scheduled.length > 0 && (
            <Pressable
              style={[
                styles.tinyBtn,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
              ]}
              onPress={jumpToEarliest}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Jump to {scheduled[0].startIso}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Collapsible Unscheduled Section */}
      {unscheduled.length > 0 && (
        <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          <Pressable
            style={styles.subCardHeadRow}
            onPress={() => {
              void Haptics.selectionAsync();
              setShowUnscheduled((v) => !v);
            }}
          >
            <Text
              style={[
                styles.subCardHead,
                { color: theme.textMuted, paddingHorizontal: 0, paddingVertical: 0 },
              ]}
            >
              Unscheduled ({unscheduled.length})
            </Text>
            {showUnscheduled ? (
              <IconChevronDown size={14} color={theme.textMuted} />
            ) : (
              <IconChevronRight size={14} color={theme.textMuted} />
            )}
          </Pressable>
          {showUnscheduled && (
            <ScrollView
              style={primaryScroll && visibleScheduled.length > 0 ? { maxHeight: 190 } : undefined}
              nestedScrollEnabled
            >
              {unscheduled.slice(0, unschedLimit).map((n) => {
                const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
                return (
                  <View
                    key={n.id}
                    style={[
                      styles.unschedRow,
                      {
                        borderTopColor: theme.rowSep,
                        backgroundColor: isSel ? theme.accentBg : "transparent",
                      },
                    ]}
                  >
                    <Pressable
                      style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
                      onPress={() => handleRowTap(n)}
                    >
                      {selectMode &&
                        (isSel ? (
                          <IconCheckSquare size={15} color={theme.accent} />
                        ) : (
                          <IconSquare size={15} color={theme.textDim} />
                        ))}
                      <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                        {n.title || "Untitled"}
                      </Text>
                    </Pressable>
                  {canSchedule && (
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <Pressable
                        style={[
                          styles.tinyBtn,
                          { borderColor: theme.border, backgroundColor: theme.bgElevated },
                        ]}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          commitDateRange(n, today, today);
                        }}
                      >
                        <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>Today</Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.tinyBtn,
                          { borderColor: theme.border, backgroundColor: theme.bgElevated },
                        ]}
                        onPress={() => openQuickSchedule(n)}
                      >
                        <IconCalendar size={13} color={theme.textMuted} />
                      </Pressable>
                    </View>
                  )}
                </View>
                );
              })}
              {unscheduled.length > unschedLimit && (
                <Pressable
                  style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
                  onPress={() => setUnschedLimit((prev) => prev + TIMELINE_UNSCHEDULED_PAGE_SIZE)}
                >
                  <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                    Show {Math.min(TIMELINE_UNSCHEDULED_PAGE_SIZE, unscheduled.length - unschedLimit)} more unscheduled ({unschedLimit} of {unscheduled.length})
                  </Text>
                </Pressable>
              )}
            </ScrollView>
          )}
        </View>
      )}

      {/* Mobile Quick Schedule Bottom Sheet (conditionally mounted only when open) */}
      {editingNode !== null && (
        <BottomSheet
          visible
          onClose={() => setEditingNodeId(null)}
          title={editingNode.title || "Schedule item"}
          maxHeightFraction={0.72}
        >
        {editingNode && (
          <View style={styles.schedSheetBody}>
            <View style={styles.schedSummaryRow}>
              <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                Field: {startField}
                {endField && endField !== startField ? ` → ${endField}` : ""}
              </Text>
              <View
                style={[
                  styles.eraYearBadge,
                  { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                ]}
              >
                <Text style={[styles.eraYearBadgeTxt, { color: theme.accent }]}>
                  {editingDurationDays} {editingDurationDays === 1 ? "day" : "days"}
                </Text>
              </View>
            </View>

            {/* Move whole bar */}
            <View style={{ gap: 6 }}>
              <Text style={[styles.schedLabel, { color: theme.textMuted }]}>Shift dates</Text>
              <View style={styles.schedPillRow}>
                {[
                  { label: "-7d", delta: -7 },
                  { label: "-1d", delta: -1 },
                  { label: "Today", delta: 0 },
                  { label: "+1d", delta: 1 },
                  { label: "+7d", delta: 7 },
                ].map((opt) => (
                  <Pressable
                    key={opt.label}
                    style={[
                      styles.schedQuickBtn,
                      {
                        backgroundColor: opt.delta === 0 ? theme.accentBg : theme.bgElevated,
                        borderColor: opt.delta === 0 ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() =>
                      opt.delta === 0
                        ? moveEditingToToday()
                        : nudgeEditingRange(opt.delta, opt.delta)
                    }
                  >
                    <Text
                      style={[
                        styles.schedQuickTxt,
                        { color: opt.delta === 0 ? theme.accent : theme.text },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {/* Adjust duration / end date */}
            <View style={{ gap: 6 }}>
              <Text style={[styles.schedLabel, { color: theme.textMuted }]}>Duration (end date)</Text>
              <View style={styles.schedPillRow}>
                {[
                  { label: "-1d", delta: -1 },
                  { label: "+1d", delta: 1 },
                  { label: "+3d", delta: 3 },
                  { label: "+7d", delta: 7 },
                ].map((opt) => (
                  <Pressable
                    key={opt.label}
                    style={[
                      styles.schedQuickBtn,
                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    ]}
                    onPress={() => nudgeEditingRange(0, opt.delta)}
                  >
                    <Text style={[styles.schedQuickTxt, { color: theme.text }]}>{opt.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {/* Direct YYYY-MM-DD Inputs */}
            <View style={styles.schedInputRow}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>Start (YYYY-MM-DD)</Text>
                <TextInput
                  value={draftStart}
                  onChangeText={setDraftStart}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.schedInput,
                    {
                      color: theme.text,
                      backgroundColor: theme.bgElevated,
                      borderColor: parseIsoDateLocal(draftStart) ? theme.border : theme.err,
                    },
                  ]}
                />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>End (YYYY-MM-DD)</Text>
                <TextInput
                  value={draftEnd}
                  onChangeText={setDraftEnd}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.schedInput,
                    {
                      color: theme.text,
                      backgroundColor: theme.bgElevated,
                      borderColor: parseIsoDateLocal(draftEnd) ? theme.border : theme.err,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Sheet Footer Actions */}
            <View style={styles.schedFooterRow}>
              <Pressable
                style={[
                  styles.schedActionBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  const target = editingNode;
                  setEditingNodeId(null);
                  onOpenRow(target);
                }}
              >
                <IconExternalLink size={14} color={theme.text} />
                <Text style={[styles.schedActionTxt, { color: theme.text }]}>Open</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.schedActionBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  clearDateRange(editingNode);
                  setEditingNodeId(null);
                }}
              >
                <IconTrash size={14} color={theme.err} />
                <Text style={[styles.schedActionTxt, { color: theme.err }]}>Clear</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.schedActionBtn,
                  {
                    flex: 1,
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                    opacity: parseIsoDateLocal(draftStart) ? 1 : 0.45,
                  },
                ]}
                disabled={!parseIsoDateLocal(draftStart)}
                onPress={() => {
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  commitDateRange(
                    editingNode,
                    draftStart.trim(),
                    parseIsoDateLocal(draftEnd.trim()) ? draftEnd.trim() : draftStart.trim(),
                  );
                  setEditingNodeId(null);
                }}
              >
                <IconCheck size={14} color="#fff" />
                <Text style={[styles.schedActionTxt, { color: "#fff" }]}>Apply</Text>
              </Pressable>
            </View>
          </View>
        )}
      </BottomSheet>
      )}
    </View>
  );
}

/* ============================================================================
 * 4. ATLAS VIEW (Interactive pin map canvas + coordinate list)
 * ============================================================================ */
function parseMobileAtlasLod(raw: unknown): { tier: 1 | 2 | 3; minZoom: number; label: string } {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return { tier: 1, minZoom: 0.5, label: "Major" };
  const pct = s.match(/^(\d+(?:\.\d+)?)%$/);
  if (pct) {
    const z = Math.max(0.5, Math.min(6, Number(pct[1]) / 100));
    return { tier: z <= 1.05 ? 1 : z < 2.0 ? 2 : 3, minZoom: z, label: `${Math.round(z * 100)}%+` };
  }
  const xm = s.match(/^(\d+(?:\.\d+)?)x$/);
  if (xm) {
    const z = Math.max(0.5, Math.min(6, Number(xm[1])));
    return { tier: z <= 1.05 ? 1 : z < 2.0 ? 2 : 3, minZoom: z, label: `${z}x+` };
  }
  if (["2", "mid", "medium", "regional", "city", "town", "landmark", "standard", "secondary", "p2", "area"].includes(s)) {
    return { tier: 2, minZoom: 1.35, label: "Mid" };
  }
  if (["3", "detail", "local", "minor", "low", "village", "poi", "room", "street", "note", "p3", "secret"].includes(s)) {
    return { tier: 3, minZoom: 2.1, label: "Detail" };
  }
  const num = Number(s);
  if (Number.isFinite(num) && num > 1.05) {
    const z = Math.min(6, num >= 4 ? 3.0 : num);
    return { tier: z < 2.0 ? 2 : 3, minZoom: z, label: `${Math.round(z * 100)}%+` };
  }
  return { tier: 1, minZoom: 0.5, label: "Major" };
}

function AtlasCollectionView({
  rows,
  fields,
  activeSavedView,
  server,
  onOpenRow,
  onUpdateRowProps,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const xField = activeSavedView?.atlasXField || "map_x";
  const yField = activeSavedView?.atlasYField || "map_y";
  const colorField = activeSavedView?.atlasColorField || "";
  const lodField = activeSavedView?.atlasLodField || "map_lod";
  const [zoom, setZoom] = useState(1);
  const [lodEnabled, setLodEnabled] = useState(activeSavedView?.atlasLodEnabled !== false);
  const [viewportW, setViewportW] = useState(320);
  const [placingNodeId, setPlacingNodeId] = useState<number | null>(null);
  const BASE_H = 220;

  const placingNode = useMemo(
    () => (placingNodeId !== null ? rows.find((r) => r.id === placingNodeId) ?? null : null),
    [placingNodeId, rows],
  );

  const handleRowTap = (node: TrackrNode) => {
    if (selectMode && onToggleSelectRow) {
      void Haptics.selectionAsync();
      onToggleSelectRow(node.id);
    } else {
      onOpenRow(node);
    }
  };

  useEffect(() => {
    setLodEnabled(activeSavedView?.atlasLodEnabled !== false);
  }, [activeSavedView?.atlasLodEnabled]);

  const colorFieldDef = useMemo(
    () => (colorField ? fields.find((f) => f.name === colorField) : undefined),
    [fields, colorField],
  );

  const mapSource = useMemo(() => {
    if (!activeSavedView?.atlasMapUrl) return null;
    if (server) return authenticatedImageSource(server, activeSavedView.atlasMapUrl);
    return /^https?:\/\//i.test(activeSavedView.atlasMapUrl)
      ? { uri: activeSavedView.atlasMapUrl }
      : null;
  }, [activeSavedView?.atlasMapUrl, server]);

  const [selectedPinId, setSelectedPinId] = useState<number | null>(null);

  const { pinned, unpinned } = useMemo(() => {
    const p: Array<{ node: TrackrNode; x: number; y: number; color: string; tier: 1 | 2 | 3; minZoom: number; lodLabel: string }> = [];
    const u: TrackrNode[] = [];
    for (const r of rows) {
      const rx = Number(r.props?.[xField]);
      const ry = Number(r.props?.[yField]);
      if (Number.isFinite(rx) && Number.isFinite(ry) && r.props?.[xField] !== "" && r.props?.[yField] !== "") {
        const cVal = colorField ? String(r.props?.[colorField] ?? "").trim() : "";
        const color = cVal
          ? pillColorsForOption(cVal, theme.mode, colorFieldDef?.choiceColors).fg
          : theme.accent;
        const lodRaw =
          r.props?.[lodField] ??
          r.props?.map_lod ??
          r.props?.tier ??
          r.props?.min_zoom ??
          r.props?.importance;
        const lod = parseMobileAtlasLod(lodRaw);
        p.push({
          node: r,
          x: Math.max(0, Math.min(100, rx)),
          y: Math.max(0, Math.min(100, ry)),
          color,
          tier: lod.tier,
          minZoom: lod.minZoom,
          lodLabel: lod.label,
        });
      } else {
        u.push(r);
      }
    }
    return { pinned: p, unpinned: u };
  }, [rows, xField, yField, colorField, colorFieldDef?.choiceColors, lodField, theme.mode, theme.accent]);

  const visiblePinned = useMemo(
    () => (lodEnabled ? pinned.filter((p) => zoom + 0.01 >= p.minZoom) : pinned),
    [pinned, lodEnabled, zoom],
  );
  const hiddenCount = Math.max(0, pinned.length - visiblePinned.length);

  const selectedPin = pinned.find((p) => p.node.id === selectedPinId) ?? null;
  const contentW = Math.max(120, Math.round(viewportW * zoom));
  const contentH = Math.max(96, Math.round(BASE_H * zoom));

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: theme.borderStrong,
              backgroundColor: theme.bgInput,
            }}
            onPress={() => {
              void Haptics.selectionAsync();
              setZoom((z) => Math.max(0.5, +(z / 1.35).toFixed(2)));
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: theme.text }}>−</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              if (zoom !== 1) {
                void Haptics.selectionAsync();
                setZoom(1);
              }
            }}
          >
            <Text style={[styles.metaTxt, { color: theme.textSoft, minWidth: 42, textAlign: "center" }]}>
              {Math.round(zoom * 100)}%
            </Text>
          </Pressable>
          <Pressable
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: theme.borderStrong,
              backgroundColor: theme.bgInput,
            }}
            onPress={() => {
              void Haptics.selectionAsync();
              setZoom((z) => Math.min(6, +(z * 1.35).toFixed(2)));
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: theme.text }}>+</Text>
          </Pressable>
        </View>
        <Pressable
          style={{
            paddingHorizontal: 9,
            paddingVertical: 4,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: lodEnabled ? theme.accentBorder : theme.border,
            backgroundColor: lodEnabled ? theme.accentBg : theme.bgInput,
          }}
          onPress={() => {
            void Haptics.selectionAsync();
            setLodEnabled((v) => !v);
          }}
        >
          <Text style={{ fontSize: 11.5, fontWeight: "600", color: lodEnabled ? theme.accent : theme.textSoft }}>
            {lodEnabled
              ? hiddenCount > 0
                ? `LOD · ${visiblePinned.length}/${pinned.length}`
                : "LOD: Auto"
              : "LOD: All"}
          </Text>
        </Pressable>
      </View>

      <View
        style={[
          styles.atlasCanvas,
          { height: BASE_H, backgroundColor: theme.bgCard, borderColor: theme.border },
        ]}
        onLayout={(e) => {
          const w = Math.round(e.nativeEvent.layout.width);
          if (w > 0 && w !== viewportW) setViewportW(w);
        }}
      >
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={zoom > 1.02}
          contentContainerStyle={{
            minWidth: viewportW,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={zoom > 1.02}
            contentContainerStyle={{
              minHeight: BASE_H,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Pressable
              disabled={!placingNode}
              onPress={(e) => {
                if (!placingNode) return;
                const lx = e.nativeEvent.locationX;
                const ly = e.nativeEvent.locationY;
                const pctX = Math.max(0, Math.min(100, Math.round((lx / Math.max(1, contentW)) * 100)));
                const pctY = Math.max(0, Math.min(100, Math.round((ly / Math.max(1, contentH)) * 100)));
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onUpdateRowProps(placingNode, { [xField]: pctX, [yField]: pctY });
                setSelectedPinId(placingNode.id);
                setPlacingNodeId(null);
              }}
              style={{ width: contentW, height: contentH, position: "relative" }}
            >
              {mapSource ? (
                <Image
                  source={mapSource}
                  style={{ width: contentW, height: contentH }}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.atlasGridBg}>
                  <Text style={[styles.metaTxt, { color: theme.textDim }]}>
                    {placingNode
                      ? `Tap map to place "${placingNode.title || "Untitled"}"`
                      : `Pin Map (${xField}, ${yField})`}
                  </Text>
                </View>
              )}

              {visiblePinned.map((pin) => {
                const active = selectedPin?.node.id === pin.node.id;
                const isSel = Boolean(selectMode && selectedRowIds?.has(pin.node.id));
                const tierScale = pin.tier === 1 ? 1.05 : pin.tier === 2 ? 0.92 : 0.8;
                const px = (pin.x / 100) * contentW;
                const py = (pin.y / 100) * contentH;
                return (
                  <Pressable
                    key={pin.node.id}
                    style={[
                      styles.atlasPin,
                      {
                        left: px,
                        top: py,
                        backgroundColor: isSel ? theme.accent : pin.color,
                        borderColor: active || isSel ? "#ffffff" : theme.bg,
                        transform: [
                          { translateX: -11 },
                          { translateY: -11 },
                          { scale: active || isSel ? 1.25 : tierScale },
                        ],
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      if (selectMode && onToggleSelectRow) {
                        onToggleSelectRow(pin.node.id);
                      } else {
                        setSelectedPinId(pin.node.id);
                      }
                    }}
                  >
                    {isSel ? (
                      <IconCheck size={12} color="#ffffff" strokeWidth={2.6} />
                    ) : (
                      <IconMapPin size={12} color="#ffffff" />
                    )}
                  </Pressable>
                );
              })}
            </Pressable>
          </ScrollView>
        </ScrollView>
      </View>

      {placingNode && (
        <View
          style={[
            styles.atlasCallout,
            { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
          ]}
        >
          <IconMapPin size={15} color={theme.accent} />
          <Text style={[styles.metaTxt, { color: theme.accent, flex: 1, fontWeight: "600" }]} numberOfLines={2}>
            Tap anywhere on the map to set ({xField}, {yField}) for "{placingNode.title || "Untitled"}"
          </Text>
          <Pressable
            style={[styles.tinyBtn, { borderColor: theme.accentBorder, backgroundColor: theme.bgCard }]}
            onPress={() => setPlacingNodeId(null)}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>Cancel</Text>
          </Pressable>
        </View>
      )}

      {selectedPin && (
        <View
          style={[
            styles.atlasCallout,
            { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
          ]}
        >
          <Pressable
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
            onPress={() => handleRowTap(selectedPin.node)}
          >
            <IconMapPin size={15} color={selectedPin.color} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                {selectedPin.node.title || "Untitled"}
              </Text>
              <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                ({Math.round(selectedPin.x)}%, {Math.round(selectedPin.y)}%)
              </Text>
            </View>
          </Pressable>
          {!selectMode && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable
                style={[styles.tinyBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setPlacingNodeId(selectedPin.node.id);
                }}
              >
                <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>Move</Text>
              </Pressable>
              <Pressable
                style={[styles.tinyBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onUpdateRowProps(selectedPin.node, { [xField]: null, [yField]: null });
                  setSelectedPinId(null);
                }}
              >
                <Text style={[styles.tinyBtnTxt, { color: theme.textMuted }]}>Unpin</Text>
              </Pressable>
            </View>
          )}
          <IconChevronRight size={14} color={theme.accent} />
        </View>
      )}

      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
        <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
          Pinned ({pinned.length}) · Unpinned ({unpinned.length})
        </Text>
        {[...pinned.map((p) => p.node), ...unpinned].map((n) => {
          const match = pinned.find((p) => p.node.id === n.id);
          const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
          const isPlacing = placingNodeId === n.id;
          return (
            <View
              key={n.id}
              style={[
                styles.unschedRow,
                {
                  borderTopColor: theme.rowSep,
                  backgroundColor: isSel || isPlacing ? theme.accentBg : "transparent",
                },
              ]}
            >
              <Pressable
                style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
                onPress={() => handleRowTap(n)}
              >
                {selectMode ? (
                  isSel ? (
                    <IconCheckSquare size={15} color={theme.accent} />
                  ) : (
                    <IconSquare size={15} color={theme.textDim} />
                  )
                ) : (
                  <IconMapPin size={13} color={match ? match.color : theme.textDim} />
                )}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
              </Pressable>
              {!selectMode && (
                <Pressable
                  style={[
                    styles.tinyBtn,
                    {
                      borderColor: isPlacing ? theme.accent : theme.border,
                      backgroundColor: isPlacing ? theme.accent : theme.bgElevated,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPlacingNodeId(isPlacing ? null : n.id);
                  }}
                >
                  <Text
                    style={[
                      styles.tinyBtnTxt,
                      { color: isPlacing ? theme.accentText : match ? theme.textSoft : theme.accent },
                    ]}
                  >
                    {isPlacing
                      ? "Tap map…"
                      : match
                        ? `${Math.round(match.x)}, ${Math.round(match.y)}`
                        : "Place pin"}
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

/* ============================================================================
 * 5. MATRIX VIEW (2D Cross-tab Grid / Pivot Table)
 * ============================================================================ */
function MatrixCollectionView({
  rows,
  allNodes,
  fields,
  activeSavedView,
  block,
  onOpenRow,
  onUpdateRowProps,
  onAddItem,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const selectFields = fields.filter(
    (f) => (f.kind === "select" || f.kind === "text") && f.fieldType !== "relation",
  );
  const rowField = activeSavedView?.matrixRowField || selectFields[0]?.name || fields[0]?.name || "";
  const colField = activeSavedView?.matrixColField || selectFields[1]?.name || fields[1]?.name || "";
  const rowFieldSpec = fields.find((f) => f.name === rowField);
  const colFieldSpec = fields.find((f) => f.name === colField);
  const [movingCard, setMovingCard] = useState<TrackrNode | null>(null);
  const [moveTargetRow, setMoveTargetRow] = useState<string>("");
  const [moveTargetCol, setMoveTargetCol] = useState<string>("");
  const [colLimit, setColLimit] = useState(MATRIX_COL_PAGE_SIZE);
  const [embeddedRowLimit, setEmbeddedRowLimit] = useState(MATRIX_EMBEDDED_ROW_PAGE_SIZE);

  useEffect(() => {
    setColLimit(MATRIX_COL_PAGE_SIZE);
    setEmbeddedRowLimit(MATRIX_EMBEDDED_ROW_PAGE_SIZE);
  }, [rowField, colField]);
  const nodeTitleById = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of allNodes ?? []) m.set(String(n.id), n.title || "Untitled");
    return m;
  }, [allNodes]);
  const formatAxisVal = (raw: PropValue | undefined, isRel: boolean): string => {
    const cleaned = stripWikilinkBrackets(String(raw ?? "")).trim();
    if (!cleaned) return "None";
    if (isRel) {
      const firstId = cleaned.split(",")[0].trim();
      return nodeTitleById.get(firstId) ?? cleaned;
    }
    return cleaned;
  };
  const matrixMetric: ChartMetric = activeSavedView?.matrixMetric || "count";
  const matrixValueField =
    activeSavedView?.matrixValueField ||
    fields.find((f) => f.kind === "number")?.name ||
    "";
  const [pivotMode, setPivotMode] = useState(activeSavedView?.matrixMode === "pivot");

  useEffect(() => {
    setPivotMode(activeSavedView?.matrixMode === "pivot");
  }, [activeSavedView?.matrixMode]);

  const computePivotCell = (items: TrackrNode[]): { display: string; active: boolean } => {
    if (matrixMetric === "count" || !matrixValueField) {
      return { display: String(items.length), active: items.length > 0 };
    }
    const nums: number[] = [];
    for (const it of items) {
      const n = readNumericProp(it.props?.[matrixValueField]);
      if (n !== null) nums.push(n);
    }
    if (nums.length === 0) return { display: "—", active: false };
    let val = 0;
    if (matrixMetric === "sum") val = nums.reduce((a, b) => a + b, 0);
    else if (matrixMetric === "avg") val = nums.reduce((a, b) => a + b, 0) / nums.length;
    else if (matrixMetric === "min") val = Math.min(...nums);
    else if (matrixMetric === "max") val = Math.max(...nums);
    return { display: formatMetricNumber(val), active: true };
  };

  const { rowKeys, colKeys, cells } = useMemo(() => {
    const rSet = new Set<string>();
    const cSet = new Set<string>();
    const map = new Map<string, TrackrNode[]>();
    for (const r of rows) {
      const rv = rowField ? formatAxisVal(r.props?.[rowField], rowFieldSpec?.fieldType === "relation") : "All";
      const cv = colField ? formatAxisVal(r.props?.[colField], colFieldSpec?.fieldType === "relation") : "All";
      rSet.add(rv);
      cSet.add(cv);
      const k = `${rv}\u0000${cv}`;
      const arr = map.get(k) ?? [];
      arr.push(r);
      map.set(k, arr);
    }
    return {
      rowKeys: Array.from(rSet),
      colKeys: Array.from(cSet),
      cells: map,
    };
  }, [rows, rowField, colField, rowFieldSpec?.fieldType, colFieldSpec?.fieldType, nodeTitleById]);

  const visibleColKeys = useMemo(() => colKeys.slice(0, colLimit), [colKeys, colLimit]);
  const hiddenColCount = Math.max(0, colKeys.length - visibleColKeys.length);
  const embeddedRowKeys = useMemo(
    () => (primaryScroll ? rowKeys : rowKeys.slice(0, embeddedRowLimit)),
    [primaryScroll, rowKeys, embeddedRowLimit],
  );

  const renderMatrixRow = (rk: string) => (
    <View key={rk} style={[styles.matrixRow, { borderBottomColor: theme.rowSep }]}>
      <View style={[styles.matrixRowHead, { borderRightColor: theme.rowSep, backgroundColor: theme.surfaceHover }]}>
        <Text style={[styles.matrixHeadTxt, { color: theme.textSoft }]} numberOfLines={2}>
          {rk}
        </Text>
      </View>
      {visibleColKeys.map((ck) => {
        const items = cells.get(`${rk}\u0000${ck}`) ?? [];
        const pivotCell = pivotMode ? computePivotCell(items) : null;
        const handleCellAdd = () => {
          if (!onAddItem) return;
          void Haptics.selectionAsync();
          const initialProps: Record<string, PropValue> = {};
          if (rowField && rk !== "None" && rk !== "All") initialProps[rowField] = rk;
          if (colField && ck !== "None" && ck !== "All") initialProps[colField] = ck;
          onAddItem(block ?? null, initialProps);
        };
        return (
          <View key={ck} style={[styles.matrixCell, { borderRightColor: theme.rowSep }]}>
            {pivotCell ? (
              <Text
                style={[
                  styles.pivotNum,
                  { color: pivotCell.active ? theme.accent : theme.textDim },
                ]}
              >
                {pivotCell.display === "—" ? "" : pivotCell.display}
              </Text>
            ) : (
              <View style={{ gap: 4 }}>
                {items.slice(0, 4).map((it) => {
                  const isSel = Boolean(selectMode && selectedRowIds?.has(it.id));
                  return (
                    <View
                      key={it.id}
                      style={[
                        styles.matrixChip,
                        {
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          backgroundColor: isSel ? theme.accentBg : theme.bgCard,
                          borderColor: isSel ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <Pressable
                        style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }}
                        onPress={() => {
                          if (selectMode && onToggleSelectRow) {
                            void Haptics.selectionAsync();
                            onToggleSelectRow(it.id);
                          } else {
                            onOpenRow(it);
                          }
                        }}
                        onLongPress={() => {
                          if (selectMode) return;
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          setMovingCard(it);
                          setMoveTargetRow(rk);
                          setMoveTargetCol(ck);
                        }}
                      >
                        {selectMode &&
                          (isSel ? (
                            <IconCheckSquare size={12} color={theme.accent} />
                          ) : (
                            <IconSquare size={12} color={theme.textDim} />
                          ))}
                        <Text style={[styles.matrixChipTxt, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                          {it.title || "Untitled"}
                        </Text>
                      </Pressable>
                      {!selectMode && (rowKeys.length > 1 || colKeys.length > 1) && (
                        <Pressable
                          hitSlop={6}
                          accessibilityLabel={`Move ${it.title || "item"} to cell`}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setMovingCard(it);
                            setMoveTargetRow(rk);
                            setMoveTargetCol(ck);
                          }}
                        >
                          <IconMove size={11} color={theme.textDim} />
                        </Pressable>
                      )}
                    </View>
                  );
                })}
                {items.length > 4 && (
                  <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                    +{items.length - 4} more
                  </Text>
                )}
                {onAddItem && !selectMode && (
                  <Pressable
                    style={[
                      styles.matrixAddCellBtn,
                      { borderColor: theme.border, backgroundColor: theme.bgElevated },
                    ]}
                    onPress={handleCellAdd}
                  >
                    <IconPlus size={11} color={theme.textMuted} />
                  </Pressable>
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );

  return (
    <View style={[{ gap: 8 }, primaryScroll && { flex: 1 }]}>
      <View style={styles.viewInfoRow}>
        <Text style={[styles.metaTxt, { color: theme.textMuted, flex: 1 }]} numberOfLines={1}>
          {rowField || "Rows"} × {colField || "Cols"}
          {pivotMode && matrixMetric !== "count" && matrixValueField
            ? ` · ${matrixMetric.toUpperCase()} ${matrixValueField}`
            : ""}
          {hiddenColCount > 0 ? ` · ${visibleColKeys.length}/${colKeys.length} cols` : ""}
        </Text>
        {hiddenColCount > 0 && (
          <Pressable
            style={[styles.tinyBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
            onPress={() => {
              void Haptics.selectionAsync();
              setColLimit((prev) => prev + MATRIX_COL_PAGE_SIZE);
            }}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
              +{Math.min(MATRIX_COL_PAGE_SIZE, hiddenColCount)} cols
            </Text>
          </Pressable>
        )}
        <View style={styles.segWrap}>
          {(["cards", "pivot"] as const).map((m) => {
            const active = (m === "pivot") === pivotMode;
            return (
              <Pressable
                key={m}
                style={[
                  styles.segBtn,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgInput,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setPivotMode(m === "pivot");
                }}
              >
                <Text style={[styles.segTxt, { color: active ? theme.accent : theme.textSoft }]}>
                  {m === "pivot" ? "Pivot" : "Cards"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        horizontal
        nestedScrollEnabled
        style={[
          styles.matrixBox,
          { borderColor: theme.border, backgroundColor: theme.bg },
          primaryScroll && { flex: 1 },
        ]}
        contentContainerStyle={primaryScroll ? { flexGrow: 1 } : undefined}
      >
        <View style={primaryScroll ? { flex: 1 } : undefined}>
          <View style={[styles.matrixRow, { backgroundColor: theme.bg, borderBottomColor: theme.border }]}>
            <View style={[styles.matrixRowHead, { borderRightColor: theme.rowSep }]}>
              <Text style={[styles.matrixHeadTxt, { color: theme.textMuted }]} numberOfLines={1}>
                {rowField || "Group"}
              </Text>
            </View>
            {visibleColKeys.map((ck) => (
              <View key={ck} style={[styles.matrixCell, { borderRightColor: theme.rowSep }]}>
                <Text style={[styles.matrixHeadTxt, { color: theme.textSoft }]} numberOfLines={1}>
                  {ck}
                </Text>
              </View>
            ))}
          </View>

          {primaryScroll ? (
            <FlatList
              data={rowKeys}
              keyExtractor={(rk) => rk}
              renderItem={({ item: rk }) => renderMatrixRow(rk)}
              windowSize={5}
              initialNumToRender={12}
              maxToRenderPerBatch={8}
              removeClippedSubviews
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 24 }}
              keyboardShouldPersistTaps="handled"
            />
          ) : (
            embeddedRowKeys.map((rk) => renderMatrixRow(rk))
          )}
        </View>
      </ScrollView>

      {!primaryScroll && rowKeys.length > embeddedRowKeys.length && (
        <Pressable
          style={[styles.showMoreBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => setEmbeddedRowLimit((prev) => prev + MATRIX_EMBEDDED_ROW_PAGE_SIZE)}
        >
          <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
            Show {Math.min(MATRIX_EMBEDDED_ROW_PAGE_SIZE, rowKeys.length - embeddedRowKeys.length)} more rows ({embeddedRowKeys.length} of {rowKeys.length})
          </Text>
        </Pressable>
      )}

      {movingCard !== null && (
        <BottomSheet
          visible
          onClose={() => setMovingCard(null)}
          title={`Move "${movingCard.title || "Item"}"`}
          maxHeightFraction={0.62}
        >
          <ScrollView contentContainerStyle={styles.schedSheetBody}>
            {rowField ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>{rowField}</Text>
                <View style={[styles.schedPillRow, { flexWrap: "wrap" }]}>
                  {rowKeys.slice(0, 60).map((rkOpt) => {
                    const active = moveTargetRow === rkOpt;
                    return (
                      <Pressable
                        key={rkOpt}
                        style={[
                          styles.schedQuickBtn,
                          {
                            flex: 0,
                            paddingHorizontal: 10,
                            backgroundColor: active ? theme.accentBg : theme.bgElevated,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setMoveTargetRow(rkOpt);
                        }}
                      >
                        <Text
                          style={[
                            styles.schedQuickTxt,
                            { color: active ? theme.accent : theme.text },
                          ]}
                        >
                          {rkOpt}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {colField ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>{colField}</Text>
                <View style={[styles.schedPillRow, { flexWrap: "wrap" }]}>
                  {colKeys.slice(0, 60).map((ckOpt) => {
                    const active = moveTargetCol === ckOpt;
                    return (
                      <Pressable
                        key={ckOpt}
                        style={[
                          styles.schedQuickBtn,
                          {
                            flex: 0,
                            paddingHorizontal: 10,
                            backgroundColor: active ? theme.accentBg : theme.bgElevated,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setMoveTargetCol(ckOpt);
                        }}
                      >
                        <Text
                          style={[
                            styles.schedQuickTxt,
                            { color: active ? theme.accent : theme.text },
                          ]}
                        >
                          {ckOpt}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <Pressable
              style={[
                styles.matrixMoveConfirmBtn,
                { backgroundColor: theme.accent },
              ]}
              onPress={() => {
                const patch: Record<string, PropValue | null> = {};
                if (rowField) patch[rowField] = moveTargetRow === "None" ? null : moveTargetRow;
                if (colField) patch[colField] = moveTargetCol === "None" ? null : moveTargetCol;
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                onUpdateRowProps(movingCard, patch);
                setMovingCard(null);
              }}
            >
              <IconCheck size={14} color={theme.accentText} strokeWidth={2.4} />
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.accentText }}>
                Move to cell
              </Text>
            </Pressable>
          </ScrollView>
        </BottomSheet>
      )}
    </View>
  );
}

/* ============================================================================
 * 6. TREE VIEW (Hierarchical collapsible parent-child outline)
 * ============================================================================ */
function TreeCollectionView({
  rows,
  activeSavedView,
  onOpenRow,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const parentField = activeSavedView?.treeParentField || "";
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [embeddedLimit, setEmbeddedLimit] = useState(TREE_EMBEDDED_PAGE_SIZE);

  const { roots, childrenOf } = useMemo(() => {
    const idSet = new Set(rows.map((r) => r.id));
    const titleToId = new Map<string, number>();
    for (const r of rows) {
      const key = (r.title || "").trim().toLowerCase();
      if (key && !titleToId.has(key)) titleToId.set(key, r.id);
    }

    // Resolve raw parent within the visible collection set
    const parentOf = new Map<number, number | null>();
    for (const r of rows) {
      let pid: number | null = null;
      if (parentField) {
        const raw = r.props?.[parentField];
        if (typeof raw === "number" && idSet.has(raw)) {
          pid = raw;
        } else if (typeof raw === "string" && raw.trim()) {
          const first = raw.split(",")[0].trim();
          const clean = first.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim();
          const asNum = Number(clean);
          if (Number.isFinite(asNum) && asNum > 0 && idSet.has(asNum)) pid = asNum;
          else pid = titleToId.get(clean.toLowerCase()) ?? null;
        }
      } else if (r.parent_id !== null && idSet.has(r.parent_id)) {
        pid = r.parent_id;
      }
      parentOf.set(r.id, pid !== null && pid !== r.id ? pid : null);
    }

    // Break cycles so every node is reachable from a root (matches web buildTreeHierarchy)
    for (const r of rows) {
      const seen = new Set<number>([r.id]);
      let cur = parentOf.get(r.id) ?? null;
      while (cur !== null) {
        if (seen.has(cur)) {
          parentOf.set(r.id, null);
          break;
        }
        seen.add(cur);
        cur = parentOf.get(cur) ?? null;
      }
    }

    const kids = new Map<number, TrackrNode[]>();
    const rootList: TrackrNode[] = [];
    for (const r of rows) {
      const pid = parentOf.get(r.id) ?? null;
      if (pid !== null) {
        const arr = kids.get(pid) ?? [];
        arr.push(r);
        kids.set(pid, arr);
      } else {
        rootList.push(r);
      }
    }
    return { roots: rootList, childrenOf: kids };
  }, [rows, parentField]);

  const flatRows = useMemo(() => {
    const out: Array<{ node: TrackrNode; depth: number; hasKids: boolean }> = [];
    const seen = new Set<number>();
    const walk = (list: TrackrNode[], depth: number) => {
      for (const n of list) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        const kids = childrenOf.get(n.id) ?? [];
        out.push({ node: n, depth, hasKids: kids.length > 0 });
        if (kids.length > 0 && !collapsed[n.id]) {
          walk(kids, depth + 1);
        }
      }
    };
    walk(roots, 0);
    return out;
  }, [roots, childrenOf, collapsed]);

  const renderTreeRow = (
    { node, depth, hasKids }: { node: TrackrNode; depth: number; hasKids: boolean },
    idx: number,
  ) => {
    const isClosed = Boolean(collapsed[node.id]);
    const isSel = Boolean(selectMode && selectedRowIds?.has(node.id));
    return (
      <View
        key={node.id}
        style={[
          styles.treeRow,
          {
            paddingLeft: 10 + Math.min(depth, 5) * 18,
            borderTopWidth: idx > 0 ? StyleSheet.hairlineWidth : 0,
            borderTopColor: theme.rowSep,
            backgroundColor: isSel ? theme.accentBg : "transparent",
          },
        ]}
      >
        {hasKids ? (
          <Pressable
            hitSlop={8}
            style={styles.treeToggle}
            onPress={() => {
              void Haptics.selectionAsync();
              setCollapsed((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
            }}
          >
            {isClosed ? (
              <IconChevronRight size={14} color={theme.textMuted} />
            ) : (
              <IconChevronDown size={14} color={theme.textMuted} />
            )}
          </Pressable>
        ) : (
          <View style={styles.treeToggle}>
            <View style={[styles.treeDot, { backgroundColor: theme.textDim }]} />
          </View>
        )}
        <Pressable
          style={{ flex: 1, paddingVertical: 9, flexDirection: "row", alignItems: "center", gap: 7 }}
          onPress={() => {
            if (selectMode && onToggleSelectRow) {
              void Haptics.selectionAsync();
              onToggleSelectRow(node.id);
            } else {
              onOpenRow(node);
            }
          }}
        >
          {selectMode &&
            (isSel ? (
              <IconCheckSquare size={15} color={theme.accent} />
            ) : (
              <IconSquare size={15} color={theme.textDim} />
            ))}
          <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
            {node.title || "Untitled"}
          </Text>
        </Pressable>
        <IconChevronRight size={13} color={theme.textDim} />
      </View>
    );
  };

  if (primaryScroll) {
    return (
      <View style={[styles.subCard, { flex: 1, backgroundColor: theme.bgCard, borderColor: theme.border }]}>
        <FlatList
          data={flatRows}
          keyExtractor={(item) => String(item.node.id)}
          renderItem={({ item, index }) => renderTreeRow(item, index)}
          windowSize={7}
          initialNumToRender={20}
          maxToRenderPerBatch={14}
          removeClippedSubviews
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        />
      </View>
    );
  }

  const visibleRows = flatRows.slice(0, embeddedLimit);
  return (
    <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
      {visibleRows.map((entry, idx) => renderTreeRow(entry, idx))}
      {flatRows.length > visibleRows.length && (
        <Pressable
          style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
          onPress={() => setEmbeddedLimit((prev) => prev + TREE_EMBEDDED_PAGE_SIZE)}
        >
          <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
            Show {Math.min(TREE_EMBEDDED_PAGE_SIZE, flatRows.length - visibleRows.length)} more ({visibleRows.length} of {flatRows.length})
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/* ============================================================================
 * 7. GRAPH VIEW (Interactive SVG relation & wikilink graph)
 * ============================================================================ */
const colGraphBodyLinksCache = new WeakMap<TrackrNode, { body: string; targets: string[] }>();

function getCollectionRowWikilinks(row: TrackrNode): string[] {
  const body = row.body_md || "";
  if (!body || !body.includes("[[")) return [];
  const hit = colGraphBodyLinksCache.get(row);
  if (hit && hit.body === body) return hit.targets;
  const targets: string[] = [];
  const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const clean = m[1].trim().toLowerCase();
    if (clean) targets.push(clean);
  }
  colGraphBodyLinksCache.set(row, { body, targets });
  return targets;
}

function GraphCollectionView({
  rows,
  fields,
  activeSavedView,
  onOpenRow,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const edgeField = activeSavedView?.graphEdgeField || "";
  const colorField = (activeSavedView?.graphColorField || "").trim();
  const layoutMode: "force" | "hierarchy" =
    activeSavedView?.graphLayout === "hierarchy" ? "hierarchy" : "force";
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const colorFieldDef = useMemo(
    () => (colorField ? fields.find((f) => f.name === colorField) : undefined),
    [fields, colorField],
  );

  const { positioned, edges, legend } = useMemo(() => {
    const capped = rows.slice(0, 32);
    const idSet = new Set(capped.map((r) => r.id));
    const titleMap = new Map(capped.map((r) => [(r.title || "").trim().toLowerCase(), r.id]));
    const W = 320;
    const H = 260;
    const cx = W / 2;
    const cy = H / 2;
    const radius = Math.min(W, H) * 0.37;

    const edgeList: Array<{ from: number; to: number }> = [];
    const seenEdge = new Set<string>();
    const childrenOf = new Map<number, number[]>();
    const inDegree = new Map<number, number>();
    for (const r of capped) {
      childrenOf.set(r.id, []);
      inDegree.set(r.id, 0);
    }

    const addEdge = (a: number, b: number) => {
      if (a === b || !idSet.has(a) || !idSet.has(b)) return;
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (seenEdge.has(k)) return;
      seenEdge.add(k);
      edgeList.push({ from: a, to: b });
      childrenOf.get(a)?.push(b);
      inDegree.set(b, (inDegree.get(b) ?? 0) + 1);
    };

    for (const r of capped) {
      if (r.parent_id && idSet.has(r.parent_id)) addEdge(r.parent_id, r.id);
      if (edgeField) {
        const raw = r.props?.[edgeField];
        if (typeof raw === "number") addEdge(r.id, raw);
        else if (typeof raw === "string") {
          for (const part of raw.split(",")) {
            const clean = part.replace(/^\[\[|\]\]$/g, "").trim();
            const nId = Number(clean);
            if (Number.isFinite(nId) && idSet.has(nId)) addEdge(r.id, nId);
            else {
              const target = titleMap.get(clean.toLowerCase());
              if (target) addEdge(r.id, target);
            }
          }
        }
      }
      // Wikilinks in body (cached per row body)
      const bodyLinks = getCollectionRowWikilinks(r);
      for (let bi = 0; bi < bodyLinks.length; bi += 1) {
        const target = titleMap.get(bodyLinks[bi]);
        if (target) addEdge(r.id, target);
      }
    }

    const legendMap = new Map<string, string>();
    const nodeColorFor = (r: TrackrNode, idx: number): string => {
      if (!colorField) return CHART_PALETTE[idx % CHART_PALETTE.length];
      const raw = String(r.props?.[colorField] ?? "").trim();
      if (!raw) {
        legendMap.set("Unassigned", theme.textDim);
        return theme.textDim;
      }
      const label = stripWikilinkBrackets(raw).trim() || raw;
      const fg = pillColorsForOption(raw, theme.mode, colorFieldDef?.choiceColors).fg;
      if (!legendMap.has(label)) legendMap.set(label, fg);
      return fg;
    };

    let nodes: Array<{ node: TrackrNode; x: number; y: number; color: string }>;
    if (layoutMode === "hierarchy") {
      // BFS depth assignment from roots (in-degree 0), with fallback for cycles
      const depthOf = new Map<number, number>();
      const queue: number[] = [];
      for (const r of capped) {
        if ((inDegree.get(r.id) ?? 0) === 0) {
          depthOf.set(r.id, 0);
          queue.push(r.id);
        }
      }
      const bfs = () => {
        let head = 0;
        while (head < queue.length) {
          const cur = queue[head++];
          const d = depthOf.get(cur) ?? 0;
          for (const nxt of childrenOf.get(cur) ?? []) {
            if (!depthOf.has(nxt)) {
              depthOf.set(nxt, d + 1);
              queue.push(nxt);
            }
          }
        }
      };
      bfs();
      for (const r of capped) {
        if (!depthOf.has(r.id)) {
          depthOf.set(r.id, 0);
          queue.push(r.id);
          bfs();
        }
      }
      const layers = new Map<number, TrackrNode[]>();
      for (const r of capped) {
        const d = depthOf.get(r.id) ?? 0;
        const arr = layers.get(d) ?? [];
        arr.push(r);
        layers.set(d, arr);
      }
      const sortedDepths = Array.from(layers.keys()).sort((a, b) => a - b);
      const numLayers = Math.max(1, sortedDepths.length);
      const padX = 28;
      const padY = 30;
      const usableW = W - padX * 2;
      const usableH = H - padY * 2;
      const posById = new Map<number, { x: number; y: number }>();
      sortedDepths.forEach((d, li) => {
        const layerNodes = layers.get(d) ?? [];
        const y = numLayers === 1 ? H / 2 : padY + (li / (numLayers - 1)) * usableH;
        const count = layerNodes.length;
        layerNodes.forEach((n, ni) => {
          const x = count === 1 ? W / 2 : padX + (ni / (count - 1)) * usableW;
          posById.set(n.id, { x, y });
        });
      });
      nodes = capped.map((r, i) => {
        const pos = posById.get(r.id) ?? { x: cx, y: cy };
        return {
          node: r,
          x: pos.x,
          y: pos.y,
          color: nodeColorFor(r, i),
        };
      });
    } else {
      nodes = capped.map((r, i) => {
        const angle = (i / Math.max(1, capped.length)) * Math.PI * 2 - Math.PI / 2;
        return {
          node: r,
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius,
          color: nodeColorFor(r, i),
        };
      });
    }

    return {
      positioned: nodes,
      edges: edgeList,
      legend: Array.from(legendMap.entries()).slice(0, 8),
    };
  }, [rows, edgeField, colorField, colorFieldDef?.choiceColors, layoutMode, theme.mode, theme.textDim]);

  const byId = useMemo(() => new Map(positioned.map((p) => [p.node.id, p])), [positioned]);
  const selected = selectedId ? byId.get(selectedId) ?? null : null;

  // Batch edges into at most 2 SVG <Path> layers instead of mounting N individual <Line> native views
  const { normalEdgePath, highlightedEdgePath } = useMemo(() => {
    const normalParts: string[] = [];
    const hiParts: string[] = [];
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      if (!a || !b) continue;
      const seg = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      if (selectedId !== null && (selectedId === e.from || selectedId === e.to)) {
        hiParts.push(seg);
      } else {
        normalParts.push(seg);
      }
    }
    return {
      normalEdgePath: normalParts.join(""),
      highlightedEdgePath: hiParts.join(""),
    };
  }, [edges, byId, selectedId]);

  return (
    <View style={{ gap: 8 }}>
      <View
        style={[
          styles.svgCard,
          { backgroundColor: theme.bgCard, borderColor: theme.border },
        ]}
      >
        <Svg width="100%" height={260} viewBox="0 0 320 260">
          {normalEdgePath ? (
            <Path
              d={normalEdgePath}
              fill="none"
              stroke={theme.borderStrong}
              strokeWidth={1}
              strokeOpacity={selectedId !== null ? 0.25 : 0.55}
            />
          ) : null}
          {highlightedEdgePath ? (
            <Path
              d={highlightedEdgePath}
              fill="none"
              stroke={theme.accent}
              strokeWidth={1.8}
              strokeOpacity={0.9}
            />
          ) : null}
          {positioned.map((p) => {
            const isSel = Boolean(selectMode && selectedRowIds?.has(p.node.id));
            const active = selectedId === p.node.id || isSel;
            return (
              <React.Fragment key={p.node.id}>
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={active ? 9 : 6.5}
                  fill={active ? theme.accent : p.color}
                  stroke={isSel ? "#ffffff" : theme.bg}
                  strokeWidth={2}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    if (selectMode && onToggleSelectRow) {
                      onToggleSelectRow(p.node.id);
                    } else {
                      setSelectedId(p.node.id);
                    }
                  }}
                />
                {positioned.length <= 16 && (
                  <SvgText
                    x={p.x}
                    y={p.y + 18}
                    fontSize={9}
                    fill={theme.textMuted}
                    textAnchor="middle"
                  >
                    {(p.node.title || "Untitled").slice(0, 12)}
                  </SvgText>
                )}
              </React.Fragment>
            );
          })}
        </Svg>
        <Text style={[styles.metaTxt, { color: theme.textDim, textAlign: "center" }]}>
          {positioned.length} nodes · {edges.length} connections ·{" "}
          {layoutMode === "hierarchy" ? "Hierarchy" : "Force"} (tap a node)
        </Text>
        {legend.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, paddingTop: 4 }}>
            {legend.map(([label, col]) => (
              <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <View style={[styles.legendDot, { backgroundColor: col }]} />
                <Text style={[styles.metaTxt, { color: theme.textSoft }]}>{label}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {selected && !selectMode && (
        <Pressable
          style={[
            styles.atlasCallout,
            { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
          ]}
          onPress={() => onOpenRow(selected.node)}
        >
          <View style={[styles.legendDot, { backgroundColor: selected.color }]} />
          <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
            {selected.node.title || "Untitled"}
          </Text>
          <Text style={[styles.openBtnTxt, { color: theme.accent }]}>Open</Text>
          <IconChevronRight size={14} color={theme.accent} />
        </Pressable>
      )}
      {selectMode && onToggleSelectRow && (
        <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
            Select items ({selectedRowIds?.size ?? 0} selected)
          </Text>
          {rows.map((n) => {
            const isSel = Boolean(selectedRowIds?.has(n.id));
            return (
              <Pressable
                key={n.id}
                style={[
                  styles.unschedRow,
                  {
                    borderTopColor: theme.rowSep,
                    backgroundColor: isSel ? theme.accentBg : "transparent",
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleSelectRow(n.id);
                }}
              >
                {isSel ? (
                  <IconCheckSquare size={15} color={theme.accent} />
                ) : (
                  <IconSquare size={15} color={theme.textDim} />
                )}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

/* ============================================================================
 * 8. HEATMAP VIEW (GitHub-style 16-week contribution activity calendar)
 * ============================================================================ */
function HeatmapCollectionView({
  rows,
  fields,
  activeSavedView,
  primaryDateField,
  onOpenRow,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const dateField = activeSavedView?.heatmapDateField || primaryDateField;
  const heatmapMetric: "count" | "sum" =
    activeSavedView?.heatmapMetric === "sum" ? "sum" : "count";
  const heatmapValueField =
    activeSavedView?.heatmapValueField ||
    fields.find((f) => f.kind === "number")?.name ||
    "";
  const useSum = heatmapMetric === "sum" && Boolean(heatmapValueField);
  const [selectedIso, setSelectedIso] = useState<string>(todayIso());

  const { byDate, valueByDate, maxVal, weeks } = useMemo(() => {
    const map = new Map<string, TrackrNode[]>();
    const addHit = (iso: string, n: TrackrNode) => {
      const arr = map.get(iso) ?? [];
      arr.push(n);
      map.set(iso, arr);
    };

    for (const r of rows) {
      if (dateField === "completed_dates") {
        for (const d of parseCompletedDates(r)) addHit(d, r);
      } else {
        const raw = dateField === "updated_at" ? r.updated_at : r.props?.[dateField];
        const iso = extractIso(raw);
        if (iso) addHit(iso, r);
      }
    }

    const valMap = new Map<string, number>();
    let max = 1;
    for (const [iso, arr] of map.entries()) {
      let val = arr.length;
      if (useSum) {
        val = 0;
        for (const n of arr) {
          const num = readNumericProp(n.props?.[heatmapValueField]);
          if (num !== null) val += num;
        }
      }
      valMap.set(iso, val);
      if (val > max) max = val;
    }

    const now = new Date();
    const endDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const NUM_WEEKS = 18;
    const totalDays = NUM_WEEKS * 7;
    const startDay = addDays(endDay, -(totalDays - 1));
    // Align start to Sunday
    const alignedStart = addDays(startDay, -startDay.getDay());

    const wkCols: Array<Array<{ iso: string; value: number }>> = [];
    for (let w = 0; w < NUM_WEEKS; w++) {
      const col: Array<{ iso: string; value: number }> = [];
      for (let d = 0; d < 7; d++) {
        const dt = addDays(alignedStart, w * 7 + d);
        const iso = isoFromDate(dt);
        col.push({ iso, value: valMap.get(iso) ?? 0 });
      }
      wkCols.push(col);
    }

    return { byDate: map, valueByDate: valMap, maxVal: max, weeks: wkCols };
  }, [rows, dateField, useSum, heatmapValueField]);

  const cellColor = (val: number) => {
    if (val <= 0) return theme.bgElevated;
    const ratio = val / maxVal;
    if (ratio <= 0.25) return theme.mode === "light" ? "#bae6fd" : "#1e3a5f";
    if (ratio <= 0.5) return theme.mode === "light" ? "#60a5fa" : "#1d4ed8";
    if (ratio <= 0.75) return theme.mode === "light" ? "#2563eb" : "#2563eb";
    return theme.accent;
  };

  const selectedItems = byDate.get(selectedIso) ?? [];
  const selectedDayVal = valueByDate.get(selectedIso) ?? 0;

  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12 }]}>
        <View style={styles.viewInfoRow}>
          <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
            {useSum ? `Sum of ${heatmapValueField} by ${dateField}` : `Activity by ${dateField}`}
          </Text>
          <Text style={[styles.metaTxt, { color: theme.textMuted }]}>Last 18 weeks</Text>
        </View>
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
          <View style={styles.heatGrid}>
            {weeks.map((col, wi) => (
              <View key={wi} style={styles.heatCol}>
                {col.map((cell) => {
                  const sel = cell.iso === selectedIso;
                  return (
                    <Pressable
                      key={cell.iso}
                      style={[
                        styles.heatCell,
                        {
                          backgroundColor: cellColor(cell.value),
                          borderColor: sel ? theme.text : "transparent",
                          borderWidth: sel ? 1.5 : 0,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedIso(cell.iso);
                      }}
                    />
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>

      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
        <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
          {selectedIso} · {selectedItems.length} {selectedItems.length === 1 ? "item" : "items"}
          {useSum ? ` · ${heatmapValueField}: ${formatMetricNumber(selectedDayVal)}` : ""}
        </Text>
        {selectedItems.length === 0 ? (
          <Text style={[styles.emptySmall, { color: theme.textDim, padding: 12 }]}>
            No activity recorded on this day.
          </Text>
        ) : (
          selectedItems.map((n) => {
            const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
            return (
              <Pressable
                key={n.id}
                style={[
                  styles.unschedRow,
                  {
                    borderTopColor: theme.rowSep,
                    backgroundColor: isSel ? theme.accentBg : "transparent",
                  },
                ]}
                onPress={() => {
                  if (selectMode && onToggleSelectRow) {
                    void Haptics.selectionAsync();
                    onToggleSelectRow(n.id);
                  } else {
                    onOpenRow(n);
                  }
                }}
              >
                {selectMode &&
                  (isSel ? (
                    <IconCheckSquare size={15} color={theme.accent} />
                  ) : (
                    <IconSquare size={15} color={theme.textDim} />
                  ))}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
                <IconChevronRight size={14} color={theme.textDim} />
              </Pressable>
            );
          })
        )}
      </View>
    </View>
  );
}

/* ============================================================================
 * 9. LIGHTBOX VIEW (2-column media gallery + fullscreen image viewer)
 * ============================================================================ */
function LightboxCollectionView({
  rows,
  activeSavedView,
  server,
  onOpenRow,
  onEnsureNodeBody,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const { width: winWidth } = useWindowDimensions();
  const imgField = activeSavedView?.lightboxImageField;
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [embeddedLimit, setEmbeddedLimit] = useState(LIGHTBOX_EMBEDDED_PAGE_SIZE);
  const hydratedRequestedRef = useRef<Set<number>>(new Set());
  const modalListRef = useRef<FlatList<(typeof items)[number]> | null>(null);
  const onEnsureNodeBodyRef = useRef(onEnsureNodeBody);
  onEnsureNodeBodyRef.current = onEnsureNodeBody;

  const hydrateNodeIfNeeded = useCallback((node: TrackrNode) => {
    const ensure = onEnsureNodeBodyRef.current;
    if (!ensure || !node.body_omitted) return;
    if (hydratedRequestedRef.current.has(node.id)) return;
    hydratedRequestedRef.current.add(node.id);
    ensure(node.id);
  }, []);

  // Hydrate initial window of body_omitted items so visible body-embedded images render
  useEffect(() => {
    if (!onEnsureNodeBody) return;
    const cap = primaryScroll ? 16 : embeddedLimit;
    let queued = 0;
    for (let i = 0; i < rows.length && i < cap; i += 1) {
      if (queued >= 16) break;
      const n = rows[i];
      if (!n.body_omitted) continue;
      if (hydratedRequestedRef.current.has(n.id)) continue;
      hydratedRequestedRef.current.add(n.id);
      onEnsureNodeBody(n.id);
      queued += 1;
    }
  }, [rows, onEnsureNodeBody, primaryScroll, embeddedLimit]);

  const items = useMemo(
    () =>
      rows.map((n) => {
        const rawUrl = extractImageUrl(n, imgField, server);
        const imageSource = rawUrl
          ? server
            ? authenticatedImageSource(server, rawUrl)
            : /^https?:\/\//i.test(rawUrl) || /^data:image\//i.test(rawUrl)
              ? { uri: rawUrl }
              : null
          : null;
        return {
          node: n,
          imageUrl: rawUrl,
          imageSource,
        };
      }),
    [rows, imgField, server],
  );

  const onGridViewableItemsChangedRef = useRef(
    ({ viewableItems }: { viewableItems: Array<{ item?: unknown }> }) => {
      for (let i = 0; i < viewableItems.length; i += 1) {
        const item = viewableItems[i]?.item as { node?: TrackrNode } | undefined;
        if (item?.node) hydrateNodeIfNeeded(item.node);
      }
    },
  );
  const gridViewabilityConfigRef = useRef({ itemVisiblePercentThreshold: 20 });

  const current = viewerIndex !== null ? items[viewerIndex] ?? null : null;
  const slideWidth = Math.max(240, winWidth);
  const LIGHTBOX_GRID_ROW_HEIGHT = 166;

  const navigateModalTo = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= items.length) return;
    setViewerIndex(nextIdx);
    modalListRef.current?.scrollToIndex({ index: nextIdx, animated: true });
    const target = items[nextIdx]?.node;
    if (target) hydrateNodeIfNeeded(target);
  };

  const renderLightboxCard = (item: (typeof items)[number], idx: number) => {
    const isSel = Boolean(selectMode && selectedRowIds?.has(item.node.id));
    return (
      <Pressable
        key={item.node.id}
        style={[
          styles.lightboxCard,
          {
            backgroundColor: isSel ? theme.accentBg : theme.bgCard,
            borderColor: isSel ? theme.accent : theme.border,
            borderWidth: isSel ? 1.5 : StyleSheet.hairlineWidth,
          },
        ]}
        onPress={() => {
          void Haptics.selectionAsync();
          if (selectMode && onToggleSelectRow) {
            onToggleSelectRow(item.node.id);
          } else if (item.imageUrl) {
            setViewerIndex(idx);
          } else {
            onOpenRow(item.node);
          }
        }}
      >
        {item.imageSource ? (
          <Image source={item.imageSource} style={styles.lightboxThumb} resizeMode="cover" />
        ) : (
          <View style={[styles.lightboxThumbPlaceholder, { backgroundColor: theme.bgElevated }]}>
            <IconImage size={24} color={theme.textDim} />
          </View>
        )}
        {selectMode && (
          <View
            style={[
              styles.lightboxSelectBadge,
              { backgroundColor: theme.bgCard, borderColor: isSel ? theme.accent : theme.borderStrong },
            ]}
          >
            {isSel ? (
              <IconCheckSquare size={15} color={theme.accent} />
            ) : (
              <IconSquare size={15} color={theme.textDim} />
            )}
          </View>
        )}
        <View style={styles.lightboxCaption}>
          <Text style={[styles.lightboxTitle, { color: theme.text }]} numberOfLines={1}>
            {item.node.title || "Untitled"}
          </Text>
        </View>
      </Pressable>
    );
  };

  const embeddedItems = primaryScroll ? items : items.slice(0, embeddedLimit);

  return (
    <View style={primaryScroll ? { flex: 1 } : undefined}>
      {primaryScroll ? (
        <FlatList
          data={items}
          keyExtractor={(item) => String(item.node.id)}
          numColumns={2}
          columnWrapperStyle={styles.lightboxColumnWrap}
          renderItem={({ item, index }) => renderLightboxCard(item, index)}
          getItemLayout={(_data, index) => ({
            length: LIGHTBOX_GRID_ROW_HEIGHT,
            offset: LIGHTBOX_GRID_ROW_HEIGHT * index,
            index,
          })}
          windowSize={3}
          maxToRenderPerBatch={2}
          initialNumToRender={4}
          removeClippedSubviews
          onViewableItemsChanged={onGridViewableItemsChangedRef.current}
          viewabilityConfig={gridViewabilityConfigRef.current}
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 8, paddingBottom: 28 }}
          keyboardShouldPersistTaps="handled"
        />
      ) : (
        <View style={{ gap: 8 }}>
          <View style={styles.lightboxGrid}>
            {embeddedItems.map((item, idx) => renderLightboxCard(item, idx))}
          </View>
          {items.length > embeddedItems.length && (
            <Pressable
              style={[styles.showMoreBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              onPress={() => setEmbeddedLimit((prev) => prev + LIGHTBOX_EMBEDDED_PAGE_SIZE)}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Show {Math.min(LIGHTBOX_EMBEDDED_PAGE_SIZE, items.length - embeddedItems.length)} more ({embeddedItems.length} of {items.length})
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {viewerIndex !== null && current !== null && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setViewerIndex(null)}
        >
          <View style={styles.lightboxModal}>
            <View style={[styles.lightboxModalTop, { paddingHorizontal: 14 }]}>
              <Text style={styles.lightboxModalTitle} numberOfLines={1}>
                {current.node.title || "Untitled"}
              </Text>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Pressable
                  style={styles.lightboxModalBtn}
                  onPress={() => {
                    const target = current.node;
                    setViewerIndex(null);
                    onOpenRow(target);
                  }}
                >
                  <IconExternalLink size={16} color="#ffffff" />
                </Pressable>
                <Pressable style={styles.lightboxModalBtn} onPress={() => setViewerIndex(null)}>
                  <IconX size={18} color="#ffffff" />
                </Pressable>
              </View>
            </View>

            <FlatList
              ref={modalListRef}
              data={items}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item) => String(item.node.id)}
              initialScrollIndex={viewerIndex}
              getItemLayout={(_data, index) => ({
                length: slideWidth,
                offset: slideWidth * index,
                index,
              })}
              windowSize={3}
              maxToRenderPerBatch={2}
              initialNumToRender={2}
              removeClippedSubviews
              onMomentumScrollEnd={(evt) => {
                const nextIdx = Math.max(
                  0,
                  Math.min(items.length - 1, Math.round(evt.nativeEvent.contentOffset.x / slideWidth)),
                );
                if (nextIdx !== viewerIndex) {
                  setViewerIndex(nextIdx);
                  const target = items[nextIdx]?.node;
                  if (target) hydrateNodeIfNeeded(target);
                }
              }}
              style={{ flex: 1 }}
              renderItem={({ item }) => (
                <View style={[styles.lightboxSlide, { width: slideWidth }]}>
                  {item.imageSource ? (
                    <Image
                      source={item.imageSource}
                      style={styles.lightboxFullImg}
                      resizeMode="contain"
                    />
                  ) : (
                    <View style={[styles.lightboxThumbPlaceholder, { width: 160, height: 160, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.08)" }]}>
                      <IconImage size={36} color="#888" />
                    </View>
                  )}
                </View>
              )}
            />

            <View style={[styles.lightboxNavRow, { paddingHorizontal: 26 }]}>
              <Pressable
                style={styles.lightboxModalBtn}
                disabled={viewerIndex === 0}
                onPress={() => navigateModalTo(viewerIndex - 1)}
              >
                <IconChevronLeft size={18} color={viewerIndex === 0 ? "#666" : "#fff"} />
              </Pressable>
              <Text style={{ color: "#ccc", fontSize: 13 }}>
                {viewerIndex + 1} / {items.length}
              </Text>
              <Pressable
                style={styles.lightboxModalBtn}
                disabled={viewerIndex === items.length - 1}
                onPress={() => navigateModalTo(viewerIndex + 1)}
              >
                <IconChevronRight
                  size={18}
                  color={viewerIndex === items.length - 1 ? "#666" : "#fff"}
                />
              </Pressable>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

/* ============================================================================
 * 10. TRACKER VIEW (7-day habit check-in grid reading/writing completed_dates)
 * ============================================================================ */
function TrackerCollectionView({
  rows,
  onOpenRow,
  onUpdateRowProps,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const [weekOffset, setWeekOffset] = useState(0);
  const [embeddedLimit, setEmbeddedLimit] = useState(TRACKER_EMBEDDED_PAGE_SIZE);
  const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  const today = useMemo(() => new Date(), []);
  const todayStr = isoFromDate(today);

  const days = useMemo(() => {
    const end = addDays(today, weekOffset * 7);
    const out: Array<{ iso: string; dow: string; dayNum: number; isToday: boolean }> = [];
    for (let i = 6; i >= 0; i--) {
      const dt = addDays(end, -i);
      const iso = isoFromDate(dt);
      out.push({
        iso,
        dow: WEEKDAYS[dt.getDay()],
        dayNum: dt.getDate(),
        isToday: iso === todayStr,
      });
    }
    return out;
  }, [today, weekOffset, todayStr]);

  const toggleDate = (node: TrackrNode, iso: string) => {
    const set = parseCompletedDates(node);
    if (set.has(iso)) set.delete(iso);
    else set.add(iso);
    const serialized = Array.from(set).sort().join(",");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onUpdateRowProps(node, { completed_dates: serialized });
  };

  const doneTodayCount = useMemo(
    () => rows.reduce((acc, n) => acc + (parseCompletedDates(n).has(todayStr) ? 1 : 0), 0),
    [rows, todayStr],
  );
  const checkedBg =
    theme.mode === "light" ? "rgba(15, 123, 108, 0.14)" : "rgba(77, 171, 122, 0.22)";
  const checkedBorder =
    theme.mode === "light" ? "rgba(15, 123, 108, 0.45)" : "rgba(77, 171, 122, 0.52)";

  const renderTrackerRow = (node: TrackrNode, idx: number) => {
    const dates = parseCompletedDates(node);
    const streak = computeStreak(dates, today);
    const isSel = Boolean(selectMode && selectedRowIds?.has(node.id));
    return (
      <View
        key={node.id}
        style={[
          styles.trackerRow,
          idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.rowSep },
          isSel && { backgroundColor: theme.accentBg },
        ]}
      >
        <Pressable
          style={styles.trackerNameCol}
          onPress={() => {
            if (selectMode && onToggleSelectRow) {
              void Haptics.selectionAsync();
              onToggleSelectRow(node.id);
            } else {
              onOpenRow(node);
            }
          }}
        >
          {selectMode &&
            (isSel ? (
              <IconCheckSquare size={15} color={theme.accent} />
            ) : (
              <IconSquare size={15} color={theme.textDim} />
            ))}
          <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
            {node.title || "Untitled"}
          </Text>
          {streak > 0 && (
            <View style={[styles.streakPill, { backgroundColor: theme.warnBg }]}>
              <Text style={[styles.streakTxt, { color: theme.warn }]}>{streak}d</Text>
            </View>
          )}
        </Pressable>
        <View style={styles.trackerDayGroup}>
          {days.map((d) => {
            const checked = dates.has(d.iso);
            return (
              <Pressable
                key={d.iso}
                style={[
                  styles.trackerCell,
                  {
                    backgroundColor: checked ? checkedBg : d.isToday ? theme.accentBg : "transparent",
                    borderColor: checked ? checkedBorder : d.isToday ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => toggleDate(node, d.iso)}
              >
                {checked && <IconCheck size={12} color={theme.ok} strokeWidth={2.5} />}
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  };

  const embeddedRows = primaryScroll ? rows : rows.slice(0, embeddedLimit);

  return (
    <View
      style={[
        styles.subCard,
        { backgroundColor: theme.bg, borderColor: theme.border },
        primaryScroll && { flex: 1 },
      ]}
    >
      <View style={[styles.trackerHeader, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            hitSlop={6}
            style={[styles.tinyBtn, { borderColor: theme.border }]}
            onPress={() => setWeekOffset((w) => w - 1)}
          >
            <IconChevronLeft size={14} color={theme.textSoft} />
          </Pressable>
          <Pressable
            style={[styles.tinyBtn, { borderColor: theme.border }]}
            onPress={() => setWeekOffset(0)}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.textSoft }]}>
              {weekOffset === 0 ? "Last 7 days" : `${days[0].iso.slice(5)}–${days[6].iso.slice(5)}`}
            </Text>
          </Pressable>
          <Pressable
            hitSlop={6}
            style={[styles.tinyBtn, { borderColor: theme.border }]}
            onPress={() => setWeekOffset((w) => Math.min(0, w + 1))}
          >
            <IconChevronRight size={14} color={weekOffset === 0 ? theme.textDim : theme.textSoft} />
          </Pressable>
        </View>
        {rows.length > 0 && (
          <Text style={[styles.trackerTodayCount, { color: theme.textMuted }]}>
            {doneTodayCount}/{rows.length} today
          </Text>
        )}
      </View>

      {/* Day labels row */}
      <View style={[styles.trackerColsHeader, { borderBottomColor: theme.rowSep }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.trackerDow, { color: theme.textMuted }]}>Page</Text>
        </View>
        <View style={styles.trackerDayGroup}>
          {days.map((d) => (
            <View
              key={d.iso}
              style={[
                styles.trackerDayHead,
                d.isToday && { backgroundColor: theme.accentBg, borderRadius: 6, paddingVertical: 2 },
              ]}
            >
              <Text style={[styles.trackerDow, { color: d.isToday ? theme.accent : theme.textMuted }]}>
                {d.dow}
              </Text>
              <Text style={[styles.trackerNum, { color: d.isToday ? theme.accent : theme.textDim }]}>
                {d.dayNum}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {primaryScroll ? (
        <FlatList
          data={rows}
          keyExtractor={(node) => String(node.id)}
          renderItem={({ item, index }) => renderTrackerRow(item, index)}
          windowSize={7}
          initialNumToRender={16}
          maxToRenderPerBatch={12}
          removeClippedSubviews
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        />
      ) : (
        <>
          {embeddedRows.map((node, idx) => renderTrackerRow(node, idx))}
          {rows.length > embeddedRows.length && (
            <Pressable
              style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
              onPress={() => setEmbeddedLimit((prev) => prev + TRACKER_EMBEDDED_PAGE_SIZE)}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Show {Math.min(TRACKER_EMBEDDED_PAGE_SIZE, rows.length - embeddedRows.length)} more ({embeddedRows.length} of {rows.length})
              </Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

/* ============================================================================
 * 11. CHART VIEW (SVG Bar / H-Bar / Line / Donut + Multi-Series Stacked/Grouped + _source)
 * ============================================================================ */
function ChartCollectionView({
  rows,
  allNodes,
  fields,
  activeSavedView,
  primarySelectField,
  modelForm,
  formsByModel,
  currentUsername,
  collectionNameByNodeId,
  resolveFieldValue,
  onPatchActiveView,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const [chartKind, setChartKind] = useState<ChartKind>(activeSavedView?.chartKind || "bar");
  useEffect(() => {
    setChartKind(activeSavedView?.chartKind || "bar");
  }, [activeSavedView?.chartKind]);
  const groupField =
    activeSavedView?.chartGroupBy ||
    primarySelectField?.name ||
    fields.find((f) => f.kind === "select" || f.kind === "checkbox")?.name ||
    fields[0]?.name ||
    "";
  const splitField = (activeSavedView?.chartSplitBy || "").trim();
  const stackMode: "stacked" | "grouped" =
    activeSavedView?.chartStackMode === "grouped" ? "grouped" : "stacked";
  const metric = activeSavedView?.chartMetric || "count";
  const valField =
    activeSavedView?.chartValueField ||
    fields.find((f) => f.kind === "number")?.name ||
    "";

  const effectiveAllNodes = useMemo(() => allNodes ?? rows, [allNodes, rows]);
  const nodesById = useMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of effectiveAllNodes) m.set(n.id, n);
    return m;
  }, [effectiveAllNodes]);

  const fieldsByName = useMemo(() => {
    const m = new Map<string, DerivedCollectionField>();
    for (const f of fields) m.set(f.name, f);
    return m;
  }, [fields]);

  const relationFields = useMemo(() => {
    const s = new Set<string>();
    for (const f of fields) {
      if (f.fieldType === "relation") s.add(f.name);
    }
    return s;
  }, [fields]);

  const readChartDim = (r: TrackrNode, field: string): string => {
    if (!field) return "All";
    if (field === "view") return PAGE_VIEW_LABELS[pageViewOf(r)];
    if (field === "collection") {
      const colName = collectionNameByNodeId?.get(r.id);
      if (colName !== undefined && colName.trim()) return colName.trim();
      if (r.parent_id !== null) {
        const p = nodesById.get(r.parent_id);
        if (p?.title) return p.title;
      }
      const tag = typeof r.props?._collection === "string" ? r.props._collection.trim() : "";
      return tag || "Root";
    }
    if (field === "_source" || field === "page") {
      if (r.parent_id !== null) {
        const p = nodesById.get(r.parent_id);
        if (p?.title) return p.title;
      }
      const tag = typeof r.props?._collection === "string" ? r.props._collection.trim() : "";
      return tag || (r.parent_id === null ? "Root" : "Workspace");
    }
    if (field === "title") return r.title || "Untitled";
    if (field === "updated_at") return (r.updated_at || "").slice(0, 10) || "Unknown";

    const resolved =
      resolveFieldValue?.(r, field) ??
      resolveFieldValueForFilter(r, field, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields,
        collectionNameByNodeId,
        currentUsername,
      });
    if (resolved !== undefined) {
      const trimmed = resolved.raw.trim();
      if (!trimmed) return "Unassigned";
      const fd = fieldsByName.get(field);
      if (fd?.kind === "checkbox") {
        const low = trimmed.toLowerCase();
        if (low === "true" || low === "yes") return "Checked";
        if (low === "false" || low === "no") return "Unchecked";
      }
      return trimmed;
    }

    const rawKey = r.props?.[field];
    if (rawKey === undefined || rawKey === null || rawKey === "") return "Unassigned";
    if (typeof rawKey === "boolean") return rawKey ? "Checked" : "Unchecked";
    return String(rawKey);
  };

  const aggregateNums = (vals: number[]): number => {
    if (vals.length === 0) return 0;
    let value = vals.length;
    if (metric === "sum") value = vals.reduce((a, b) => a + b, 0);
    else if (metric === "avg") value = vals.reduce((a, b) => a + b, 0) / vals.length;
    else if (metric === "min") value = Math.min(...vals);
    else if (metric === "max") value = Math.max(...vals);
    return Math.round(value * 100) / 100;
  };

  const readChartNumeric = (r: TrackrNode): number | null => {
    if (metric === "count") return 1;
    if (!valField) return null;
    const fd = fieldsByName.get(valField);
    if (fd?.computed && fd.modelField) {
      const res = evaluateComputedField(
        r,
        fd.modelField,
        effectiveAllNodes,
        formsByModel,
        currentUsername,
      );
      if (!res) return null;
      if (typeof res.numeric === "number" && Number.isFinite(res.numeric)) return res.numeric;
      return readNumericProp(res.display);
    }
    const resolved =
      resolveFieldValue?.(r, valField) ??
      resolveFieldValueForFilter(r, valField, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields,
        collectionNameByNodeId,
        currentUsername,
      });
    if (resolved !== undefined) {
      return readNumericProp(resolved.raw);
    }
    return readNumericProp(r.props?.[valField]);
  };

  const hasSplit = Boolean(splitField && splitField !== groupField && chartKind !== "donut");

  const { series, splitKeys, splitSeries } = useMemo(() => {
    const buckets = new Map<string, number[]>();
    const splitMap = new Map<string, Map<string, number[]>>();
    const splitSet = new Set<string>();

    for (const r of rows) {
      const key = readChartDim(r, groupField);
      const arr = buckets.get(key) ?? [];
      const num = readChartNumeric(r);
      if (num !== null) arr.push(num);
      buckets.set(key, arr);

      if (hasSplit) {
        const sk = readChartDim(r, splitField);
        splitSet.add(sk);
        let inner = splitMap.get(key);
        if (!inner) {
          inner = new Map<string, number[]>();
          splitMap.set(key, inner);
        }
        const sArr = inner.get(sk) ?? [];
        if (num !== null) sArr.push(num);
        inner.set(sk, sArr);
      }
    }

    const rawSeries = Array.from(buckets.entries()).map(([label, vals], i) => ({
      label,
      value: aggregateNums(vals),
      color: CHART_PALETTE[i % CHART_PALETTE.length],
    }));
    const sorted = sortChartSeries(rawSeries, chartKind);
    const top = sorted.slice(0, 10);

    const sKeys = Array.from(splitSet).slice(0, 8);
    const sSeries = top.map((cat) => {
      const inner = splitMap.get(cat.label);
      const parts = sKeys.map((sk, si) => ({
        splitKey: sk,
        value: aggregateNums(inner?.get(sk) ?? []),
        color: CHART_PALETTE[si % CHART_PALETTE.length],
      }));
      const total = parts.reduce((acc, p) => acc + Math.max(0, p.value), 0);
      return { label: cat.label, parts, total };
    });

    return { series: top, splitKeys: sKeys, splitSeries: sSeries };
  }, [
    rows,
    chartKind,
    groupField,
    splitField,
    hasSplit,
    metric,
    valField,
    effectiveAllNodes,
    nodesById,
    fieldsByName,
    relationFields,
    modelForm,
    formsByModel,
    currentUsername,
    collectionNameByNodeId,
    resolveFieldValue,
  ]);

  const maxVal = useMemo(() => {
    if (!hasSplit) return Math.max(1, ...series.map((s) => s.value));
    if (stackMode === "stacked" && (chartKind === "bar" || chartKind === "hbar")) {
      return Math.max(1, ...splitSeries.map((c) => c.total));
    }
    let m = 1;
    for (const c of splitSeries) {
      for (const p of c.parts) if (p.value > m) m = p.value;
    }
    return m;
  }, [hasSplit, stackMode, chartKind, series, splitSeries]);

  const rawTotalVal = series.reduce((a, b) => a + Math.max(0, b.value), 0);
  const displayTotalVal = Math.round(rawTotalVal * 100) / 100;
  const donutDivisor = rawTotalVal > 0 ? rawTotalVal : 1;

  return (
    <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 10 }]}>
      <View style={styles.viewInfoRow}>
        <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
          {metric.toUpperCase()} by {groupField === "_source" ? "Source" : groupField || "items"}
          {hasSplit ? ` · split by ${splitField === "_source" ? "Source" : splitField} (${stackMode})` : ""}
        </Text>
        <View style={styles.segWrap}>
          {(
            [
              { id: "bar", label: "Bar" },
              { id: "hbar", label: "H-Bar" },
              { id: "line", label: "Line" },
              { id: "donut", label: "Donut" },
            ] as const
          ).map((k) => {
            const active = chartKind === k.id;
            return (
              <Pressable
                key={k.id}
                style={[
                  styles.segBtn,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgInput,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setChartKind(k.id);
                  onPatchActiveView?.({ chartKind: k.id });
                }}
              >
                <Text style={[styles.segTxt, { color: active ? theme.accent : theme.textSoft }]}>
                  {k.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {hasSplit && splitKeys.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {splitKeys.map((sk, si) => (
            <View key={sk} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: CHART_PALETTE[si % CHART_PALETTE.length],
                }}
              />
              <Text style={{ fontSize: 11, color: theme.textSoft }}>{sk}</Text>
            </View>
          ))}
        </View>
      )}

      {chartKind === "hbar" ? (
        hasSplit ? (
          <View style={{ gap: 10 }}>
            {splitSeries.map((cat) => (
              <View key={cat.label} style={{ gap: 4 }}>
                <View style={styles.viewInfoRow}>
                  <Text style={[styles.chartLabel, { color: theme.text }]} numberOfLines={1}>
                    {cat.label}
                  </Text>
                  <Text style={[styles.chartVal, { color: theme.textSoft }]}>
                    {Math.round(cat.total * 100) / 100}
                  </Text>
                </View>
                {stackMode === "stacked" ? (
                  <View
                    style={[
                      styles.hbarTrack,
                      { backgroundColor: theme.bgElevated, flexDirection: "row" },
                    ]}
                  >
                    {cat.parts
                      .filter((p) => p.value > 0)
                      .map((p) => (
                        <View
                          key={p.splitKey}
                          style={{
                            width: `${Math.max(2, (p.value / maxVal) * 100)}%`,
                            height: "100%",
                            backgroundColor: p.color,
                          }}
                        />
                      ))}
                  </View>
                ) : (
                  <View style={{ gap: 3 }}>
                    {cat.parts
                      .filter((p) => p.value > 0)
                      .map((p) => (
                        <View key={p.splitKey} style={[styles.hbarTrack, { backgroundColor: theme.bgElevated, height: 8 }]}>
                          <View
                            style={{
                              width: `${Math.max(3, (p.value / maxVal) * 100)}%`,
                              height: "100%",
                              borderRadius: 4,
                              backgroundColor: p.color,
                            }}
                          />
                        </View>
                      ))}
                  </View>
                )}
              </View>
            ))}
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {series.map((s) => (
              <View key={s.label} style={{ gap: 3 }}>
                <View style={styles.viewInfoRow}>
                  <Text style={[styles.chartLabel, { color: theme.text }]} numberOfLines={1}>
                    {s.label}
                  </Text>
                  <Text style={[styles.chartVal, { color: theme.textSoft }]}>{s.value}</Text>
                </View>
                <View style={[styles.hbarTrack, { backgroundColor: theme.bgElevated }]}>
                  <View
                    style={[
                      styles.hbarFill,
                      {
                        width: `${Math.max(4, (s.value / maxVal) * 100)}%`,
                        backgroundColor: s.color,
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        )
      ) : chartKind === "bar" ? (
        hasSplit ? (
          <Svg width="100%" height={195} viewBox="0 0 320 195">
            {splitSeries.map((cat, i) => {
              const slotW = 300 / Math.max(1, splitSeries.length);
              if (stackMode === "stacked") {
                const barW = Math.min(36, slotW * 0.68);
                const x = 10 + i * slotW + (slotW - barW) / 2;
                let curY = 152;
                return (
                  <React.Fragment key={cat.label}>
                    {cat.parts
                      .filter((p) => p.value > 0)
                      .map((p) => {
                        const h = Math.max(3, (p.value / maxVal) * 130);
                        curY -= h;
                        return (
                          <Rect
                            key={p.splitKey}
                            x={x}
                            y={curY}
                            width={barW}
                            height={h}
                            rx={2}
                            fill={p.color}
                          />
                        );
                      })}
                    <SvgText x={x + barW / 2} y={Math.max(12, curY - 4)} fontSize={9} fill={theme.textSoft} textAnchor="middle">
                      {Math.round(cat.total * 10) / 10}
                    </SvgText>
                    <SvgText x={x + barW / 2} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                      {cat.label.slice(0, 8)}
                    </SvgText>
                  </React.Fragment>
                );
              }
              // Grouped bars
              const groupW = slotW * 0.78;
              const subW = Math.max(4, groupW / Math.max(1, cat.parts.length) - 1);
              const startX = 10 + i * slotW + (slotW - groupW) / 2;
              return (
                <React.Fragment key={cat.label}>
                  {cat.parts.map((p, pi) => {
                    const h = Math.max(2, (p.value / maxVal) * 130);
                    const x = startX + pi * (subW + 1);
                    const y = 152 - h;
                    return <Rect key={p.splitKey} x={x} y={y} width={subW} height={h} rx={2} fill={p.color} />;
                  })}
                  <SvgText x={startX + groupW / 2} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                    {cat.label.slice(0, 8)}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        ) : (
          <Svg width="100%" height={190} viewBox="0 0 320 190">
            {series.map((s, i) => {
              const slotW = 300 / Math.max(1, series.length);
              const barW = Math.min(36, slotW * 0.68);
              const x = 10 + i * slotW + (slotW - barW) / 2;
              const h = Math.max(6, (s.value / maxVal) * 130);
              const y = 152 - h;
              return (
                <React.Fragment key={s.label}>
                  <Rect x={x} y={y} width={barW} height={h} rx={4} fill={s.color} />
                  <SvgText x={x + barW / 2} y={y - 5} fontSize={9.5} fill={theme.textSoft} textAnchor="middle">
                    {s.value}
                  </SvgText>
                  <SvgText x={x + barW / 2} y={170} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                    {s.label.slice(0, 8)}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        )
      ) : chartKind === "line" ? (
        hasSplit ? (
          <Svg width="100%" height={190} viewBox="0 0 320 190">
            {splitKeys.map((sk, si) => {
              const color = CHART_PALETTE[si % CHART_PALETTE.length];
              const pts = splitSeries.map((cat, ci) => {
                const x = splitSeries.length === 1 ? 160 : 24 + (ci / (splitSeries.length - 1)) * 272;
                const val = cat.parts[si]?.value ?? 0;
                const y = 150 - (val / maxVal) * 124;
                return { x, y, val };
              });
              return (
                <React.Fragment key={sk}>
                  {pts.length > 1 && (
                    <Polyline
                      fill="none"
                      stroke={color}
                      strokeWidth={2.1}
                      points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                    />
                  )}
                  {pts.map((p, pi) => (
                    <Circle key={pi} cx={p.x} cy={p.y} r={3.5} fill={color} stroke={theme.bgCard} strokeWidth={1.2} />
                  ))}
                </React.Fragment>
              );
            })}
            {splitSeries.map((cat, ci) => {
              const x = splitSeries.length === 1 ? 160 : 24 + (ci / (splitSeries.length - 1)) * 272;
              return (
                <SvgText key={cat.label} x={x} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                  {cat.label.slice(0, 8)}
                </SvgText>
              );
            })}
          </Svg>
        ) : (
          <Svg width="100%" height={190} viewBox="0 0 320 190">
            {series.length > 1 && (
              <Polyline
                fill="none"
                stroke={theme.accent}
                strokeWidth={2.4}
                points={series
                  .map((s, i) => {
                    const x = 24 + (i / Math.max(1, series.length - 1)) * 272;
                    const y = 150 - (s.value / maxVal) * 124;
                    return `${x},${y}`;
                  })
                  .join(" ")}
              />
            )}
            {series.map((s, i) => {
              const x = series.length === 1 ? 160 : 24 + (i / (series.length - 1)) * 272;
              const y = 150 - (s.value / maxVal) * 124;
              return (
                <React.Fragment key={s.label}>
                  <Circle cx={x} cy={y} r={4.5} fill={s.color} stroke={theme.bgCard} strokeWidth={1.5} />
                  <SvgText x={x} y={y - 8} fontSize={9.5} fill={theme.textSoft} textAnchor="middle">
                    {s.value}
                  </SvgText>
                  <SvgText x={x} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                    {s.label.slice(0, 8)}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        )
      ) : (
        /* Donut chart */
        <View style={styles.donutWrap}>
          <Svg width={150} height={150} viewBox="0 0 150 150">
            {rawTotalVal <= 0 ? (
              <Circle
                cx={75}
                cy={75}
                r={56}
                stroke={theme.border}
                strokeWidth={20}
                fill="none"
              />
            ) : (
              (() => {
                let startAngle = -Math.PI / 2;
                const cx = 75;
                const cy = 75;
                const r = 56;
                return series
                  .filter((s) => s.value > 0)
                  .map((s) => {
                    const frac = Math.max(0.01, s.value / donutDivisor);
                    const sweep = Math.min(Math.PI * 1.999, frac * Math.PI * 2);
                    const endAngle = startAngle + sweep;
                    const x1 = cx + r * Math.cos(startAngle);
                    const y1 = cy + r * Math.sin(startAngle);
                    const x2 = cx + r * Math.cos(endAngle);
                    const y2 = cy + r * Math.sin(endAngle);
                    const largeArc = sweep > Math.PI ? 1 : 0;
                    const d = `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
                    startAngle = endAngle;
                    return (
                      <Path
                        key={s.label}
                        d={d}
                        stroke={s.color}
                        strokeWidth={20}
                        fill="none"
                      />
                    );
                  });
              })()
            )}
            <SvgText x={75} y={73} fontSize={16} fontWeight="700" fill={theme.text} textAnchor="middle">
              {displayTotalVal}
            </SvgText>
            <SvgText x={75} y={88} fontSize={10} fill={theme.textMuted} textAnchor="middle">
              total
            </SvgText>
          </Svg>
          <View style={styles.donutLegend}>
            {series.map((s) => (
              <View key={s.label} style={styles.legendRow}>
                <View style={[styles.legendDot, { backgroundColor: s.color }]} />
                <Text style={[styles.legendTxt, { color: theme.text }]} numberOfLines={1}>
                  {s.label}
                </Text>
                <Text style={[styles.metaTxt, { color: theme.textMuted }]}>{s.value}</Text>
              </View>
            ))}
          </View>
        </View>
      )}
      {selectMode && onToggleSelectRow && (
        <View style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border, marginTop: 6 }]}>
          <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
            Items ({selectedRowIds?.size ?? 0} selected)
          </Text>
          {rows.map((n) => {
            const isSel = Boolean(selectedRowIds?.has(n.id));
            return (
              <Pressable
                key={n.id}
                style={[
                  styles.unschedRow,
                  {
                    borderTopColor: theme.rowSep,
                    backgroundColor: isSel ? theme.accentBg : "transparent",
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleSelectRow(n.id);
                }}
              >
                {isSel ? (
                  <IconCheckSquare size={15} color={theme.accent} />
                ) : (
                  <IconSquare size={15} color={theme.textDim} />
                )}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

function ChronicleSelectOverlay({
  rows,
  selectedRowIds,
  onToggleSelectRow,
}: {
  rows: TrackrNode[];
  selectedRowIds?: Set<number>;
  onToggleSelectRow: (id: number) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, marginTop: 8 }]}>
      <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
        Select items ({selectedRowIds?.size ?? 0} selected)
      </Text>
      {rows.map((n) => {
        const isSel = Boolean(selectedRowIds?.has(n.id));
        return (
          <Pressable
            key={n.id}
            style={[
              styles.unschedRow,
              {
                borderTopColor: theme.rowSep,
                backgroundColor: isSel ? theme.accentBg : "transparent",
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onToggleSelectRow(n.id);
            }}
          >
            {isSel ? (
              <IconCheckSquare size={15} color={theme.accent} />
            ) : (
              <IconSquare size={15} color={theme.textDim} />
            )}
            <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
              {n.title || "Untitled"}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function CollectionExtraView(props: ExtraViewProps) {
  switch (props.mode) {
    case "split":
      return <SplitCollectionView {...props} />;
    case "timeline":
      return <TimelineCollectionView {...props} />;
    case "chronicle":
      return (
        <View>
          <ChronicleView
            rows={props.rows}
            fields={props.fields}
            activeSavedView={props.activeSavedView}
            primaryDateField={props.primaryDateField}
            onOpenRow={(node) => {
              if (props.selectMode && props.onToggleSelectRow) {
                void Haptics.selectionAsync();
                props.onToggleSelectRow(node.id);
              } else {
                props.onOpenRow(node);
              }
            }}
            onPatchActiveView={props.onPatchActiveView}
            renderRowActionPills={props.renderRowActionPills}
          />
          {props.selectMode && props.onToggleSelectRow && (
            <ChronicleSelectOverlay
              rows={props.rows}
              selectedRowIds={props.selectedRowIds}
              onToggleSelectRow={props.onToggleSelectRow}
            />
          )}
        </View>
      );
    case "atlas":
      return <AtlasCollectionView {...props} />;
    case "matrix":
      return <MatrixCollectionView {...props} />;
    case "tree":
      return <TreeCollectionView {...props} />;
    case "graph":
      return <GraphCollectionView {...props} />;
    case "heatmap":
      return <HeatmapCollectionView {...props} />;
    case "lightbox":
      return <LightboxCollectionView {...props} />;
    case "tracker":
      return <TrackerCollectionView {...props} />;
    case "chart":
      return <ChartCollectionView {...props} />;
    default:
      return null;
  }
}

const styles = StyleSheet.create({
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
  metaTxt: { fontSize: 11.5 },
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
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "transparent",
  },
  timelineSegmentTxt: { fontSize: 11.5, fontWeight: "600" },
  timelineNavGroup: { flexDirection: "row", alignItems: "center", gap: 4 },
  timelineNavBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  timelineTodayBtn: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  timelineTodayTxt: { fontSize: 11.5, fontWeight: "700" },
  timelineHintRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  timelineScroll: { borderWidth: 1, borderRadius: 10, overflow: "hidden" },
  timelineHeader: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  timelineDayCell: {
    height: "100%",
    justifyContent: "center",
    paddingLeft: 3,
  },
  timelineDayTxt: { fontSize: 10 },
  todayLineWrap: {
    position: "absolute",
    top: 25,
    bottom: 0,
    alignItems: "center",
    zIndex: 3,
    transform: [{ translateX: -3.5 }],
  },
  todayDot: { width: 7, height: 7, borderRadius: 999 },
  todayLineBar: { flex: 1, width: 1.5 },
  timelineRow: { minHeight: 34, justifyContent: "center" },
  timelineRowTouch: { flexDirection: "row", alignItems: "center", paddingRight: 10 },
  timelineBar: {
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    justifyContent: "center",
    gap: 1,
  },
  timelineMiniBarDot: { width: 6, height: 6, borderRadius: 999, alignSelf: "center" },
  timelineOutsideLabel: { marginLeft: 7, maxWidth: 190, gap: 1 },
  timelineBarTitle: { fontSize: 12.5, fontWeight: "600" },
  timelineBarDates: { fontSize: 10 },
  timelinePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  timelinePillTxt: { fontSize: 12, fontWeight: "600" },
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
  eraYearBadgeTxt: { fontSize: 11.5, fontWeight: "700" },
  eraYearLine: { flex: 1, height: StyleSheet.hairlineWidth },
  eraItemCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  eraItemDot: { width: 8, height: 8, borderRadius: 999 },
  eraTagRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  eraSubTag: {
    fontSize: 11,
    fontWeight: "600",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    overflow: "hidden",
  },
  subCard: { borderRadius: 10, borderWidth: 1, overflow: "hidden" },
  subCardHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  subCardHead: { fontSize: 11.5, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 8 },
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
