import { createSignal, For, Show } from "solid-js";
import type { ContainerTemplate, Model, TrackrNode } from "./api";
import type {
  AutomationDef,
  AutomationInput,
  AutomationRunLog,
  AutomationStep,
  AutomationStepKind,
  AutomationTriggerKind,
} from "./automations";
import { writeClipboardText } from "./clipboardText";

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
}

/* --- Runtime Inputs Prompt Modal (when clicking a Button tied to an Automation with Inputs) --- */

export function RunAutomationModal(props: {
  automation: AutomationDef;
  onClose: () => void;
  onRun: (inputs: Record<string, string>) => Promise<void>;
}) {
  const initial: Record<string, string> = {};
  for (const inp of props.automation.inputs) {
    initial[inp.name] = inp.defaultVal ?? "";
  }
  const [vals, setVals] = createSignal<Record<string, string>>(initial);
  const [running, setRunning] = createSignal(false);

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    setRunning(true);
    try {
      await props.onRun(vals());
      props.onClose();
    } finally {
      setRunning(false);
    }
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form
        class="modal"
        style="max-width: 480px"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <div>
            <h3>▷ {props.automation.name}</h3>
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
            <div class="field">
              <label>
                <span>{inp.label || inp.name}</span>
                <span class="mono-hint">{`{{input.${inp.name}}}`}</span>
              </label>
              <Show
                when={inp.type === "select"}
                fallback={
                  <input
                    class="input"
                    autofocus={idx() === 0}
                    type={inp.type === "date" ? "date" : inp.type === "number" ? "number" : "text"}
                    value={vals()[inp.name] ?? ""}
                    onInput={(e) => setVals({ ...vals(), [inp.name]: e.currentTarget.value })}
                    placeholder={inp.defaultVal || `Enter ${inp.label || inp.name}...`}
                  />
                }
              >
                <select
                  class="input"
                  value={vals()[inp.name] ?? ""}
                  onChange={(e) => setVals({ ...vals(), [inp.name]: e.currentTarget.value })}
                >
                  <For
                    each={(inp.choices || "")
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean)}
                  >
                    {(opt) => <option value={opt}>{opt}</option>}
                  </For>
                </select>
              </Show>
            </div>
          )}
        </For>

        <div class="modal-footer">
          <button type="button" class="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="btn primary" disabled={running()}>
            {running() ? "Running..." : "▶ Run Automation"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* --- Automation Visual Editor Modal (Trigger -> Inputs -> Steps -> Outputs) --- */

export function AutomationEditorModal(props: {
  initial: AutomationDef | null;
  models: Model[];
  containers: TrackrNode[];
  templates?: ContainerTemplate[];
  onClose: () => void;
  onSave: (def: Omit<AutomationDef, "id">, existingId?: number) => Promise<void>;
}) {
  const init = props.initial;
  const [name, setName] = createSignal(init?.name ?? "");
  const [description, setDescription] = createSignal(init?.description ?? "");
  const [enabled, setEnabled] = createSignal(init?.enabled !== false);
  const [trigKind, setTrigKind] = createSignal<AutomationTriggerKind>(
    init?.trigger.kind ?? "manual",
  );
  const [trigModel, setTrigModel] = createSignal(init?.trigger.model ?? "");
  const [trigField, setTrigField] = createSignal(init?.trigger.field ?? "status");
  const [trigEquals, setTrigEquals] = createSignal(init?.trigger.equals ?? "done");

  const initInputs: AutomationInput[] = init?.inputs ? init.inputs.map((x) => ({ ...x })) : [];
  const initInputMap: Record<string, AutomationInput> = {};
  for (const x of initInputs) initInputMap[x.id] = x;
  const [inputOrder, setInputOrder] = createSignal<string[]>(initInputs.map((x) => x.id));
  const [inputMap, setInputMap] = createSignal<Record<string, AutomationInput>>(initInputMap);
  const inputs = (): AutomationInput[] =>
    inputOrder()
      .map((id) => inputMap()[id])
      .filter((x): x is AutomationInput => Boolean(x));

  const initSteps: AutomationStep[] =
    init?.steps && init.steps.length > 0
      ? init.steps.map((s) => ({ ...s, props: s.props ? { ...s.props } : undefined }))
      : [
          {
            id: makeId("step"),
            kind: "create_item",
            nodeKind: "item",
            title: "{{input.title}}",
            props: { status: "todo" },
          },
        ];
  const initStepMap: Record<string, AutomationStep> = {};
  for (const s of initSteps) initStepMap[s.id] = s;
  const [stepOrder, setStepOrder] = createSignal<string[]>(initSteps.map((s) => s.id));
  const [stepMap, setStepMap] = createSignal<Record<string, AutomationStep>>(initStepMap);
  const steps = (): AutomationStep[] =>
    stepOrder()
      .map((id) => stepMap()[id])
      .filter((x): x is AutomationStep => Boolean(x));

  function addInput() {
    const id = makeId("in");
    setInputMap({
      ...inputMap(),
      [id]: { id, name: "title", label: "Title", type: "text", defaultVal: "" },
    });
    setInputOrder([...inputOrder(), id]);
  }

  function updateInput(id: string, patch: Partial<AutomationInput>) {
    const cur = inputMap()[id];
    if (!cur) return;
    setInputMap({ ...inputMap(), [id]: { ...cur, ...patch } });
  }

  function removeInput(id: string) {
    setInputOrder(inputOrder().filter((x) => x !== id));
    const next = { ...inputMap() };
    delete next[id];
    setInputMap(next);
  }

  function addStep(kind: AutomationStepKind) {
    const id = makeId("step");
    const base: AutomationStep = { id, kind };
    if (kind === "create_item") {
      base.nodeKind = "item";
      base.title = "New item ({{today}})";
      base.props = {};
    } else if (kind === "create_container") {
      base.title = "{{input.name}}";
    } else if (kind === "update_prop") {
      base.target = trigKind() === "manual" ? "matching" : "trigger";
      base.propKey = "status";
      base.propValue = "done";
    } else if (kind === "webhook") {
      base.url = "https://";
      base.payloadJson = "";
    } else if (kind === "notify") {
      base.message = "Automation finished!";
    }
    setStepMap({ ...stepMap(), [id]: base });
    setStepOrder([...stepOrder(), id]);
  }

  function updateStep(id: string, patch: Partial<AutomationStep>) {
    const cur = stepMap()[id];
    if (!cur) return;
    setStepMap({ ...stepMap(), [id]: { ...cur, ...patch } });
  }

  function removeStep(id: string) {
    setStepOrder(stepOrder().filter((x) => x !== id));
    const next = { ...stepMap() };
    delete next[id];
    setStepMap(next);
  }

  function propsToText(p: Record<string, string> | undefined): string {
    if (!p) return "";
    return Object.entries(p)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
  }

  function parsePropsText(raw: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const part of raw.split(",")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim();
      const v = part.slice(eq + 1).trim();
      if (k) out[k] = v;
    }
    return out;
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (!name().trim()) return;
    await props.onSave(
      {
        name: name().trim(),
        description: description().trim(),
        enabled: enabled(),
        trigger: {
          kind: trigKind(),
          model: trigModel() || undefined,
          field: trigKind() === "prop.changed" ? trigField().trim() : undefined,
          equals: trigKind() === "prop.changed" ? trigEquals().trim() : undefined,
        },
        inputs: inputs().filter((x) => x.name.trim()),
        steps: steps(),
      },
      props.initial?.id,
    );
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form
        class="modal model-editor-modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <div>
            <h3>{props.initial ? `Edit Automation · ${props.initial.name}` : "New Automation"}</h3>
            <div class="muted" style="margin-top: 2px">
              Chain Triggers → Inputs → Actions → Outputs (bind to any Button block!)
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose}>
            ×
          </button>
        </div>

        <div class="model-identity-grid">
          <div class="field">
            <label><span>Automation Name</span></label>
            <input
              class="input"
              autofocus
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder="e.g. Kick off New Sprint, Archive Done Tasks..."
            />
          </div>
          <div class="field">
            <label><span>Description</span><span>optional</span></label>
            <input
              class="input"
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
              placeholder="What does this workflow do?"
            />
          </div>
        </div>

        {/* 1. TRIGGER */}
        <div class="auto-section">
          <div class="row" style="justify-content: space-between">
            <span class="popover-label" style="padding: 0">
              1 · Trigger (When)
            </span>
            <label class="req-toggle" style="height: 26px">
              <input
                type="checkbox"
                checked={enabled()}
                onChange={(e) => setEnabled(e.currentTarget.checked)}
              />
              <span>Enabled</span>
            </label>
          </div>
          <div class="field-grid">
            <div class="field">
              <label><span>Trigger Type</span></label>
              <select
                class="input compact"
                value={trigKind()}
                onChange={(e) => setTrigKind(e.currentTarget.value as AutomationTriggerKind)}
              >
                <option value="manual">▷ Button click / Manual run</option>
                <option value="webhook">↙ Inbound Webhook / Intake Form</option>
                <option value="node.created">✦ When an item is created</option>
                <option value="prop.changed">⇄ When a property changes</option>
              </select>
            </div>

            <Show when={trigKind() !== "manual" && trigKind() !== "webhook"}>
              <div class="field">
                <label><span>Filter Model</span><span>optional</span></label>
                <select
                  class="input compact"
                  value={trigModel()}
                  onChange={(e) => setTrigModel(e.currentTarget.value)}
                >
                  <option value="">Any model</option>
                  <For each={props.models}>{(m) => <option value={m.name}>{m.name}</option>}</For>
                </select>
              </div>
            </Show>

            <Show when={trigKind() === "prop.changed"}>
              <div class="field">
                <label><span>Property</span></label>
                <input
                  class="input compact"
                  value={trigField()}
                  onInput={(e) => setTrigField(e.currentTarget.value)}
                  placeholder="e.g. status"
                />
              </div>
              <div class="field">
                <label><span>Becomes Value</span><span>blank = any</span></label>
                <input
                  class="input compact"
                  value={trigEquals()}
                  onInput={(e) => setTrigEquals(e.currentTarget.value)}
                  placeholder="e.g. done"
                />
              </div>
            </Show>
          </div>
        </div>

        {/* 2. INPUTS (for Button / Manual / Webhook / Intake Form workflows) */}
        <Show when={trigKind() === "manual" || trigKind() === "webhook"}>
          <div class="auto-section">
            <div class="row" style="justify-content: space-between">
              <span class="popover-label" style="padding: 0">
                2 · Inputs ({trigKind() === "webhook" ? "Webhook JSON Fields & Intake Form" : "Optional Prompt Variables"})
              </span>
              <button type="button" class="base-add-btn" onClick={addInput}>
                + Add Input
              </button>
            </div>

            <Show
              when={inputs().length > 0}
              fallback={
                <div class="muted" style="font-size: 12.5px">
                  {trigKind() === "webhook"
                    ? "Add input fields to generate a shareable Intake Form and map JSON webhook keys via {{input.key}}."
                    : "No inputs — clicking a linked Button runs this automation instantly in 1 click."}
                </div>
              }
            >
              <div class="model-field-list">
                <For each={inputOrder()}>
                  {(iid) => {
                    const inp = () => inputMap()[iid]!;
                    return (
                      <div class="auto-input-row">
                        <input
                          class="input compact"
                          value={inp().name}
                          placeholder="key (e.g. title)"
                          onInput={(e) => updateInput(iid, { name: e.currentTarget.value })}
                        />
                        <input
                          class="input compact"
                          value={inp().label}
                          placeholder="Prompt label"
                          onInput={(e) => updateInput(iid, { label: e.currentTarget.value })}
                        />
                        <select
                          class="input compact"
                          value={inp().type}
                          onChange={(e) =>
                            updateInput(iid, {
                              type: e.currentTarget.value as AutomationInput["type"],
                            })
                          }
                        >
                          <option value="text">Text</option>
                          <option value="date">Date</option>
                          <option value="number">Number</option>
                          <option value="select">Select</option>
                        </select>
                        <input
                          class="input compact"
                          value={inp().type === "select" ? (inp().choices ?? "") : (inp().defaultVal ?? "")}
                          placeholder={inp().type === "select" ? "opt1, opt2" : "default"}
                          onInput={(e) =>
                            inp().type === "select"
                              ? updateInput(iid, { choices: e.currentTarget.value })
                              : updateInput(iid, { defaultVal: e.currentTarget.value })
                          }
                        />
                        <button
                          type="button"
                          class="icon-btn danger-hover"
                          onClick={() => removeInput(iid)}
                        >
                          ×
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>

        {/* 3. STEPS & OUTPUTS */}
        <div class="auto-section">
          <div class="row" style="justify-content: space-between">
            <span class="popover-label" style="padding: 0">
              {trigKind() === "manual" || trigKind() === "webhook" ? "3" : "2"} · Actions &amp; Outputs
            </span>
            <div class="row" style="gap: 5px">
              <button type="button" class="ghost-tool" onClick={() => addStep("create_item")}>
                + Create Item
              </button>
              <button type="button" class="ghost-tool" onClick={() => addStep("create_container")}>
                + Container
              </button>
              <button type="button" class="ghost-tool" onClick={() => addStep("update_prop")}>
                + Update Prop
              </button>
              <button type="button" class="ghost-tool" onClick={() => addStep("webhook")}>
                + Webhook
              </button>
              <button type="button" class="ghost-tool" onClick={() => addStep("notify")}>
                + Notify
              </button>
            </div>
          </div>

          <div class="muted" style="font-size: 12px">
            Variables: <code>{"{{today}}"}</code>, <code>{"{{input.key}}"}</code>,{" "}
            <code>{"{{trigger.title}}"}</code>, <code>{"{{step.1.title}}"}</code>
          </div>

          <div class="model-field-list">
            <For each={stepOrder()}>
              {(sid, idx) => {
                const s = () => stepMap()[sid]!;
                return (
                <div class="model-field-card open">
                  <div class="model-field-head">
                    <span class="field-type-glyph">{idx() + 1}</span>
                    <strong style="font-size: 13px">
                      {s().kind === "create_item"
                        ? "Create Item / Doc in Collection"
                        : s().kind === "create_container"
                          ? "Create Container"
                          : s().kind === "update_prop"
                            ? "Update Property"
                            : s().kind === "webhook"
                              ? "Output: Send Webhook (POST)"
                              : "Output: Notify Toast"}
                    </strong>
                    <button
                      type="button"
                      class="icon-btn danger-hover"
                      style="margin-left: auto"
                      onClick={() => removeStep(sid)}
                    >
                      ×
                    </button>
                  </div>

                  <div class="model-field-details">
                    <Show when={s().kind === "create_item"}>
                      <div class="field-grid">
                        <div class="field">
                          <label><span>Title</span></label>
                          <input
                            class="input compact"
                            value={s().title ?? ""}
                            onInput={(e) => updateStep(sid, { title: e.currentTarget.value })}
                            placeholder="e.g. Review {{input.name}}"
                          />
                        </div>
                        <div class="field">
                          <label><span>Target Container</span></label>
                          <select
                            class="input compact"
                            value={String(s().containerId ?? "")}
                            onChange={(e) =>
                              updateStep(sid, {
                                containerId: e.currentTarget.value
                                  ? Number(e.currentTarget.value)
                                  : undefined,
                              })
                            }
                          >
                            <option value="">Active (or previous step) container</option>
                            <For each={props.containers}>
                              {(c) => <option value={String(c.id)}>▣ {c.title}</option>}
                            </For>
                          </select>
                        </div>
                        <div class="field">
                          <label><span>Model</span></label>
                          <select
                            class="input compact"
                            value={s().model ?? ""}
                            onChange={(e) => updateStep(sid, { model: e.currentTarget.value })}
                          >
                            <option value="">Freeform</option>
                            <For each={props.models}>
                              {(m) => <option value={m.name}>{m.name}</option>}
                            </For>
                          </select>
                        </div>
                        <div class="field">
                          <label><span>Properties (key=val, ...)</span></label>
                          <input
                            class="input compact"
                            value={propsToText(s().props)}
                            onInput={(e) =>
                              updateStep(sid, { props: parsePropsText(e.currentTarget.value) })
                            }
                            placeholder="status=todo, due={{today}}"
                          />
                        </div>
                      </div>
                    </Show>

                    <Show when={s().kind === "create_container"}>
                      <div class="field-grid">
                        <div class="field">
                          <label><span>Container Name</span></label>
                          <input
                            class="input compact"
                            value={s().title ?? ""}
                            onInput={(e) => updateStep(sid, { title: e.currentTarget.value })}
                            placeholder="e.g. Sprint {{today}}"
                          />
                        </div>
                        <div class="field">
                          <label><span>Parent Container</span></label>
                          <select
                            class="input compact"
                            value={String(s().containerId ?? "")}
                            onChange={(e) =>
                              updateStep(sid, {
                                containerId: e.currentTarget.value
                                  ? Number(e.currentTarget.value)
                                  : undefined,
                              })
                            }
                          >
                            <option value="">Active container</option>
                            <For each={props.containers}>
                              {(c) => <option value={String(c.id)}>▣ {c.title}</option>}
                            </For>
                          </select>
                        </div>
                        <Show when={(props.templates ?? []).length > 0}>
                          <div class="field">
                            <label><span>Apply Template</span><span>optional</span></label>
                            <select
                              class="input compact"
                              value={String(s().templateId ?? "")}
                              onChange={(e) =>
                                updateStep(sid, {
                                  templateId: e.currentTarget.value
                                    ? Number(e.currentTarget.value)
                                    : undefined,
                                })
                              }
                            >
                              <option value="">Blank Container</option>
                              <For each={props.templates ?? []}>
                                {(tpl) => (
                                  <option value={String(tpl.id)}>
                                    ⊞ {tpl.name} ({tpl.blocks.length} blocks)
                                  </option>
                                )}
                              </For>
                            </select>
                          </div>
                        </Show>
                      </div>
                    </Show>

                    <Show when={s().kind === "update_prop"}>
                      <div class="field-grid">
                        <div class="field">
                          <label><span>Target Items</span></label>
                          <select
                            class="input compact"
                            value={s().target ?? "trigger"}
                            onChange={(e) =>
                              updateStep(sid, {
                                target: e.currentTarget.value as "trigger" | "prev_step" | "matching",
                              })
                            }
                          >
                            <option value="trigger">Triggering item</option>
                            <option value="prev_step">Item from previous step</option>
                            <option value="matching">All matching items in workspace</option>
                          </select>
                        </div>
                        <div class="field">
                          <label><span>Set Property</span></label>
                          <input
                            class="input compact"
                            value={s().propKey ?? ""}
                            onInput={(e) => updateStep(sid, { propKey: e.currentTarget.value })}
                            placeholder="e.g. completed_at"
                          />
                        </div>
                        <div class="field">
                          <label><span>To Value</span></label>
                          <input
                            class="input compact"
                            value={s().propValue ?? ""}
                            onInput={(e) => updateStep(sid, { propValue: e.currentTarget.value })}
                            placeholder="e.g. {{today}} or true"
                          />
                        </div>
                      </div>
                      <Show when={s().target === "matching"}>
                        <div class="field-grid">
                          <div class="field">
                            <label><span>Match Model</span></label>
                            <select
                              class="input compact"
                              value={s().matchModel ?? ""}
                              onChange={(e) =>
                                updateStep(sid, { matchModel: e.currentTarget.value })
                              }
                            >
                              <option value="">Any model</option>
                              <For each={props.models}>
                                {(m) => <option value={m.name}>{m.name}</option>}
                              </For>
                            </select>
                          </div>
                          <div class="field">
                            <label><span>Where Field</span></label>
                            <input
                              class="input compact"
                              value={s().matchField ?? ""}
                              onInput={(e) =>
                                updateStep(sid, { matchField: e.currentTarget.value })
                              }
                              placeholder="e.g. status"
                            />
                          </div>
                          <div class="field">
                            <label><span>Equals</span></label>
                            <input
                              class="input compact"
                              value={s().matchValue ?? ""}
                              onInput={(e) =>
                                updateStep(sid, { matchValue: e.currentTarget.value })
                              }
                              placeholder="e.g. done"
                            />
                          </div>
                        </div>
                      </Show>
                    </Show>

                    <Show when={s().kind === "webhook"}>
                      <div class="field">
                        <label><span>Webhook URL (HTTP POST)</span></label>
                        <input
                          class="input compact"
                          value={s().url ?? ""}
                          onInput={(e) => updateStep(sid, { url: e.currentTarget.value })}
                          placeholder="https://hooks.slack.com/... or http://localhost:5678/webhook/..."
                        />
                      </div>
                      <div class="field">
                        <label><span>JSON Payload</span><span>leave blank for default JSON</span></label>
                        <textarea
                          class="input compact"
                          style="min-height: 64px; font-family: ui-monospace, monospace"
                          value={s().payloadJson ?? ""}
                          onInput={(e) => updateStep(sid, { payloadJson: e.currentTarget.value })}
                          placeholder='{"text": "Created {{step.1.title}}"}'
                        />
                      </div>
                    </Show>

                    <Show when={s().kind === "notify"}>
                      <div class="field">
                        <label><span>Notification Message</span></label>
                        <input
                          class="input compact"
                          value={s().message ?? ""}
                          onInput={(e) => updateStep(sid, { message: e.currentTarget.value })}
                          placeholder="e.g. Added {{step.1.title}}!"
                        />
                      </div>
                    </Show>
                  </div>
                </div>
                );
              }}
            </For>
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="btn primary">
            Save Automation
          </button>
        </div>
      </form>
    </div>
  );
}

/* --- Automations Tab (Dashboard of Triggers, Workflows & Recent Run Outputs) --- */

export function AutomationsTab(props: {
  automations: AutomationDef[];
  runLogs: AutomationRunLog[];
  serverBaseUrl?: string;
  workspaceId?: number;
  onNotify?: (msg: string) => void;
  onOpenIntakeForm?: (a: AutomationDef) => void;
  onCreateNew: () => void;
  onEdit: (a: AutomationDef) => void;
  onRun: (a: AutomationDef) => void;
  onToggleEnabled: (a: AutomationDef) => void;
  onDelete: (a: AutomationDef) => void;
  onOpenNode: (n: TrackrNode) => void;
}) {
  function triggerLabel(a: AutomationDef): string {
    if (a.trigger.kind === "manual") return "Button / Manual";
    if (a.trigger.kind === "webhook") return "↙ Webhook / Form";
    if (a.trigger.kind === "node.created") {
      return `On create${a.trigger.model ? ` (${a.trigger.model})` : ""}`;
    }
    return `When ${a.trigger.field || "prop"}${a.trigger.equals ? ` → ${a.trigger.equals}` : " changes"}`;
  }

  function webhookUrlFor(a: AutomationDef): string {
    const base = (props.serverBaseUrl || "http://127.0.0.1:7331").replace(/\/+$/, "");
    const ws = props.workspaceId ?? 1;
    return `${base}/api/v1/workspaces/${ws}/hooks/${a.id}`;
  }

  function curlSnippetFor(a: AutomationDef): string {
    const sample: Record<string, string> = {};
    for (const inp of a.inputs) {
      sample[inp.name] = inp.defaultVal || `sample_${inp.name}`;
    }
    if (Object.keys(sample).length === 0) sample.title = "Hello from webhook";
    return `curl -X POST ${webhookUrlFor(a)} -H "Content-Type: application/json" -d '${JSON.stringify(sample)}'`;
  }

  function copyText(text: string, msg: string) {
    void writeClipboardText(text).then((ok) => {
      props.onNotify?.(ok ? msg : "Couldn't copy: the browser blocked clipboard access");
    });
  }

  return (
    <div style="display: flex; flex-direction: column; gap: 18px">
      <div class="row" style="justify-content: space-between">
        <div class="muted">
          Build reusable workflows with Triggers, Inbound Webhooks, Shareable Intake Forms, and Collection actions — or bind them to any Button block.
        </div>
        <button type="button" class="btn primary" onClick={props.onCreateNew}>
          + New Automation
        </button>
      </div>

      <Show
        when={props.automations.length > 0}
        fallback={
          <div class="empty-state">
            <div>No automations yet.</div>
            <div class="muted">
              Create workflows like "Start New Sprint", "Bug Report Intake Form", "Inbound Webhook", or "Log Completed Date".
            </div>
            <button type="button" class="btn primary" onClick={props.onCreateNew}>
              + Create First Automation
            </button>
          </div>
        }
      >
        <div class="models-grid">
          <For each={props.automations}>
            {(a) => (
              <div class="model-card">
                <div class="row" style="justify-content: space-between">
                  <div class="row" style="gap: 8px">
                    <span class={a.enabled ? "status-dot online" : "status-dot"} />
                    <strong>{a.name}</strong>
                  </div>
                  <span class={a.trigger.kind === "webhook" ? "npill npill-purple" : "npill npill-blue"}>
                    {triggerLabel(a)}
                  </span>
                </div>

                <Show when={a.description}>
                  <div class="muted">{a.description}</div>
                </Show>

                <div class="row" style="gap: 6px; flex-wrap: wrap">
                  <Show when={a.inputs.length > 0}>
                    <span class="pill">{a.inputs.length} inputs</span>
                  </Show>
                  <span class="pill">{a.steps.length} steps</span>
                  <For each={a.steps.slice(0, 3)}>
                    {(s) => <span class="subtle-tag">{s.kind.replace("_", " ")}</span>}
                  </For>
                </div>

                {/* Inbound Webhook Endpoint + Shareable Intake Form */}
                <Show when={a.trigger.kind === "webhook" || a.trigger.kind === "manual"}>
                  <div class="webhook-box">
                    <div class="webhook-url-row">
                      <span class="subtle-tag">POST</span>
                      <code class="webhook-url">{webhookUrlFor(a)}</code>
                    </div>
                    <div class="row" style="gap: 6px; flex-wrap: wrap">
                      <button
                        type="button"
                        class="ghost-tool"
                        onClick={() => copyText(webhookUrlFor(a), "Copied webhook URL")}
                      >
                        Copy URL
                      </button>
                      <button
                        type="button"
                        class="ghost-tool"
                        onClick={() => copyText(curlSnippetFor(a), "Copied curl command")}
                      >
                        Copy curl
                      </button>
                      <Show when={props.onOpenIntakeForm}>
                        <button
                          type="button"
                          class="ghost-tool active"
                          onClick={() => props.onOpenIntakeForm?.(a)}
                        >
                          ⊞ Open Intake Form
                        </button>
                      </Show>
                    </div>
                  </div>
                </Show>

                <div class="row" style="margin-top: auto; justify-content: space-between">
                  <button
                    type="button"
                    class="popover-ghost danger"
                    onClick={() => props.onDelete(a)}
                  >
                    Delete
                  </button>
                  <div class="row" style="gap: 6px">
                    <button
                      type="button"
                      class="btn"
                      onClick={() => props.onToggleEnabled(a)}
                    >
                      {a.enabled ? "Pause" : "Enable"}
                    </button>
                    <button type="button" class="btn" onClick={() => props.onEdit(a)}>
                      Edit
                    </button>
                    <button type="button" class="btn primary" onClick={() => props.onRun(a)}>
                      ▶ Run
                    </button>
                  </div>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>

      {/* Live Run History & Outputs */}
      <Show when={props.runLogs.length > 0}>
        <div style="display: flex; flex-direction: column; gap: 8px">
          <span class="popover-label" style="padding: 0">
            Recent Outputs &amp; Runs
          </span>
          <div class="run-log-list">
            <For each={props.runLogs}>
              {(log) => (
                <div class="run-log-row">
                  <span class={log.ok ? "npill npill-green" : "npill npill-red"}>
                    {log.ok ? "✓ OK" : "× Err"}
                  </span>
                  <strong>{log.automationName}</strong>
                  <span class="muted" style="flex: 1">
                    {log.summary}
                  </span>
                  <For each={log.createdNodes.slice(0, 3)}>
                    {(n) => (
                      <button
                        type="button"
                        class="relation-pill"
                        onClick={() => props.onOpenNode(n)}
                      >
                        ↗ {n.title}
                      </button>
                    )}
                  </For>
                  <span class="muted" style="font-size: 11.5px">
                    {log.ranAt}
                  </span>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}

/* --- Standalone Shareable Intake Form View (#form=<automationId>) --- */

export function IntakeFormView(props: {
  automation: AutomationDef | null;
  workspaceName: string;
  onSubmit: (automation: AutomationDef, inputs: Record<string, string>) => Promise<AutomationRunLog>;
  onBackToWorkspace: () => void;
}) {
  const buildInitial = () => {
    const out: Record<string, string> = {};
    for (const inp of props.automation?.inputs ?? []) {
      out[inp.name] = inp.defaultVal ?? "";
    }
    return out;
  };
  const [vals, setVals] = createSignal<Record<string, string>>(buildInitial());
  const [submitting, setSubmitting] = createSignal(false);
  const [result, setResult] = createSignal<AutomationRunLog | null>(null);
  const [copiedLink, setCopiedLink] = createSignal(false);

  async function handleSubmit(ev: SubmitEvent) {
    ev.preventDefault();
    const auto = props.automation;
    if (!auto) return;
    setSubmitting(true);
    try {
      const log = await props.onSubmit(auto, vals());
      setResult(log);
    } finally {
      setSubmitting(false);
    }
  }

  function resetForm() {
    setResult(null);
    setVals(buildInitial());
  }

  function copyShareLink() {
    void writeClipboardText(window.location.href).then((ok) => {
      if (!ok) return;
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    });
  }

  return (
    <div class="intake-shell">
      <div class="intake-topbar">
        <button type="button" class="ghost-tool" onClick={props.onBackToWorkspace}>
          ← Back to {props.workspaceName || "Workspace"}
        </button>
        <button type="button" class="ghost-tool" onClick={copyShareLink}>
          {copiedLink() ? "✓ Link Copied" : "↗ Copy Form Link"}
        </button>
      </div>

      <div class="intake-card">
        <Show
          when={props.automation}
          fallback={
            <div class="empty-state">
              <div>Intake form not found.</div>
              <div class="muted">
                This automation may have been deleted or belongs to a different vault.
              </div>
              <button type="button" class="btn primary" onClick={props.onBackToWorkspace}>
                Return to Workspace
              </button>
            </div>
          }
        >
          {(auto) => (
            <Show
              when={!result()}
              fallback={
                <div class="intake-success">
                  <div class={result()!.ok ? "npill npill-green" : "npill npill-red"}>
                    {result()!.ok ? "✓ Submitted" : "× Error"}
                  </div>
                  <h2>{auto().name}</h2>
                  <p class="muted">{result()!.summary}</p>
                  <div class="row" style="gap: 10px; margin-top: 8px">
                    <button type="button" class="btn primary" onClick={resetForm}>
                      Submit Another
                    </button>
                    <button type="button" class="btn" onClick={props.onBackToWorkspace}>
                      Open Workspace
                    </button>
                  </div>
                </div>
              }
            >
              <form class="intake-form" onSubmit={(e) => void handleSubmit(e)}>
                <div class="intake-head">
                  <span class="npill npill-purple">⊞ Intake Form</span>
                  <h1>{auto().name}</h1>
                  <Show when={auto().description}>
                    <p class="muted">{auto().description}</p>
                  </Show>
                </div>

                <Show
                  when={auto().inputs.length > 0}
                  fallback={
                    <div class="muted">
                      This workflow has no input fields — click Submit below to run it directly.
                    </div>
                  }
                >
                  <For each={auto().inputs}>
                    {(inp, idx) => (
                      <div class="field">
                        <label>
                          <span>{inp.label || inp.name}</span>
                        </label>
                        <Show
                          when={inp.type === "select"}
                          fallback={
                            <input
                              class="input"
                              autofocus={idx() === 0}
                              type={
                                inp.type === "date"
                                  ? "date"
                                  : inp.type === "number"
                                    ? "number"
                                    : "text"
                              }
                              value={vals()[inp.name] ?? ""}
                              onInput={(e) =>
                                setVals({ ...vals(), [inp.name]: e.currentTarget.value })
                              }
                              placeholder={inp.defaultVal || `Enter ${inp.label || inp.name}...`}
                            />
                          }
                        >
                          <select
                            class="input"
                            value={vals()[inp.name] ?? ""}
                            onChange={(e) =>
                              setVals({ ...vals(), [inp.name]: e.currentTarget.value })
                            }
                          >
                            <For
                              each={(inp.choices || "")
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean)}
                            >
                              {(opt) => <option value={opt}>{opt}</option>}
                            </For>
                          </select>
                        </Show>
                      </div>
                    )}
                  </For>
                </Show>

                <div class="row" style="justify-content: flex-end; margin-top: 6px">
                  <button type="submit" class="btn primary" disabled={submitting()}>
                    {submitting() ? "Submitting..." : "Submit"}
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
