import { createEffect, createMemo, createSignal, createStore, For, onSettled, Show, snapshot } from "solid-js";
import type { AutomationRun, SecretInfo } from "./api";
import {
  blankAutomation,
  blankStep,
  DAY_KEYS,
  describeTrigger,
  importPreset,
  misplacedSecretSteps,
  needsToken,
  matchPickOptions,
  reportParamRows,
  reportStepIssues,
  RUN_TOKEN_KEY,
  runsByHand,
  secretRefs,
  STEP_META,
  templateVars,
  TRIGGER_META,
  webhookPreset,
  type Automation,
  type AutomationDraft,
  type AutomationInput,
  type AutomationStep,
  type AutomationTrigger,
  type InputType,
  type ReportChoice,
  type ReportSaveTo,
  type ScheduleEvery,
  type StepKind,
  type TriggerKind,
} from "./automations/model";
import { writeClipboardText } from "./clipboardText";
import type { ContainerReportKind } from "./reports";

/* --- Shared bits --- */

export interface PickOption {
  value: string;
  label: string;
}

/** A saved report a generate_report step can render. */
export interface ReportOption extends ReportChoice {
  kind: ContainerReportKind;
  /** The format, e.g. "Markdown" (REPORT_KIND_META). */
  kindLabel: string;
  containerId: number;
  containerTitle: string;
}

function inputDefaults(a: Automation): Record<string, string> {
  const out: Record<string, string> = {};
  for (const inp of a.inputs) out[inp.id] = inp.default ?? (inp.type === "select" ? (inp.choices?.[0] ?? "") : "");
  return out;
}

function missingRequired(a: Automation, vals: Record<string, string>): string | null {
  for (const inp of a.inputs) if (inp.required && !(vals[inp.id] ?? "").trim()) return inp.label || inp.id;
  return null;
}

function InputField(props: { input: AutomationInput; value: string; autofocus?: boolean; onInput: (v: string) => void }) {
  const inp = () => props.input;
  return (
    <div class="field">
      <label>
        <span>
          {inp().label || inp().id}
          {inp().required ? " *" : ""}
        </span>
      </label>
      <Show
        when={inp().type === "select"}
        fallback={
          <Show
            when={inp().type === "textarea"}
            fallback={
              <input
                class="input"
                autofocus={props.autofocus}
                type={inp().type === "date" ? "date" : inp().type === "number" ? "number" : "text"}
                value={props.value}
                onInput={(e) => props.onInput(e.currentTarget.value)}
              />
            }
          >
            <textarea class="input" rows={4} autofocus={props.autofocus} value={props.value} onInput={(e) => props.onInput(e.currentTarget.value)} />
          </Show>
        }
      >
        <select class="input" value={props.value} onChange={(e) => props.onInput(e.currentTarget.value)}>
          <For each={inp().choices ?? []}>{(c) => <option value={c}>{c}</option>}</For>
        </select>
      </Show>
    </div>
  );
}

function TokenField(props: { secret: string; value: string; onInput: (v: string) => void }) {
  return (
    <div class="field">
      <label>
        <span>Token *</span>
        <span>the value of secret.{props.secret}</span>
      </label>
      <input class="input" type="password" autocomplete="off" value={props.value} onInput={(e) => props.onInput(e.currentTarget.value)} />
    </div>
  );
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/* --- Run prompt (inputs asked for before a manual run) --- */

export function RunAutomationModal(props: {
  automation: Automation;
  onClose: () => void;
  onRun: (inputs: Record<string, string>) => Promise<unknown>;
}) {
  const [vals, setVals] = createSignal<Record<string, string>>(inputDefaults(props.automation));
  const [token, setToken] = createSignal("");
  const [running, setRunning] = createSignal(false);
  const [error, setError] = createSignal("");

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
    setRunning(true);
    try {
      await props.onRun(needsToken(props.automation) ? { ...vals(), [RUN_TOKEN_KEY]: token().trim() } : vals());
      props.onClose();
    } finally {
      setRunning(false);
    }
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form class="modal" style="max-width: 480px" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <div class="modal-head">
          <div>
            <h3>▶ {props.automation.name}</h3>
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

/* --- Editor --- */

interface Pair {
  k: string;
  v: string;
}

interface EditInput {
  uid: string;
  id: string;
  idTouched: boolean;
  label: string;
  type: InputType;
  choicesText: string;
  required: boolean;
  default: string;
}

type EditStep = Omit<AutomationStep, "props" | "headers"> & { uid: string; props: Pair[]; headers: Pair[] };

interface EditorState {
  name: string;
  description: string;
  migratedFrom?: number;
  enabled: boolean;
  trigger: AutomationTrigger;
  inputs: EditInput[];
  steps: EditStep[];
}

let uidCounter = 0;
function uid(): string {
  uidCounter += 1;
  return `u${uidCounter}`;
}

function slug(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "field"
  );
}

function toPairs(rec: Record<string, string> | undefined): Pair[] {
  return Object.entries(rec ?? {}).map(([k, v]) => ({ k, v }));
}

function fromPairs(pairs: Pair[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of pairs) if (p.k.trim()) out[p.k.trim()] = p.v;
  return out;
}

function toEditStep(s: AutomationStep): EditStep {
  return {
    ...s,
    uid: uid(),
    props: toPairs(s.props),
    headers: (s.headers ?? []).map((h) => ({ k: h.name, v: h.value })),
  };
}

function fromEditStep(s: EditStep): AutomationStep {
  const { uid: _uid, props, headers, ...rest } = s;
  const out: AutomationStep = { ...rest };
  if (s.kind === "create_item" || s.kind === "update_item" || s.kind === "import_url") out.props = fromPairs(props);
  if (s.kind === "send_webhook" || s.kind === "import_url") {
    out.headers = headers.filter((h) => h.k.trim()).map((h) => ({ name: h.k.trim(), value: h.v }));
  }
  for (const key of Object.keys(out) as (keyof AutomationStep)[]) {
    if (out[key] === "" || out[key] === undefined) delete out[key];
  }
  return out;
}

function toEditorState(d: AutomationDraft): EditorState {
  return {
    name: d.name,
    description: d.description,
    migratedFrom: d.migratedFrom,
    enabled: d.enabled,
    trigger: { ...d.trigger },
    inputs: d.inputs.map((i) => ({
      uid: uid(),
      id: i.id,
      idTouched: i.id !== slug(i.label),
      label: i.label,
      type: i.type,
      choicesText: (i.choices ?? []).join(", "),
      required: Boolean(i.required),
      default: i.default ?? "",
    })),
    steps: d.steps.map(toEditStep),
  };
}

function cleanTrigger(t: AutomationTrigger): AutomationTrigger {
  const out: AutomationTrigger = { kind: t.kind };
  if (t.kind === "item_created" || t.kind === "prop_changed") {
    if (t.containerId) out.containerId = t.containerId;
    if (t.containerId && t.directChildren) out.directChildren = true;
    if (t.collection) out.collection = t.collection;
    if (t.model) out.model = t.model;
  }
  if (t.kind === "prop_changed") {
    if (t.prop?.trim()) out.prop = t.prop.trim();
    if (t.to?.trim()) out.to = t.to.trim();
  }
  if (t.kind === "schedule") {
    out.every = t.every ?? "day";
    if (out.every === "minutes") out.interval = Math.max(5, Number(t.interval) || 60);
    else out.at = t.at || (out.every === "hour" ? "0" : "09:00");
    // No default: validate() asks for a weekday instead of quietly picking one.
    if (out.every === "week") out.days = t.days ?? "";
  }
  if ((t.kind === "form" || t.kind === "webhook") && t.secret) out.secret = t.secret;
  return out;
}

function fromEditorState(s: EditorState): AutomationDraft {
  const asksInputs = s.trigger.kind === "manual" || s.trigger.kind === "form" || s.trigger.kind === "webhook";
  return {
    name: s.name.trim(),
    description: s.description.trim(),
    enabled: s.enabled,
    trigger: cleanTrigger(s.trigger),
    inputs: asksInputs
      ? s.inputs
          .filter((i) => i.label.trim() || i.id.trim())
          .map((i) => {
            const out: AutomationInput = { id: i.id.trim() || slug(i.label), label: i.label.trim() || i.id.trim(), type: i.type };
            if (i.type === "select") out.choices = i.choicesText.split(",").map((c) => c.trim()).filter(Boolean);
            if (i.required) out.required = true;
            if (i.default.trim()) out.default = i.default;
            return out;
          })
      : [],
    steps: s.steps.map(fromEditStep),
    ...(s.migratedFrom !== undefined ? { migratedFrom: s.migratedFrom } : {}),
  };
}

function validate(d: AutomationDraft, reports: ReportChoice[]): string | null {
  if (!d.name) return "Give the automation a name.";
  if (d.steps.length === 0) return "Add at least one step.";
  if (d.trigger.kind === "schedule" && d.trigger.every === "week" && !d.trigger.days) return "Pick at least one weekday.";
  const ids = new Set<string>();
  for (const inp of d.inputs) {
    if (ids.has(inp.id)) return `Two fields share the name “${inp.id}”.`;
    ids.add(inp.id);
    if (inp.type === "select" && !inp.choices?.length) return `Give “${inp.label}” some choices.`;
  }
  const itemTrigger = d.trigger.kind === "item_created" || d.trigger.kind === "prop_changed";
  for (const [i, s] of d.steps.entries()) {
    const n = `Step ${i + 1}`;
    const before = d.steps.slice(0, i);
    if (s.kind === "create_item" && !s.title?.trim()) return `${n}: the new item needs a title.`;
    if (s.kind === "create_item" && s.containerStep) {
      const host = before[s.containerStep - 1];
      if (!host || host.kind !== "create_item" || host.nodeKind !== "container") return `${n}: step ${s.containerStep} no longer creates a container before it.`;
    }
    if (s.kind === "update_item" && (s.target ?? "item") === "item" && !itemTrigger) return `${n}: no item starts this run; update the item an earlier step created instead.`;
    if (s.kind === "update_item" && s.target === "created" && !before.some((b) => b.kind === "create_item")) return `${n}: no earlier step creates an item to update.`;
    if ((s.kind === "send_webhook" || s.kind === "import_url") && !s.url?.trim()) return `${n}: enter a URL.`;
    if (s.kind === "import_url" && !s.titleField?.trim()) return `${n}: choose the field to use as the title.`;
    if (s.kind === "notify" && !s.message?.trim()) return `${n}: write the message.`;
    if (s.kind === "generate_report") {
      const problem = reportStepIssues(s, reports, itemTrigger).errors[0];
      if (problem) return `${n}: ${problem}.`;
    }
    if (s.kind === "send_webhook" && s.preset === "generic" && s.body?.trim()) {
      // Template markers are replaced on the server; check the rest is JSON.
      try {
        JSON.parse(s.body.replace(/\{\{[^}]*\}\}/g, "x"));
      } catch {
        return `${n}: the body is not valid JSON.`;
      }
    }
  }
  return null;
}

function PairsEditor(props: {
  pairs: Pair[];
  keyLabel: string;
  valueLabel: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  addLabel: string;
  onChange: (fn: (pairs: Pair[]) => void) => void;
}) {
  return (
    <div class="auto-pairs">
      <Show when={props.pairs.length > 0}>
        <div class="auto-pair-row auto-pair-head">
          <span>{props.keyLabel}</span>
          <span>{props.valueLabel}</span>
          <span />
        </div>
      </Show>
      <For each={props.pairs}>
        {(p, i) => (
          <div class="auto-pair-row">
            <input
              class="input compact"
              value={p.k}
              placeholder={props.keyPlaceholder}
              onInput={(e) => {
                const v = e.currentTarget.value;
                props.onChange((ps) => {
                  ps[i()].k = v;
                });
              }}
            />
            <input
              class="input compact"
              value={p.v}
              placeholder={props.valuePlaceholder}
              onInput={(e) => {
                const v = e.currentTarget.value;
                props.onChange((ps) => {
                  ps[i()].v = v;
                });
              }}
            />
            <button type="button" class="icon-btn" title="Remove" onClick={() => props.onChange((ps) => void ps.splice(i(), 1))}>
              ×
            </button>
          </div>
        )}
      </For>
      <button type="button" class="ghost-tool" style="align-self: flex-start" onClick={() => props.onChange((ps) => void ps.push({ k: "", v: "" }))}>
        + {props.addLabel}
      </button>
    </div>
  );
}

function Select(props: { label: string; value: string; options: PickOption[]; onChange: (v: string) => void; hint?: string }) {
  return (
    <div class="field">
      <label>
        <span>{props.label}</span>
        <Show when={props.hint}>
          <span>{props.hint}</span>
        </Show>
      </label>
      <select class="input compact" value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)}>
        <For each={props.options}>{(o) => <option value={o.value}>{o.label}</option>}</For>
      </select>
    </div>
  );
}

/** A picker for long lists: type to search, arrows and Enter to choose. */
function SearchSelect(props: { label: string; value: string; options: PickOption[]; placeholder: string; empty: string; onChange: (v: string) => void }) {
  const [query, setQuery] = createSignal("");
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  const selected = () => props.options.find((o) => o.value === props.value);
  const matches = createMemo(() => matchPickOptions(props.options, query()));
  const choose = (o: PickOption) => {
    props.onChange(o.value);
    setQuery("");
    setOpen(false);
  };
  return (
    <div class="field auto-search-select">
      <label>
        <span>{props.label}</span>
      </label>
      <input
        class="input compact"
        role="combobox"
        aria-expanded={open() ? "true" : "false"}
        value={open() ? query() : (selected()?.label ?? "")}
        placeholder={selected()?.label ?? props.placeholder}
        onFocus={() => {
          setQuery("");
          setActive(0);
          setOpen(true);
        }}
        onInput={(e) => {
          setQuery(e.currentTarget.value);
          setActive(0);
          setOpen(true);
        }}
        onBlur={() => void setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, matches().length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            const o = matches()[active()];
            if (o) {
              e.preventDefault();
              choose(o);
              e.currentTarget.blur();
            }
          } else if (e.key === "Escape" && open()) {
            // Close the list, not the editor.
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            e.currentTarget.blur();
          }
        }}
      />
      <Show when={open()}>
        <div class="auto-search-list" role="listbox">
          <For each={matches()} fallback={<div class="muted auto-search-empty">{props.empty}</div>}>
            {(o, i) => (
              <div
                role="option"
                aria-selected={i() === active() ? "true" : "false"}
                class={i() === active() ? "auto-search-option active" : "auto-search-option"}
                onMouseEnter={() => void setActive(i())}
                onMouseDown={(e) => {
                  // Before the input's blur closes the list.
                  e.preventDefault();
                  choose(o);
                }}
              >
                {o.label}
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function TextField(props: {
  label: string;
  value: string;
  onInput: (v: string) => void;
  placeholder?: string;
  hint?: string;
  multiline?: boolean;
  mono?: boolean;
  type?: string;
}) {
  return (
    <div class="field">
      <label>
        <span>{props.label}</span>
        <Show when={props.hint}>
          <span>{props.hint}</span>
        </Show>
      </label>
      <Show
        when={props.multiline}
        fallback={
          <input
            class={props.mono ? "input compact mono-input" : "input compact"}
            type={props.type ?? "text"}
            value={props.value}
            placeholder={props.placeholder}
            onInput={(e) => props.onInput(e.currentTarget.value)}
          />
        }
      >
        <textarea
          class={props.mono ? "input mono-input" : "input"}
          rows={4}
          value={props.value}
          placeholder={props.placeholder}
          onInput={(e) => props.onInput(e.currentTarget.value)}
        />
      </Show>
    </div>
  );
}

export interface AutomationEditorProps {
  initial: Automation | null;
  containers: PickOption[];
  collections: PickOption[];
  models: string[];
  secrets: string[];
  /** Reports the generate_report step can render; this container's first. */
  reports: ReportOption[];
  /** Pages a report file can be attached to. */
  pages: PickOption[];
  onClose: () => void;
  onSave: (draft: AutomationDraft, existing: Automation | null) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function AutomationEditorModal(props: AutomationEditorProps) {
  const [s, setS] = createStore<EditorState>(toEditorState(props.initial ?? blankAutomation()));
  const [error, setError] = createSignal("");
  const [saving, setSaving] = createSignal(false);

  const asksInputs = () => s.trigger.kind === "manual" || s.trigger.kind === "form" || s.trigger.kind === "webhook";
  const itemScoped = () => s.trigger.kind === "item_created" || s.trigger.kind === "prop_changed";

  const anywhere = (label: string): PickOption[] => [{ value: "", label }];
  const containerOptions = (empty: string) => [...anywhere(empty), ...props.containers];
  const collectionOptions = () => [...anywhere("Any collection"), ...props.collections];
  const modelOptions = () => [...anywhere("Any model"), ...props.models.map((m) => ({ value: m, label: m }))];

  // Read the store itself (not snapshot(), which does not track) so these follow every edit.
  const liveDraft = createMemo(() => fromEditorState(s));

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
      // Without an item trigger there is no "item that started the run".
      if (st.trigger.kind !== "item_created" && st.trigger.kind !== "prop_changed") {
        for (const step of st.steps) {
          if (step.kind === "update_item" && (step.target ?? "item") === "item") step.target = "created";
          if (step.kind === "generate_report" && step.saveTo === "item") step.saveTo = "download";
        }
      }
    });
  }

  /** "Inside the container step N creates" choices for step i. */
  const stepContainers = (i: number): PickOption[] =>
    s.steps
      .slice(0, i)
      .map((st, j) => ({ st, j }))
      .filter(({ st }) => st.kind === "create_item" && st.nodeKind === "container")
      .map(({ j }) => ({ value: `step:${j + 1}`, label: `The container step ${j + 1} creates` }));

  function setStep(i: number, fn: (st: EditStep) => void) {
    setS((st) => {
      fn(st.steps[i]);
    });
  }

  function addStep(kind: StepKind) {
    setS((st) => {
      const step = blankStep(kind);
      if (kind === "update_item") step.target = itemScoped() ? "item" : "created";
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
    <div class="modal-backdrop" onClick={props.onClose}>
      <form class="modal model-editor-modal auto-editor" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <div class="modal-head">
          <h3>{props.initial ? `Edit “${props.initial.name}”` : "New automation"}</h3>
          <button type="button" class="icon-btn" onClick={props.onClose}>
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
                  <span class="auto-choice-icon">{TRIGGER_META[k].icon}</span>
                  <span>{TRIGGER_META[k].label}</span>
                </button>
              )}
            </For>
          </div>
          <div class="muted auto-hint">{TRIGGER_META[s.trigger.kind].hint}</div>

          <Show when={itemScoped()}>
            <div class="field-grid">
              <Select
                label="Only items in"
                value={String(s.trigger.containerId ?? "")}
                options={containerOptions("Anywhere")}
                onChange={(v) => setTrigger((t) => void (t.containerId = v ? Number(v) : undefined))}
              />
              <Select label="Collection" value={s.trigger.collection ?? ""} options={collectionOptions()} onChange={(v) => setTrigger((t) => void (t.collection = v || undefined))} />
              <Select label="Model" value={s.trigger.model ?? ""} options={modelOptions()} onChange={(v) => setTrigger((t) => void (t.model = v || undefined))} />
            </div>
            <Show when={s.trigger.containerId}>
              <label class="req-toggle auto-direct-toggle">
                <input type="checkbox" checked={Boolean(s.trigger.directChildren)} onChange={(e) => setTrigger((t) => void (t.directChildren = e.currentTarget.checked || undefined))} />
                <span>Only items directly in it (not in containers inside it)</span>
              </label>
            </Show>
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

        {/* ASK FOR */}
        <Show when={asksInputs()}>
          <div class="auto-section">
            <div class="auto-section-head">
              <span class="auto-section-title">{s.trigger.kind === "webhook" ? "Expect these fields" : "Ask for"}</span>
              <span class="muted">{s.trigger.kind === "form" ? "the form's fields" : "optional"}</span>
            </div>
            <For each={s.inputs}>
              {(inp, i) => (
                <div class="auto-input-row">
                  <input
                    class="input compact"
                    value={inp.label}
                    placeholder="Label"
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
                    title="Use it in steps as {{input.<name>}}"
                    onInput={(e) => {
                      const v = e.currentTarget.value.replace(/[^A-Za-z0-9_]/g, "_");
                      setS((st) => {
                        st.inputs[i()].id = v;
                        st.inputs[i()].idTouched = true;
                      });
                    }}
                  />
                  <select class="input compact" value={inp.type} onChange={(e) => setS((st) => void (st.inputs[i()].type = e.currentTarget.value as InputType))}>
                    <option value="text">Text</option>
                    <option value="textarea">Long text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                    <option value="select">Choice</option>
                  </select>
                  <Show
                    when={inp.type === "select"}
                    fallback={
                      <input class="input compact" value={inp.default} placeholder="Default" onInput={(e) => setS((st) => void (st.inputs[i()].default = e.currentTarget.value))} />
                    }
                  >
                    <input class="input compact" value={inp.choicesText} placeholder="Choices, comma separated" onInput={(e) => setS((st) => void (st.inputs[i()].choicesText = e.currentTarget.value))} />
                  </Show>
                  <label class="req-toggle" title="Required">
                    <input type="checkbox" checked={inp.required} onChange={(e) => setS((st) => void (st.inputs[i()].required = e.currentTarget.checked))} />
                    <span>Req.</span>
                  </label>
                  <button type="button" class="icon-btn" title="Remove" onClick={() => setS((st) => void st.inputs.splice(i(), 1))}>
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
                  <strong>
                    {STEP_META[step.kind].icon} {STEP_META[step.kind].label}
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
                  stepContainers={stepContainers(i())}
                  containers={props.containers}
                  collections={props.collections}
                  models={props.models}
                  reports={props.reports}
                  pages={props.pages}
                  set={(fn) => setStep(i(), fn)}
                  applyPreset={(p) => applyPreset(i(), p)}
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

        <Show when={misplacedSecrets().length > 0}>
          <div class="auto-warning">
            {misplacedSecrets().length === 1 ? "Step" : "Steps"} {misplacedSecrets().join(", ")}: secrets are only filled in a webhook or import URL and headers. Anywhere else {"{{secret.…}}"} is left empty, so it can't leak into items or messages.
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
          <button type="button" class="btn" onClick={props.onClose}>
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

function StepFields(props: {
  step: EditStep;
  itemScoped: boolean;
  /** create_item: earlier steps that create a container. */
  stepContainers: PickOption[];
  containers: PickOption[];
  collections: PickOption[];
  models: string[];
  reports: ReportOption[];
  pages: PickOption[];
  set: (fn: (s: EditStep) => void) => void;
  applyPreset: (p: Partial<AutomationStep>) => void;
}) {
  const st = () => props.step;
  const report = () => props.reports.find((r) => r.id === st().reportId);
  const reportOptions = (): PickOption[] => [
    { value: "", label: "Choose a report…" },
    ...props.reports.map((r) => ({ value: String(r.id), label: `${r.name} (${r.kindLabel}) · ${r.containerTitle}` })),
  ];
  const paramRows = () => reportParamRows(report()?.params ?? [], st().params);
  const where = (fromSteps: boolean) => (
    <div class="field-grid">
      <Select
        label="In"
        value={fromSteps && st().containerStep ? `step:${st().containerStep}` : String(st().containerId ?? "")}
        options={[{ value: "", label: "This automation's container" }, ...(fromSteps ? props.stepContainers : []), ...props.containers]}
        onChange={(v) =>
          props.set((s) => {
            const step = v.startsWith("step:") ? Number(v.slice(5)) : undefined;
            s.containerStep = step;
            s.containerId = step || !v ? undefined : Number(v);
          })
        }
      />
      <Select
        label="Collection"
        value={st().collection ?? ""}
        options={[{ value: "", label: "None" }, ...props.collections]}
        onChange={(v) => props.set((s) => void (s.collection = v || undefined))}
      />
      <Select
        label="Model"
        value={st().model ?? ""}
        options={[{ value: "", label: "None" }, ...props.models.map((m) => ({ value: m, label: m }))]}
        onChange={(v) => props.set((s) => void (s.model = v || undefined))}
      />
    </div>
  );
  const propsEditor = (hint: string) => (
    <PairsEditor
      pairs={st().props}
      keyLabel="Property"
      valueLabel={hint}
      keyPlaceholder="status"
      valuePlaceholder="todo"
      addLabel="Property"
      onChange={(fn) => props.set((s) => fn(s.props))}
    />
  );
  const headersEditor = () => (
    <PairsEditor
      pairs={st().headers}
      keyLabel="Header"
      valueLabel="Value"
      keyPlaceholder="Authorization"
      valuePlaceholder="Bearer {{secret.token}}"
      addLabel="Header"
      onChange={(fn) => props.set((s) => fn(s.headers))}
    />
  );

  return (
    <div class="auto-step-body">
      <Show when={st().kind === "create_item"}>
        {where(true)}
        <div class="field-grid">
          <TextField label="Title" value={st().title ?? ""} placeholder="{{input.title}}" onInput={(v) => props.set((s) => void (s.title = v))} />
          <Select
            label="Kind"
            value={st().nodeKind ?? "item"}
            options={[
              { value: "item", label: "Item" },
              { value: "doc", label: "Page" },
              { value: "container", label: "Container" },
            ]}
            onChange={(v) => props.set((s) => void (s.nodeKind = v as EditStep["nodeKind"]))}
          />
        </div>
        <TextField label="Body" hint="Markdown, optional" multiline value={st().body ?? ""} onInput={(v) => props.set((s) => void (s.body = v))} />
        {propsEditor("Value")}
      </Show>

      <Show when={st().kind === "update_item"}>
        <Select
          label="Which item"
          value={st().target ?? "item"}
          options={[
            ...(props.itemScoped ? [{ value: "item", label: "The item that started the run" }] : []),
            { value: "created", label: "The item an earlier step created" },
          ]}
          onChange={(v) => props.set((s) => void (s.target = v as "item" | "created"))}
        />
        <TextField label="New title" hint="optional" value={st().title ?? ""} onInput={(v) => props.set((s) => void (s.title = v))} />
        {propsEditor("New value (empty removes it)")}
      </Show>

      <Show when={st().kind === "send_webhook"}>
        <Select
          label="Send to"
          value={st().preset ?? "generic"}
          options={[
            { value: "slack", label: "Slack (incoming webhook)" },
            { value: "discord", label: "Discord (webhook)" },
            { value: "generic", label: "Any URL (JSON POST)" },
          ]}
          onChange={(v) => props.applyPreset(webhookPreset(v as "slack" | "discord" | "generic"))}
        />
        <TextField label="URL" mono value={st().url ?? ""} hint="keep it in a secret" onInput={(v) => props.set((s) => void (s.url = v))} />
        <Show
          when={st().preset === "generic"}
          fallback={<TextField label="Message" multiline value={st().message ?? ""} placeholder="New item: {{item.title}}" onInput={(v) => props.set((s) => void (s.message = v))} />}
        >
          <TextField label="JSON body" mono multiline value={st().body ?? ""} onInput={(v) => props.set((s) => void (s.body = v))} />
          {headersEditor()}
        </Show>
      </Show>

      <Show when={st().kind === "import_url"}>
        <Select
          label="Source"
          value={st().preset === "github" ? "github" : "generic"}
          options={[
            { value: "github", label: "GitHub issues" },
            { value: "generic", label: "Any JSON URL" },
          ]}
          onChange={(v) => props.applyPreset(importPreset(v as "github" | "generic"))}
        />
        <div class="muted auto-hint">Items already imported (same unique id) are updated, not duplicated. “List at” is the path to the array when the response wraps it.</div>
        <TextField label="URL" mono value={st().url ?? ""} onInput={(v) => props.set((s) => void (s.url = v))} />
        {headersEditor()}
        <div class="field-grid">
          <TextField label="List at" hint="optional" mono value={st().itemsPath ?? ""} placeholder="data.items" onInput={(v) => props.set((s) => void (s.itemsPath = v))} />
          <TextField label="Title from" mono value={st().titleField ?? ""} placeholder="title" onInput={(v) => props.set((s) => void (s.titleField = v))} />
          <TextField label="Unique id from" mono value={st().keyField ?? ""} placeholder="id" onInput={(v) => props.set((s) => void (s.keyField = v))} />
          <TextField label="At most" type="number" value={String(st().limit ?? 100)} onInput={(v) => props.set((s) => void (s.limit = Number(v) || undefined))} />
        </div>
        {where(false)}
        <PairsEditor
          pairs={st().props}
          keyLabel="Property"
          valueLabel="From JSON field"
          keyPlaceholder="url"
          valuePlaceholder="html_url"
          addLabel="Property"
          onChange={(fn) => props.set((s) => fn(s.props))}
        />
      </Show>

      <Show when={st().kind === "notify"}>
        <TextField label="Message" value={st().message ?? ""} placeholder="Created {{created.title}}" onInput={(v) => props.set((s) => void (s.message = v))} />
      </Show>

      <Show when={st().kind === "generate_report"}>
        <Select
          label="Report"
          value={String(st().reportId ?? "")}
          options={reportOptions()}
          onChange={(v) =>
            props.set((s) => {
              s.reportId = v ? Number(v) : undefined;
              s.params = {};
            })
          }
        />
        <Show when={report()}>
          {(r) => (
            <div class="muted auto-hint">
              {r().kind === "pdf"
                ? "PDF reports are printed with headless Chrome or Chromium on the server (set TRACKR_CHROME to pick one). Without a browser this saves the print-ready HTML page instead and says so in the run log."
                : `Makes a ${r().kindLabel} file.`}
            </div>
          )}
        </Show>
        <Show when={report() && paramRows().length === 0}>
          <div class="muted auto-hint">
            This report has no parameters, so it always renders the same way. To pass values in, add parameters to it in
            the Studio (Container Settings → Reports).
          </div>
        </Show>
        <Show when={paramRows().length > 0}>
          <div class="auto-pairs auto-report-params">
            <div class="auto-pair-row auto-pair-head">
              <span>Param</span>
              <span>Value (empty = the default)</span>
              <span />
            </div>
            <For each={paramRows()} keyed={(row) => row.key}>
              {(row) => (
                <div class={row().removed ? "auto-pair-row removed" : "auto-pair-row"}>
                  <span class="auto-param-name" title={row().key}>
                    {row().label} <span class="muted">{row().removed ? "no longer in the report" : `${row().type}${row().defaultValue ? ` · default ${row().defaultValue}` : ""}`}</span>
                  </span>
                  <input
                    class="input compact"
                    value={row().template}
                    placeholder={row().defaultValue || "{{input.…}}"}
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      props.set((s) => void (s.params = { ...(s.params ?? {}), [row().key]: v }));
                    }}
                  />
                  <Show when={row().removed} fallback={<span />}>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Remove"
                      onClick={() =>
                        props.set((s) => {
                          const { [row().key]: _gone, ...rest } = s.params ?? {};
                          s.params = rest;
                        })
                      }
                    >
                      ×
                    </button>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Show>
        <div class="field-grid">
          <Select
            label="Save the file"
            value={st().saveTo ?? "download"}
            options={[
              ...(props.itemScoped ? [{ value: "item", label: "Attach to the item that started the run" }] : []),
              { value: "page", label: "Attach to a page…" },
              { value: "download", label: "Download only" },
            ]}
            onChange={(v) => props.set((s) => void (s.saveTo = v as ReportSaveTo))}
          />
          <Show when={st().saveTo === "page"}>
            <SearchSelect
              label="Page"
              value={String(st().pageId ?? "")}
              options={props.pages}
              placeholder="Search pages…"
              empty="No page matches"
              onChange={(v) => props.set((s) => void (s.pageId = v ? Number(v) : undefined))}
            />
          </Show>
          <TextField label="Filename" hint="optional" value={st().filename ?? ""} placeholder="the report's name" onInput={(v) => props.set((s) => void (s.filename = v))} />
        </div>
        <div class="muted auto-hint">
          {st().saveTo === "download"
            ? "The file is kept with the run: download it from the history. Runs you start here download it right away."
            : "The file is also linked from the run history. Runs you start here download it right away."}{" "}
          Values can't use secrets: the file may be shared.
        </div>
      </Show>
    </div>
  );
}

/* --- The Automations page (container tab) --- */

export interface AutomationsPageProps {
  automations: Automation[];
  runs: AutomationRun[];
  secrets: SecretInfo[];
  containerId: number | null;
  containerTitle: (id: number) => string | undefined;
  hookUrl: (a: Automation) => string;
  formUrl: (a: Automation) => string;
  /** The full URL of a file a run stored (run log `file.url`). */
  fileUrl: (url: string) => string;
  onMount: () => void;
  onNew: () => void;
  onEdit: (a: Automation) => void;
  onRun: (a: Automation) => void;
  onToggle: (a: Automation) => void;
  onDelete: (a: Automation) => void;
  onOpenForm: (a: Automation) => void;
  onOpenItem: (id: number) => void;
  onSaveSecret: (name: string, value: string) => Promise<boolean>;
  onDeleteSecret: (name: string) => void;
  onNotify: (msg: string) => void;
}

type PageTab = "list" | "history" | "secrets";

export function AutomationsPage(props: AutomationsPageProps) {
  const [tab, setTab] = createSignal<PageTab>("list");
  onSettled(() => props.onMount());

  const here = () => props.automations.filter((a) => a.containerId === props.containerId);
  const elsewhere = () => props.automations.filter((a) => a.containerId !== props.containerId);

  return (
    <div class="auto-page">
      <div class="auto-page-head">
        <div>
          <h2>Automations</h2>
          <div class="muted">When something happens, Trackr runs the steps on the server, even with this window closed.</div>
        </div>
        <button type="button" class="btn primary" onClick={props.onNew}>
          + New automation
        </button>
      </div>

      <div class="auto-tabs">
        <button type="button" class={tab() === "list" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("list")}>
          All <span class="muted">{props.automations.length}</span>
        </button>
        <button type="button" class={tab() === "history" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("history")}>
          History
        </button>
        <button type="button" class={tab() === "secrets" ? "auto-tab active" : "auto-tab"} onClick={() => setTab("secrets")}>
          Secrets <span class="muted">{props.secrets.length}</span>
        </button>
      </div>

      <Show when={tab() === "list"}>
        <Show
          when={props.automations.length > 0}
          fallback={
            <div class="empty-state">
              <div>No automations yet.</div>
              <div class="muted">For example: stamp a date when status becomes done, post new bugs to Slack, or pull GitHub issues every hour.</div>
              <button type="button" class="btn primary" onClick={props.onNew}>
                + New automation
              </button>
            </div>
          }
        >
          <Show when={here().length > 0}>
            <div class="auto-group-label">In {props.containerId !== null ? (props.containerTitle(props.containerId) ?? "this container") : "this container"}</div>
            <div class="auto-list">
              <For each={here()}>{(a) => <AutomationRow a={a} {...props} />}</For>
            </div>
          </Show>
          <Show when={elsewhere().length > 0}>
            <div class="auto-group-label">Elsewhere in the workspace</div>
            <div class="auto-list">
              <For each={elsewhere()}>{(a) => <AutomationRow a={a} {...props} showHome />}</For>
            </div>
          </Show>
        </Show>
      </Show>

      <Show when={tab() === "history"}>
        <RunHistory runs={props.runs} automations={props.automations} fileUrl={props.fileUrl} onOpenItem={props.onOpenItem} />
      </Show>

      <Show when={tab() === "secrets"}>
        <SecretsPanel secrets={props.secrets} onSave={props.onSaveSecret} onDelete={props.onDeleteSecret} />
      </Show>
    </div>
  );
}

/** Container Settings → Automations: this container's automations, with a way to the full page. */
export function ContainerAutomations(props: AutomationsPageProps & { onOpenAll: () => void }) {
  onSettled(() => props.onMount());
  const here = () => props.automations.filter((a) => a.containerId === props.containerId);
  return (
    <div class="csettings-stack auto-settings">
      <div class="row" style="justify-content: space-between">
        <div class="muted" style="font-size: 13px">
          When something happens, Trackr runs these steps on the server, even with this window closed.
        </div>
        <button type="button" class="btn primary" onClick={props.onNew}>
          + New automation
        </button>
      </div>
      <Show when={here().length > 0} fallback={<div class="empty-state muted">No automations live in this container yet.</div>}>
        <div class="auto-list">
          <For each={here()}>{(a) => <AutomationRow a={a} {...props} />}</For>
        </div>
      </Show>
      <button type="button" class="ghost-tool auto-open-all" style="align-self: flex-start" onClick={props.onOpenAll}>
        All automations, history and secrets →
      </button>
    </div>
  );
}

function AutomationRow(props: AutomationsPageProps & { a: Automation; showHome?: boolean }) {
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [showUrl, setShowUrl] = createSignal(false);
  const a = () => props.a;
  const lastRun = () => props.runs.find((r) => r.automation_id === a().id);

  function copy(text: string, what: string) {
    void writeClipboardText(text).then((ok) => props.onNotify(ok ? `Copied ${what}` : "The browser blocked clipboard access"));
  }

  const tokenPlaceholder = () => `<${a().trigger.secret}>`;
  /** The form link; a form that requires a token carries it as ?token= (filled in by whoever shares it). */
  function formLink(): string {
    const url = props.formUrl(a());
    if (!a().trigger.secret) return url;
    const hash = url.indexOf("#");
    const base = hash < 0 ? url : url.slice(0, hash);
    return `${base}${base.includes("?") ? "&" : "?"}token=${tokenPlaceholder()}${hash < 0 ? "" : url.slice(hash)}`;
  }

  function curl(): string {
    const sample: Record<string, string> = {};
    for (const inp of a().inputs) sample[inp.id] = inp.default || inp.label || inp.id;
    if (Object.keys(sample).length === 0) sample.title = "Hello";
    const token = a().trigger.secret ? ` -H "X-Trackr-Token: <${a().trigger.secret}>"` : "";
    return `curl -X POST ${props.hookUrl(a())} -H "Content-Type: application/json"${token} -d '${JSON.stringify(sample)}'`;
  }

  return (
    <div class={a().enabled ? "auto-row" : "auto-row paused"}>
      <div class="auto-row-main">
        <span class="auto-row-icon" title={TRIGGER_META[a().trigger.kind].label}>
          {TRIGGER_META[a().trigger.kind].icon}
        </span>
        <div class="auto-row-text">
          <div class="auto-row-title">
            <strong>{a().name}</strong>
            <Show when={!a().enabled}>
              <span class="npill npill-gray">Paused</span>
            </Show>
            <Show when={props.showHome}>
              <span class="subtle-tag">{props.containerTitle(a().containerId) ?? "?"}</span>
            </Show>
          </div>
          <div class="muted auto-row-desc">
            {describeTrigger(a().trigger, props.containerTitle)} → {a().steps.map((s) => STEP_META[s.kind].label.toLowerCase()).join(", then ")}
          </div>
          <Show when={lastRun()}>
            {(r) => (
              <div class={r().status === "ok" ? "auto-row-last" : "auto-row-last error"}>
                {r().status === "ok" ? "✓" : "✕"} {formatWhen(r().started_at)} · {r().summary}
              </div>
            )}
          </Show>
        </div>
        <div class="auto-row-actions">
          <Show when={a().trigger.kind === "form"}>
            <button type="button" class="btn compact" onClick={() => props.onOpenForm(a())}>
              Open form
            </button>
          </Show>
          <Show when={a().trigger.kind === "webhook" || a().trigger.kind === "form"}>
            <button type="button" class="btn compact" onClick={() => setShowUrl(!showUrl())}>
              {a().trigger.kind === "webhook" ? "URL" : "Links"}
            </button>
          </Show>
          <Show when={runsByHand(a())}>
            <button type="button" class="btn compact" onClick={() => props.onRun(a())} disabled={!a().enabled} title="Run now">
              ▶ Run
            </button>
          </Show>
          <button type="button" class="btn compact" onClick={() => props.onToggle(a())}>
            {a().enabled ? "Pause" : "Turn on"}
          </button>
          <button type="button" class="btn compact" onClick={() => props.onEdit(a())}>
            Edit
          </button>
          <Show
            when={confirmDelete()}
            fallback={
              <button type="button" class="btn compact" onClick={() => setConfirmDelete(true)} onBlur={() => setConfirmDelete(false)}>
                Delete
              </button>
            }
          >
            <button type="button" class="btn compact danger" onClick={() => props.onDelete(a())} onBlur={() => setConfirmDelete(false)}>
              Confirm delete
            </button>
          </Show>
        </div>
      </div>
      <Show when={showUrl()}>
        <div class="webhook-box">
          <Show when={a().trigger.kind === "form"}>
            <div class="webhook-url-row">
              <span class="subtle-tag">FORM</span>
              <code class="webhook-url">{formLink()}</code>
              <button type="button" class="ghost-tool" onClick={() => copy(formLink(), "the form link")}>
                Copy
              </button>
            </div>
            <Show when={a().trigger.secret}>
              <div class="muted auto-hint">Replace {tokenPlaceholder()} in the link with the secret's value; without it the form can't be sent.</div>
            </Show>
          </Show>
          <div class="webhook-url-row">
            <span class="subtle-tag">POST</span>
            <code class="webhook-url">{props.hookUrl(a())}</code>
            <button type="button" class="ghost-tool" onClick={() => copy(props.hookUrl(a()), "the webhook URL")}>
              Copy
            </button>
            <button type="button" class="ghost-tool" onClick={() => copy(curl(), "a curl command")}>
              Copy curl
            </button>
          </div>
          <div class="muted auto-hint">
            Send JSON; its fields become {"{{input.…}}"} values.
            {a().trigger.secret ? ` Include the “${a().trigger.secret}” secret as an X-Trackr-Token header.` : ""} The server listens on this computer only.
          </div>
        </div>
      </Show>
    </div>
  );
}

function RunHistory(props: { runs: AutomationRun[]; automations: Automation[]; fileUrl: (url: string) => string; onOpenItem: (id: number) => void }) {
  const [filter, setFilter] = createSignal("");
  const [open, setOpen] = createSignal<number | null>(null);
  const shown = () => (filter() ? props.runs.filter((r) => String(r.automation_id) === filter()) : props.runs);
  const triggerLabel: Record<string, string> = {
    manual: "run by hand",
    form: "form",
    webhook: "webhook",
    item_created: "item created",
    prop_changed: "property changed",
    schedule: "schedule",
  };

  return (
    <div class="auto-history">
      <div class="row" style="justify-content: space-between">
        <span class="muted">The last 500 runs are kept.</span>
        <select class="input compact" style="max-width: 240px" value={filter()} onChange={(e) => setFilter(e.currentTarget.value)}>
          <option value="">All automations</option>
          <For each={props.automations}>{(a) => <option value={String(a.id)}>{a.name}</option>}</For>
        </select>
      </div>
      <Show when={shown().length > 0} fallback={<div class="empty-state muted">No runs yet.</div>}>
        <div class="run-log-list">
          <For each={shown()}>
            {(r) => (
              <div class="run-log-entry">
                <button type="button" class="run-log-row" onClick={() => setOpen(open() === r.id ? null : r.id)}>
                  <span class={r.status === "ok" ? "npill npill-green" : "npill npill-red"}>{r.status === "ok" ? "✓ OK" : "✕ Failed"}</span>
                  <strong>{r.automation_name}</strong>
                  <span class="muted">{triggerLabel[r.trigger] ?? r.trigger}</span>
                  <span class="run-log-summary">{r.summary}</span>
                  <span class="muted run-log-time">{formatWhen(r.started_at)}</span>
                </button>
                <Show when={open() === r.id}>
                  <div class="run-log-steps">
                    <For each={r.steps}>
                      {(st, i) => (
                        <div class={st.ok ? "run-log-step" : "run-log-step error"}>
                          <span>{st.ok ? "✓" : "✕"}</span>
                          <span class="muted">
                            {i() + 1}. {STEP_META[st.kind as StepKind]?.label ?? st.kind}
                          </span>
                          <span>{st.message}</span>
                          <Show when={st.file}>
                            {(f) => (
                              <a class="ghost-tool run-log-file" href={props.fileUrl(f().url)} download={f().filename}>
                                ↓ Download
                              </a>
                            )}
                          </Show>
                        </div>
                      )}
                    </For>
                    <Show when={r.item_id}>
                      {(id) => (
                        <button type="button" class="ghost-tool" style="align-self: flex-start" onClick={() => props.onOpenItem(id())}>
                          Open the item that started it
                        </button>
                      )}
                    </Show>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function SecretsPanel(props: { secrets: SecretInfo[]; onSave: (name: string, value: string) => Promise<boolean>; onDelete: (name: string) => void }) {
  const [name, setName] = createSignal("");
  const [value, setValue] = createSignal("");
  const validName = () => /^[A-Za-z0-9_.-]{1,64}$/.test(name());

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (!validName() || !value()) return;
    if (await props.onSave(name(), value())) {
      setName("");
      setValue("");
    }
  }

  return (
    <div class="auto-secrets">
      <div class="muted">
        Tokens and webhook URLs live here, on the server, and never appear in pages or exports. Use them in a step as <code>{"{{secret.name}}"}</code>.
      </div>
      <Show when={props.secrets.length > 0}>
        <div class="run-log-list">
          <For each={props.secrets}>
            {(sec) => (
              <div class="run-log-row static">
                <code>secret.{sec.name}</code>
                <span class="muted run-log-summary">updated {formatWhen(sec.updated_at)}</span>
                <button type="button" class="btn compact" onClick={() => setName(sec.name)}>
                  Replace
                </button>
                <button type="button" class="btn compact" onClick={() => props.onDelete(sec.name)}>
                  Delete
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <form class="auto-secret-form" onSubmit={(e) => void submit(e)}>
        <input class="input compact mono-input" value={name()} placeholder="github_token" onInput={(e) => setName(e.currentTarget.value)} />
        <input class="input compact" type="password" autocomplete="off" value={value()} placeholder="Value" onInput={(e) => setValue(e.currentTarget.value)} />
        <button type="submit" class="btn compact primary" disabled={!validName() || !value()}>
          Save secret
        </button>
      </form>
      <Show when={name() && !validName()}>
        <div class="muted">Use letters, digits, _ . or - (up to 64).</div>
      </Show>
    </div>
  );
}

/* --- Standalone form (#form=<automationId>) --- */

export function AutomationFormView(props: {
  automation: Automation | null;
  workspaceName: string;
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
          ← Back to {props.workspaceName || "workspace"}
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
