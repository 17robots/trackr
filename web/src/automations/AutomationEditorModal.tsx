import { createMemo, createSignal, createStore, For, onSettled, Show, snapshot } from "solid-js";
import {
  blankAutomation,
  blankStep,
  DAY_KEYS,
  describeRule,
  itemTrigger,
  misplacedSecretSteps,
  reportStepIssues,
  secretRefs,
  STEP_META,
  templateVars,
  TRIGGER_META,
  type Automation,
  type AutomationDraft,
  type AutomationRunPerm,
  type AutomationStep,
  type AutomationTrigger,
  type InputType,
  type ProviderEventPreset,
  type ReportOption,
  type ScheduleEvery,
  type StepKind,
  type TriggerKind,
} from "./model";
import { formatRunPermLabel, isVaultOwner, resolvePagePolicy } from "../app/access";
import { IconLock, renderUiIcon } from "../Icons";
import { writeClipboardText } from "../clipboardText";
import { Select, TextField, type PickOption } from "./fields";
import { fromEditorState, fromEditStep, slug, syncReportParamsToInputs, toEditorState, toEditStep, toPairs, uid, validate, type EditorState, type EditStep } from "./editorState";
import { StepFields } from "./StepFields";
import { FilterRows, PreviewMatches, ScopePicker } from "./FilterRows";
import { backdropCloser, isEditableElement, useDialogA11y } from "../modals/backdropCloser";
import type { ConnectionInfo, ConnectionInputDef, ConnectionOutputDef, IntegrationPackInfo, MatchPreview, TrackrNode } from "../api";
import { findInputKind } from "./providerCatalog";

export interface AutomationEditorProps {
  initial: Automation | null;
  initialDraft?: AutomationDraft | null;
  hostContainerId?: number;
  allNodes?: TrackrNode[];
  containers: PickOption[];
  collections: PickOption[];
  models: string[];
  secrets: string[];
  connections?: string[];
  connectionInfos?: ConnectionInfo[];
  integrationPacks?: IntegrationPackInfo[];
  connectionInputs?: ConnectionInputDef[];
  connectionOutputs?: ConnectionOutputDef[];
  /** Reports the generate_report step can render; this page's first. */
  reports: ReportOption[];
  /** Pages a report file can be attached to. */
  pages: PickOption[];
  /** Collection blocks (value: block id) a trigger or step can pick pages from. */
  collectionBlocks: PickOption[];
  /** Field names filters can read. */
  fields: string[];
  /** The pages a scope and filters pick now (read only). */
  preview: (spec: Record<string, unknown>) => Promise<MatchPreview>;
  onClose: () => void;
  onSave: (draft: AutomationDraft, existing: Automation | null) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function AutomationEditorModal(props: AutomationEditorProps) {
  const [s, setS] = createStore<EditorState>(toEditorState(props.initial ?? props.initialDraft ?? blankAutomation()));
  const savedSnapshot = JSON.stringify(fromEditorState(snapshot(s)));
  const [error, setError] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [confirmClose, setConfirmClose] = createSignal(false);
  let formEl: HTMLFormElement | undefined;
  const inheritedAutoPolicy = () =>
    resolvePagePolicy(props.initial?.containerId ?? props.hostContainerId, props.allNodes);
  const inheritedRunSummary = () => {
    const pol = inheritedAutoPolicy();
    if (pol.policy?.automation.enabled && pol.sourceNode) {
      return `Inherit from ${pol.sourceNode.title} (${formatRunPermLabel(pol.policy.automation.run, pol.policy.automation.users)})`;
    }
    return "Inherit from page (Editors & owners)";
  };
  const [permOpen, setPermOpen] = createSignal(
    s.runPerm !== "inherit" || Boolean(inheritedAutoPolicy().policy?.automation.enabled),
  );

  const asksInputs = () => s.trigger.kind === "manual" || s.trigger.kind === "form" || s.trigger.kind === "webhook";
  /** A page starts every run (steps can act on it). */
  const itemScoped = () => itemTrigger(s.trigger.kind) || (s.trigger.kind === "manual" && Boolean(s.trigger.pageContext));
  /** The trigger's own scope pickers (container, collection tag, model). */
  const eventScoped = () => s.trigger.kind === "item_created" || s.trigger.kind === "prop_changed";
  const [onlyIfOpen, setOnlyIfOpen] = createSignal(
    ((props.initial ?? props.initialDraft)?.trigger.filters?.length ?? 0) > 0,
  );
  const ruleNames = {
    page: (id: number) => props.containers.find((c) => c.value === String(id))?.label ?? props.pages.find((c) => c.value === String(id))?.label,
    collectionBlock: (id: number) => props.collectionBlocks.find((c) => c.value === String(id))?.label,
  };

  const anywhere = (label: string): PickOption[] => [{ value: "", label }];
  const pageOptions = (empty: string) => [...anywhere(empty), ...props.containers];
  const collectionOptions = () => [...anywhere("Any collection"), ...props.collections];
  const modelOptions = () => [...anywhere("Any model"), ...props.models.map((m) => ({ value: m, label: m }))];

  // Read the store itself (not snapshot(), which does not track) so these follow every edit.
  const liveDraft = createMemo(() => fromEditorState(s));
  const isDirty = () => JSON.stringify(liveDraft()) !== savedSnapshot;

  function requestClose() {
    if (saving()) return;
    if (isDirty()) {
      setConfirmClose(true);
      formEl?.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      props.onClose();
    }
  }

  useDialogA11y(() => formEl);

  // Escape in a field only leaves the field; elsewhere it closes (asking first when there are unsaved edits).
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      if (confirmClose()) {
        setConfirmClose(false);
        return;
      }
      const active = document.activeElement;
      if (isEditableElement(active) && formEl?.contains(active)) {
        active.blur();
        return;
      }
      requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const ruleSummary = createMemo(() => describeRule(liveDraft(), ruleNames));

  const missingSecrets = createMemo(() => {
    const used = new Set<string>(secretRefs(JSON.stringify(liveDraft().steps)));
    if (s.trigger.secret) used.add(s.trigger.secret);
    return [...used].filter((n) => !props.secrets.includes(n));
  });

  const misplacedSecrets = createMemo(() => misplacedSecretSteps(liveDraft().steps));

  const vars = createMemo(() => {
    const draft = liveDraft();
    const hasCreated = draft.steps.some((st) => st.kind === "create_item");
    const hasReport = draft.steps.some((st) => st.kind === "generate_report");
    return templateVars(draft, hasCreated, hasReport);
  });

  /** Report steps whose report, or one of its params, was removed since. */
  const reportWarnings = createMemo(() =>
    liveDraft().steps.flatMap((st, i) =>
      st.kind === "generate_report" ? reportStepIssues(st, props.reports, itemScoped()).warnings.map((w) => `Step ${i + 1}: ${w}.`) : [],
    ),
  );

  function setTrigger(fn: (t: AutomationTrigger) => void) {
    setS((st) => {
      fn(st.trigger);
      // Without an item trigger (or manual page-button context) there is no "item that started the run".
      if (!itemTrigger(st.trigger.kind) && !(st.trigger.kind === "manual" && st.trigger.pageContext)) {
        for (const step of st.steps) {
          const targeted = step.kind === "update_item" || step.kind === "trash_item" || step.kind === "move_item";
          if (targeted && (step.target ?? "item") === "item") step.target = "created";
          if (step.kind === "generate_report" && step.saveTo === "item") step.saveTo = "download";
        }
      }
    });
  }

  /** "Inside the page step N creates" choices for step i. */
  const stepPages = (i: number): PickOption[] =>
    s.steps
      .slice(0, i)
      .map((st, j) => ({ st, j }))
      .filter(({ st }) => st.kind === "create_item")
      .map(({ j }) => ({ value: `step:${j + 1}`, label: `The page step ${j + 1} creates` }));

  function setStep(i: number, fn: (st: EditStep) => void) {
    setS((st) => {
      fn(st.steps[i]);
    });
  }

  function addStep(kind: StepKind) {
    setS((st) => {
      const step = blankStep(kind);
      if (kind === "update_item" || kind === "trash_item" || kind === "move_item") {
        step.target = itemScoped() ? "item" : "created";
      }
      if (kind === "create_item" && asksInputs() && st.inputs.length > 0) step.title = `{{input.${st.inputs[0].id}}}`;
      if (kind === "generate_report" && itemScoped()) step.saveTo = "item";
      st.steps.push(toEditStep(step));
    });
  }

  function moveStep(i: number, by: number) {
    setS((st) => {
      const j = i + by;
      if (j < 0 || j >= st.steps.length) return;
      const [x] = st.steps.splice(i, 1);
      st.steps.splice(j, 0, x);
    });
  }

  function applyPreset(i: number, patch: Partial<AutomationStep>) {
    setStep(i, (st) => {
      const e = toEditStep({ ...fromEditStep(st), ...patch } as AutomationStep);
      Object.assign(st, { ...e, uid: st.uid });
      if (!patch.headers) st.headers = [];
      if (!patch.props) st.props = [];
      if (patch.props) st.props = toPairs(patch.props);
      if (patch.headers) st.headers = patch.headers.map((h) => ({ k: h.name, v: h.value }));
    });
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    const draft = fromEditorState(snapshot(s));
    const problem = validate(draft, props.reports);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setSaving(true);
    try {
      if (await props.onSave(draft, props.initial)) props.onClose();
    } finally {
      setSaving(false);
    }
  }

  function copyVar(v: string) {
    void writeClipboardText(`{{${v}}}`).then((ok) => props.onNotify(ok ? `Copied {{${v}}}` : "The browser blocked clipboard access"));
  }

  const secretOptions = () => [...anywhere("No token (anyone with the link)"), ...props.secrets.map((n) => ({ value: n, label: `secret.${n}` }))];

  return (
    <div class="modal-backdrop" {...backdropCloser(requestClose)}>
      <form
        ref={formEl}
        class="modal model-editor-modal auto-editor"
        role="dialog"
        aria-modal="true"
        aria-label={props.initial ? `Edit ${props.initial.name}` : "New automation"}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <Show when={confirmClose()}>
          <div class="auto-confirm-close row" role="alertdialog">
            <span style="flex: 1">This automation has unsaved changes. Close without saving?</span>
            <button type="button" class="btn compact" onClick={() => setConfirmClose(false)}>
              Keep editing
            </button>
            <button type="button" class="btn compact danger" onClick={() => props.onClose()}>
              Discard changes
            </button>
          </div>
        </Show>
        <div class="modal-head">
          <h3>{props.initial ? `Edit “${props.initial.name}”` : "New automation"}</h3>
          <button type="button" class="icon-btn" title="Close" onClick={requestClose}>
            ×
          </button>
        </div>

        <div class="model-identity-grid">
          <TextField label="Name" value={s.name} placeholder="e.g. Triage new bugs" onInput={(v) => setS((st) => void (st.name = v))} />
          <TextField label="Description" hint="optional" value={s.description} onInput={(v) => setS((st) => void (st.description = v))} />
        </div>

        {/* WHEN */}
        <div class="auto-section">
          <div class="auto-section-head">
            <span class="auto-section-title">When</span>
            <label class="req-toggle">
              <input type="checkbox" checked={s.enabled} onChange={(e) => setS((st) => void (st.enabled = e.currentTarget.checked))} />
              <span>On</span>
            </label>
          </div>
          <div class="auto-choice-grid">
            <For each={Object.keys(TRIGGER_META) as TriggerKind[]}>
              {(k) => (
                <button
                  type="button"
                  class={s.trigger.kind === k ? "auto-choice active" : "auto-choice"}
                  onClick={() => setTrigger((t) => void (t.kind = k))}
                >
                  <span class="auto-choice-icon">{renderUiIcon(TRIGGER_META[k].icon, 13)}</span>
                  <span>{TRIGGER_META[k].label}</span>
                </button>
              )}
            </For>
          </div>
          <div class="muted auto-hint">{TRIGGER_META[s.trigger.kind].hint}</div>

          <Show when={s.trigger.kind === "manual"}>
            <label class="req-toggle auto-direct-toggle">
              <input
                type="checkbox"
                checked={Boolean(s.trigger.pageContext)}
                onChange={(e) => setTrigger((t) => void (t.pageContext = e.currentTarget.checked || undefined))}
              />
              <span>Acts on the page its button lives on (enables “this page” and {"{{item.*}}"})</span>
            </label>
          </Show>

          <Show when={s.trigger.kind === "manual" || s.trigger.kind === "form"}>
            <div class="perm-inline-box" style="margin-top: 8px">
              <div class="perm-collapsible-head">
                <div class="row" style="gap: 6px; flex-wrap: wrap">
                  <span style="font-size: 12px; font-weight: 500; display: inline-flex; align-items: center; gap: 5px"><IconLock size={12} /> Run permissions</span>
                  <span class={s.runPerm !== "inherit" ? "npill npill-purple" : "subtle-tag"}>
                    {s.runPerm === "inherit"
                      ? inheritedRunSummary()
                      : `Custom · ${formatRunPermLabel(s.runPerm, s.runUsersText.split(","))}`}
                  </span>
                </div>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => setPermOpen(!permOpen())}
                >
                  {permOpen() ? "Hide" : "Customize…"}
                </button>
              </div>
              <Show when={permOpen()}>
                <div class="field-grid" style="margin-top: 8px">
                  <Select
                    label="Who can run this"
                    hint={isVaultOwner() ? "enforced by server" : "vault owners only"}
                    value={s.runPerm}
                    options={[
                      { value: "inherit", label: inheritedRunSummary() },
                      { value: "editors", label: "Editors & owners (override)" },
                      { value: "owners", label: "Owners only" },
                      { value: "viewers", label: "Everyone (including viewers)" },
                      { value: "users", label: "Specific users…" },
                    ]}
                    onChange={(v) => {
                      if (!isVaultOwner()) return;
                      setS((st) => void (st.runPerm = v as AutomationRunPerm));
                    }}
                  />
                  <Show when={s.runPerm === "users"}>
                    <TextField
                      label="Allowed usernames"
                      hint="comma-separated"
                      value={s.runUsersText}
                      placeholder="alice, bob"
                      onInput={(v) => {
                        if (!isVaultOwner()) return;
                        setS((st) => void (st.runUsersText = v));
                      }}
                    />
                  </Show>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={eventScoped()}>
            <div class="field-grid">
              <Select
                label="Only pages in"
                value={String(s.trigger.containerId ?? "")}
                options={pageOptions("Anywhere")}
                onChange={(v) => setTrigger((t) => void (t.containerId = v ? Number(v) : undefined))}
              />
              <Select label="Collection" value={s.trigger.collection ?? ""} options={collectionOptions()} onChange={(v) => setTrigger((t) => void (t.collection = v || undefined))} />
              <Select label="Model" value={s.trigger.model ?? ""} options={modelOptions()} onChange={(v) => setTrigger((t) => void (t.model = v || undefined))} />
            </div>
            <Show when={s.trigger.containerId}>
              <label class="req-toggle auto-direct-toggle">
                <input type="checkbox" checked={Boolean(s.trigger.directChildren)} onChange={(e) => setTrigger((t) => void (t.directChildren = e.currentTarget.checked || undefined))} />
                <span>Only pages directly in it (not deeper)</span>
              </label>
            </Show>
          </Show>
          <Show when={s.trigger.kind === "items_match"}>
            <div class="field-grid">
              <ScopePicker
                scope={s.trigger}
                collectionBlocks={props.collectionBlocks}
                pages={props.containers}
                label="Pages from"
                anyLabel="Any page"
                set={(fn) => setTrigger((t) => fn(t))}
              />
            </div>
            <div class="auto-subhead">Pages that match</div>
            <FilterRows
              rows={s.trigger.filters ?? []}
              fields={props.fields}
              addLabel="Filter"
              set={(fn) =>
                setTrigger((t) => {
                  if (!t.filters) t.filters = [];
                  fn(t.filters);
                })
              }
            />
            <label class="req-toggle auto-direct-toggle">
              <input type="checkbox" checked={Boolean(s.trigger.runExisting)} onChange={(e) => setTrigger((t) => void (t.runExisting = e.currentTarget.checked))} />
              <span>Also run for pages that match now</span>
            </label>
            <div class="muted auto-hint">Off: pages that already match when you save are noted and skipped; it runs for pages that start matching from now on.</div>
            <PreviewMatches spec={() => ({ ...liveDraft().trigger })} preview={props.preview} />
          </Show>
          <Show when={s.trigger.kind === "prop_changed"}>
            <div class="field-grid">
              <TextField label="Property" hint="empty = any" value={s.trigger.prop ?? ""} placeholder="status" onInput={(v) => setTrigger((t) => void (t.prop = v))} />
              <TextField label="Changes to" hint="optional, any case" value={s.trigger.to ?? ""} placeholder="any value" onInput={(v) => setTrigger((t) => void (t.to = v))} />
            </div>
          </Show>
          <Show when={s.trigger.kind === "schedule"}>
            <div class="field-grid">
              <Select
                label="Repeat"
                value={s.trigger.every ?? "day"}
                options={[
                  { value: "minutes", label: "Every few minutes" },
                  { value: "hour", label: "Every hour" },
                  { value: "day", label: "Every day" },
                  { value: "week", label: "On chosen weekdays" },
                ]}
                onChange={(v) =>
                  setTrigger((t) => {
                    t.every = v as ScheduleEvery;
                    t.at = v === "hour" ? "0" : "09:00";
                  })
                }
              />
              <Show when={s.trigger.every === "minutes"}>
                <TextField label="Minutes" hint="5 or more" type="number" value={String(s.trigger.interval ?? 60)} onInput={(v) => setTrigger((t) => void (t.interval = Number(v)))} />
              </Show>
              <Show when={s.trigger.every === "hour"}>
                <TextField label="Minutes past the hour" type="number" value={s.trigger.at ?? "0"} onInput={(v) => setTrigger((t) => void (t.at = v))} />
              </Show>
              <Show when={(s.trigger.every ?? "day") === "day" || s.trigger.every === "week"}>
                <TextField label="At" type="time" value={s.trigger.at ?? "09:00"} onInput={(v) => setTrigger((t) => void (t.at = v))} />
              </Show>
            </div>
            <Show when={s.trigger.every === "week"}>
              <div class="auto-days">
                <For each={DAY_KEYS}>
                  {(d) => {
                    const on = () => (s.trigger.days ?? "").split(",").includes(d);
                    return (
                      <button
                        type="button"
                        class={on() ? "auto-day active" : "auto-day"}
                        onClick={() =>
                          setTrigger((t) => {
                            const set = new Set((t.days ?? "").split(",").filter(Boolean));
                            if (set.has(d)) set.delete(d);
                            else set.add(d);
                            t.days = DAY_KEYS.filter((x) => set.has(x)).join(",");
                          })
                        }
                      >
                        {d}
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
            <div class="muted auto-hint">Times use this computer's time zone, as the server sees it.</div>
          </Show>
          <Show when={s.trigger.kind === "connection_event"}>
            {(() => {
              const savedInputs = () => props.connectionInputs ?? [];
              const activeSavedInput = () =>
                s.trigger.inputId ? savedInputs().find((x) => x.id === s.trigger.inputId) : undefined;
              const pickerValue = () =>
                s.trigger.inputId ? `saved:${s.trigger.inputId}` : (s.trigger.providerEvent ?? "outlook_calendar");
              return (
                <>
                  <div class="obs-props" style="margin: 4px 0 8px">
                    <div class="obs-prop-row">
                      <div class="obs-prop-key"><span class="obs-prop-ico">⇄</span><span>event_source</span></div>
                      <div class="obs-prop-val">
                        <select
                          class="obs-inline-select"
                          value={pickerValue()}
                          onChange={(e) => {
                            const v = e.currentTarget.value;
                            if (v.startsWith("saved:")) {
                              const id = Number(v.slice(6)) || undefined;
                              const found = savedInputs().find((x) => x.id === id);
                              setTrigger((t) => {
                                t.inputId = id;
                                t.connection = found?.connection_name || t.connection;
                                t.pollInterval = Number(found?.config?.pollInterval) || t.pollInterval || 15;
                              });
                            } else {
                              setTrigger((t) => {
                                t.inputId = undefined;
                                t.providerEvent = v as ProviderEventPreset;
                              });
                            }
                          }}
                        >
                          <Show when={savedInputs().length > 0}>
                            <optgroup label="Saved Inputs (Input Studio)">
                              <For each={savedInputs()}>
                                {(inp) => (
                                  <option value={`saved:${inp.id}`}>
                                    {inp.connection_name ? `${inp.connection_name} → ` : ""}{inp.name} ({findInputKind(inp.event_kind).shortLabel})
                                  </option>
                                )}
                              </For>
                            </optgroup>
                          </Show>
                          <optgroup label="Built-in Presets">
                            <option value="outlook_calendar">Outlook — Calendar event created / changed</option>
                            <option value="outlook_mail">Outlook — New inbox email</option>
                            <option value="github_issues">GitHub — Assigned issues</option>
                            <option value="custom_poll">Custom JSON endpoint (delta / poll)</option>
                          </optgroup>
                        </select>
                      </div>
                    </div>
                    <Show when={!s.trigger.inputId}>
                      <div class="obs-prop-row">
                        <div class="obs-prop-key"><span class="obs-prop-ico">⚿</span><span>connection</span></div>
                        <div class="obs-prop-val">
                          <select
                            class="obs-inline-select"
                            value={s.trigger.connection ?? ""}
                            onChange={(e) => setTrigger((t) => void (t.connection = e.currentTarget.value || undefined))}
                          >
                            <option value="">None (public endpoint)</option>
                            <For each={props.connections ?? []}>{(c) => <option value={c}>{c}</option>}</For>
                          </select>
                        </div>
                      </div>
                    </Show>
                    <div class="obs-prop-row">
                      <div class="obs-prop-key"><span class="obs-prop-ico">◷</span><span>poll_every</span></div>
                      <div class="obs-prop-val">
                        <input
                          class="obs-inline-input"
                          type="number"
                          value={String(s.trigger.pollInterval ?? 5)}
                          onInput={(e) => setTrigger((t) => void (t.pollInterval = Math.max(1, Number(e.currentTarget.value) || 5)))}
                        />
                      </div>
                    </div>
                  </div>
                  <Show when={activeSavedInput()}>
                    {(inp) => (
                      <div class="muted auto-hint" style="display: flex; flex-wrap: wrap; gap: 5px; align-items: center">
                        <span>Emitted variables:</span>
                        <For each={findInputKind(inp().event_kind).variables}>
                          {(v) => <code class="obs-tok">{`input.${v.name}`}</code>}
                        </For>
                      </div>
                    )}
                  </Show>
                  <Show when={!s.trigger.inputId && s.trigger.providerEvent === "custom_poll"}>
                    <TextField
                      label="JSON endpoint URL"
                      mono
                      value={s.trigger.pollUrl ?? ""}
                      placeholder="https://api.example.com/events"
                      onInput={(v) => setTrigger((t) => void (t.pollUrl = v))}
                    />
                    <div class="field-grid">
                      <TextField label="Records at" hint="optional" mono value={s.trigger.itemsPath ?? ""} placeholder="value" onInput={(v) => setTrigger((t) => void (t.itemsPath = v))} />
                      <TextField label="Unique id field" mono value={s.trigger.idField ?? "id"} placeholder="id" onInput={(v) => setTrigger((t) => void (t.idField = v))} />
                      <TextField label="Delta cursor path" hint="optional" mono value={s.trigger.cursorPath ?? ""} placeholder="@odata.deltaLink" onInput={(v) => setTrigger((t) => void (t.cursorPath = v))} />
                    </div>
                  </Show>
                  <label class="req-toggle auto-direct-toggle">
                    <input
                      type="checkbox"
                      checked={Boolean(s.trigger.runExisting)}
                      onChange={(e) => setTrigger((t) => void (t.runExisting = e.currentTarget.checked || undefined))}
                    />
                    <span>Also run for existing items on the first sync</span>
                  </label>
                </>
              );
            })()}
            <div class="muted auto-hint">
              Each new/changed external event runs the steps below with its fields in{" "}
              <code>{"{{input.*}}"}</code> (e.g. <code>{"{{input.Subject}}"}</code>, <code>{"{{input.From Email}}"}</code>,{" "}
              <code>{"{{input.from.emailAddress.address}}"}</code>, <code>{"{{input.webLink}}"}</code>).
            </div>
          </Show>
          <Show when={s.trigger.kind === "webhook" || s.trigger.kind === "form"}>
            <Select
              label="Require a token"
              hint="optional"
              value={s.trigger.secret ?? ""}
              options={secretOptions()}
              onChange={(v) => setTrigger((t) => void (t.secret = v || undefined))}
            />
            <Show when={s.trigger.kind === "webhook"}>
              <div class="muted auto-hint">The URL appears in the list after saving. Callers send the token as an X-Trackr-Token header or ?token=.</div>
            </Show>
          </Show>
        </div>

        <Show when={s.trigger.kind !== "items_match"}>
          <div class="auto-only-if">
            <Show
              when={onlyIfOpen() || (s.trigger.filters?.length ?? 0) > 0}
              fallback={
                <button
                  type="button"
                  class="ghost-tool"
                  onClick={() => {
                    setOnlyIfOpen(true);
                    setTrigger((t) => {
                      if (!t.filters) t.filters = [];
                      if (t.filters.length === 0) t.filters.push({ field: "", op: "is", value: "" });
                    });
                  }}
                >
                  + Only if…
                </button>
              }
            >
              <div class="auto-subhead">Only if</div>
              <FilterRows
                rows={s.trigger.filters ?? []}
                fields={props.fields}
                addLabel="Condition"
                hint={itemScoped() ? "The page that started the run must match." : "Runs only when a page matches."}
                set={(fn) =>
                  setTrigger((t) => {
                    if (!t.filters) t.filters = [];
                    fn(t.filters);
                  })
                }
              />
            </Show>
          </div>
        </Show>

        {/* ASK FOR */}
        <Show when={asksInputs()}>
          <div class="auto-section">
            <div class="auto-section-head">
              <span class="auto-section-title">{s.trigger.kind === "webhook" ? "Expect these fields" : "Ask for"}</span>
              <span class="muted">{s.trigger.kind === "form" ? "the form's fields" : "optional"}</span>
            </div>
            <Show when={s.inputs.length > 0}>
              <div class="auto-input-head" aria-hidden="true">
                <span>Label</span>
                <span>Variable</span>
                <span>Type</span>
                <span>Default / Choices</span>
                <span />
                <span />
              </div>
            </Show>
            <For each={s.inputs}>
              {(inp, i) => (
                <div class="auto-input-row">
                  <input
                    class="input compact"
                    value={inp.label}
                    placeholder="Label"
                    aria-label="Field label"
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      setS((st) => {
                        st.inputs[i()].label = v;
                        if (!st.inputs[i()].idTouched) st.inputs[i()].id = slug(v);
                      });
                    }}
                  />
                  <input
                    class="input compact mono-input"
                    value={inp.id}
                    placeholder="variable_id"
                    aria-label="Variable name"
                    title="Use it in steps as {{input.<name>}}"
                    onInput={(e) => {
                      const v = e.currentTarget.value.replace(/[^A-Za-z0-9_]/g, "_");
                      setS((st) => {
                        st.inputs[i()].id = v;
                        st.inputs[i()].idTouched = true;
                      });
                    }}
                  />
                  <select class="input compact" aria-label="Field type" value={inp.type} onChange={(e) => setS((st) => void (st.inputs[i()].type = e.currentTarget.value as InputType))}>
                    <option value="text">Text</option>
                    <option value="textarea">Long text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                    <option value="select">Choice</option>
                  </select>
                  <Show
                    when={inp.type === "select"}
                    fallback={
                      <input class="input compact" value={inp.default} placeholder="Default" aria-label="Default value" onInput={(e) => setS((st) => void (st.inputs[i()].default = e.currentTarget.value))} />
                    }
                  >
                    <input class="input compact" value={inp.choicesText} placeholder="Choices, comma separated" aria-label="Choices" onInput={(e) => setS((st) => void (st.inputs[i()].choicesText = e.currentTarget.value))} />
                  </Show>
                  <label class="req-toggle" title="Required">
                    <input type="checkbox" checked={inp.required} onChange={(e) => setS((st) => void (st.inputs[i()].required = e.currentTarget.checked))} />
                    <span>Req.</span>
                  </label>
                  <button type="button" class="icon-btn auto-remove-btn" title="Remove field" aria-label="Remove field" onClick={() => setS((st) => void st.inputs.splice(i(), 1))}>
                    ×
                  </button>
                </div>
              )}
            </For>
            <button
              type="button"
              class="ghost-tool"
              style="align-self: flex-start"
              onClick={() =>
                setS((st) => {
                  const first = st.inputs.length === 0;
                  st.inputs.push({ uid: uid(), id: first ? "title" : "", idTouched: false, label: first ? "Title" : "", type: "text", choicesText: "", required: first, default: "" });
                })
              }
            >
              + Field
            </button>
          </div>
        </Show>

        {/* DO */}
        <div class="auto-section">
          <div class="auto-section-head">
            <span class="auto-section-title">Do</span>
            <span class="muted">steps run in order; the first failure stops the run</span>
          </div>
          <For each={s.steps}>
            {(step, i) => (
              <div class="auto-step">
                <div class="auto-step-head">
                  <span class="auto-step-num">{i() + 1}</span>
                  <strong style="display: inline-flex; align-items: center; gap: 5px">
                    {renderUiIcon(STEP_META[step.kind].icon, 13)} {STEP_META[step.kind].label}
                  </strong>
                  <span style="flex: 1" />
                  <button type="button" class="icon-btn" title="Move up" disabled={i() === 0} onClick={() => moveStep(i(), -1)}>
                    ↑
                  </button>
                  <button type="button" class="icon-btn" title="Move down" disabled={i() === s.steps.length - 1} onClick={() => moveStep(i(), 1)}>
                    ↓
                  </button>
                  <button type="button" class="icon-btn" title="Remove step" onClick={() => setS((st) => void st.steps.splice(i(), 1))}>
                    ×
                  </button>
                </div>
                <StepFields
                  step={step}
                  itemScoped={itemScoped()}
                  asksInputs={asksInputs()}
                  stepPages={stepPages(i())}
                  collectionBlocks={props.collectionBlocks}
                  fields={props.fields}
                  preview={props.preview}
                  containers={props.containers}
                  collections={props.collections}
                  models={props.models}
                  connections={props.connections ?? []}
                  connectionInfos={props.connectionInfos}
                  integrationPacks={props.integrationPacks}
                  connectionOutputs={props.connectionOutputs ?? []}
                  reports={props.reports}
                  pages={props.pages}
                  set={(fn) => setStep(i(), fn)}
                  applyPreset={(p) => applyPreset(i(), p)}
                  onSyncReportInputs={(reportParams) => {
                    let wired = 0;
                    setS((st) => {
                      wired = syncReportParamsToInputs(st, i(), reportParams).wired;
                    });
                    if (wired > 0) {
                      props.onNotify(`Wired ${wired} report ${wired === 1 ? "param" : "params"} to "Ask for" fields`);
                    }
                  }}
                />
              </div>
            )}
          </For>
          <div class="auto-add-steps">
            <For each={Object.keys(STEP_META) as StepKind[]}>
              {(k) => (
                <button type="button" class="ghost-tool" title={STEP_META[k].hint} onClick={() => addStep(k)}>
                  + {STEP_META[k].label}
                </button>
              )}
            </For>
          </div>
          <div class="auto-vars">
            <span class="muted">Insert values with</span>
            <For each={vars()}>
              {(v) => (
                <button type="button" class="auto-var" title="Copy" onClick={() => copyVar(v)}>
                  {`{{${v}}}`}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="auto-rule-summary" data-testid="auto-rule-summary">
          {ruleSummary()}
        </div>

        <Show when={misplacedSecrets().length > 0}>
          <div class="auto-warning">
            {misplacedSecrets().length === 1 ? "Step" : "Steps"} {misplacedSecrets().join(", ")}: secrets are only filled in a webhook or import URL and headers. Anywhere else {"{{secret.…}}"} is left empty, so it can't leak into pages or messages.
          </div>
        </Show>
        <Show when={reportWarnings().length > 0}>
          <div class="auto-warning">{reportWarnings().join(" ")}</div>
        </Show>
        <Show when={missingSecrets().length > 0}>
          <div class="auto-warning">
            Not set up yet: {missingSecrets().map((n) => `secret.${n}`).join(", ")}. Add {missingSecrets().length === 1 ? "it" : "them"} under Automations → Secrets, or runs will fail.
          </div>
        </Show>
        <Show when={error()}>
          <div class="error-banner">{error()}</div>
        </Show>
        <div class="modal-footer">
          <button type="button" class="btn" onClick={requestClose}>
            Cancel
          </button>
          <button type="submit" class="btn primary" disabled={saving()}>
            {saving() ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
