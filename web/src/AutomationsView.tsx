import "./styles/07-modals.css";
import "./styles/08-settings.css";
import { createEffect, createSignal, For, Show } from "solid-js";
import type { AutomationRun } from "./api";
import {
  needsReportFilename,
  needsToken,
  RUN_FILENAME_KEY,
  RUN_TOKEN_KEY,
  type Automation,
  type ReportOption,
} from "./automations/model";
import { InputField, inputDefaults, missingRequired, TokenField } from "./automations/fields";
import { backdropCloser, useDialogA11y } from "./modals/backdropCloser";
import { IconPlay } from "./Icons";

export type { ReportOption } from "./automations/model";
export { AutomationEditorModal, type AutomationEditorProps } from "./automations/AutomationEditorModal";
export { AutomationsPage, PageAutomations, type AutomationsPageProps } from "./automations/AutomationsPage";

/* --- Run prompt (inputs asked for before a manual run) --- */

export function RunAutomationModal(props: {
  automation: Automation;
  itemCount?: number;
  reports?: ReportOption[];
  onClose: () => void;
  onRun: (inputs: Record<string, string>) => Promise<unknown>;
}) {
  const [vals, setVals] = createSignal<Record<string, string>>(inputDefaults(props.automation));
  const [token, setToken] = createSignal("");
  const [filename, setFilename] = createSignal("");
  const [running, setRunning] = createSignal(false);
  const [error, setError] = createSignal("");
  let dialogRef: HTMLFormElement | undefined;
  useDialogA11y(() => dialogRef);

  const askFilename = () => needsReportFilename(props.automation);
  const defaultReportLabel = () => {
    const step = props.automation.steps.find((s) => s.kind === "generate_report" && !(s.filename ?? "").trim());
    if (!step?.reportId || !props.reports) return "";
    return props.reports.find((r) => r.id === step.reportId)?.name ?? "";
  };

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    const missing = missingRequired(props.automation, vals());
    if (missing) {
      setError(`“${missing}” is required`);
      return;
    }
    if (needsToken(props.automation) && !token().trim()) {
      setError(`Enter the token (the value of secret.${props.automation.trigger.secret})`);
      return;
    }
    setError("");
    setRunning(true);
    try {
      const payload: Record<string, string> = { ...vals() };
      if (needsToken(props.automation)) payload[RUN_TOKEN_KEY] = token().trim();
      if (askFilename() && filename().trim()) payload[RUN_FILENAME_KEY] = filename().trim();
      await props.onRun(payload);
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run automation.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <form
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label={props.automation.name}
        style="max-width: 480px"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <div>
            <h3 style="display: inline-flex; align-items: center; gap: 6px"><IconPlay size={14} /> {props.automation.name}</h3>
            <Show when={(props.itemCount ?? 0) > 1}>
              <div class="subtle-tag" style="margin-top: 4px; width: fit-content">
                Applies to {props.itemCount} selected items
              </div>
            </Show>
            <Show when={props.automation.description}>
              <div class="muted" style="margin-top: 2px">
                {props.automation.description}
              </div>
            </Show>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose}>
            ×
          </button>
        </div>
        <For each={props.automation.inputs}>
          {(inp, idx) => (
            <InputField input={inp} autofocus={idx() === 0} value={vals()[inp.id] ?? ""} onInput={(v) => setVals((prev) => ({ ...prev, [inp.id]: v }))} />
          )}
        </For>
        <Show when={askFilename()}>
          <label class="field">
            <span>
              Filename <span class="muted">(optional)</span>
            </span>
            <input
              class="input"
              type="text"
              autofocus={props.automation.inputs.length === 0}
              value={filename()}
              placeholder={
                defaultReportLabel()
                  ? `Default: ${defaultReportLabel()}`
                  : "Leave blank to use the report's name"
              }
              onInput={(e) => setFilename(e.currentTarget.value)}
            />
          </label>
        </Show>
        <Show when={needsToken(props.automation)}>
          <TokenField secret={props.automation.trigger.secret ?? ""} value={token()} onInput={setToken} />
        </Show>
        <Show when={error()}>
          <div class="error-banner">{error()}</div>
        </Show>
        <div class="modal-footer">
          <button type="button" class="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="btn primary" disabled={running()}>
            {running() ? "Running…" : "Run"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* --- Standalone form (#form=<automationId>) --- */

export function AutomationFormView(props: {
  automation: Automation | null;
  workspaceName: string;
  fileUrl?: (url: string) => string;
  onSubmit: (a: Automation, inputs: Record<string, string>) => Promise<AutomationRun | null>;
  onBackToWorkspace: () => void;
}) {
  const [vals, setVals] = createSignal<Record<string, string>>(props.automation ? inputDefaults(props.automation) : {});
  const [submitting, setSubmitting] = createSignal(false);
  const [result, setResult] = createSignal<AutomationRun | null>(null);
  const [error, setError] = createSignal("");
  // A link opened directly (#form=ID) renders before the blocks load: fill in
  // the defaults once the automation arrives, keeping anything already typed.
  let defaultsFor: number | null = props.automation?.id ?? null;
  createEffect(
    () => props.automation,
    (a) => {
      if (!a || defaultsFor === a.id) return;
      defaultsFor = a.id;
      setVals((prev) => ({ ...inputDefaults(a), ...prev }));
    },
  );
  const linkToken = (() => {
    try {
      return new URLSearchParams(window.location.search).get("token") ?? "";
    } catch {
      return "";
    }
  })();
  const [token, setToken] = createSignal(linkToken);
  const askToken = () => Boolean(props.automation && needsToken(props.automation) && !linkToken);

  async function handleSubmit(ev: SubmitEvent) {
    ev.preventDefault();
    const a = props.automation;
    if (!a) return;
    const missing = missingRequired(a, vals());
    if (missing) {
      setError(`“${missing}” is required`);
      return;
    }
    if (needsToken(a) && !token().trim()) {
      setError("This form needs its token: open it from the full link, or enter the token.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const run = await props.onSubmit(a, needsToken(a) ? { ...vals(), [RUN_TOKEN_KEY]: token().trim() } : vals());
      if (run) setResult(run);
      else setError("The form could not be sent. Try again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The form could not be sent. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    setResult(null);
    setVals(props.automation ? inputDefaults(props.automation) : {});
  }

  return (
    <div class="intake-shell">
      <div class="intake-topbar">
        <button type="button" class="ghost-tool" onClick={props.onBackToWorkspace}>
          ← Back to {props.workspaceName || "vault"}
        </button>
      </div>
      <div class="intake-card">
        <Show
          when={props.automation}
          fallback={
            <div class="empty-state">
              <div>Form not found.</div>
              <div class="muted">Its automation may have been deleted.</div>
              <button type="button" class="btn primary" onClick={props.onBackToWorkspace}>
                Back to workspace
              </button>
            </div>
          }
        >
          {(a) => (
            <Show
              when={!result()}
              fallback={
                <div class="intake-success">
                  <div class={result()!.status === "ok" ? "npill npill-green" : "npill npill-red"}>{result()!.status === "ok" ? "✓ Sent" : "✕ Failed"}</div>
                  <h2>{a().name}</h2>
                  <p class="muted">{result()!.summary}</p>
                  <Show when={result()!.steps.some((st) => Boolean(st.file))}>
                    <div class="row" style="gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 6px">
                      <For each={result()!.steps.filter((st) => Boolean(st.file))}>
                        {(st) => {
                          const href = () =>
                            props.fileUrl ? props.fileUrl(st.file!.url) : st.file!.url;
                          return (
                            <>
                              <a class="btn compact primary" href={href()} download={st.file!.filename}>
                                ↓ Download {st.file!.filename}
                              </a>
                              <a
                                class="btn compact"
                                href={href()}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                ↗ Open
                              </a>
                            </>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                  <div class="row" style="gap: 10px; margin-top: 8px">
                    <button type="button" class="btn primary" onClick={reset}>
                      Send another
                    </button>
                    <button type="button" class="btn" onClick={props.onBackToWorkspace}>
                      Open workspace
                    </button>
                  </div>
                </div>
              }
            >
              <form class="intake-form" onSubmit={(e) => void handleSubmit(e)}>
                <div class="intake-head">
                  <h1>{a().name}</h1>
                  <Show when={a().description}>
                    <p class="muted">{a().description}</p>
                  </Show>
                </div>
                <Show when={!a().enabled}>
                  <div class="error-banner">This form is paused.</div>
                </Show>
                <For each={a().inputs}>
                  {(inp, idx) => (
                    <InputField input={inp} autofocus={idx() === 0} value={vals()[inp.id] ?? ""} onInput={(v) => setVals((prev) => ({ ...prev, [inp.id]: v }))} />
                  )}
                </For>
                <Show when={askToken()}>
                  <TokenField secret={a().trigger.secret ?? ""} value={token()} onInput={setToken} />
                </Show>
                <Show when={error()}>
                  <div class="error-banner">{error()}</div>
                </Show>
                <div class="row" style="justify-content: flex-end; margin-top: 6px">
                  <button type="submit" class="btn primary" disabled={submitting() || !a().enabled}>
                    {submitting() ? "Sending…" : "Submit"}
                  </button>
                </div>
              </form>
            </Show>
          )}
        </Show>
      </div>
    </div>
  );
}
