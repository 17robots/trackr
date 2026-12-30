import * as Clipboard from "expo-clipboard";
import type { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { cleanupTempExportFile, writeTempExportFile } from "./cache";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconDatabase,
  IconEye,
  IconFileText,
  IconLayers,
  IconPlay,
  IconPlus,
  IconShare,
  IconSliders,
  IconTrash,
} from "./Icons";
import { useTheme } from "./theme";
import { buildRenderParamsPayload, expandReportParamTemplate } from "./RunReportModal";
import { confirmDiscardChanges } from "./studioGuard";
import { encodeFlatDcf, isBackingList, isCollectionBlock, isTemplateNode, isTrashedNode, parseCsvStrings, parseFlatDcf, type PageBlock, type SavedServer, type TrackrNode } from "./types";
import {
  type ReportKind,
  type ReportParamType,
  type ReportDocBlock,
  type ReportDocSpec,
  defaultReportSpec,
  evalExpression,
  interpolateText,
  evaluateSpec,
  specNeedsNodeBodies,
  renderExportOutput,
  REPORT_KINDS,
  THEMES,
  PAGE_SIZES,
  ORIENTATIONS,
  MARGINS,
  VALUE_FORMATS,
  TABLE_AGGS,
  ACCENT_SWATCHES,
  BLOCK_KINDS,
  makeStudioId,
  blankBlock,
  parseReportBlockFull,
  formatVal,
  evalTableBlock,
  evalItemsBlock,
} from "./reports/reportEngine";

export {
  type ReportKind,
  type ReportParamType,
  type ReportSourceFilterOp,
  type ReportParamDef,
  type ReportSourceFilterRule,
  type ReportDataSource,
  type ReportDocTheme,
  type ReportFontFamily,
  type ReportMargins,
  type ReportValueFormat,
  type ReportTableAgg,
  type ReportDocStyle,
  type ReportTableColumn,
  type ReportCalcRow,
  type ReportMetaPair,
  type ReportDocBlock,
  type ReportDocSpec,
  type EvalVal,
  type EvaluatedContext,
  defaultReportSpec,
  evalExpression,
  interpolateText,
  resolveCollectionNodesMobile,
  resolveSourceRows,
  evaluateSpec,
  specNeedsNodeBodies,
  renderExportOutput,
} from "./reports/reportEngine";

export interface ReportStudioModalProps {
  visible: boolean;
  existingBlock?: PageBlock | null;
  page: TrackrNode | null;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  server?: SavedServer | null;
  workspaceId?: number | null;
  onClose: () => void;
  onSave: (configDcf: string, existingBlock?: PageBlock) => Promise<void> | void;
  onDelete?: (block: PageBlock) => Promise<void> | void;
  /** Render inline inside an existing Modal (avoids iOS stacked-Modal freezes). */
  inline?: boolean;
  /** Optional hook to register an Android back handler when rendered inline. */
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

type StudioTab = "setup" | "blocks" | "preview";


/* ==================== Component ==================== */

export function ReportStudioModal({
  visible,
  existingBlock,
  page,
  allNodes,
  allBlocks,
  server,
  workspaceId,
  onClose,
  onSave,
  onDelete,
  inline = false,
  onRegisterBackHandler,
}: ReportStudioModalProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<StudioTab>("setup");
  const [name, setName] = useState("New Report");
  const [kind, setKind] = useState<ReportKind>("pdf");
  const [spec, setSpec] = useState<ReportDocSpec>(defaultReportSpec);
  const [expandedBlockId, setExpandedBlockId] = useState<string | null>(null);
  const [runtimeParams, setRuntimeParams] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [renderingServer, setRenderingServer] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [hydratedBodies, setHydratedBodies] = useState<Record<number, string>>({});
  const hydratedBodiesRef = useRef(hydratedBodies);
  hydratedBodiesRef.current = hydratedBodies;

  // 3-step Quick Report Wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [wizSourceBlockId, setWizSourceBlockId] = useState<string>("");
  const [wizKind, setWizKind] = useState<ReportKind>("pdf");
  const [wizColsCsv, setWizColsCsv] = useState("title, status, updated_at");
  const [wizSummaryCol, setWizSummaryCol] = useState("");
  const [wizName, setWizName] = useState("");

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const [pickerState, setPickerState] = useState<{
    title: string;
    options: { value: string; label: string; sub?: string }[];
    selected: string;
    onPick: (val: string) => void;
  } | null>(null);
  const pickerStateRef = useRef(pickerState);
  pickerStateRef.current = pickerState;
  const wizardOpenRef = useRef(wizardOpen);
  wizardOpenRef.current = wizardOpen;
  const isDirtyRef = useRef(false);
  const savingRef = useRef(false);
  savingRef.current = saving;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const handleAttemptClose = () => {
    confirmDiscardChanges(
      isDirtyRef.current && !savingRef.current,
      () => onCloseRef.current(),
      "this report",
    );
  };

  useEffect(() => {
    if (!inline || !visible || !onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (pickerStateRef.current) {
        setPickerState(null);
        return true;
      }
      if (wizardOpenRef.current) {
        setWizardOpen(false);
        return true;
      }
      if (isDirtyRef.current && !savingRef.current) {
        confirmDiscardChanges(true, () => onCloseRef.current(), "this report");
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [inline, visible, onRegisterBackHandler]);

  useEffect(() => {
    if (!visible) {
      setPickerState(null);
      setWizardOpen(false);
      return;
    }
    const parsed = parseReportBlockFull(existingBlock);
    setTab("setup");
    setName(parsed.name);
    setKind(parsed.kind);
    setSpec(parsed.docSpec);
    setSavedSnapshot(
      JSON.stringify({ name: parsed.name.trim(), kind: parsed.kind, docSpec: parsed.docSpec }),
    );
    setHydratedBodies({});
    setExpandedBlockId(parsed.docSpec.blocks[0]?.id ?? null);
    setError("");
    setSaving(false);

    const now = new Date();
    const defaults: Record<string, string> = {};
    for (const p of parsed.docSpec.params) {
      defaults[p.key] = expandReportParamTemplate(p.defaultValue ?? "", now);
    }
    setRuntimeParams(defaults);
  }, [visible, existingBlock]);

  const pageTitleById = useMemo(() => {
    const map = new Map<number, string>();
    if (!visible) return map;
    for (const n of allNodes) map.set(n.id, n.title || `Page #${n.id}`);
    return map;
  }, [visible, allNodes]);

  const collectionOptions = useMemo(() => {
    if (!visible) return [];
    return allBlocks
      .filter((b) => isCollectionBlock(b))
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        return {
          value: String(b.id),
          label: cfg.title || cfg.collection_tag || `Collection #${b.id}`,
          sub: pageTitleById.get(b.container_id)
            ? `on ${pageTitleById.get(b.container_id)}`
            : undefined,
        };
      });
  }, [visible, allBlocks, pageTitleById]);

  const effectiveNodes = useMemo(() => {
    const keys = Object.keys(hydratedBodies);
    if (keys.length === 0) return allNodes;
    return allNodes.map((n) =>
      Object.prototype.hasOwnProperty.call(hydratedBodies, n.id)
        ? { ...n, body_md: hydratedBodies[n.id], body_omitted: false }
        : n,
    );
  }, [allNodes, hydratedBodies]);

  const isDirty = useMemo(() => {
    if (!savedSnapshot) return false;
    return (
      JSON.stringify({ name: name.trim(), kind, docSpec: spec }) !== savedSnapshot
    );
  }, [name, kind, spec, savedSnapshot]);
  isDirtyRef.current = isDirty;

  const ensureBodiesHydrated = async (): Promise<TrackrNode[]> => {
    if (!server || !workspaceId || !specNeedsNodeBodies(spec)) {
      return effectiveNodes;
    }
    const missingIds = allNodes
      .filter(
        (n) =>
          n.body_omitted &&
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          !isBackingList(n) &&
          !Object.prototype.hasOwnProperty.call(hydratedBodiesRef.current, n.id),
      )
      .map((n) => n.id);
    if (missingIds.length === 0) return effectiveNodes;
    try {
      const mergedBodies: Record<number, string> = { ...hydratedBodiesRef.current };
      for (let i = 0; i < missingIds.length; i += 20) {
        const chunk = missingIds.slice(i, i + 20);
        const results = await trackrApi.fetchNodeBodies(server, workspaceId, chunk);
        for (const r of results) {
          mergedBodies[r.id] = r.body_md;
        }
      }
      setHydratedBodies(mergedBodies);
      return allNodes.map((n) =>
        Object.prototype.hasOwnProperty.call(mergedBodies, n.id)
          ? { ...n, body_md: mergedBodies[n.id], body_omitted: false }
          : n,
      );
    } catch {
      return effectiveNodes;
    }
  };

  useEffect(() => {
    if (!visible || tab !== "preview") return;
    if (!server || !workspaceId || !specNeedsNodeBodies(spec)) return;
    void ensureBodiesHydrated();
  }, [visible, tab, spec, server?.id, workspaceId]);

  const computeEvaluated = (nodesOverride?: TrackrNode[]) => {
    const merged: Record<string, string> = {};
    const now = new Date();
    for (const p of spec.params) {
      const def = expandReportParamTemplate(p.defaultValue ?? "", now);
      merged[p.key] =
        runtimeParams[p.key] !== undefined
          ? expandReportParamTemplate(runtimeParams[p.key], now)
          : def;
    }
    return evaluateSpec(spec, name || "Report", page, nodesOverride ?? effectiveNodes, allBlocks, merged);
  };

  const evaluated = useMemo(() => {
    if (!visible || tab !== "preview") {
      return {
        vars: {},
        sourcesById: {},
        sourcesByName: {},
        sourceErrors: {},
        calcResults: {},
        currencySymbol: "$",
        totalRows: 0,
      };
    }
    return computeEvaluated();
  }, [visible, tab, spec, name, page, effectiveNodes, allBlocks, runtimeParams]);

  // MOB-PERF-05: Memoize evaluated preview table blocks so typing doesn't recompute everything
  const previewTableById = useMemo(() => {
    const map: Record<string, ReturnType<typeof evalTableBlock>> = {};
    if (!visible || tab !== "preview") return map;
    for (const blk of spec.blocks) {
      if (blk.kind === "table") {
        map[blk.id] = evalTableBlock(blk, evaluated);
      }
    }
    return map;
  }, [visible, tab, spec.blocks, evaluated]);

  const updateBlock = (id: string, updater: (b: ReportDocBlock) => ReportDocBlock) => {
    setSpec((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === id ? updater(b) : b)),
    }));
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= spec.blocks.length) return;
    void Haptics.selectionAsync();
    setSpec((prev) => {
      const next = [...prev.blocks];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, blocks: next };
    });
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Give this report a name.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const configDcf = encodeFlatDcf({
        title: cleanName,
        report_json: JSON.stringify({ name: cleanName, kind, docSpec: spec }),
      });
      await onSave(configDcf, existingBlock ?? undefined);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!existingBlock || !onDelete) return;
    Alert.alert(
      `Delete "${name || "report"}"?`,
      "This report block will be moved to Trash.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setSaving(true);
              try {
                await onDelete(existingBlock);
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setSaving(false);
              }
            })();
          },
        },
      ],
    );
  };

  const handleCopyOutput = async () => {
    const hydrated = await ensureBodiesHydrated();
    const ev = computeEvaluated(hydrated);
    const output = renderExportOutput(kind, name || "Report", spec, page, ev, runtimeParams);
    await Clipboard.setStringAsync(output);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedNotice(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopiedNotice(false), 1800);
  };

  const executeServerRender = async (saveFirst: boolean) => {
    if (!server || !workspaceId || !existingBlock || renderingServer) return;
    setRenderingServer(true);
    setError("");
    let out: File | null = null;
    try {
      if (saveFirst) {
        const cleanName = name.trim();
        if (!cleanName) {
          setError("Give this report a name before saving.");
          return;
        }
        const configDcf = encodeFlatDcf({
          title: cleanName,
          report_json: JSON.stringify({ name: cleanName, kind, docSpec: spec }),
        });
        await onSave(configDcf, existingBlock);
        setSavedSnapshot(JSON.stringify({ name: cleanName, kind, docSpec: spec }));
      }
      const now = new Date();
      const expandedParams = buildRenderParamsPayload(spec.params, runtimeParams, now);
      const res = await trackrApi.renderReport(server, workspaceId, existingBlock.id, {
        params: expandedParams,
      });
      const filename = res.filename || `${name || "report"}.${kind}`;
      out = await writeTempExportFile("studio", filename, res.bytes);
      const ext = (filename.split(".").pop() || kind || "").toLowerCase();
      const mimeType =
        ext === "pdf"
          ? "application/pdf"
          : ext === "csv"
            ? "text/csv"
            : ext === "html" || ext === "htm"
              ? "text/html"
              : ext === "md" || ext === "markdown"
                ? "text/markdown"
                : ext === "json"
                  ? "application/json"
                  : "application/octet-stream";
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(out.uri, {
          mimeType,
          dialogTitle: filename,
        });
      } else {
        await Share.share({ url: out.uri, title: filename });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Server render failed");
    } finally {
      cleanupTempExportFile(out);
      setRenderingServer(false);
    }
  };

  const handleServerRender = () => {
    if (!server || !workspaceId || !existingBlock || renderingServer) return;
    if (isDirty) {
      Alert.alert(
        "Unsaved changes",
        "You have unsaved edits in Report Studio. Save your changes before rendering on the server?",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Render Saved Version",
            onPress: () => void executeServerRender(false),
          },
          {
            text: "Save & Render",
            onPress: () => void executeServerRender(true),
          },
        ],
      );
      return;
    }
    void executeServerRender(false);
  };

  const applyQuickWizard = () => {
    const cols = parseCsvStrings(wizColsCsv);
    const chosenCols = cols.length > 0 ? cols : ["title", "updated_at"];
    const sumField = wizSummaryCol.trim().toLowerCase();
    const srcId = "src_items";
    const srcBlockNum = wizSourceBlockId ? Number(wizSourceBlockId) : undefined;
    const nextSpec: ReportDocSpec = {
      ...defaultReportSpec(),
      sources: [
        {
          id: srcId,
          name: "items",
          collectionBlockId: Number.isFinite(srcBlockNum) ? srcBlockNum : undefined,
        },
      ],
      blocks: [
        {
          id: makeStudioId("b_hdr"),
          kind: "header",
          title: "{{report}}",
          subtitle: "{{page}} · {{today}}",
          align: "left",
          showAccentBar: true,
        },
        {
          id: makeStudioId("b_tbl"),
          kind: "table",
          sourceId: srcId,
          heading: "Items",
          striped: true,
          columns: chosenCols.map((c) => ({
            id: makeStudioId("col"),
            label: c,
            mode: "field" as const,
            field: c,
            format: sumField && c.toLowerCase() === sumField ? ("number" as const) : ("text" as const),
            align: (sumField && c.toLowerCase() === sumField ? "right" : "left") as "left" | "center" | "right",
            summary: sumField && c.toLowerCase() === sumField ? ("sum" as const) : ("none" as const),
          })),
        },
      ],
    };
    if (wizName.trim()) setName(wizName.trim());
    setKind(wizKind);
    setSpec(nextSpec);
    setWizardOpen(false);
    setTab("preview");
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const handleShareOutput = async () => {
    const hydrated = await ensureBodiesHydrated();
    const ev = computeEvaluated(hydrated);
    const output = renderExportOutput(kind, name || "Report", spec, page, ev, runtimeParams);
    try {
      await Share.share({
        title: `${name || "Report"} (${kind.toUpperCase()})`,
        message: output,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const accent = spec.style.accentColor || theme.accent;

  if (inline && !visible) return null;

  const content = (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top", "bottom", "left", "right"]}>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <Pressable
            onPress={handleAttemptClose}
            style={styles.headerBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close Report Studio"
          >
            <IconArrowLeft size={20} color={theme.textSoft} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
              {existingBlock ? "Report Studio" : "New Report"}
            </Text>
            <Text style={[styles.headerSub, { color: theme.textMuted }]} numberOfLines={1}>
              {kind.toUpperCase()} · {spec.blocks.length} blocks
              {tab === "preview" ? ` · ${evaluated.totalRows} rows` : ""}
            </Text>
          </View>
          {existingBlock && onDelete ? (
            <Pressable onPress={handleDelete} disabled={saving} style={styles.headerBtn} hitSlop={8}>
              <IconTrash size={17} color={theme.err} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void handleSave()}
            disabled={saving}
            style={[styles.saveBtn, { backgroundColor: theme.accent, opacity: saving ? 0.6 : 1 }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={theme.accentText} />
            ) : (
              <>
                <IconCheck size={14} color={theme.accentText} />
                <Text style={[styles.saveBtnTxt, { color: theme.accentText }]}>Save</Text>
              </>
            )}
          </Pressable>
        </View>

        {/* Sub-Tabs */}
        <View style={[styles.tabBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <View style={[styles.segmented, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
            {(
              [
                { id: "setup", label: "Setup", icon: IconSliders },
                { id: "blocks", label: `Blocks (${spec.blocks.length})`, icon: IconLayers },
                { id: "preview", label: "Run & Preview", icon: IconEye },
              ] as const
            ).map((t) => {
              const active = tab === t.id;
              const IconComp = t.icon;
              return (
                <Pressable
                  key={t.id}
                  style={[styles.segBtn, active && { backgroundColor: theme.accent }]}
                  onPress={() => setTab(t.id)}
                >
                  <IconComp size={13} color={active ? theme.accentText : theme.textSoft} />
                  <Text style={[styles.segTxt, { color: active ? theme.accentText : theme.textSoft }]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {error ? (
          <View style={[styles.errorBar, { backgroundColor: theme.errBg, borderBottomColor: theme.err }]}>
            <IconAlertCircle size={15} color={theme.err} />
            <Text style={[styles.errorTxt, { color: theme.err }]}>{error}</Text>
          </View>
        ) : null}

        <View
          style={[
            styles.desktopHintBar,
            { backgroundColor: theme.bgElevated, borderBottomColor: theme.border },
          ]}
        >
          <IconAlertCircle size={13} color={theme.textMuted} />
          <Text style={[styles.desktopHintTxt, { color: theme.textMuted }]} numberOfLines={2}>
            Desktop recommended for complex editing — quick tweaks, previews, and runs work on mobile.
          </Text>
        </View>

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* ================= TAB 1: SETUP ================= */}
            {tab === "setup" ? (
              <>
                {/* 3-Step Quick Report Wizard Banner */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.accentBorder, gap: 8 }]}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.label, { color: theme.accent, marginBottom: 2 }]}>
                        QUICK REPORT WIZARD
                      </Text>
                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                        Build a ready-to-export report in 3 quick steps.
                      </Text>
                    </View>
                    <Pressable
                      style={[
                        styles.choicePill,
                        { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                      onPress={() => {
                        setWizardStep(1);
                        setWizName(name || "Quick Report");
                        setWizKind(kind);
                        setWizSourceBlockId(collectionOptions[0]?.value ?? "");
                        setWizardOpen((v) => !v);
                      }}
                    >
                      <Text style={[styles.choicePillTxt, { color: theme.accent }]}>
                        {wizardOpen ? "Hide Wizard" : "Start Wizard"}
                      </Text>
                    </Pressable>
                  </View>
                  {wizardOpen && (
                    <View style={{ gap: 10, paddingTop: 6 }}>
                      <Text style={[styles.smallLabel, { color: theme.textSoft }]}>
                        Step {wizardStep} of 3:{" "}
                        {wizardStep === 1
                          ? "Pick Source & Format"
                          : wizardStep === 2
                            ? "Columns & Summary"
                            : "Name & Generate"}
                      </Text>
                      {wizardStep === 1 && (
                        <>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                            <Pressable
                              onPress={() => setWizSourceBlockId("")}
                              style={[
                                styles.choicePill,
                                {
                                  backgroundColor: !wizSourceBlockId ? theme.accentBg : theme.bgInput,
                                  borderColor: !wizSourceBlockId ? theme.accent : theme.border,
                                },
                              ]}
                            >
                              <Text style={[styles.choicePillTxt, { color: !wizSourceBlockId ? theme.accent : theme.textSoft }]}>
                                This page&apos;s items
                              </Text>
                            </Pressable>
                            {collectionOptions.map((c) => (
                              <Pressable
                                key={c.value}
                                onPress={() => setWizSourceBlockId(c.value)}
                                style={[
                                  styles.choicePill,
                                  {
                                    backgroundColor: wizSourceBlockId === c.value ? theme.accentBg : theme.bgInput,
                                    borderColor: wizSourceBlockId === c.value ? theme.accent : theme.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.choicePillTxt, { color: wizSourceBlockId === c.value ? theme.accent : theme.textSoft }]}>
                                  {c.label}
                                </Text>
                              </Pressable>
                            ))}
                          </ScrollView>
                          <View style={styles.pillRow}>
                            {REPORT_KINDS.map((rk) => (
                              <Pressable
                                key={rk.id}
                                onPress={() => setWizKind(rk.id)}
                                style={[
                                  styles.choicePill,
                                  {
                                    backgroundColor: wizKind === rk.id ? theme.accentBg : theme.bgInput,
                                    borderColor: wizKind === rk.id ? theme.accent : theme.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.choicePillTxt, { color: wizKind === rk.id ? theme.accent : theme.textSoft }]}>
                                  {rk.label}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </>
                      )}
                      {wizardStep === 2 && (
                        <>
                          <TextInput
                            keyboardAppearance={theme.mode}
                            style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                            value={wizColsCsv}
                            onChangeText={setWizColsCsv}
                            placeholder="Columns (comma-separated, e.g. title, status, hours)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            keyboardAppearance={theme.mode}
                            style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                            value={wizSummaryCol}
                            onChangeText={setWizSummaryCol}
                            placeholder="Optional numeric column to SUM (e.g. hours)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </>
                      )}
                      {wizardStep === 3 && (
                        <TextInput
                          keyboardAppearance={theme.mode}
                          style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                          value={wizName}
                          onChangeText={setWizName}
                          placeholder="Report name"
                          placeholderTextColor={theme.textDim}
                        />
                      )}
                      <View style={styles.rowBetween}>
                        <Pressable
                          disabled={wizardStep === 1}
                          onPress={() => setWizardStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : 1))}
                          style={[styles.choicePill, { borderColor: theme.border, opacity: wizardStep === 1 ? 0.4 : 1 }]}
                        >
                          <Text style={[styles.choicePillTxt, { color: theme.textSoft }]}>Back</Text>
                        </Pressable>
                        {wizardStep < 3 ? (
                          <Pressable
                            onPress={() => setWizardStep((s) => (s < 3 ? ((s + 1) as 1 | 2 | 3) : 3))}
                            style={[styles.choicePill, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                          >
                            <Text style={[styles.choicePillTxt, { color: theme.accentText }]}>Next →</Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            onPress={applyQuickWizard}
                            style={[styles.choicePill, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                          >
                            <Text style={[styles.choicePillTxt, { color: theme.accentText }]}>Build & Preview</Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  )}
                </View>

                {/* Report Name & Output Kind */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                    REPORT NAME & OUTPUT FORMAT
                  </Text>
                  <TextInput
                    keyboardAppearance={theme.mode}
                    style={[
                      styles.input,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={name}
                    onChangeText={setName}
                    placeholder="e.g. Monthly Client Invoice"
                    placeholderTextColor={theme.textDim}
                  />
                  <View style={styles.pillRow}>
                    {REPORT_KINDS.map((rk) => {
                      const active = kind === rk.id;
                      return (
                        <Pressable
                          key={rk.id}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() => setKind(rk.id)}
                        >
                          <IconFileText size={12} color={active ? theme.accent : theme.textSoft} />
                          <Text
                            style={[
                              styles.choicePillTxt,
                              { color: active ? theme.accent : theme.textSoft },
                            ]}
                          >
                            {rk.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* Parameters */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                    PARAMETERS ({spec.params.length})
                  </Text>
                  {spec.params.map((p) => (
                    <View
                      key={p.id}
                      style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={[styles.smallLabel, { color: theme.text }]}>
                          {`{{${p.key || "param"}}}`}
                        </Text>
                        <Pressable
                          onPress={() =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.filter((x) => x.id !== p.id),
                            }))
                          }
                          hitSlop={6}
                        >
                          <IconTrash size={14} color={theme.err} />
                        </Pressable>
                      </View>
                      <View style={styles.rowGap}>
                        <TextInput
                          keyboardAppearance={theme.mode}
                          style={[
                            styles.input,
                            { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={p.key}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.map((x) => (x.id === p.id ? { ...x, key: v } : x)),
                            }))
                          }
                          placeholder="key (e.g. start_date)"
                          placeholderTextColor={theme.textDim}
                          autoCapitalize="none"
                        />
                        <TextInput
                          keyboardAppearance={theme.mode}
                          style={[
                            styles.input,
                            { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={p.label}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.map((x) => (x.id === p.id ? { ...x, label: v } : x)),
                            }))
                          }
                          placeholder="Label"
                          placeholderTextColor={theme.textDim}
                        />
                      </View>
                      <View style={styles.pillRow}>
                        {(["text", "date", "number", "select"] as ReportParamType[]).map((pt) => {
                          const active = p.type === pt;
                          return (
                            <Pressable
                              key={pt}
                              style={[
                                styles.choicePill,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.bgInput,
                                  borderColor: active ? theme.accent : theme.border,
                                },
                              ]}
                              onPress={() =>
                                setSpec((prev) => ({
                                  ...prev,
                                  params: prev.params.map((x) => (x.id === p.id ? { ...x, type: pt } : x)),
                                }))
                              }
                            >
                              <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                                {pt}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <TextInput
                        keyboardAppearance={theme.mode}
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={p.defaultValue ?? ""}
                        onChangeText={(v) =>
                          setSpec((prev) => ({
                            ...prev,
                            params: prev.params.map((x) => (x.id === p.id ? { ...x, defaultValue: v } : x)),
                          }))
                        }
                        placeholder={p.type === "date" ? "{{month_start}} or {{today}}" : "Default value"}
                        placeholderTextColor={theme.textDim}
                      />
                      {p.type === "select" ? (
                        <TextInput
                          keyboardAppearance={theme.mode}
                          style={[
                            styles.input,
                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={p.choices ?? ""}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              params: prev.params.map((x) => (x.id === p.id ? { ...x, choices: v } : x)),
                            }))
                          }
                          placeholder="Choices (comma-separated, e.g. Open, Closed, All)"
                          placeholderTextColor={theme.textDim}
                        />
                      ) : null}
                    </View>
                  ))}
                  <Pressable
                    style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                    onPress={() =>
                      setSpec((prev) => ({
                        ...prev,
                        params: [
                          ...prev.params,
                          {
                            id: makeStudioId("p"),
                            key: `param_${prev.params.length + 1}`,
                            label: `Param ${prev.params.length + 1}`,
                            type: "text",
                            defaultValue: "",
                          },
                        ],
                      }))
                    }
                  >
                    <IconPlus size={14} color={theme.accent} />
                    <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add parameter</Text>
                  </Pressable>
                </View>

                {/* Data Sources */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <View style={styles.rowGap}>
                    <IconDatabase size={14} color={theme.accent} />
                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                      DATA SOURCES ({spec.sources.length})
                    </Text>
                  </View>
                  {spec.sources.map((src) => {
                    return (
                      <View
                        key={src.id}
                        style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={[styles.smallLabel, { color: theme.text }]}>
                            {src.name || src.id}
                          </Text>
                          {spec.sources.length > 1 ? (
                            <Pressable
                              onPress={() =>
                                setSpec((prev) => ({
                                  ...prev,
                                  sources: prev.sources.filter((x) => x.id !== src.id),
                                }))
                              }
                              hitSlop={6}
                            >
                              <IconTrash size={14} color={theme.err} />
                            </Pressable>
                          ) : null}
                        </View>

                        <TextInput
                          keyboardAppearance={theme.mode}
                          style={[
                            styles.input,
                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={src.name}
                          onChangeText={(v) =>
                            setSpec((prev) => ({
                              ...prev,
                              sources: prev.sources.map((x) => (x.id === src.id ? { ...x, name: v } : x)),
                            }))
                          }
                          placeholder="Source name (e.g. items, expenses)"
                          placeholderTextColor={theme.textDim}
                          autoCapitalize="none"
                        />

                        <Pressable
                          style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                          onPress={() =>
                            setPickerState({
                              title: "Collection Block",
                              options: [
                                { value: "", label: "Current page children" },
                                ...collectionOptions,
                              ],
                              selected: String(src.collectionBlockId ?? ""),
                              onPick: (val) =>
                                setSpec((prev) => ({
                                  ...prev,
                                  sources: prev.sources.map((x) =>
                                    x.id === src.id
                                      ? { ...x, collectionBlockId: val ? Number(val) : undefined }
                                      : x,
                                  ),
                                })),
                            })
                          }
                        >
                          <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                            {src.collectionBlockId
                              ? collectionOptions.find(
                                  (c) => c.value === String(src.collectionBlockId),
                                )?.label ?? `Collection #${src.collectionBlockId}`
                              : "Current page children"}
                          </Text>
                          <IconChevronDown size={14} color={theme.textMuted} />
                        </Pressable>

                        <View style={styles.rowGap}>
                          <TextInput
                            keyboardAppearance={theme.mode}
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.collectionTag ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, collectionTag: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Collection tag (optional)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            keyboardAppearance={theme.mode}
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.dateField ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, dateField: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Date field"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </View>

                        <View style={styles.rowGap}>
                          <TextInput
                            keyboardAppearance={theme.mode}
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.filterField ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, filterField: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Filter field"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            keyboardAppearance={theme.mode}
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.filterValue ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, filterValue: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Filter value"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </View>

                        <View style={styles.rowGap}>
                          <TextInput
                            keyboardAppearance={theme.mode}
                            style={[
                              styles.input,
                              { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={src.sortField ?? ""}
                            onChangeText={(v) =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id ? { ...x, sortField: v || undefined } : x,
                                ),
                              }))
                            }
                            placeholder="Sort field (e.g. date)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <Pressable
                            style={[styles.choicePill, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                            onPress={() =>
                              setSpec((prev) => ({
                                ...prev,
                                sources: prev.sources.map((x) =>
                                  x.id === src.id
                                    ? { ...x, sortDir: x.sortDir === "desc" ? "asc" : "desc" }
                                    : x,
                                ),
                              }))
                            }
                          >
                            <Text style={[styles.choicePillTxt, { color: theme.text }]}>
                              {(src.sortDir ?? "asc").toUpperCase()}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                  <Pressable
                    style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                    onPress={() =>
                      setSpec((prev) => ({
                        ...prev,
                        sources: [
                          ...prev.sources,
                          { id: makeStudioId("src"), name: `source${prev.sources.length + 1}` },
                        ],
                      }))
                    }
                  >
                    <IconPlus size={14} color={theme.accent} />
                    <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add data source</Text>
                  </Pressable>
                </View>

                {/* Style */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                    DOCUMENT STYLE
                  </Text>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>THEME</Text>
                  <View style={styles.pillRow}>
                    {THEMES.map((th) => {
                      const active = spec.style.theme === th;
                      return (
                        <Pressable
                          key={th}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, theme: th } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {th}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>PAGE SIZE & ORIENTATION</Text>
                  <View style={styles.pillRow}>
                    {PAGE_SIZES.map((ps) => {
                      const active = spec.style.pageSize === ps;
                      return (
                        <Pressable
                          key={ps}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, pageSize: ps } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {ps.toUpperCase()}
                          </Text>
                        </Pressable>
                      );
                    })}
                    {ORIENTATIONS.map((ori) => {
                      const active = spec.style.orientation === ori;
                      return (
                        <Pressable
                          key={ori}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, orientation: ori } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {ori}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>MARGINS</Text>
                  <View style={styles.pillRow}>
                    {MARGINS.map((mg) => {
                      const active = spec.style.margins === mg;
                      return (
                        <Pressable
                          key={mg}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() =>
                            setSpec((prev) => ({ ...prev, style: { ...prev.style, margins: mg } }))
                          }
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {mg}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <View style={styles.rowGap}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.smallLabel, { color: theme.textMuted, marginBottom: 4 }]}>
                        ACCENT COLOR
                      </Text>
                      <View style={[styles.pillRow, { marginBottom: 6 }]}>
                        {ACCENT_SWATCHES.map((col) => (
                          <Pressable
                            key={col}
                            style={[
                              styles.colorSwatch,
                              {
                                backgroundColor: col,
                                borderColor: spec.style.accentColor === col ? theme.text : "transparent",
                              },
                            ]}
                            onPress={() =>
                              setSpec((prev) => ({
                                ...prev,
                                style: { ...prev.style, accentColor: col },
                              }))
                            }
                          />
                        ))}
                      </View>
                      <TextInput
                        keyboardAppearance={theme.mode}
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={spec.style.accentColor}
                        onChangeText={(v) =>
                          setSpec((prev) => ({ ...prev, style: { ...prev.style, accentColor: v } }))
                        }
                        placeholder="#1d4ed8"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                      />
                    </View>
                    <View style={{ width: 96 }}>
                      <Text style={[styles.smallLabel, { color: theme.textMuted, marginBottom: 4 }]}>
                        CURRENCY
                      </Text>
                      <TextInput
                        keyboardAppearance={theme.mode}
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={spec.style.currencySymbol}
                        onChangeText={(v) =>
                          setSpec((prev) => ({
                            ...prev,
                            style: { ...prev.style, currencySymbol: v },
                          }))
                        }
                        placeholder="$"
                        placeholderTextColor={theme.textDim}
                      />
                    </View>
                  </View>

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>HEADER TEXT</Text>
                  <TextInput
                    keyboardAppearance={theme.mode}
                    style={[
                      styles.input,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={spec.style.headerText ?? ""}
                    onChangeText={(v) =>
                      setSpec((prev) => ({ ...prev, style: { ...prev.style, headerText: v } }))
                    }
                    placeholder="Optional running page header"
                    placeholderTextColor={theme.textDim}
                  />

                  <Text style={[styles.smallLabel, { color: theme.textMuted }]}>FOOTER TEXT</Text>
                  <TextInput
                    keyboardAppearance={theme.mode}
                    style={[
                      styles.input,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={spec.style.footerText ?? ""}
                    onChangeText={(v) =>
                      setSpec((prev) => ({ ...prev, style: { ...prev.style, footerText: v } }))
                    }
                    placeholder="Generated from {{page}} · {{today}}"
                    placeholderTextColor={theme.textDim}
                  />
                </View>
              </>
            ) : null}

            {/* ================= TAB 2: BLOCKS ================= */}
            {tab === "blocks" ? (
              <>
                {spec.blocks.map((blk, idx) => {
                  const isOpen = expandedBlockId === blk.id;
                  const meta = BLOCK_KINDS.find((k) => k.kind === blk.kind);
                  return (
                    <View
                      key={blk.id}
                      style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                    >
                      <View style={styles.fieldRowTop}>
                        <Pressable
                          style={styles.fieldToggleMain}
                          onPress={() => setExpandedBlockId(isOpen ? null : blk.id)}
                        >
                          {isOpen ? (
                            <IconChevronDown size={15} color={theme.textMuted} />
                          ) : (
                            <IconChevronRight size={15} color={theme.textMuted} />
                          )}
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {idx + 1}. {meta?.label ?? blk.kind}
                            </Text>
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                              {"title" in blk && blk.title
                                ? blk.title
                                : "heading" in blk && blk.heading
                                  ? blk.heading
                                  : "label" in blk && blk.label
                                    ? blk.label
                                    : blk.kind}
                            </Text>
                          </View>
                        </Pressable>
                        <View style={styles.reorderGroup}>
                          <Pressable
                            disabled={idx === 0}
                            onPress={() => moveBlock(idx, -1)}
                            style={[styles.smallIconBtn, { borderColor: theme.border, opacity: idx === 0 ? 0.35 : 1 }]}
                          >
                            <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Up</Text>
                          </Pressable>
                          <Pressable
                            disabled={idx === spec.blocks.length - 1}
                            onPress={() => moveBlock(idx, 1)}
                            style={[
                              styles.smallIconBtn,
                              { borderColor: theme.border, opacity: idx === spec.blocks.length - 1 ? 0.35 : 1 },
                            ]}
                          >
                            <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Dn</Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              setSpec((prev) => ({
                                ...prev,
                                blocks: prev.blocks.filter((b) => b.id !== blk.id),
                              }))
                            }
                            style={[styles.smallIconBtn, { borderColor: theme.border }]}
                          >
                            <IconTrash size={13} color={theme.err} />
                          </Pressable>
                        </View>
                      </View>

                      {isOpen ? (
                        <View style={[styles.expandedBox, { borderTopColor: theme.border, gap: 10 }]}>
                          {/* 1. header */}
                          {blk.kind === "header" ? (
                            <>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.title}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, title: v } : b))}
                                placeholder="Header title"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.subtitle ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, subtitle: v } : b))}
                                placeholder="Subtitle (optional)"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.rightTitle ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, rightTitle: v } : b))}
                                placeholder="Right title (for split layout)"
                                placeholderTextColor={theme.textDim}
                              />
                              <View style={styles.pillRow}>
                                {(["left", "split", "center"] as const).map((al) => (
                                  <Pressable
                                    key={al}
                                    style={[
                                      styles.choicePill,
                                      {
                                        backgroundColor: blk.align === al ? theme.accentBg : theme.bgInput,
                                        borderColor: blk.align === al ? theme.accent : theme.border,
                                      },
                                    ]}
                                    onPress={() => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, align: al } : b))}
                                  >
                                    <Text style={[styles.choicePillTxt, { color: blk.align === al ? theme.accent : theme.textSoft }]}>
                                      {al}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>
                              <View style={styles.switchRow}>
                                <Text style={[styles.switchLabel, { color: theme.text }]}>Show accent bar</Text>
                                <Switch
                                  value={Boolean(blk.showAccentBar)}
                                  onValueChange={(v) => updateBlock(blk.id, (b) => (b.kind === "header" ? { ...b, showAccentBar: v } : b))}
                                  trackColor={{ false: theme.borderStrong, true: theme.accent }}
                                />
                              </View>
                            </>
                          ) : null}

                          {/* 2. meta */}
                          {blk.kind === "meta" ? (
                            <>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.leftHeading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "meta" ? { ...b, leftHeading: v } : b))}
                                placeholder="Left section heading"
                                placeholderTextColor={theme.textDim}
                              />
                              {blk.leftPairs.map((pair, pi) => (
                                <View key={pi} style={styles.rowGap}>
                                  <TextInput
                                    keyboardAppearance={theme.mode}
                                    style={[styles.input, { flex: 0.9, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={pair.label}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "meta"
                                          ? { ...b, leftPairs: b.leftPairs.map((x, i) => (i === pi ? { ...x, label: v } : x)) }
                                          : b,
                                      )
                                    }
                                    placeholder="Label"
                                    placeholderTextColor={theme.textDim}
                                  />
                                  <TextInput
                                    keyboardAppearance={theme.mode}
                                    style={[styles.input, { flex: 1.2, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={pair.value}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "meta"
                                          ? { ...b, leftPairs: b.leftPairs.map((x, i) => (i === pi ? { ...x, value: v } : x)) }
                                          : b,
                                      )
                                    }
                                    placeholder="Value or {{param}}"
                                    placeholderTextColor={theme.textDim}
                                  />
                                  <Pressable
                                    onPress={() =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "meta"
                                          ? { ...b, leftPairs: b.leftPairs.filter((_, i) => i !== pi) }
                                          : b,
                                      )
                                    }
                                  >
                                    <IconTrash size={14} color={theme.err} />
                                  </Pressable>
                                </View>
                              ))}
                              <Pressable
                                style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                                onPress={() =>
                                  updateBlock(blk.id, (b) =>
                                    b.kind === "meta"
                                      ? { ...b, leftPairs: [...b.leftPairs, { label: "", value: "" }] }
                                      : b,
                                  )
                                }
                              >
                                <IconPlus size={13} color={theme.accent} />
                                <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add meta pair</Text>
                              </Pressable>
                            </>
                          ) : null}

                          {/* 3. text */}
                          {blk.kind === "text" ? (
                            <>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "text" ? { ...b, heading: v } : b))}
                                placeholder="Section heading (optional)"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.textArea, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                multiline
                                textAlignVertical="top"
                                value={blk.markdown}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "text" ? { ...b, markdown: v } : b))}
                                placeholder="Markdown text with {{variables}}..."
                                placeholderTextColor={theme.textDim}
                              />
                            </>
                          ) : null}

                          {/* 4. table */}
                          {blk.kind === "table" ? (
                            <>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "table" ? { ...b, heading: v } : b))}
                                placeholder="Table heading"
                                placeholderTextColor={theme.textDim}
                              />
                              <Pressable
                                style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                onPress={() =>
                                  setPickerState({
                                    title: "Table Data Source",
                                    options: spec.sources.map((s) => ({ value: s.id, label: s.name || s.id })),
                                    selected: blk.sourceId,
                                    onPick: (val) =>
                                      updateBlock(blk.id, (b) => (b.kind === "table" ? { ...b, sourceId: val } : b)),
                                  })
                                }
                              >
                                <Text style={[styles.selectTxt, { color: theme.text }]}>
                                  Source: {spec.sources.find((s) => s.id === blk.sourceId)?.name ?? blk.sourceId}
                                </Text>
                                <IconChevronDown size={14} color={theme.textMuted} />
                              </Pressable>

                              <Text style={[styles.smallLabel, { color: theme.textMuted }]}>
                                COLUMNS ({blk.columns.length})
                              </Text>
                              {blk.columns.map((col, ci) => (
                                <View
                                  key={col.id}
                                  style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                                >
                                  <View style={styles.rowBetween}>
                                    <Text style={[styles.smallLabel, { color: theme.text }]}>
                                      Column #{ci + 1}
                                    </Text>
                                    <Pressable
                                      onPress={() =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "table"
                                            ? { ...b, columns: b.columns.filter((c) => c.id !== col.id) }
                                            : b,
                                        )
                                      }
                                    >
                                      <IconTrash size={14} color={theme.err} />
                                    </Pressable>
                                  </View>
                                  <View style={styles.rowGap}>
                                    <TextInput
                                      keyboardAppearance={theme.mode}
                                      style={[styles.input, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                      value={col.label}
                                      onChangeText={(v) =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "table"
                                            ? { ...b, columns: b.columns.map((c) => (c.id === col.id ? { ...c, label: v } : c)) }
                                            : b,
                                        )
                                      }
                                      placeholder="Header label"
                                      placeholderTextColor={theme.textDim}
                                    />
                                    <Pressable
                                      style={[styles.choicePill, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                      onPress={() =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "table"
                                            ? {
                                                ...b,
                                                columns: b.columns.map((c) =>
                                                  c.id === col.id
                                                    ? { ...c, mode: c.mode === "field" ? "formula" : "field" }
                                                    : c,
                                                ),
                                              }
                                            : b,
                                        )
                                      }
                                    >
                                      <Text style={[styles.choicePillTxt, { color: theme.accent }]}>
                                        {col.mode}
                                      </Text>
                                    </Pressable>
                                  </View>
                                  <TextInput
                                    keyboardAppearance={theme.mode}
                                    style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={col.mode === "formula" ? (col.formula ?? "") : (col.field ?? "")}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "table"
                                          ? {
                                              ...b,
                                              columns: b.columns.map((c) =>
                                                c.id === col.id
                                                  ? col.mode === "formula"
                                                    ? { ...c, formula: v }
                                                    : { ...c, field: v }
                                                  : c,
                                              ),
                                            }
                                          : b,
                                      )
                                    }
                                    placeholder={col.mode === "formula" ? "hours * rate" : "title, amount, status"}
                                    placeholderTextColor={theme.textDim}
                                    autoCapitalize="none"
                                  />
                                  <View style={styles.pillRow}>
                                    {VALUE_FORMATS.map((fmt) => (
                                      <Pressable
                                        key={fmt}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: col.format === fmt ? theme.accentBg : theme.bgInput,
                                            borderColor: col.format === fmt ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() =>
                                          updateBlock(blk.id, (b) =>
                                            b.kind === "table"
                                              ? {
                                                  ...b,
                                                  columns: b.columns.map((c) =>
                                                    c.id === col.id ? { ...c, format: fmt } : c,
                                                  ),
                                                }
                                              : b,
                                          )
                                        }
                                      >
                                        <Text style={[styles.choicePillTxt, { color: col.format === fmt ? theme.accent : theme.textSoft }]}>
                                          {fmt}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                  <View style={styles.pillRow}>
                                    {TABLE_AGGS.map((agg) => (
                                      <Pressable
                                        key={agg}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: col.summary === agg ? theme.accentBg : theme.bgInput,
                                            borderColor: col.summary === agg ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() =>
                                          updateBlock(blk.id, (b) =>
                                            b.kind === "table"
                                              ? {
                                                  ...b,
                                                  columns: b.columns.map((c) =>
                                                    c.id === col.id ? { ...c, summary: agg } : c,
                                                  ),
                                                }
                                              : b,
                                          )
                                        }
                                      >
                                        <Text style={[styles.choicePillTxt, { color: col.summary === agg ? theme.accent : theme.textSoft }]}>
                                          agg: {agg}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                </View>
                              ))}

                              <Pressable
                                style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                                onPress={() =>
                                  updateBlock(blk.id, (b) =>
                                    b.kind === "table"
                                      ? {
                                          ...b,
                                          columns: [
                                            ...b.columns,
                                            {
                                              id: makeStudioId("col"),
                                              label: "Field",
                                              mode: "field",
                                              field: "",
                                              format: "text",
                                              align: "left",
                                              summary: "none",
                                            },
                                          ],
                                        }
                                      : b,
                                  )
                                }
                              >
                                <IconPlus size={13} color={theme.accent} />
                                <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add column</Text>
                              </Pressable>
                            </>
                          ) : null}

                          {/* 5. calculations */}
                          {blk.kind === "calculations" ? (
                            <>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "calculations" ? { ...b, heading: v } : b))}
                                placeholder="Heading (e.g. Financial Summary)"
                                placeholderTextColor={theme.textDim}
                              />
                              <View style={styles.pillRow}>
                                {(["kpis", "totals"] as const).map((ly) => (
                                  <Pressable
                                    key={ly}
                                    style={[
                                      styles.choicePill,
                                      {
                                        backgroundColor: blk.layout === ly ? theme.accentBg : theme.bgInput,
                                        borderColor: blk.layout === ly ? theme.accent : theme.border,
                                      },
                                    ]}
                                    onPress={() => updateBlock(blk.id, (b) => (b.kind === "calculations" ? { ...b, layout: ly } : b))}
                                  >
                                    <Text style={[styles.choicePillTxt, { color: blk.layout === ly ? theme.accent : theme.textSoft }]}>
                                      {ly}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>
                              {blk.rows.map((row) => (
                                <View
                                  key={row.id}
                                  style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                                >
                                  <View style={styles.rowBetween}>
                                    <Text style={[styles.smallLabel, { color: theme.text }]}>
                                      {row.label || row.key || "Calculation"}
                                    </Text>
                                    <Pressable
                                      onPress={() =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "calculations"
                                            ? { ...b, rows: b.rows.filter((r) => r.id !== row.id) }
                                            : b,
                                        )
                                      }
                                    >
                                      <IconTrash size={14} color={theme.err} />
                                    </Pressable>
                                  </View>
                                  <View style={styles.rowGap}>
                                    <TextInput
                                      keyboardAppearance={theme.mode}
                                      style={[styles.input, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                      value={row.key}
                                      onChangeText={(v) =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "calculations"
                                            ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, key: v } : r)) }
                                            : b,
                                        )
                                      }
                                      placeholder="var key"
                                      placeholderTextColor={theme.textDim}
                                      autoCapitalize="none"
                                    />
                                    <TextInput
                                      keyboardAppearance={theme.mode}
                                      style={[styles.input, { flex: 1.2, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                      value={row.label}
                                      onChangeText={(v) =>
                                        updateBlock(blk.id, (b) =>
                                          b.kind === "calculations"
                                            ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, label: v } : r)) }
                                            : b,
                                        )
                                      }
                                      placeholder="Display label"
                                      placeholderTextColor={theme.textDim}
                                    />
                                  </View>
                                  <TextInput
                                    keyboardAppearance={theme.mode}
                                    style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={row.expr}
                                    onChangeText={(v) =>
                                      updateBlock(blk.id, (b) =>
                                        b.kind === "calculations"
                                          ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, expr: v } : r)) }
                                          : b,
                                      )
                                    }
                                    placeholder="sum(items.amount) or subtotal * 1.1"
                                    placeholderTextColor={theme.textDim}
                                    autoCapitalize="none"
                                  />
                                  <View style={styles.pillRow}>
                                    {VALUE_FORMATS.map((fmt) => (
                                      <Pressable
                                        key={fmt}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: row.format === fmt ? theme.accentBg : theme.bgInput,
                                            borderColor: row.format === fmt ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() =>
                                          updateBlock(blk.id, (b) =>
                                            b.kind === "calculations"
                                              ? { ...b, rows: b.rows.map((r) => (r.id === row.id ? { ...r, format: fmt } : r)) }
                                              : b,
                                          )
                                        }
                                      >
                                        <Text style={[styles.choicePillTxt, { color: row.format === fmt ? theme.accent : theme.textSoft }]}>
                                          {fmt}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                </View>
                              ))}
                              <Pressable
                                style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
                                onPress={() =>
                                  updateBlock(blk.id, (b) =>
                                    b.kind === "calculations"
                                      ? {
                                          ...b,
                                          rows: [
                                            ...b.rows,
                                            {
                                              id: makeStudioId("calc"),
                                              key: `calc_${b.rows.length + 1}`,
                                              label: "Total",
                                              expr: "count",
                                              format: "number",
                                            },
                                          ],
                                        }
                                      : b,
                                  )
                                }
                              >
                                <IconPlus size={13} color={theme.accent} />
                                <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add calculation row</Text>
                              </Pressable>
                            </>
                          ) : null}

                          {/* 6. equation */}
                          {blk.kind === "equation" ? (
                            <>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.label ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "equation" ? { ...b, label: v } : b))}
                                placeholder="Equation label"
                                placeholderTextColor={theme.textDim}
                              />
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.math}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "equation" ? { ...b, math: v } : b))}
                                placeholder="Display math (e.g. Margin = (Rev - Cost) / Rev)"
                                placeholderTextColor={theme.textDim}
                                autoCapitalize="none"
                              />
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.monoInput, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.evalExpr ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "equation" ? { ...b, evalExpr: v } : b))}
                                placeholder="Optional evaluable expression"
                                placeholderTextColor={theme.textDim}
                                autoCapitalize="none"
                              />
                            </>
                          ) : null}

                          {/* 7. divider */}
                          {blk.kind === "divider" ? (
                            <View style={styles.pillRow}>
                              {(["line", "dashed", "space"] as const).map((st) => (
                                <Pressable
                                  key={st}
                                  style={[
                                    styles.choicePill,
                                    {
                                      backgroundColor: blk.style === st ? theme.accentBg : theme.bgInput,
                                      borderColor: blk.style === st ? theme.accent : theme.border,
                                    },
                                  ]}
                                  onPress={() => updateBlock(blk.id, (b) => (b.kind === "divider" ? { ...b, style: st } : b))}
                                >
                                  <Text style={[styles.choicePillTxt, { color: blk.style === st ? theme.accent : theme.textSoft }]}>
                                    {st}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          ) : null}

                          {/* 8. items */}
                          {blk.kind === "items" ? (
                            <>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.heading ?? ""}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, heading: v } : b))}
                                placeholder="Heading"
                                placeholderTextColor={theme.textDim}
                              />
                              <Pressable
                                style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                onPress={() =>
                                  setPickerState({
                                    title: "Items Data Source",
                                    options: spec.sources.map((s) => ({ value: s.id, label: s.name || s.id })),
                                    selected: blk.sourceId,
                                    onPick: (val) =>
                                      updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, sourceId: val } : b)),
                                  })
                                }
                              >
                                <Text style={[styles.selectTxt, { color: theme.text }]}>
                                  Source: {spec.sources.find((s) => s.id === blk.sourceId)?.name ?? blk.sourceId}
                                </Text>
                                <IconChevronDown size={14} color={theme.textMuted} />
                              </Pressable>
                              <TextInput
                                keyboardAppearance={theme.mode}
                                style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                value={blk.fields}
                                onChangeText={(v) => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, fields: v } : b))}
                                placeholder="Fields (comma-separated, or * for all)"
                                placeholderTextColor={theme.textDim}
                                autoCapitalize="none"
                              />
                              <View style={styles.pillRow}>
                                {(["sections", "cards"] as const).map((ly) => (
                                  <Pressable
                                    key={ly}
                                    style={[
                                      styles.choicePill,
                                      {
                                        backgroundColor: blk.layout === ly ? theme.accentBg : theme.bgInput,
                                        borderColor: blk.layout === ly ? theme.accent : theme.border,
                                      },
                                    ]}
                                    onPress={() => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, layout: ly } : b))}
                                  >
                                    <Text style={[styles.choicePillTxt, { color: blk.layout === ly ? theme.accent : theme.textSoft }]}>
                                      {ly}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>
                              <View style={styles.switchRow}>
                                <Text style={[styles.switchLabel, { color: theme.text }]}>Include page body</Text>
                                <Switch
                                  value={blk.showBody}
                                  onValueChange={(v) => updateBlock(blk.id, (b) => (b.kind === "items" ? { ...b, showBody: v } : b))}
                                  trackColor={{ false: theme.borderStrong, true: theme.accent }}
                                />
                              </View>
                            </>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}

                {/* Add Block Palette */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>ADD BLOCK</Text>
                  <View style={styles.pillRow}>
                    {BLOCK_KINDS.map((bk) => (
                      <Pressable
                        key={bk.kind}
                        style={[styles.choicePill, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          const created = blankBlock(bk.kind, spec.sources[0]?.id ?? "src_items");
                          setSpec((prev) => ({ ...prev, blocks: [...prev.blocks, created] }));
                          setExpandedBlockId(created.id);
                        }}
                      >
                        <IconPlus size={12} color={theme.accent} />
                        <Text style={[styles.choicePillTxt, { color: theme.text }]}>{bk.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </>
            ) : null}

            {/* ================= TAB 3: RUN & PREVIEW ================= */}
            {tab === "preview" ? (
              <>
                {/* Runtime Parameters */}
                {spec.params.length > 0 ? (
                  <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                    <View style={styles.rowGap}>
                      <IconPlay size={14} color={theme.accent} />
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        RUNTIME PARAMETERS
                      </Text>
                    </View>
                    {spec.params.map((p) => {
                      const val = runtimeParams[p.key] ?? "";
                      const choices = parseCsvStrings(p.choices);
                      return (
                        <View key={p.id} style={{ gap: 4 }}>
                          <Text style={[styles.smallLabel, { color: theme.textSoft }]}>
                            {p.label || p.key}
                          </Text>
                          {p.type === "select" && choices.length > 0 ? (
                            <View style={styles.pillRow}>
                              {choices.map((ch) => (
                                <Pressable
                                  key={ch}
                                  style={[
                                    styles.choicePill,
                                    {
                                      backgroundColor: val === ch ? theme.accentBg : theme.bgInput,
                                      borderColor: val === ch ? theme.accent : theme.border,
                                    },
                                  ]}
                                  onPress={() => setRuntimeParams((prev) => ({ ...prev, [p.key]: ch }))}
                                >
                                  <Text style={[styles.choicePillTxt, { color: val === ch ? theme.accent : theme.textSoft }]}>
                                    {ch}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          ) : (
                            <TextInput
                              keyboardAppearance={theme.mode}
                              style={[
                                styles.input,
                                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                              ]}
                              keyboardType={p.type === "number" ? "numeric" : "default"}
                              value={val}
                              onChangeText={(v) => setRuntimeParams((prev) => ({ ...prev, [p.key]: v }))}
                              placeholder={p.defaultValue || p.key}
                              placeholderTextColor={theme.textDim}
                            />
                          )}
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {/* Export Actions Bar */}
                <View style={styles.rowGap}>
                  <Pressable
                    style={[styles.exportBtn, { flex: 1, backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}
                    onPress={() => void handleCopyOutput()}
                  >
                    <IconCopy size={15} color={theme.accent} />
                    <Text style={[styles.exportBtnTxt, { color: theme.text }]}>
                      {copiedNotice ? "Copied!" : `Copy ${kind.toUpperCase()}`}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.exportBtn, { flex: 1, backgroundColor: theme.accent, borderColor: theme.accent }]}
                    onPress={() => void handleShareOutput()}
                  >
                    <IconShare size={15} color={theme.accentText} />
                    <Text style={[styles.exportBtnTxt, { color: theme.accentText }]}>Share / Export</Text>
                  </Pressable>
                </View>
                {existingBlock && server && workspaceId ? (
                  <Pressable
                    disabled={renderingServer}
                    style={[
                      styles.exportBtn,
                      {
                        backgroundColor: theme.accentBg,
                        borderColor: theme.accentBorder,
                        opacity: renderingServer ? 0.6 : 1,
                      },
                    ]}
                    onPress={() => void handleServerRender()}
                  >
                    {renderingServer ? (
                      <ActivityIndicator size={14} color={theme.accent} />
                    ) : (
                      <IconFileText size={15} color={theme.accent} />
                    )}
                    <Text style={[styles.exportBtnTxt, { color: theme.accent }]}>
                      {renderingServer
                        ? "Rendering on server..."
                        : isDirty
                          ? `Save & Render ${kind.toUpperCase()} on Server`
                          : `Render ${kind.toUpperCase()} on Server`}
                    </Text>
                  </Pressable>
                ) : null}

                {/* Native Rendered Document Preview */}
                <View style={[styles.previewSheet, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}>
                  {spec.style.headerText ? (
                    <Text style={[styles.runningText, { color: theme.textMuted }]}>
                      {interpolateText(spec.style.headerText, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                    </Text>
                  ) : null}

                  {spec.blocks.map((blk) => {
                    if (blk.kind === "header") {
                      return (
                        <View
                          key={blk.id}
                          style={[
                            styles.pvHeader,
                            blk.showAccentBar && { borderBottomWidth: 2, borderBottomColor: accent },
                          ]}
                        >
                          <Text
                            style={[
                              styles.pvTitle,
                              { color: theme.text, textAlign: blk.align === "center" ? "center" : "left" },
                            ]}
                          >
                            {interpolateText(blk.title, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                          </Text>
                          {blk.subtitle ? (
                            <Text
                              style={[
                                styles.pvSub,
                                { color: theme.textMuted, textAlign: blk.align === "center" ? "center" : "left" },
                              ]}
                            >
                              {interpolateText(blk.subtitle, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                            </Text>
                          ) : null}
                          {blk.rightTitle ? (
                            <Text style={[styles.pvRightTitle, { color: accent }]}>
                              {interpolateText(blk.rightTitle, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                            </Text>
                          ) : null}
                        </View>
                      );
                    }

                    if (blk.kind === "meta") {
                      const allPairs = [...blk.leftPairs, ...blk.rightPairs];
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.leftHeading ? (
                            <Text style={[styles.pvSectionHead, { color: accent }]}>{blk.leftHeading}</Text>
                          ) : null}
                          {allPairs.map((pair, pi) => (
                            <View key={pi} style={styles.rowBetween}>
                              <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{pair.label}</Text>
                              <Text style={[styles.pvMetaVal, { color: theme.text }]}>
                                {interpolateText(pair.value, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                              </Text>
                            </View>
                          ))}
                        </View>
                      );
                    }

                    if (blk.kind === "text") {
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.heading ? (
                            <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                              {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                            </Text>
                          ) : null}
                          <Text style={[styles.pvBody, { color: theme.textSoft }]}>
                            {interpolateText(blk.markdown, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                          </Text>
                        </View>
                      );
                    }

                    if (blk.kind === "table") {
                      const td = previewTableById[blk.id] ?? evalTableBlock(blk, evaluated);
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.heading ? (
                            <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                              {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                            </Text>
                          ) : null}
                          {td.error ? (
                            <Text style={[styles.hintTxt, { color: theme.err }]}>{td.error}</Text>
                          ) : td.rows.length === 0 ? (
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                              {blk.emptyText || "No rows matched."}
                            </Text>
                          ) : (
                            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                              <View style={[styles.pvTable, { borderColor: theme.border }]}>
                                <View style={[styles.pvTr, { borderBottomColor: accent, borderBottomWidth: 1.5 }]}>
                                  {td.headers.map((h, hi) => (
                                    <Text key={hi} style={[styles.pvTh, { color: theme.text }]} numberOfLines={1}>
                                      {h}
                                    </Text>
                                  ))}
                                </View>
                                {td.rows.map((r, ri) => (
                                  <View
                                    key={ri}
                                    style={[
                                      styles.pvTr,
                                      {
                                        borderBottomColor: theme.rowSep,
                                        backgroundColor:
                                          blk.striped && ri % 2 === 1 ? theme.surfaceHover : "transparent",
                                      },
                                    ]}
                                  >
                                    {r.cells.map((c, ci) => (
                                      <Text key={ci} style={[styles.pvTd, { color: theme.textSoft }]} numberOfLines={2}>
                                        {c}
                                      </Text>
                                    ))}
                                  </View>
                                ))}
                                {td.hasSummary ? (
                                  <View style={[styles.pvTr, { backgroundColor: theme.bgElevated }]}>
                                    {td.summaries.map((s, si) => (
                                      <Text key={si} style={[styles.pvTdBold, { color: theme.text }]} numberOfLines={1}>
                                        {s}
                                      </Text>
                                    ))}
                                  </View>
                                ) : null}
                              </View>
                            </ScrollView>
                          )}
                        </View>
                      );
                    }

                    if (blk.kind === "calculations") {
                      return (
                        <View key={blk.id} style={styles.pvSection}>
                          {blk.heading ? (
                            <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                              {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                            </Text>
                          ) : null}
                          {blk.layout === "kpis" ? (
                            <View style={styles.kpiGrid}>
                              {blk.rows.map((r) => (
                                <View
                                  key={r.id}
                                  style={[styles.kpiCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                                >
                                  <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                                    {r.label}
                                  </Text>
                                  <Text style={[styles.kpiVal, { color: r.emphasize ? accent : theme.text }]}>
                                    {evaluated.calcResults[r.id]?.formatted ?? "—"}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          ) : (
                            <View style={{ gap: 6 }}>
                              {blk.rows.map((r) => (
                                <View key={r.id} style={styles.rowBetween}>
                                  <Text
                                    style={[
                                      styles.pvBody,
                                      { color: theme.textSoft, fontWeight: r.emphasize ? "700" : "400" },
                                    ]}
                                  >
                                    {r.label}
                                  </Text>
                                  <Text
                                    style={[
                                      styles.pvBody,
                                      { color: r.emphasize ? accent : theme.text, fontWeight: r.emphasize ? "700" : "600" },
                                    ]}
                                  >
                                    {evaluated.calcResults[r.id]?.formatted ?? "—"}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          )}
                        </View>
                      );
                    }

                    if (blk.kind === "equation") {
                      const ev =
                        blk.showEvaluated && blk.evalExpr
                          ? evalExpression(
                              blk.evalExpr,
                              evaluated.vars,
                              evaluated.sourcesByName,
                              undefined,
                              evaluated.currencySymbol,
                            )
                          : null;
                      return (
                        <View
                          key={blk.id}
                          style={[styles.pvEq, { borderLeftColor: accent, backgroundColor: theme.bgCode }]}
                        >
                          <Text style={[styles.smallLabel, { color: theme.textMuted }]}>
                            {blk.label || "Formula"}
                          </Text>
                          <Text style={[styles.monoChipTxt, { color: theme.text }]}>
                            {blk.math}
                            {ev && ev.ok
                              ? ` = ${formatVal(ev.value, blk.format ?? "number", evaluated.currencySymbol)}`
                              : ""}
                          </Text>
                        </View>
                      );
                    }

                    if (blk.kind === "divider") {
                      return (
                        <View
                          key={blk.id}
                          style={{
                            height: blk.style === "space" ? 16 : 1,
                            borderTopWidth: blk.style === "space" ? 0 : 1,
                            borderStyle: blk.style === "dashed" ? "dashed" : "solid",
                            borderColor: theme.borderStrong,
                            marginVertical: 8,
                          }}
                        />
                      );
                    }

                    // items block
                    const items = evalItemsBlock(blk, evaluated);
                    return (
                      <View key={blk.id} style={styles.pvSection}>
                        {blk.heading ? (
                          <Text style={[styles.pvSectionHead, { color: theme.text }]}>
                            {interpolateText(blk.heading, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                          </Text>
                        ) : null}
                        {items.length === 0 ? (
                          <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                            {blk.emptyText || "No items matched."}
                          </Text>
                        ) : (
                          items.map((it, ii) => (
                            <View
                              key={ii}
                              style={[
                                styles.subCard,
                                {
                                  backgroundColor:
                                    blk.layout === "cards" ? theme.bgElevated : "transparent",
                                  borderColor: theme.border,
                                },
                              ]}
                            >
                              <Text style={[styles.cardTitle, { color: theme.text }]}>{it.title}</Text>
                              {it.fields.map((f, fi) => (
                                <Text key={fi} style={[styles.hintTxt, { color: theme.textSoft }]}>
                                  {f.label}: {f.value}
                                </Text>
                              ))}
                              {it.body ? (
                                <Text style={[styles.pvBody, { color: theme.textMuted }]} numberOfLines={5}>
                                  {it.body}
                                </Text>
                              ) : null}
                            </View>
                          ))
                        )}
                      </View>
                    );
                  })}

                  {spec.style.footerText ? (
                    <Text style={[styles.runningText, { color: theme.textMuted, marginTop: 8 }]}>
                      {interpolateText(spec.style.footerText, evaluated.vars, evaluated.sourcesByName, evaluated.currencySymbol)}
                    </Text>
                  ) : null}
                </View>
              </>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>

        {/* Picker BottomSheet */}
        <BottomSheet
          visible={Boolean(pickerState)}
          onClose={() => setPickerState(null)}
          title={pickerState?.title ?? "Select"}
          heightFraction={0.6}
          inline
        >
          <ScrollView style={{ flex: 1, paddingHorizontal: 14 }}>
            {(pickerState?.options ?? []).map((opt) => {
              const active = pickerState?.selected === opt.value;
              return (
                <Pressable
                  key={`${opt.value}_${opt.label}`}
                  style={[
                    styles.pickerRow,
                    {
                      borderBottomColor: theme.rowSep,
                      backgroundColor: active ? theme.accentBg : "transparent",
                    },
                  ]}
                  onPress={() => {
                    pickerState?.onPick(opt.value);
                    setPickerState(null);
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.pickerRowTitle, { color: active ? theme.accent : theme.text }]}>
                      {opt.label}
                    </Text>
                    {opt.sub ? (
                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{opt.sub}</Text>
                    ) : null}
                  </View>
                  {active ? <IconCheck size={15} color={theme.accent} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </BottomSheet>
      </SafeAreaView>
  );

  if (inline) {
    return (
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: theme.bg, zIndex: 50, elevation: 16 },
        ]}
      >
        {content}
      </View>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() =>
        pickerState
          ? setPickerState(null)
          : wizardOpen
            ? setWizardOpen(false)
            : handleAttemptClose()
      }
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 16, fontWeight: "600" },
  headerSub: { fontSize: 11.5, marginTop: 1 },
  saveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 9,
  },
  saveBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  tabBar: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  desktopHintBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  desktopHintTxt: { flex: 1, fontSize: 11.5, lineHeight: 15 },
  segmented: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 7,
    borderRadius: 7,
  },
  segTxt: { fontSize: 12.5, fontWeight: "600" },
  errorBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  errorTxt: { flex: 1, fontSize: 12.5, fontWeight: "500" },
  scrollContent: { padding: 14, gap: 12, paddingBottom: 42 },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
  },
  subCard: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
  },
  cardTitle: { fontSize: 14.5, fontWeight: "600" },
  label: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  smallLabel: { fontSize: 11, fontWeight: "600" },
  hintTxt: { fontSize: 12, lineHeight: 17 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  monoInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  textArea: {
    minHeight: 84,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  choicePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  choicePillTxt: { fontSize: 12.5, fontWeight: "500" },
  selectRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  selectTxt: { flex: 1, fontSize: 13.5 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  switchLabel: { fontSize: 13.5, fontWeight: "500" },
  dashedBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  dashedBtnTxt: { fontSize: 13, fontWeight: "600" },
  colorSwatch: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
  },
  fieldRowTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  fieldToggleMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  reorderGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  smallIconBtn: {
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  smallBtnTxt: { fontSize: 11, fontWeight: "600" },
  expandedBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  exportBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  exportBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  previewSheet: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  runningText: {
    fontSize: 11,
    textAlign: "center",
  },
  pvHeader: {
    paddingBottom: 10,
    gap: 4,
  },
  pvTitle: { fontSize: 20, fontWeight: "700" },
  pvSub: { fontSize: 13 },
  pvRightTitle: { fontSize: 13, fontWeight: "600", marginTop: 2 },
  pvSection: { gap: 8 },
  pvSectionHead: { fontSize: 15, fontWeight: "700" },
  pvMetaVal: { fontSize: 13, fontWeight: "600" },
  pvBody: { fontSize: 13.5, lineHeight: 20 },
  pvTable: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    overflow: "hidden",
  },
  pvTr: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pvTh: {
    width: 112,
    paddingHorizontal: 9,
    paddingVertical: 8,
    fontSize: 12,
    fontWeight: "700",
  },
  pvTd: {
    width: 112,
    paddingHorizontal: 9,
    paddingVertical: 7,
    fontSize: 12.5,
  },
  pvTdBold: {
    width: 112,
    paddingHorizontal: 9,
    paddingVertical: 8,
    fontSize: 12.5,
    fontWeight: "700",
  },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  kpiCard: {
    minWidth: "46%",
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  kpiVal: { fontSize: 18, fontWeight: "700" },
  pvEq: {
    borderLeftWidth: 3,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 6,
    gap: 3,
  },
  monoChipTxt: {
    fontSize: 12.5,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerRowTitle: { fontSize: 14, fontWeight: "500" },
});
