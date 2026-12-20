import type { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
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
import { parseFlatDcf, type PageBlock, type SavedServer } from "./types";

interface ReportParamSpec {
  key: string;
  label: string;
  type?: string;
  defaultValue?: string;
}

export interface RunReportModalProps {
  visible: boolean;
  server: SavedServer | null;
  workspaceId: number | null;
  reportBlock: PageBlock | null;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

function parseReportMeta(block: PageBlock | null): {
  name: string;
  kind: string;
  params: ReportParamSpec[];
} {
  if (!block) return { name: "Report", kind: "pdf", params: [] };
  const cfg = parseFlatDcf(block.config_dcf);
  try {
    const parsed = cfg.report_json
      ? (JSON.parse(cfg.report_json) as {
          name?: string;
          kind?: string;
          docSpec?: { params?: ReportParamSpec[] };
        })
      : null;
    return {
      name: parsed?.name || cfg.title || `Report #${block.id}`,
      kind: parsed?.kind || "pdf",
      params: Array.isArray(parsed?.docSpec?.params) ? parsed!.docSpec!.params : [],
    };
  } catch {
    return { name: cfg.title || `Report #${block.id}`, kind: "pdf", params: [] };
  }
}

export function RunReportModal({
  visible,
  server,
  workspaceId,
  reportBlock,
  onClose,
  onNotify,
}: RunReportModalProps) {
  const { theme } = useTheme();
  const meta = useMemo(() => parseReportMeta(reportBlock), [reportBlock]);
  const [paramVals, setParamVals] = useState<Record<string, string>>({});
  const [filename, setFilename] = useState("");
  const [running, setRunning] = useState(false);
  const [statusNote, setStatusNote] = useState("");

  useEffect(() => {
    if (!visible) return;
    const init: Record<string, string> = {};
    for (const p of meta.params) {
      init[p.key] = p.defaultValue ?? "";
    }
    setParamVals(init);
    setFilename("");
    setStatusNote("");
  }, [visible, reportBlock?.id, meta.params]);

  const handleRender = async () => {
    if (!server || !workspaceId || !reportBlock || running) return;
    setRunning(true);
    setStatusNote("");
    let out: File | null = null;
    try {
      const cleanParams: Record<string, string> = {};
      for (const [k, v] of Object.entries(paramVals)) {
        if (v.trim()) cleanParams[k] = v.trim();
      }
      const res = await trackrApi.renderReport(server, workspaceId, reportBlock.id, {
        params: Object.keys(cleanParams).length > 0 ? cleanParams : undefined,
        filename: filename.trim() || undefined,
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
      await Share.share({
        url: out.uri,
        title: res.filename,
      });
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
            {meta.params.map((p) => (
              <View key={p.key} style={{ gap: 4 }}>
                <Text style={[styles.label, { color: theme.textMuted }]}>
                  {p.label || p.key}
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                  ]}
                  value={paramVals[p.key] ?? ""}
                  onChangeText={(v) => setParamVals((prev) => ({ ...prev, [p.key]: v }))}
                  placeholder={p.defaultValue || `Enter ${p.label || p.key}...`}
                  placeholderTextColor={theme.textDim}
                  keyboardType={p.type === "number" ? "numeric" : "default"}
                />
              </View>
            ))}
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
