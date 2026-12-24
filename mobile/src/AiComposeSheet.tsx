import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { useTheme } from "./theme";
import type { AiProviderConnection, SavedServer } from "./types";

export interface AiComposeSheetProps {
  visible: boolean;
  server: SavedServer;
  workspaceId: number;
  noteTitle: string;
  noteBody: string;
  isEditing: boolean;
  onClose: () => void;
  onInsertText: (text: string) => void;
  onReplaceBody: (text: string) => void;
  onNotify?: (msg: string) => void;
}

const AI_PRESETS: Array<{ id: string; label: string; mode: string; prompt: string }> = [
  {
    id: "summarize",
    label: "Summarize",
    mode: "summarize",
    prompt: "Summarize this note into 3-5 crisp Markdown bullet points.",
  },
  {
    id: "continue",
    label: "Continue",
    mode: "continue",
    prompt: "Continue writing naturally from where this note leaves off, matching its tone and Markdown formatting.",
  },
  {
    id: "improve",
    label: "Improve",
    mode: "improve",
    prompt: "Improve clarity, flow, and structure while preserving all facts and Markdown links.",
  },
  {
    id: "tasks",
    label: "Extract tasks",
    mode: "tasks",
    prompt: "Extract concrete next steps and action items as Markdown checkboxes (`- [ ] ...`).",
  },
];

export function AiComposeSheet({
  visible,
  server,
  workspaceId,
  noteTitle,
  noteBody,
  isEditing,
  onClose,
  onInsertText,
  onReplaceBody,
  onNotify,
}: AiComposeSheetProps) {
  const { theme } = useTheme();
  const [providers, setProviders] = useState<AiProviderConnection[]>([]);
  const [selectedConn, setSelectedConn] = useState<string>("");
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resultText, setResultText] = useState("");
  const [resultModel, setResultModel] = useState("");
  const [lastRun, setLastRun] = useState<{ prompt: string; mode?: string } | null>(null);

  useEffect(() => {
    if (!visible || !workspaceId) return;
    let cancelled = false;
    setLoadingProviders(true);
    void trackrApi
      .listAiProviders(server, workspaceId)
      .then((res) => {
        if (cancelled) return;
        const list = res.connections ?? [];
        setProviders(list);
        setSelectedConn((prev) => {
          if (prev && list.some((p) => p.name === prev)) return prev;
          return res.default_connection || list[0]?.name || "";
        });
      })
      .catch(() => {
        if (!cancelled) setProviders([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingProviders(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, server.id, workspaceId]);

  const runPrompt = async (textPrompt: string, mode?: string) => {
    const clean = textPrompt.trim();
    if (!clean || busy) return;
    void Haptics.selectionAsync();
    setBusy(true);
    setError("");
    setLastRun({ prompt: clean, mode });
    try {
      const context = `Title: ${noteTitle || "Untitled"}\n\n${noteBody || ""}`.slice(0, 12000);
      const res = await trackrApi.aiComplete(server, workspaceId, {
        connection: selectedConn || undefined,
        prompt: clean,
        context,
        mode,
      });
      if (!res.ok) {
        setError(res.error || "AI request failed.");
      } else {
        const out = (res.text || res.answer || "").trim();
        setResultText(out);
        setResultModel(res.model || "");
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach AI provider.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="✦ AI Note Assistant"
      heightFraction={0.78}
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        {/* Provider Selector */}
        {loadingProviders ? (
          <View style={styles.providerRow}>
            <ActivityIndicator size="small" color={theme.accent} />
            <Text style={{ fontSize: 12, color: theme.textMuted }}>Checking AI providers…</Text>
          </View>
        ) : providers.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {providers.map((p) => {
              const active = p.name === selectedConn;
              return (
                <Pressable
                  key={p.name}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgInput,
                      borderColor: active ? theme.accentBorder : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSelectedConn(p.name);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: active ? "700" : "500",
                      color: active ? theme.accent : theme.textSoft,
                    }}
                  >
                    {p.allow_local ? "⌂ " : ""}
                    {p.name}
                    {p.default_model ? ` · ${p.default_model}` : ""}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : (
          <View
            style={[
              styles.infoBox,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
          >
            <Text style={{ fontSize: 12.5, color: theme.textMuted, lineHeight: 18 }}>
              No AI provider connected yet. Connect Ollama/LM Studio (local), Claude, OpenAI, or Gemini in Settings → Connections to enable inline AI.
            </Text>
          </View>
        )}

        {/* Quick Preset Chips */}
        <View style={styles.presetWrap}>
          {AI_PRESETS.map((preset) => (
            <Pressable
              key={preset.id}
              disabled={busy}
              style={[
                styles.presetChip,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                  opacity: busy ? 0.55 : 1,
                },
              ]}
              onPress={() => {
                setPrompt(preset.prompt);
                void runPrompt(preset.prompt, preset.mode);
              }}
            >
              <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.text }}>
                ✦ {preset.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {/* Custom Prompt Input */}
        <View style={styles.inputRow}>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.bgInput,
                borderColor: theme.borderStrong,
                color: theme.text,
              },
            ]}
            value={prompt}
            onChangeText={setPrompt}
            placeholder="Ask AI to write, rewrite, or extract from this note…"
            placeholderTextColor={theme.textDim}
            multiline
            returnKeyType="send"
            onSubmitEditing={() => void runPrompt(prompt)}
          />
          <Pressable
            disabled={busy || !prompt.trim()}
            style={[
              styles.runBtn,
              {
                backgroundColor: prompt.trim() && !busy ? theme.accent : theme.bgElevated,
                opacity: prompt.trim() && !busy ? 1 : 0.55,
              },
            ]}
            onPress={() => void runPrompt(prompt)}
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme.accentText} />
            ) : (
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "700",
                  color: prompt.trim() ? theme.accentText : theme.textMuted,
                }}
              >
                Run
              </Text>
            )}
          </Pressable>
        </View>

        {error ? (
          <View style={[styles.infoBox, { backgroundColor: theme.errBg, borderColor: theme.err }]}>
            <Text style={{ fontSize: 12.5, color: theme.err, lineHeight: 18 }}>{error}</Text>
          </View>
        ) : null}

        {/* Generated Result Preview + Actions */}
        {resultText ? (
          <View
            style={[
              styles.resultCard,
              { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
            ]}
          >
            <View style={styles.resultHead}>
              <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.accent }}>
                ✦ Generated output
              </Text>
              {resultModel ? (
                <Text style={{ fontSize: 11, color: theme.textMuted }}>{resultModel}</Text>
              ) : null}
            </View>
            <Text style={[styles.resultBody, { color: theme.text }]} selectable>
              {resultText}
            </Text>
            <View style={styles.actionRow}>
              <Pressable
                style={[styles.primaryAction, { backgroundColor: theme.accent }]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onInsertText(resultText);
                  onClose();
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.accentText }}>
                  {isEditing ? "Insert at cursor" : "Append to note"}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.secondaryAction,
                  { borderColor: theme.borderStrong, backgroundColor: theme.bg },
                ]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onReplaceBody(resultText);
                  onClose();
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.text }}>
                  Replace
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.secondaryAction,
                  { borderColor: theme.borderStrong, backgroundColor: theme.bg },
                ]}
                onPress={() => {
                  void Clipboard.setStringAsync(resultText);
                  void Haptics.selectionAsync();
                  onNotify?.("Copied AI response");
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.textSoft }}>
                  Copy
                </Text>
              </Pressable>
              {lastRun && (
                <Pressable
                  disabled={busy}
                  style={[
                    styles.secondaryAction,
                    { borderColor: theme.borderStrong, backgroundColor: theme.bg },
                  ]}
                  onPress={() => void runPrompt(lastRun.prompt, lastRun.mode)}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.textSoft }}>
                    Retry
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    padding: 14,
    gap: 12,
  },
  providerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  chipRow: {
    flexDirection: "row",
    gap: 6,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  presetWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  presetChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  runBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  infoBox: {
    padding: 11,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  resultCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  resultHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  resultBody: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
    paddingTop: 2,
  },
  primaryAction: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  secondaryAction: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
