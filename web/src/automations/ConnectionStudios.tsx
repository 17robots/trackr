import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type {
  ConnectionInfo,
  ConnectionInputDef,
  ConnectionOutputDef,
  ConnectionResources,
  SaveConnectionInputPayload,
  SaveConnectionOutputPayload,
  TestConnectionInputResult,
  TestConnectionOutputResult,
} from "../api";
import {
  extractOutputParamNames,
  findInputKind,
  findOutputKind,
  inputKindsForProvider,
  outputKindsForProvider,
  resourceOptionsFor,
  type ProviderInputKind,
  type ProviderOutputKind,
  type StudioPropField,
} from "./providerCatalog";
import type { AutomationDraft } from "./model";

export interface StudioActions {
  loadResources: (connectionName: string, refresh?: boolean) => Promise<ConnectionResources | null>;
  saveInput: (id: number | null, payload: SaveConnectionInputPayload) => Promise<ConnectionInputDef | null>;
  deleteInput: (id: number) => Promise<void>;
  testInput: (payload: {
    connection_name: string;
    event_kind: string;
    config: Record<string, unknown>;
    live?: boolean;
  }) => Promise<TestConnectionInputResult | null>;
  saveOutput: (id: number | null, payload: SaveConnectionOutputPayload) => Promise<ConnectionOutputDef | null>;
  deleteOutput: (id: number) => Promise<void>;
  testOutput: (payload: {
    connection_name: string;
    action_kind: string;
    config: Record<string, unknown>;
    params?: Record<string, string>;
    send?: boolean;
  }) => Promise<TestConnectionOutputResult | null>;
}

/** One quiet Obsidian-style frontmatter Property row. */
function ObsidianPropField(props: {
  field: StudioPropField;
  value: unknown;
  resources?: ConnectionResources | null;
  onChange: (next: unknown) => void;
}) {
  const resOpts = () => resourceOptionsFor(props.resources, props.field.resourceGroup);
  const strVal = () => (props.value === undefined || props.value === null ? "" : String(props.value));
  const boolVal = () => Boolean(props.value);
  const [customMode, setCustomMode] = createSignal(false);
  const isCustomInput = () => {
    if (!props.field.allowCustom) return false;
    if (customMode()) return true;
    const v = strVal();
    return Boolean(v && v.includes("{{"));
  };

  return (
    <div class="obs-prop-row">
      <div class="obs-prop-key">
        <span class="obs-prop-ico" aria-hidden="true">{props.field.icon}</span>
        <span>{props.field.label}</span>
      </div>
      <div class="obs-prop-val">
        <Show when={props.field.kind === "checkbox"}>
          <label class="obs-check">
            <input
              type="checkbox"
              checked={boolVal()}
              onChange={(e) => props.onChange(e.currentTarget.checked)}
            />
            <span>{props.field.hint || "Enabled"}</span>
          </label>
        </Show>

        <Show when={props.field.kind === "select"}>
          <select
            class="obs-inline-select"
            value={strVal()}
            onChange={(e) => {
              const v = e.currentTarget.value;
              const num = Number(v);
              props.onChange(props.field.key === "pollInterval" && Number.isFinite(num) ? num : v);
            }}
          >
            <For each={props.field.options ?? []}>
              {(o) => <option value={o.value}>{o.label}</option>}
            </For>
          </select>
        </Show>

        <Show when={props.field.kind === "resource"}>
          <Show
            when={resOpts().length > 0 && !isCustomInput()}
            fallback={
              <div style={{ display: "flex", "align-items": "center", gap: "6px", width: "100%" }}>
                <input
                  class="obs-inline-input"
                  style={{ flex: 1, "min-width": 0 }}
                  value={strVal()}
                  placeholder={props.field.placeholder ?? "Enter ID or {{param.*}}"}
                  onInput={(e) => props.onChange(e.currentTarget.value)}
                />
                <Show when={props.field.allowCustom && resOpts().length > 0}>
                  <button
                    type="button"
                    class="obs-btn ghost"
                    style={{ "flex-shrink": 0, padding: "2px 6px", "font-size": "11px" }}
                    title="Pick from loaded account resources"
                    onClick={() => setCustomMode(false)}
                  >
                    List
                  </button>
                </Show>
              </div>
            }
          >
            <div style={{ display: "flex", "align-items": "center", gap: "6px", width: "100%" }}>
              <select
                class="obs-inline-select"
                style={{ flex: 1, "min-width": 0 }}
                value={strVal()}
                onChange={(e) => props.onChange(e.currentTarget.value)}
              >
                <Show when={!resOpts().some((o) => o.id === "")}>
                  <option value="">{props.field.placeholder || "Default (none)"}</option>
                </Show>
                <Show when={strVal() !== "" && !resOpts().some((o) => o.id === strVal())}>
                  <option value={strVal()}>{strVal()}</option>
                </Show>
                <For each={resOpts()}>
                  {(o) => <option value={o.id}>{o.label}</option>}
                </For>
              </select>
              <Show when={props.field.allowCustom}>
                <button
                  type="button"
                  class="obs-btn ghost"
                  style={{ "flex-shrink": 0, padding: "2px 6px", "font-size": "11px" }}
                  title="Enter a custom ID or {{param.*}} template"
                  onClick={() => setCustomMode(true)}
                >
                  Custom
                </button>
              </Show>
            </div>
          </Show>
        </Show>

        <Show when={props.field.kind === "text" || props.field.kind === "number"}>
          <input
            class="obs-inline-input"
            type={props.field.kind === "number" ? "number" : "text"}
            value={strVal()}
            placeholder={props.field.placeholder ?? ""}
            onInput={(e) => props.onChange(e.currentTarget.value)}
          />
        </Show>
      </div>
    </div>
  );
}

/* =========================================================================
 * INPUT STUDIO (Obsidian Properties + Live Sample & Emitted Variables)
 * ========================================================================= */

export function InputStudioView(props: {
  initial?: ConnectionInputDef | null;
  connection: ConnectionInfo | null;
  connections: ConnectionInfo[];
  containerId: number;
  initialKindId?: string;
  resources?: ConnectionResources | null;
  actions: StudioActions;
  onBack: () => void;
  onSaved?: (saved: ConnectionInputDef) => void;
  onUseInAutomation?: (draft: AutomationDraft) => void;
}) {
  const startConnName = props.initial?.connection_name || props.connection?.name || props.connections[0]?.name || "";
  const [connName, setConnName] = createSignal(startConnName);
  const activeConn = createMemo(() => props.connections.find((c) => c.name === connName()) ?? props.connection);
  const availKinds = createMemo(() => inputKindsForProvider(activeConn()?.provider ?? "custom"));

  const startKind = findInputKind(props.initial?.event_kind || props.initialKindId || availKinds()[0]?.id || "custom_poll");
  const [kindId, setKindId] = createSignal(startKind.id);
  const [name, setName] = createSignal(props.initial?.name || startKind.defaultName);
  const [config, setConfig] = createSignal<Record<string, unknown>>({
    ...startKind.defaultConfig,
    ...(props.initial?.config ?? {}),
  });
  const [extraVars, setExtraVars] = createSignal<Array<{ name: string; path: string }>>(
    Array.isArray(props.initial?.config?.variables)
      ? (props.initial!.config.variables as Array<{ name: string; path: string }>)
      : [],
  );
  const [liveRes, setLiveRes] = createSignal<ConnectionResources | null>(props.resources ?? null);
  const [testing, setTesting] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [testResult, setTestResult] = createSignal<TestConnectionInputResult | null>(null);
  const [statusMsg, setStatusMsg] = createSignal("");

  const kindSpec = createMemo(() => findInputKind(kindId()));

  createEffect(
    () => connName(),
    (cn) => {
      if (!cn || liveRes()?.connection === cn) return;
      void props.actions.loadResources(cn, false).then((r) => {
        if (r) setLiveRes(r);
      });
    },
  );

  function switchKind(nextId: string) {
    const next = findInputKind(nextId);
    setKindId(next.id);
    if (!props.initial) setName(next.defaultName);
    setConfig({ ...next.defaultConfig });
    setTestResult(null);
  }

  function patchConfig(key: string, val: unknown) {
    setConfig((prev) => ({ ...prev, [key]: val }));
  }

  function fullConfig(): Record<string, unknown> {
    const vars = extraVars().filter((v) => v.name.trim() && v.path.trim());
    return vars.length > 0 ? { ...config(), variables: vars } : { ...config() };
  }

  async function runTest(live: boolean) {
    setTesting(true);
    setStatusMsg("");
    try {
      const res = await props.actions.testInput({
        connection_name: connName(),
        event_kind: kindId(),
        config: fullConfig(),
        live,
      });
      setTestResult(res);
      if (res?.ok) {
        const n = res.samples?.length ?? 0;
        setStatusMsg(live ? `Fetched ${n} matching sample${n === 1 ? "" : "s"} (read-only).` : `Compiled URL: ${res.url}`);
      } else if (res?.error) {
        setStatusMsg(res.error);
      }
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    if (!name().trim()) {
      setStatusMsg("Give this input a name.");
      return;
    }
    setSaving(true);
    setStatusMsg("");
    try {
      const saved = await props.actions.saveInput(props.initial?.id ?? null, {
        connection_name: connName(),
        container_id: props.initial?.container_id ?? props.containerId,
        name: name().trim(),
        event_kind: kindId(),
        config: fullConfig(),
      });
      if (saved) {
        setStatusMsg(`Saved “${saved.name}”`);
        props.onSaved?.(saved);
      }
    } finally {
      setSaving(false);
    }
  }

  async function useInAutomation() {
    let savedId = props.initial?.id ?? 0;
    if (!savedId) {
      const saved = await props.actions.saveInput(null, {
        connection_name: connName(),
        container_id: props.containerId,
        name: name().trim() || kindSpec().defaultName,
        event_kind: kindId(),
        config: fullConfig(),
      });
      if (!saved) return;
      savedId = saved.id;
    }
    const firstVar = kindSpec().variables[0]?.name ?? "Subject";
    props.onUseInAutomation?.({
      name: `${name().trim() || kindSpec().defaultName} → Page`,
      description: `Runs whenever ${name().trim() || kindSpec().label} emits a new item.`,
      enabled: true,
      trigger: {
        kind: "connection_event",
        connection: connName(),
        inputId: savedId,
        pollInterval: Number(config().pollInterval) || 15,
      },
      inputs: [],
      steps: [
        {
          kind: "create_item",
          title: `{{input.${firstVar}}}`,
          props: {},
        },
      ],
    });
  }

  const firstSampleVars = createMemo(() => testResult()?.samples?.[0]?.variables ?? null);

  return (
    <div class="obs-studio">
      <div class="obs-studio-topbar">
        <button type="button" class="obs-btn ghost" onClick={props.onBack}>
          ← Back
        </button>
        <div class="obs-studio-actions">
          <button type="button" class="obs-btn" disabled={testing()} onClick={() => void runTest(true)}>
            {testing() ? "Testing…" : "▶ Test fetch"}
          </button>
          <Show when={props.onUseInAutomation}>
            <button type="button" class="obs-btn" onClick={() => void useInAutomation()}>
              Use in automation →
            </button>
          </Show>
          <button type="button" class="obs-btn accent" disabled={saving()} onClick={() => void save()}>
            {saving() ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      <input
        class="obs-title-input"
        value={name()}
        placeholder="Input event name…"
        onInput={(e) => setName(e.currentTarget.value)}
      />

      <div class="obs-props">
        <div class="obs-props-head">
          <span>Properties · Input Event</span>
          <span class="muted">{kindSpec().transportLabel} · local home server</span>
        </div>

        <Show when={props.connections.length > 0}>
          <div class="obs-prop-row">
            <div class="obs-prop-key"><span class="obs-prop-ico">⇄</span><span>connection</span></div>
            <div class="obs-prop-val">
              <select class="obs-inline-select" value={connName()} onChange={(e) => setConnName(e.currentTarget.value)}>
                <option value="">None (public URL)</option>
                <For each={props.connections}>{(c) => <option value={c.name}>{c.name} ({c.provider})</option>}</For>
              </select>
            </div>
          </div>
        </Show>

        <div class="obs-prop-row">
          <div class="obs-prop-key"><span class="obs-prop-ico">◎</span><span>event_kind</span></div>
          <div class="obs-prop-val">
            <select class="obs-inline-select" value={kindId()} onChange={(e) => switchKind(e.currentTarget.value)}>
              <For each={availKinds()}>{(k) => <option value={k.id}>{k.label}</option>}</For>
            </select>
          </div>
        </div>

        <For each={kindSpec().fields}>
          {(f) => (
            <ObsidianPropField
              field={f}
              value={config()[f.key]}
              resources={liveRes()}
              onChange={(v) => patchConfig(f.key, v)}
            />
          )}
        </For>
      </div>

      <Show when={statusMsg()}>
        <div class="obs-status-note">{statusMsg()}</div>
      </Show>

      <div class="obs-sec-head">
        <h4>
          Emitted Variables <span class="muted">available as {"{{input.<Name>}}"}</span>
        </h4>
        <button
          type="button"
          class="obs-btn ghost"
          onClick={() => setExtraVars((prev) => [...prev, { name: "", path: "" }])}
        >
          + Map extra field
        </button>
      </div>

      <div class="obs-list">
        <For each={kindSpec().variables}>
          {(v) => (
            <div class="obs-list-row static">
              <div class="obs-list-main">
                <code class="obs-tok">{v.name}</code>
                <span class="obs-type-tag">{v.type}</span>
              </div>
              <div class="obs-list-sample">
                {firstSampleVars()?.[v.name] || v.sample}
              </div>
            </div>
          )}
        </For>
        <For each={extraVars()}>
          {(row, idx) => (
            <div class="obs-list-row static">
              <div class="obs-map-pair">
                <input
                  class="obs-inline-input mono"
                  placeholder="Variable name"
                  value={row.name}
                  onInput={(e) =>
                    setExtraVars((prev) => prev.map((r, i) => (i === idx() ? { ...r, name: e.currentTarget.value } : r)))
                  }
                />
                <span class="muted">←</span>
                <input
                  class="obs-inline-input mono"
                  placeholder="json.path"
                  value={row.path}
                  onInput={(e) =>
                    setExtraVars((prev) => prev.map((r, i) => (i === idx() ? { ...r, path: e.currentTarget.value } : r)))
                  }
                />
              </div>
              <button
                type="button"
                class="obs-btn ghost"
                onClick={() => setExtraVars((prev) => prev.filter((_, i) => i !== idx()))}
              >
                ×
              </button>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/* =========================================================================
 * OUTPUT STUDIO (Obsidian Properties + Markdown Body + Quiet Inspector)
 * ========================================================================= */

export function OutputStudioView(props: {
  initial?: ConnectionOutputDef | null;
  connection: ConnectionInfo | null;
  connections: ConnectionInfo[];
  containerId: number;
  initialKindId?: string;
  resources?: ConnectionResources | null;
  actions: StudioActions;
  onBack: () => void;
  onSaved?: (saved: ConnectionOutputDef) => void;
}) {
  const startConnName = props.initial?.connection_name || props.connection?.name || props.connections[0]?.name || "";
  const [connName, setConnName] = createSignal(startConnName);
  const activeConn = createMemo(() => props.connections.find((c) => c.name === connName()) ?? props.connection);
  const availKinds = createMemo(() => outputKindsForProvider(activeConn()?.provider ?? "custom"));

  const startKind = findOutputKind(props.initial?.action_kind || props.initialKindId || availKinds()[0]?.id || "custom_http");
  const [kindId, setKindId] = createSignal(startKind.id);
  const [name, setName] = createSignal(props.initial?.name || startKind.defaultName);
  const [config, setConfig] = createSignal<Record<string, unknown>>({
    ...startKind.defaultConfig,
    ...(props.initial?.config ?? {}),
  });
  const [extraReturns, setExtraReturns] = createSignal<Array<{ name: string; path: string }>>(
    Array.isArray(props.initial?.config?.returns)
      ? (props.initial!.config.returns as Array<{ name: string; path: string }>)
      : [],
  );
  const [liveRes, setLiveRes] = createSignal<ConnectionResources | null>(props.resources ?? null);
  const [inspTab, setInspTab] = createSignal<"preview" | "vars" | "http">("preview");
  const [dryRun, setDryRun] = createSignal<TestConnectionOutputResult | null>(null);
  const [testing, setTesting] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [statusMsg, setStatusMsg] = createSignal("");

  const kindSpec = createMemo(() => findOutputKind(kindId()));
  const paramNames = createMemo(() => extractOutputParamNames(config()));

  createEffect(
    () => connName(),
    (cn) => {
      if (!cn || liveRes()?.connection === cn) return;
      void props.actions.loadResources(cn, false).then((r) => {
        if (r) setLiveRes(r);
      });
    },
  );

  function switchKind(nextId: string) {
    const next = findOutputKind(nextId);
    setKindId(next.id);
    if (!props.initial) setName(next.defaultName);
    setConfig({ ...next.defaultConfig });
    setDryRun(null);
  }

  function patchConfig(key: string, val: unknown) {
    setConfig((prev) => ({ ...prev, [key]: val }));
  }

  function insertToken(token: string) {
    const cur = typeof config().body === "string" ? (config().body as string) : "";
    patchConfig("body", cur ? `${cur} ${token}` : token);
  }

  function fullConfig(): Record<string, unknown> {
    const rets = extraReturns().filter((r) => r.name.trim() && r.path.trim());
    return rets.length > 0 ? { ...config(), returns: rets } : { ...config() };
  }

  function sampleParams(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const p of paramNames()) {
      if (p.includes("email") || p.includes("recipient") || p.includes("attendee")) map[p] = "sam@acme.io";
      else if (p.includes("start")) map[p] = "2026-12-25T14:00:00";
      else if (p.includes("end")) map[p] = "2026-12-25T14:45:00";
      else if (p.includes("number") || p.includes("id")) map[p] = "42";
      else map[p] = `Sample ${p}`;
    }
    return map;
  }

  function fillPreview(raw: unknown): string {
    let s = typeof raw === "string" ? raw : "";
    const samples = sampleParams();
    for (const [k, v] of Object.entries(samples)) {
      s = s.replaceAll(`{{param.${k}}}`, v);
    }
    s = s.replaceAll("{{account.email}}", liveRes()?.account || activeConn()?.account_label || "you@example.com");
    s = s.replaceAll("{{account.timezone}}", liveRes()?.timezone || "UTC");
    s = s.replaceAll("{{today}}", new Date().toISOString().slice(0, 10));
    return s;
  }

  async function runDryTest(send: boolean) {
    setTesting(true);
    setStatusMsg("");
    try {
      const res = await props.actions.testOutput({
        connection_name: connName(),
        action_kind: kindId(),
        config: fullConfig(),
        params: sampleParams(),
        send,
      });
      setDryRun(res);
      if (res?.ok) {
        setStatusMsg(send ? `Sent cleanly (HTTP ${res.status ?? 200}).` : "Dry-run compiled cleanly — inspect HTTP tab.");
        if (!send) setInspTab("http");
      } else if (res?.error) {
        setStatusMsg(res.error);
      }
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    if (!name().trim()) {
      setStatusMsg("Give this output a name.");
      return;
    }
    setSaving(true);
    setStatusMsg("");
    try {
      const saved = await props.actions.saveOutput(props.initial?.id ?? null, {
        connection_name: connName(),
        container_id: props.initial?.container_id ?? props.containerId,
        name: name().trim(),
        action_kind: kindId(),
        config: fullConfig(),
      });
      if (saved) {
        setStatusMsg(`Saved “${saved.name}” — ready to use in Automations.`);
        props.onSaved?.(saved);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div class="obs-studio obs-studio-split">
      <div class="obs-studio-main">
        <div class="obs-studio-topbar">
          <button type="button" class="obs-btn ghost" onClick={props.onBack}>
            ← Back
          </button>
          <div class="obs-studio-actions">
            <button type="button" class="obs-btn" disabled={testing()} onClick={() => void runDryTest(false)}>
              {testing() ? "Compiling…" : "Dry-run"}
            </button>
            <button type="button" class="obs-btn accent" disabled={saving()} onClick={() => void save()}>
              {saving() ? "Saving…" : "Save"}
            </button>
          </div>
        </div>

        <input
          class="obs-title-input"
          value={name()}
          placeholder="Output action name…"
          onInput={(e) => setName(e.currentTarget.value)}
        />

        <div class="obs-props">
          <div class="obs-props-head">
            <span>Properties · {kindSpec().label}</span>
            <span class="muted">
              {liveRes()?.account || activeConn()?.account_label || activeConn()?.name || "No connection"}
            </span>
          </div>

          <Show when={props.connections.length > 0}>
            <div class="obs-prop-row">
              <div class="obs-prop-key"><span class="obs-prop-ico">⇄</span><span>connection</span></div>
              <div class="obs-prop-val">
                <select class="obs-inline-select" value={connName()} onChange={(e) => setConnName(e.currentTarget.value)}>
                  <option value="">None</option>
                  <For each={props.connections}>{(c) => <option value={c.name}>{c.name} ({c.provider})</option>}</For>
                </select>
              </div>
            </div>
          </Show>

          <div class="obs-prop-row">
            <div class="obs-prop-key"><span class="obs-prop-ico">◎</span><span>output_kind</span></div>
            <div class="obs-prop-val">
              <select class="obs-inline-select" value={kindId()} onChange={(e) => switchKind(e.currentTarget.value)}>
                <For each={availKinds()}>{(k) => <option value={k.id}>{k.label}</option>}</For>
              </select>
            </div>
          </div>

          <For each={kindSpec().fields}>
            {(f) => (
              <ObsidianPropField
                field={f}
                value={config()[f.key]}
                resources={liveRes()}
                onChange={(v) => patchConfig(f.key, v)}
              />
            )}
          </For>
        </div>

        <Show when={kindSpec().bodyMode !== "none"}>
          <div class="obs-body-wrap">
            <div class="obs-body-head">
              <span>{kindSpec().bodyLabel || "Body"}</span>
              <span class="muted">{"{{param.*}}"} values are asked when used in an automation</span>
            </div>
            <textarea
              class={`obs-md-body${kindSpec().bodyMode === "json" ? " mono" : ""}`}
              value={typeof config().body === "string" ? (config().body as string) : ""}
              placeholder={kindSpec().bodyPlaceholder || ""}
              onInput={(e) => patchConfig("body", e.currentTarget.value)}
            />
          </div>
        </Show>

        <Show when={statusMsg()}>
          <div class="obs-status-note">{statusMsg()}</div>
        </Show>
      </div>

      {/* Quiet Obsidian-style Right Inspector */}
      <aside class="obs-inspector">
        <div class="obs-insp-tabs">
          <button type="button" class={inspTab() === "preview" ? "obs-insp-tab active" : "obs-insp-tab"} onClick={() => setInspTab("preview")}>
            Preview
          </button>
          <button type="button" class={inspTab() === "vars" ? "obs-insp-tab active" : "obs-insp-tab"} onClick={() => setInspTab("vars")}>
            Variables
          </button>
          <button type="button" class={inspTab() === "http" ? "obs-insp-tab active" : "obs-insp-tab"} onClick={() => { setInspTab("http"); void runDryTest(false); }}>
            HTTP
          </button>
        </div>

        <div class="obs-insp-body">
          <Show when={inspTab() === "preview"}>
            <div class="obs-insp-sec">
              <div class="obs-insp-title">
                <span>Live Preview</span>
                <span>{kindSpec().shortLabel}</span>
              </div>
              <div class="obs-preview-sheet">
                <Show when={kindSpec().previewKind === "email"}>
                  <div class="obs-preview-meta">
                    <div><b>From:</b> {liveRes()?.account || activeConn()?.account_label || "Connected account"}</div>
                    <Show when={config().to}><div><b>To:</b> {fillPreview(config().to)}</div></Show>
                    <Show when={config().cc}><div><b>CC:</b> {fillPreview(config().cc)}</div></Show>
                    <Show when={config().subject}><div><b>Subject:</b> {fillPreview(config().subject)}</div></Show>
                    <Show when={Boolean(config().saveAsDraft)}><div class="obs-preview-tag">Saved as Draft</div></Show>
                  </div>
                </Show>
                <Show when={kindSpec().previewKind === "event"}>
                  <div class="obs-preview-meta">
                    <div><b>{fillPreview(config().title) || "Untitled event"}</b></div>
                    <div>{fillPreview(config().start) || "Start"} → {fillPreview(config().end) || "End"}</div>
                    <Show when={config().location}><div>{fillPreview(config().location)}</div></Show>
                    <Show when={config().attendees}><div>{fillPreview(config().attendees)}</div></Show>
                    <Show when={Boolean(config().isOnlineMeeting)}><div class="obs-preview-tag">Microsoft Teams link attached</div></Show>
                  </div>
                </Show>
                <Show when={kindSpec().previewKind === "issue"}>
                  <div class="obs-preview-meta">
                    <div><b>{fillPreview(config().repo) || "owner/repo"}</b></div>
                    <Show when={config().title}><div>{fillPreview(config().title)}</div></Show>
                    <Show when={config().labels}><div>Labels: {fillPreview(config().labels)}</div></Show>
                  </div>
                </Show>
                <Show when={kindSpec().previewKind === "message"}>
                  <div class="obs-preview-meta">
                    <div><b>Channel:</b> {fillPreview(config().channelId) || "#channel"}</div>
                    <Show when={config().title}><div><b>{fillPreview(config().title)}</b></div></Show>
                  </div>
                </Show>
                <div class="obs-preview-text">{fillPreview(config().body)}</div>
              </div>
            </div>

            <div class="obs-insp-sec">
              <div class="obs-insp-title">
                <span>Return Variables</span>
                <button
                  type="button"
                  class="obs-btn ghost"
                  onClick={() => setExtraReturns((prev) => [...prev, { name: "", path: "" }])}
                >
                  + Map
                </button>
              </div>
              <For each={kindSpec().returns}>
                {(r) => (
                  <div class="obs-insp-row">
                    <code class="obs-tok">{r.name}</code>
                    <span class="obs-insp-sample">{r.sample}</span>
                  </div>
                )}
              </For>
              <For each={extraReturns()}>
                {(row, idx) => (
                  <div class="obs-insp-map">
                    <input
                      class="obs-inline-input mono"
                      placeholder="Name"
                      value={row.name}
                      onInput={(e) => setExtraReturns((p) => p.map((x, i) => (i === idx() ? { ...x, name: e.currentTarget.value } : x)))}
                    />
                    <input
                      class="obs-inline-input mono"
                      placeholder="json.path"
                      value={row.path}
                      onInput={(e) => setExtraReturns((p) => p.map((x, i) => (i === idx() ? { ...x, path: e.currentTarget.value } : x)))}
                    />
                    <button type="button" class="obs-btn ghost" onClick={() => setExtraReturns((p) => p.filter((_, i) => i !== idx()))}>×</button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={inspTab() === "vars"}>
            <div class="obs-insp-sec">
              <div class="obs-insp-title">
                <span>Account Variables</span>
                <span>click to insert</span>
              </div>
              <div class="obs-insp-row clickable" onClick={() => insertToken("{{account.email}}")}>
                <code class="obs-tok">account.email</code>
                <span class="obs-insp-sample">{liveRes()?.account || activeConn()?.account_label || "—"}</span>
              </div>
              <div class="obs-insp-row clickable" onClick={() => insertToken("{{account.timezone}}")}>
                <code class="obs-tok">account.timezone</code>
                <span class="obs-insp-sample">{liveRes()?.timezone || "UTC"}</span>
              </div>
              <div class="obs-insp-row clickable" onClick={() => insertToken("{{today}}")}>
                <code class="obs-tok">today</code>
                <span class="obs-insp-sample">{new Date().toISOString().slice(0, 10)}</span>
              </div>
            </div>

            <div class="obs-insp-sec">
              <div class="obs-insp-title">
                <span>Caller Parameters</span>
                <span>{paramNames().length} detected</span>
              </div>
              <Show
                when={paramNames().length > 0}
                fallback={<div class="muted" style="font-size:11.5px">Type {"{{param.title}}"} in any field to expose it as a clean parameter in automations.</div>}
              >
                <For each={paramNames()}>
                  {(p) => (
                    <div class="obs-insp-row clickable" onClick={() => insertToken(`{{param.${p}}}`)}>
                      <code class="obs-tok">param.{p}</code>
                      <span class="obs-insp-sample">asked by step</span>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>

          <Show when={inspTab() === "http"}>
            <div class="obs-insp-sec">
              <div class="obs-insp-title">
                <span>Compiled Request</span>
                <span>auto-escaped</span>
              </div>
              <Show
                when={dryRun()?.ok}
                fallback={
                  <div class="muted" style="font-size:11.5px">
                    {dryRun()?.error || "Click Dry-run to inspect the compiled HTTP request."}
                  </div>
                }
              >
                <pre class="obs-code-mini">{`${dryRun()!.method ?? "POST"} ${dryRun()!.url ?? ""}\n\n${dryRun()!.body ?? ""}`}</pre>
              </Show>
            </div>
          </Show>
        </div>
      </aside>
    </div>
  );
}

/* =========================================================================
 * CONNECTION DETAIL STUDIO (Opens when you click Outlook / GitHub / etc.)
 * ========================================================================= */

export function ConnectionDetailStudio(props: {
  connection: ConnectionInfo;
  connections: ConnectionInfo[];
  inputs: ConnectionInputDef[];
  outputs: ConnectionOutputDef[];
  containerId: number;
  actions: StudioActions;
  onBack: () => void;
  onEditAuth: (c: ConnectionInfo) => void;
  onOAuthStart: (name: string) => string;
  onUseInputInAutomation?: (draft: AutomationDraft) => void;
}) {
  const [resources, setResources] = createSignal<ConnectionResources | null>(null);
  const [loadingRes, setLoadingRes] = createSignal(false);
  const [inMenuOpen, setInMenuOpen] = createSignal(false);
  const [outMenuOpen, setOutMenuOpen] = createSignal(false);
  const [editingInput, setEditingInput] = createSignal<{ def: ConnectionInputDef | null; kindId?: string } | null>(null);
  const [editingOutput, setEditingOutput] = createSignal<{ def: ConnectionOutputDef | null; kindId?: string } | null>(null);

  const connInputs = createMemo(() => props.inputs.filter((i) => i.connection_name === props.connection.name));
  const connOutputs = createMemo(() => props.outputs.filter((o) => o.connection_name === props.connection.name));
  const inputKinds = createMemo(() => inputKindsForProvider(props.connection.provider));
  const outputKinds = createMemo(() => outputKindsForProvider(props.connection.provider));

  async function refreshResources(force: boolean) {
    setLoadingRes(true);
    try {
      const r = await props.actions.loadResources(props.connection.name, force);
      if (r) setResources(r);
    } finally {
      setLoadingRes(false);
    }
  }

  createEffect(
    () => props.connection.name,
    () => {
      void refreshResources(false);
    },
  );

  return (
    <Show
      when={!editingInput() && !editingOutput()}
      fallback={
        <Show
          when={editingInput()}
          fallback={
            <OutputStudioView
              initial={editingOutput()!.def}
              initialKindId={editingOutput()!.kindId}
              connection={props.connection}
              connections={props.connections}
              containerId={props.containerId}
              resources={resources()}
              actions={props.actions}
              onBack={() => setEditingOutput(null)}
              onSaved={() => setEditingOutput(null)}
            />
          }
        >
          <InputStudioView
            initial={editingInput()!.def}
            initialKindId={editingInput()!.kindId}
            connection={props.connection}
            connections={props.connections}
            containerId={props.containerId}
            resources={resources()}
            actions={props.actions}
            onBack={() => setEditingInput(null)}
            onSaved={() => setEditingInput(null)}
            onUseInAutomation={props.onUseInputInAutomation}
          />
        </Show>
      }
    >
      <div class="obs-studio">
        <div class="obs-studio-topbar">
          <button type="button" class="obs-btn ghost" onClick={props.onBack}>
            ← Connections
          </button>
          <div class="obs-studio-actions">
            <button type="button" class="obs-btn" disabled={loadingRes()} onClick={() => void refreshResources(true)}>
              {loadingRes() ? "Syncing…" : "↻ Refresh variables"}
            </button>
            <Show when={props.connection.auth_kind === "oauth2" && props.connection.status !== "connected"}>
              <a class="obs-btn accent" href={props.onOAuthStart(props.connection.name)}>
                Sign in with OAuth
              </a>
            </Show>
            <button type="button" class="obs-btn" onClick={() => props.onEditAuth(props.connection)}>
              Auth…
            </button>
          </div>
        </div>

        <div class="obs-conn-heading">
          <h3>{props.connection.name}</h3>
          <span class={`obs-status-dot ${props.connection.status === "connected" ? "ok" : ""}`}>
            {props.connection.status === "connected" ? "Connected" : props.connection.status || "Disconnected"}
          </span>
        </div>

        {/* Auto-Loaded Live Account Variables in Obsidian Frontmatter Properties Style */}
        <div class="obs-props">
          <div class="obs-props-head">
            <span>Properties · Live Account Variables</span>
            <span class="muted">{props.connection.provider} · tokens stay on home server</span>
          </div>
          <div class="obs-prop-row">
            <div class="obs-prop-key"><span class="obs-prop-ico">@</span><span>account</span></div>
            <div class="obs-prop-val">
              <span>{resources()?.account || props.connection.account_label || "Not signed in yet"}</span>
              <span class="obs-tag">{props.connection.provider}</span>
            </div>
          </div>
          <Show when={resources()?.timezone}>
            <div class="obs-prop-row">
              <div class="obs-prop-key"><span class="obs-prop-ico">◷</span><span>timezone</span></div>
              <div class="obs-prop-val"><span>{resources()!.timezone}</span></div>
            </div>
          </Show>
          <For each={resources()?.groups ?? []}>
            {(g) => (
              <div class="obs-prop-row">
                <div class="obs-prop-key"><span class="obs-prop-ico">▤</span><span>{g.key}</span></div>
                <div class="obs-prop-val">
                  <Show
                    when={g.items.length > 0}
                    fallback={<span class="muted">Connect account &amp; click Refresh to load {g.label.toLowerCase()}</span>}
                  >
                    <For each={g.items.slice(0, 12)}>{(it) => <span class="obs-tag">{it.label}</span>}</For>
                    <Show when={g.items.length > 12}><span class="muted">+{g.items.length - 12} more</span></Show>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>

        {/* Inputs section */}
        <div class="obs-sec-head">
          <h4>Inputs <span class="muted">{connInputs().length} configured</span></h4>
          <button type="button" class="obs-btn" onClick={() => { setInMenuOpen((v) => !v); setOutMenuOpen(false); }}>
            + New input
          </button>
        </div>

        <Show when={inMenuOpen()}>
          <div class="obs-cmd-menu">
            <For each={inputKinds()}>
              {(k: ProviderInputKind) => (
                <button
                  type="button"
                  class="obs-cmd-item"
                  onClick={() => { setInMenuOpen(false); setEditingInput({ def: null, kindId: k.id }); }}
                >
                  <span>{k.label}</span>
                  <span class="muted">{k.summary}</span>
                </button>
              )}
            </For>
          </div>
        </Show>

        <div class="obs-list">
          <Show
            when={connInputs().length > 0}
            fallback={
              <div class="obs-empty-line">
                No configured inputs yet — click <b>+ New input</b> to pick a {props.connection.provider} event kind.
              </div>
            }
          >
            <For each={connInputs()}>
              {(inp) => {
                const spec = findInputKind(inp.event_kind);
                return (
                  <div class="obs-list-row" onClick={() => setEditingInput({ def: inp })}>
                    <div class="obs-list-main">
                      <strong>{inp.name}</strong>
                      <span class="obs-tag mono">{spec.shortLabel}</span>
                    </div>
                    <div class="obs-list-right">
                      <span class="obs-tok">{spec.variables.length} vars</span>
                      <button
                        type="button"
                        class="obs-btn ghost"
                        onClick={(e) => { e.stopPropagation(); void props.actions.deleteInput(inp.id); }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>

        {/* Outputs section */}
        <div class="obs-sec-head">
          <h4>Outputs <span class="muted">{connOutputs().length} configured</span></h4>
          <button type="button" class="obs-btn accent" onClick={() => { setOutMenuOpen((v) => !v); setInMenuOpen(false); }}>
            + New output
          </button>
        </div>

        <Show when={outMenuOpen()}>
          <div class="obs-cmd-menu">
            <For each={outputKinds()}>
              {(k: ProviderOutputKind) => (
                <button
                  type="button"
                  class="obs-cmd-item"
                  onClick={() => { setOutMenuOpen(false); setEditingOutput({ def: null, kindId: k.id }); }}
                >
                  <span>{k.label}</span>
                  <span class="muted">{k.summary}</span>
                </button>
              )}
            </For>
          </div>
        </Show>

        <div class="obs-list">
          <Show
            when={connOutputs().length > 0}
            fallback={
              <div class="obs-empty-line">
                No configured outputs yet — click <b>+ New output</b> to configure Email, Calendar Event, Issue, or API actions.
              </div>
            }
          >
            <For each={connOutputs()}>
              {(out) => {
                const spec = findOutputKind(out.action_kind);
                return (
                  <div class="obs-list-row" onClick={() => setEditingOutput({ def: out })}>
                    <div class="obs-list-main">
                      <strong>{out.name}</strong>
                      <span class="obs-tag mono">{spec.shortLabel}</span>
                    </div>
                    <div class="obs-list-right">
                      <span class="obs-tag">Returns {spec.returns.length} vars</span>
                      <button
                        type="button"
                        class="obs-btn ghost"
                        onClick={(e) => { e.stopPropagation(); void props.actions.deleteOutput(out.id); }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>
      </div>
    </Show>
  );
}
