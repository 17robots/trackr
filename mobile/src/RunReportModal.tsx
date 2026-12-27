import type { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { cleanupTempExportFile, writeTempExportFile } from "./cache";
import { IconFileText, IconPlay } from "./Icons";
import { useTheme } from "./theme";
import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseFlatDcf,
  type PageBlock,
  type SavedServer,
  type TrackrNode,
} from "./types";

export interface ReportParamSpec {
  key: string;
  label: string;
  type?: string;
  defaultValue?: string;
  sourceId?: string;
  sourceField?: string;
  choices?: string;
}

interface ReportSourceLite {
  id: string;
  collectionBlockId?: number;
  collectionTag?: string;
}

function formatLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Expands report date template tokens (`{{today}}`, `{{month_start}}`, `{{month_end}}`,
 * `{{week_start}}`, `{{week_end}}`, `{{year_start}}`, `{{year_end}}`, `{{yesterday}}`,
 * `{{tomorrow}}`) into local `YYYY-MM-DD` strings.
 */
export function expandReportParamTemplate(raw: string, now: Date = new Date()): string {
  if (!raw || !raw.includes("{{")) return raw;
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const dow = now.getDay(); // 0=Sun..6=Sat
  const mondayOffset = (dow + 6) % 7;

  const tokens: Record<string, string> = {
    today: formatLocalIsoDate(new Date(y, m, d)),
    yesterday: formatLocalIsoDate(new Date(y, m, d - 1)),
    tomorrow: formatLocalIsoDate(new Date(y, m, d + 1)),
    month_start: formatLocalIsoDate(new Date(y, m, 1)),
    month_end: formatLocalIsoDate(new Date(y, m + 1, 0)),
    week_start: formatLocalIsoDate(new Date(y, m, d - mondayOffset)),
    week_end: formatLocalIsoDate(new Date(y, m, d - mondayOffset + 6)),
    year_start: `${y}-01-01`,
    year_end: `${y}-12-31`,
  };

  return raw.replace(
    /\{\{\s*(today|yesterday|tomorrow|month_start|month_end|week_start|week_end|year_start|year_end)\s*\}\}/gi,
    (_, key: string) => tokens[key.toLowerCase()] ?? "",
  );
}

/** Resolves initial runtime parameter defaults for a report, expanding date template tokens. */
export function resolveReportParamDefaults(
  params: readonly ReportParamSpec[],
  now: Date = new Date(),
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of params) {
    out[p.key] = expandReportParamTemplate(p.defaultValue ?? "", now);
  }
  return out;
}

/**
 * Builds the `params` object for `renderReport`, preserving explicitly cleared empty-string
 * values (`""`) so server-side default resolution does not silently re-apply `defaultValue`
 * when the user selects "All" or clears a filter parameter.
 */
export function buildRenderParamsPayload(
  params: readonly ReportParamSpec[],
  paramVals: Record<string, string>,
  now: Date = new Date(),
): Record<string, string> | undefined {
  const cleanParams: Record<string, string> = {};
  const keys = new Set<string>([
    ...params.map((p) => p.key),
    ...Object.keys(paramVals),
  ]);
  for (const k of keys) {
    if (!k) continue;
    if (Object.prototype.hasOwnProperty.call(paramVals, k)) {
      const raw = paramVals[k] ?? "";
      cleanParams[k] = expandReportParamTemplate(raw.trim(), now).trim();
    }
  }
  return Object.keys(cleanParams).length > 0 ? cleanParams : undefined;
}

/** Collects distinct select choices for a report parameter from `sourceField` values and static `choices`. */
export function collectSelectParamChoices(
  param: ReportParamSpec,
  sources: readonly ReportSourceLite[],
  allNodes: readonly TrackrNode[] = [],
  allBlocks: readonly PageBlock[] = [],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  if (param.sourceField && allNodes.length > 0) {
    const src = sources.find((s) => s.id === param.sourceId) ?? sources[0];
    let candidates = allNodes.filter(
      (n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n),
    );
    if (src?.collectionBlockId) {
      const blk = allBlocks.find((b) => b.id === src.collectionBlockId);
      const blkCfg = blk ? parseFlatDcf(blk.config_dcf) : {};
      const tag = (blkCfg.collection_tag || src.collectionTag || "").trim().toLowerCase();
      const filtered = candidates.filter((n) => {
        if (blk && n.parent_id === blk.container_id) return true;
        if (tag && String(n.props?.collection ?? "").trim().toLowerCase() === tag) return true;
        return false;
      });
      if (filtered.length > 0) candidates = filtered;
    } else if (src?.collectionTag) {
      const tag = src.collectionTag.trim().toLowerCase();
      const filtered = candidates.filter(
        (n) => String(n.props?.collection ?? "").trim().toLowerCase() === tag,
      );
      if (filtered.length > 0) candidates = filtered;
    }
    const fieldLow = param.sourceField.trim().toLowerCase();
    const fieldNorm = fieldLow.replace(/[\s_-]+/g, "");
    const vals: string[] = [];
    for (const n of candidates) {
      let val: unknown;
      if (fieldLow === "title" || fieldLow === "name") {
        val = n.title;
      } else if (n.props) {
        if (Object.prototype.hasOwnProperty.call(n.props, param.sourceField)) {
          val = n.props[param.sourceField];
        } else {
          for (const [k, v] of Object.entries(n.props)) {
            const kl = k.toLowerCase();
            if (kl === fieldLow || kl.replace(/[\s_-]+/g, "") === fieldNorm) {
              val = v;
              break;
            }
          }
        }
      }
      if (val !== undefined && val !== null && String(val).trim() !== "") {
        vals.push(String(val).trim());
      }
    }
    vals.sort((a, b) => a.localeCompare(b));
    for (const v of vals) add(v);
  }

  if (param.choices) {
    for (const c of param.choices.split(",")) add(c);
  }
  return out;
}

const DATE_PARAM_PRESETS: ReadonlyArray<{ label: string; token: string }> = [
  { label: "Today", token: "{{today}}" },
  { label: "Month Start", token: "{{month_start}}" },
  { label: "Month End", token: "{{month_end}}" },
  { label: "Week Start", token: "{{week_start}}" },
  { label: "Year Start", token: "{{year_start}}" },
];

export interface RunReportModalProps {
  visible: boolean;
  server: SavedServer | null;
  workspaceId: number | null;
  reportBlock: PageBlock | null;
  allNodes?: TrackrNode[];
  allBlocks?: PageBlock[];
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

function parseReportMeta(block: PageBlock | null): {
  name: string;
  kind: string;
  params: ReportParamSpec[];
  sources: ReportSourceLite[];
} {
  if (!block) return { name: "Report", kind: "pdf", params: [], sources: [] };
  const cfg = parseFlatDcf(block.config_dcf);
  try {
    const parsed = cfg.report_json
      ? (JSON.parse(cfg.report_json) as {
          name?: string;
          kind?: string;
          docSpec?: { params?: ReportParamSpec[]; sources?: ReportSourceLite[] };
        })
      : null;
    return {
      name: parsed?.name || cfg.title || `Report #${block.id}`,
      kind: parsed?.kind || "pdf",
      params: Array.isArray(parsed?.docSpec?.params) ? parsed!.docSpec!.params : [],
      sources: Array.isArray(parsed?.docSpec?.sources) ? parsed!.docSpec!.sources : [],
    };
  } catch {
    return { name: cfg.title || `Report #${block.id}`, kind: "pdf", params: [], sources: [] };
  }
}

function mimeTypeForReport(filename: string, kind: string): string {
  const ext = (filename.split(".").pop() || kind || "").toLowerCase();
  if (ext === "pdf") return "application/pdf";
  if (ext === "csv") return "text/csv";
  if (ext === "html" || ext === "htm") return "text/html";
  if (ext === "md" || ext === "markdown") return "text/markdown";
  if (ext === "json") return "application/json";
  if (ext === "xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return "application/octet-stream";
}

export function RunReportModal({
  visible,
  server,
  workspaceId,
  reportBlock,
  allNodes = [],
  allBlocks = [],
  onClose,
  onNotify,
}: RunReportModalProps) {
  const { theme } = useTheme();
  const meta = useMemo(() => parseReportMeta(reportBlock), [reportBlock]);
  const [paramVals, setParamVals] = useState<Record<string, string>>({});
  const [filename, setFilename] = useState("");
  const [running, setRunning] = useState(false);
  const [statusNote, setStatusNote] = useState("");
  const initKeyRef = useRef<string>("");
  const paramsRef = useRef(meta.params);
  paramsRef.current = meta.params;

  const paramSig = useMemo(
    () => meta.params.map((p) => `${p.key}=${p.defaultValue ?? ""}`).join("|"),
    [meta.params],
  );

  useEffect(() => {
    if (!visible) {
      initKeyRef.current = "";
      return;
    }
    const nextKey = `${reportBlock?.id ?? 0}:${paramSig}`;
    if (initKeyRef.current === nextKey) return;
    initKeyRef.current = nextKey;

    setParamVals(resolveReportParamDefaults(paramsRef.current));
    setFilename("");
    setStatusNote("");
  }, [visible, reportBlock?.id, paramSig]);

  const handleRender = async () => {
    if (!server || !workspaceId || !reportBlock || running) return;
    setRunning(true);
    setStatusNote("");
    let out: File | null = null;
    try {
      const now = new Date();
      const cleanParams = buildRenderParamsPayload(meta.params, paramVals, now);
      const expandedFilename = expandReportParamTemplate(filename.trim(), now).trim();
      const res = await trackrApi.renderReport(server, workspaceId, reportBlock.id, {
        params: cleanParams,
        filename: expandedFilename || undefined,
      });
      out = await writeTempExportFile(
        "report",
        res.filename || `${meta.name}.${meta.kind || "pdf"}`,
        res.bytes,
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const note = res.note
        ? res.note
        : res.itemCount !== undefined
          ? `Rendered ${res.itemCount} items`
          : `Rendered ${res.filename}`;
      setStatusNote(note);
      onNotify?.(note);
      const mimeType = mimeTypeForReport(res.filename || "", meta.kind);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(out.uri, {
          mimeType,
          dialogTitle: res.filename || `Share ${meta.name}`,
        });
      } else {
        await Share.share({
          url: out.uri,
          title: res.filename,
        });
      }
    } catch (err) {
      Alert.alert(
        "Render failed",
        err instanceof Error ? err.message : "Could not render report on server.",
      );
    } finally {
      cleanupTempExportFile(out);
      setRunning(false);
    }
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title={`Run ${meta.name}`}>
      <ScrollView
        style={{ maxHeight: 460 }}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.metaRow, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
          <IconFileText size={16} color={theme.accent} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.metaTitle, { color: theme.text }]} numberOfLines={1}>
              {meta.name}
            </Text>
            <Text style={[styles.metaSub, { color: theme.textMuted }]}>
              Server render · {meta.kind.toUpperCase()}
            </Text>
          </View>
        </View>

        {meta.params.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.textSoft }]}>Parameters</Text>
            {meta.params.map((p) => {
              const curVal = paramVals[p.key] ?? "";
              if (p.type === "select") {
                const choices = collectSelectParamChoices(p, meta.sources, allNodes, allBlocks);
                return (
                  <View key={p.key} style={{ gap: 6 }}>
                    <Text style={[styles.label, { color: theme.textMuted }]}>
                      {p.label || p.key}
                    </Text>
                    <View style={styles.chipWrap}>
                      <Pressable
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setParamVals((prev) => ({ ...prev, [p.key]: "" }));
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: curVal === "" ? theme.accentBg : theme.bgInput,
                            borderColor: curVal === "" ? theme.accentBorder : theme.border,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: curVal === "" ? "700" : "500",
                            color: curVal === "" ? theme.accent : theme.textSoft,
                          }}
                        >
                          All
                        </Text>
                      </Pressable>
                      {choices.map((opt) => {
                        const active = curVal === opt;
                        return (
                          <Pressable
                            key={opt}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setParamVals((prev) => ({ ...prev, [p.key]: opt }));
                            }}
                            style={[
                              styles.chip,
                              {
                                backgroundColor: active ? theme.accentBg : theme.bgInput,
                                borderColor: active ? theme.accentBorder : theme.border,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                fontWeight: active ? "700" : "500",
                                color: active ? theme.accent : theme.textSoft,
                              }}
                            >
                              {opt}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              }
              if (p.type === "date") {
                return (
                  <View key={p.key} style={{ gap: 6 }}>
                    <Text style={[styles.label, { color: theme.textMuted }]}>
                      {p.label || p.key}
                    </Text>
                    <TextInput
                      style={[
                        styles.input,
                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                      ]}
                      value={curVal}
                      onChangeText={(v) => setParamVals((prev) => ({ ...prev, [p.key]: v }))}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardAppearance={theme.mode}
                    />
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.chipRow}
                    >
                      {DATE_PARAM_PRESETS.map((preset) => {
                        const resolved = expandReportParamTemplate(preset.token);
                        const active = curVal === resolved;
                        return (
                          <Pressable
                            key={preset.label}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setParamVals((prev) => ({ ...prev, [p.key]: resolved }));
                            }}
                            style={[
                              styles.chip,
                              {
                                backgroundColor: active ? theme.accentBg : theme.bgElevated,
                                borderColor: active ? theme.accentBorder : theme.border,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                fontSize: 11.5,
                                fontWeight: active ? "700" : "500",
                                color: active ? theme.accent : theme.textSoft,
                              }}
                            >
                              {preset.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                      {curVal !== "" && (
                        <Pressable
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setParamVals((prev) => ({ ...prev, [p.key]: "" }));
                          }}
                          style={[
                            styles.chip,
                            { backgroundColor: theme.bgElevated, borderColor: theme.border },
                          ]}
                        >
                          <Text style={{ fontSize: 11.5, fontWeight: "500", color: theme.textMuted }}>
                            Clear
                          </Text>
                        </Pressable>
                      )}
                    </ScrollView>
                  </View>
                );
              }
              return (
                <View key={p.key} style={{ gap: 4 }}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>
                    {p.label || p.key}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={curVal}
                    onChangeText={(v) => setParamVals((prev) => ({ ...prev, [p.key]: v }))}
                    placeholder={
                      (p.defaultValue ? expandReportParamTemplate(p.defaultValue) : "") ||
                      `Enter ${p.label || p.key}...`
                    }
                    placeholderTextColor={theme.textDim}
                    keyboardType={p.type === "number" ? "numeric" : "default"}
                    keyboardAppearance={theme.mode}
                  />
                </View>
              );
            })}
          </View>
        )}

        <View style={{ gap: 4 }}>
          <Text style={[styles.label, { color: theme.textMuted }]}>
            Custom filename (optional)
          </Text>
          <TextInput
            style={[
              styles.input,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            value={filename}
            onChangeText={setFilename}
            placeholder={`${meta.name}.${meta.kind || "pdf"}`}
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
            keyboardAppearance={theme.mode}
          />
        </View>

        {statusNote ? (
          <Text style={[styles.statusTxt, { color: theme.ok }]}>{statusNote}</Text>
        ) : null}

        <Pressable
          disabled={running || !server || !workspaceId || !reportBlock}
          style={[
            styles.runBtn,
            { backgroundColor: theme.accent, opacity: running ? 0.65 : 1 },
          ]}
          onPress={() => void handleRender()}
        >
          {running ? (
            <ActivityIndicator size={14} color={theme.accentText} />
          ) : (
            <IconPlay size={14} color={theme.accentText} filled />
          )}
          <Text style={[styles.runBtnTxt, { color: theme.accentText }]}>
            {running ? "Rendering..." : "Render & Share"}
          </Text>
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 14, gap: 12, paddingBottom: 24 },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  metaTitle: { fontSize: 14.5, fontWeight: "700" },
  metaSub: { fontSize: 12 },
  section: { gap: 8 },
  sectionTitle: { fontSize: 12.5, fontWeight: "700" },
  label: { fontSize: 12, fontWeight: "600" },
  input: {
    height: 38,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  chipRow: {
    flexDirection: "row",
    gap: 6,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusTxt: { fontSize: 12.5, fontWeight: "600" },
  runBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 42,
    borderRadius: 9,
    marginTop: 4,
  },
  runBtnTxt: { fontSize: 14, fontWeight: "700" },
});
