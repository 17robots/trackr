import { createEffect, createSignal, For, Show } from "solid-js";
import type { AiCompleteInput, AiProviderConnection, AiProvidersResponse, AiResponse } from "../api";

export type InlineAiMode = NonNullable<AiCompleteInput["mode"]>;

export interface AiPromptPopoverProps {
  open: boolean;
  initialMode?: InlineAiMode;
  selectedText: string;
  surroundingContext: string;
  onLoadProviders: () => Promise<AiProvidersResponse>;
  onRunAi: (input: AiCompleteInput) => Promise<AiResponse>;
  onInsert: (text: string, replaceSelection: boolean) => void;
  onOpenAiSettings?: () => void;
  onClose: () => void;
}

const AI_PRESETS: ReadonlyArray<{ mode: InlineAiMode; label: string; prompt: string }> = [
  { mode: "summarize", label: "Summarize", prompt: "Summarize this concisely in bullet points." },
  { mode: "continue", label: "Continue", prompt: "Continue writing naturally from here." },
  { mode: "improve", label: "Improve", prompt: "Improve clarity, flow, and conciseness." },
  { mode: "fix_grammar", label: "Fix grammar", prompt: "Fix grammar and spelling." },
  { mode: "tasks", label: "Extract tasks", prompt: "Extract actionable tasks as checkboxes." },
  { mode: "explain", label: "Explain", prompt: "Explain this clearly in plain language." },
];

export function AiPromptPopover(props: AiPromptPopoverProps) {
  const [providers, setProviders] = createSignal<AiProviderConnection[]>([]);
  const [connection, setConnection] = createSignal("");
  const [mode, setMode] = createSignal<InlineAiMode>("");
  const [prompt, setPrompt] = createSignal("");
  const [result, setResult] = createSignal("");
  const [resultModel, setResultModel] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setMode(props.initialMode ?? "");
      setResult("");
      setError("");
      setPrompt("");
      queueMicrotask(() => inputRef?.focus());
      void (async () => {
        try {
          const res = await props.onLoadProviders();
          setProviders(res.connections ?? []);
          if (!connection()) setConnection(res.default_connection || res.connections?.[0]?.name || "");
        } catch {
          setProviders([]);
        }
      })();
    },
  );

  const run = async (overrideMode?: InlineAiMode, overridePrompt?: string) => {
    const m = overrideMode ?? mode();
    const p = (overridePrompt ?? prompt()).trim();
    const ctx = props.selectedText.trim() || props.surroundingContext.trim();
    if (!p && !m) return;
    setBusy(true);
    setError("");
    try {
      const res = await props.onRunAi({
        connection: connection() || undefined,
        mode: m,
        prompt: p || AI_PRESETS.find((x) => x.mode === m)?.prompt || "",
        context: ctx,
      });
      if (!res.ok) {
        setError(res.error || "AI request failed");
      } else {
        setResult(res.text || res.answer || "");
        setResultModel(res.model || "");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach AI provider");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={props.open}>
      <div
        class="ai-inline-bar"
        style={{
          margin: "8px 0 12px",
          padding: "10px 12px",
          "border-radius": "10px",
          border: "1px solid var(--border)",
          background: "var(--bg)",
          "box-shadow": "0 8px 24px rgba(0, 0, 0, 0.14)",
          display: "flex",
          "flex-direction": "column",
          gap: "8px",
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      >
        <div style={{ display: "flex", "align-items": "center", "justify-content": "space-between", gap: "8px" }}>
          <div style={{ display: "flex", "align-items": "center", gap: "6px", "font-size": "12px", "font-weight": 600 }}>
            <span>✦ Ask AI</span>
            <Show when={providers().length > 0}>
              <select
                class="input-sm"
                style={{ "font-size": "11px", padding: "2px 6px" }}
                value={connection()}
                onChange={(e) => setConnection(e.currentTarget.value)}
              >
                <For each={providers()}>
                  {(c) => (
                    <option value={c.name}>
                      {c.name} ({c.default_model})
                    </option>
                  )}
                </For>
              </select>
            </Show>
          </div>
          <div style={{ display: "flex", "align-items": "center", gap: "4px" }}>
            <Show when={props.onOpenAiSettings}>
              <button type="button" class="btn-ghost xs" onClick={() => props.onOpenAiSettings?.()}>
                Settings
              </button>
            </Show>
            <button type="button" class="btn-ghost xs" onClick={props.onClose} aria-label="Close AI bar">
              ✕
            </button>
          </div>
        </div>

        <Show
          when={providers().length > 0}
          fallback={
            <div style={{ display: "flex", "align-items": "center", "justify-content": "space-between", gap: "8px" }}>
              <span class="muted" style={{ "font-size": "12px" }}>
                No AI provider connected yet. Connect Ollama/LM Studio, Claude, OpenAI, or Gemini.
              </span>
              <Show when={props.onOpenAiSettings}>
                <button type="button" class="btn-primary xs" onClick={() => props.onOpenAiSettings?.()}>
                  Connect AI…
                </button>
              </Show>
            </div>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
            style={{ display: "flex", gap: "6px" }}
          >
            <input
              ref={inputRef}
              type="text"
              class="input-sm"
              style={{ flex: 1, "font-size": "12.5px" }}
              value={prompt()}
              disabled={busy()}
              placeholder={
                props.selectedText.trim()
                  ? "Tell AI what to do with the selected text…"
                  : "Ask AI to write, brainstorm, summarize, or extract tasks…"
              }
              onInput={(e) => setPrompt(e.currentTarget.value)}
            />
            <button type="submit" class="btn-primary xs" disabled={busy() || (!prompt().trim() && !mode())}>
              {busy() ? "Generating…" : "Run"}
            </button>
          </form>

          <div style={{ display: "flex", "flex-wrap": "wrap", gap: "4px" }}>
            <For each={AI_PRESETS}>
              {(preset) => (
                <button
                  type="button"
                  class={mode() === preset.mode ? "btn-primary xs" : "btn-ghost xs"}
                  style={{
                    "font-size": "11px",
                    border: "1px solid var(--border)",
                    "border-radius": "999px",
                    padding: "2px 8px",
                  }}
                  disabled={busy()}
                  onClick={() => {
                    setMode(preset.mode);
                    void run(preset.mode, prompt().trim() || preset.prompt);
                  }}
                >
                  {preset.label}
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show when={error()}>
          <div style={{ color: "var(--danger, #dc2626)", "font-size": "12px" }}>{error()}</div>
        </Show>

        <Show when={result()}>
          <div
            style={{
              padding: "8px 10px",
              "border-radius": "8px",
              border: "1px solid var(--border)",
              background: "var(--surface-2, var(--bg-soft))",
              "font-size": "12.5px",
              "line-height": 1.5,
              "white-space": "pre-wrap",
              "max-height": "260px",
              "overflow-y": "auto",
            }}
          >
            {result()}
          </div>
          <div style={{ display: "flex", "align-items": "center", "justify-content": "space-between", gap: "6px" }}>
            <span class="muted" style={{ "font-size": "11px" }}>
              {resultModel() ? `Generated by ${resultModel()}` : ""}
            </span>
            <div style={{ display: "flex", gap: "6px" }}>
              <button type="button" class="btn-ghost xs" disabled={busy()} onClick={() => void run()}>
                Retry
              </button>
              <Show when={props.selectedText.trim().length > 0}>
                <button
                  type="button"
                  class="btn-primary xs"
                  onClick={() => {
                    props.onInsert(result(), true);
                    props.onClose();
                  }}
                >
                  Replace selection
                </button>
              </Show>
              <button
                type="button"
                class={props.selectedText.trim().length > 0 ? "btn-ghost xs" : "btn-primary xs"}
                onClick={() => {
                  props.onInsert(result(), false);
                  props.onClose();
                }}
              >
                Insert below
              </button>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}
