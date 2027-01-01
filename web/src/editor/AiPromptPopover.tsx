import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import type { AiCompleteInput, AiProviderConnection, AiProvidersResponse, AiResponse } from "../api";
import { resolveSelectedAiConnection } from "../askVaultHelpers";
import { IconX } from "../Icons";

export type InlineAiMode = NonNullable<AiCompleteInput["mode"]>;

export interface AiPromptPopoverProps {
  open: boolean;
  initialMode?: InlineAiMode;
  selectedText: string;
  surroundingContext: string;
  onLoadProviders: () => Promise<AiProvidersResponse>;
  onRunAi: (input: AiCompleteInput & { signal?: AbortSignal }) => Promise<AiResponse>;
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
  const [loadingProviders, setLoadingProviders] = createSignal(false);
  const [connection, setConnection] = createSignal("");
  const [mode, setMode] = createSignal<InlineAiMode>("");
  const [prompt, setPrompt] = createSignal("");
  const [result, setResult] = createSignal("");
  const [resultModel, setResultModel] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;
  let abortCtrl: AbortController | null = null;
  let loadSeq = 0;

  const stopRun = (showCancelled = false) => {
    if (!abortCtrl) return;
    abortCtrl.abort();
    abortCtrl = null;
    setBusy(false);
    if (showCancelled) setError("Generation cancelled");
  };

  onCleanup(() => {
    abortCtrl?.abort();
    abortCtrl = null;
  });

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) {
        loadSeq += 1;
        stopRun();
        setLoadingProviders(false);
        return;
      }
      setMode(props.initialMode ?? "");
      setResult("");
      setError("");
      setPrompt("");
      const seq = ++loadSeq;
      setLoadingProviders(true);
      void (async () => {
        try {
          const res = await props.onLoadProviders();
          if (seq !== loadSeq) return;
          setProviders(res.connections ?? []);
          setConnection(resolveSelectedAiConnection(connection(), res));
        } catch {
          if (seq !== loadSeq) return;
          setProviders([]);
          setConnection("");
        } finally {
          if (seq === loadSeq) {
            setLoadingProviders(false);
          }
        }
      })();
    },
  );

  // Focus the prompt input reactively once providers have loaded and <input> is mounted.
  createEffect(
    () => [props.open, loadingProviders(), providers().length > 0] as const,
    ([isOpen, loading, hasProviders]) => {
      if (!isOpen || loading || !hasProviders) return;
      queueMicrotask(() => {
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => inputRef?.focus());
        } else {
          inputRef?.focus();
        }
      });
    },
  );

  const run = async (overrideMode?: InlineAiMode, overridePrompt?: string) => {
    const m = overrideMode ?? mode();
    const p = (overridePrompt ?? prompt()).trim();
    const ctx = props.selectedText.trim() || props.surroundingContext.trim();
    if (!p && !m) return;
    abortCtrl?.abort();
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    setBusy(true);
    setError("");
    try {
      const res = await props.onRunAi({
        connection: connection() || undefined,
        mode: m,
        prompt: p || AI_PRESETS.find((x) => x.mode === m)?.prompt || "",
        context: ctx,
        signal: ctrl.signal,
      });
      if (abortCtrl !== ctrl || ctrl.signal.aborted) return;
      if (!res.ok) {
        setError(res.error || "AI request failed");
      } else {
        setResult(res.text || res.answer || "");
        setResultModel(res.model || "");
      }
    } catch (err) {
      if (abortCtrl !== ctrl) return;
      const aborted =
        ctrl.signal.aborted ||
        (typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError");
      if (aborted) {
        setError("Generation cancelled");
      } else {
        setError(err instanceof Error ? err.message : "Could not reach AI provider");
      }
    } finally {
      if (abortCtrl === ctrl) {
        abortCtrl = null;
        setBusy(false);
      }
    }
  };

  return (
    <Show when={props.open}>
      <div
        class="ai-inline-bar"
        style={{
          margin: "8px 0 12px",
          padding: "10px 12px",
          "border-radius": "8px",
          border: "1px solid var(--border-strong)",
          background: "var(--popover)",
          "box-shadow": "0 10px 30px var(--shadow)",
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
                class="input compact"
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
            <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close AI bar">
              <IconX size={14} />
            </button>
          </div>
        </div>

        <Show
          when={providers().length > 0}
          fallback={
            <Show
              when={!loadingProviders()}
              fallback={
                <div class="muted" role="status" style={{ "font-size": "12px", padding: "2px 0" }}>
                  Checking AI providers…
                </div>
              }
            >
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
            </Show>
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
              ref={(el) => {
                inputRef = el;
                if (props.open && !loadingProviders()) {
                  queueMicrotask(() => el.focus());
                }
              }}
              type="text"
              class="input compact"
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
            <Show
              when={busy()}
              fallback={
                <button type="submit" class="btn-primary xs" disabled={!prompt().trim() && !mode()}>
                  Run
                </button>
              }
            >
              <button type="button" class="btn-ghost xs" onClick={() => stopRun(true)} title="Cancel AI generation">
                Stop
              </button>
            </Show>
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
              background: "var(--surface-raised)",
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
