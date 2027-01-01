import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useRef, useState } from "react";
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
  selectedText?: string;
  isEditing: boolean;
  connected?: boolean;
  onClose: () => void;
  onInsertText: (text: string) => void;
  onReplaceBody: (text: string) => void;
  onReplaceSelection?: (text: string) => void;
  onOpenAiSettings?: () => void;
  onNotify?: (msg: string) => void;
}

export const AI_PRESETS: ReadonlyArray<{ id: string; label: string; mode: string; prompt: string }> = [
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
    id: "fix_grammar",
    label: "Fix grammar",
    mode: "fix_grammar",
    prompt: "Fix spelling, grammar, and punctuation without changing the voice or Markdown structure.",
  },
  {
    id: "tasks",
    label: "Extract tasks",
    mode: "tasks",
    prompt: "Extract concrete next steps and action items as Markdown checkboxes (`- [ ] ...`).",
  },
  {
    id: "explain",
    label: "Explain",
    mode: "explain",
    prompt: "Explain this clearly in plain language with concise Markdown formatting.",
  },
  {
    id: "translate",
    label: "Translate",
    mode: "translate",
    prompt: "Translate this cleanly into English (or the requested target language) while preserving Markdown formatting.",
  },
];

function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message))) {
    return true;
  }
  return false;
}

export function AiComposeSheet({
  visible,
  server,
  workspaceId,
  noteTitle,
  noteBody,
  selectedText,
  isEditing,
  connected = true,
  onClose,
  onInsertText,
  onReplaceBody,
  onReplaceSelection,
  onOpenAiSettings,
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
  const hasSelection = Boolean(selectedText && selectedText.trim().length > 0);
  const [scope, setScope] = useState<"selection" | "note">(hasSelection ? "selection" : "note");
  const abortRef = useRef<AbortController | null>(null);
  const hasProviders = providers.length > 0;
  const canRunAi = connected && !loadingProviders && hasProviders;
  const isSelectionScope = hasSelection && scope === "selection";

  useEffect(() => {
    if (visible) {
      setScope(selectedText && selectedText.trim().length > 0 ? "selection" : "note");
    } else {
      abortRef.current?.abort();
      abortRef.current = null;
      setBusy(false);
    }
  }, [visible, selectedText]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!visible || !workspaceId || !connected) {
      if (!connected) setLoadingProviders(false);
      return;
    }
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
  }, [visible, server.id, workspaceId, connected]);

  const stopGeneration = () => {
    if (!abortRef.current) return;
    void Haptics.selectionAsync();
    abortRef.current.abort();
    abortRef.current = null;
    setBusy(false);
    setError("Generation cancelled.");
  };

  const runPrompt = async (textPrompt: string, mode?: string) => {
    if (!connected) {
      setError("Offline — AI Compose requires a server connection.");
      return;
    }
    if (!loadingProviders && providers.length === 0) {
      setError("No AI provider configured yet. Connect an AI provider first.");
      return;
    }
    const clean = textPrompt.trim();
    if (!clean || busy) return;
    void Haptics.selectionAsync();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError("");
    setLastRun({ prompt: clean, mode });
    try {
      const useSelection = hasSelection && scope === "selection";
      const context = useSelection
        ? (selectedText || "").trim().slice(0, 12000)
        : `Title: ${noteTitle || "Untitled"}\n\n${noteBody || ""}`.slice(0, 12000);
      const res = await trackrApi.aiComplete(
        server,
        workspaceId,
        {
          connection: selectedConn || undefined,
          prompt: clean,
          context,
          mode,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted || abortRef.current !== controller) return;
      if (!res.ok) {
        setError(res.error || "AI request failed.");
      } else {
        const out = (res.text || res.answer || "").trim();
        setResultText(out);
        setResultModel(res.model || "");
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (err) {
      if (abortRef.current !== controller) return;
      if (controller.signal.aborted || isAbortError(err)) {
        setError("Generation cancelled.");
      } else {
        setError(err instanceof Error ? err.message : "Could not reach AI provider.");
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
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
        {!connected ? (
          <View
            style={[
              styles.infoBox,
              { backgroundColor: theme.warnBg, borderColor: theme.warn, gap: 4 },
            ]}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: theme.warn }}>
              Offline — AI Compose requires a server connection
            </Text>
            <Text style={{ fontSize: 12, color: theme.textSoft, lineHeight: 17 }}>
              Reconnect to your Trackr server to summarize, rewrite, or generate content with your configured AI providers.
            </Text>
          </View>
        ) : loadingProviders ? (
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
              { backgroundColor: theme.bgElevated, borderColor: theme.border, gap: 8 },
            ]}
          >
            <Text style={{ fontSize: 12.5, color: theme.textMuted, lineHeight: 18 }}>
              No AI provider connected yet. Connect Ollama/LM Studio (local), Claude, OpenAI, or Gemini to enable inline AI.
            </Text>
            {onOpenAiSettings ? (
              <Pressable
                style={[styles.primaryAction, { backgroundColor: theme.accent, alignSelf: "flex-start" }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  if (Platform.OS === "ios") {
                    setTimeout(() => {
                      onOpenAiSettings();
                    }, 260);
                  } else {
                    onOpenAiSettings();
                  }
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.accentText }}>
                  Connect AI Provider…
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}

        {/* Selection vs Full Note Scope Toggle */}
        {hasSelection ? (
          <View
            style={[
              styles.infoBox,
              { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder, gap: 6 },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.accent }}>
                Context scope
              </Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["selection", "note"] as const).map((modeVal) => {
                  const active = scope === modeVal;
                  return (
                    <Pressable
                      key={modeVal}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setScope(modeVal);
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: active ? "700" : "500",
                          color: active ? theme.accent : theme.textSoft,
                        }}
                      >
                        {modeVal === "selection" ? "Selected text" : "Whole note"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            {scope === "selection" ? (
              <Text style={{ fontSize: 12, color: theme.textMuted }} numberOfLines={2}>
                “{(selectedText || "").trim()}”
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* Quick Preset Chips */}
        {connected && !loadingProviders && !hasProviders ? (
          <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
            Connect an AI provider above to enable presets and custom prompts.
          </Text>
        ) : null}
        <View style={styles.presetWrap}>
          {AI_PRESETS.map((preset) => (
            <Pressable
              key={preset.id}
              disabled={busy || !canRunAi}
              accessibilityState={{ disabled: busy || !canRunAi }}
              style={[
                styles.presetChip,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                  opacity: busy || !canRunAi ? 0.45 : 1,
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
                opacity: canRunAi ? 1 : 0.6,
              },
            ]}
            value={prompt}
            onChangeText={setPrompt}
            editable={canRunAi}
            keyboardAppearance={theme.mode}
            placeholder={
              !connected
                ? "Reconnect to use AI Compose…"
                : !loadingProviders && !hasProviders
                  ? "Connect an AI provider above to run prompts…"
                  : isSelectionScope
                    ? "Tell AI what to do with the selected text…"
                    : "Ask AI to write, rewrite, or extract from this note…"
            }
            placeholderTextColor={theme.textDim}
            multiline
            returnKeyType="send"
            onSubmitEditing={() => void runPrompt(prompt)}
          />
          {busy ? (
            <Pressable
              style={[
                styles.runBtn,
                {
                  backgroundColor: theme.errBg,
                  borderWidth: 1,
                  borderColor: theme.err,
                  flexDirection: "row",
                  gap: 6,
                },
              ]}
              onPress={stopGeneration}
            >
              <ActivityIndicator size="small" color={theme.err} />
              <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.err }}>
                Stop
              </Text>
            </Pressable>
          ) : (
            <Pressable
              disabled={!canRunAi || !prompt.trim()}
              accessibilityState={{ disabled: !canRunAi || !prompt.trim() }}
              style={[
                styles.runBtn,
                {
                  backgroundColor: canRunAi && prompt.trim() ? theme.accent : theme.bgElevated,
                  opacity: canRunAi && prompt.trim() ? 1 : 0.55,
                },
              ]}
              onPress={() => void runPrompt(prompt)}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "700",
                  color: canRunAi && prompt.trim() ? theme.accentText : theme.textMuted,
                }}
              >
                Run
              </Text>
            </Pressable>
          )}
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
              {hasSelection && scope === "selection" && (
                <Pressable
                  style={[styles.primaryAction, { backgroundColor: theme.accent }]}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    if (onReplaceSelection) onReplaceSelection(resultText);
                    else onInsertText(resultText);
                    onClose();
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.accentText }}>
                    Replace selection
                  </Text>
                </Pressable>
              )}
              <Pressable
                style={
                  hasSelection && scope === "selection"
                    ? [
                        styles.secondaryAction,
                        { borderColor: theme.borderStrong, backgroundColor: theme.bg },
                      ]
                    : [styles.primaryAction, { backgroundColor: theme.accent }]
                }
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onInsertText(resultText);
                  onClose();
                }}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: hasSelection && scope === "selection" ? "600" : "700",
                    color: hasSelection && scope === "selection" ? theme.text : theme.accentText,
                  }}
                >
                  {isEditing ? "Insert at cursor" : "Append to note"}
                </Text>
              </Pressable>
              {!isSelectionScope && (
                <Pressable
                  style={[
                    styles.secondaryAction,
                    { borderColor: theme.err, backgroundColor: theme.errBg },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    Alert.alert(
                      "Replace entire note?",
                      "This will overwrite the entire body of this note with the generated AI output.",
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Replace entire note",
                          style: "destructive",
                          onPress: () => {
                            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                            onReplaceBody(resultText);
                            onClose();
                          },
                        },
                      ],
                    );
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.err }}>
                    Replace entire note
                  </Text>
                </Pressable>
              )}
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
