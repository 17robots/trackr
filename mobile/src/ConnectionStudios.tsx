import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { AutomationDraftV2 } from "./AutomationEditorModal";
import {
  extractOutputParamNames,
  fillOutputPreview,
  findInputKind,
  findOutputKind,
  inputKindsForProvider,
  outputKindsForProvider,
  resourceOptionsFor,
  sampleParamsFor,
  type ProviderInputKind,
  type ProviderOutputKind,
  type StudioPropField,
} from "./connectionCatalog";
import { IconCheck, IconChevronDown, IconChevronRight, IconTrash } from "./Icons";
import { useTheme } from "./theme";
import type {
  ConnectionInfo,
  ConnectionInputDef,
  ConnectionOutputDef,
  ConnectionResources,
  SaveConnectionInputPayload,
  SaveConnectionOutputPayload,
  TestConnectionInputResult,
  TestConnectionOutputResult,
} from "./types";

const MONO_FONT = Platform.OS === "ios" ? "Menlo" : "monospace";

export interface MobileStudioActions {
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

/** Quiet inline Obsidian-style select row that opens a clean command menu right below it. */
function ObsidianInlineSelect({
  icon,
  label,
  value,
  displayLabel,
  placeholder,
  options,
  allowCustom,
  onChange,
}: {
  icon: string;
  label: string;
  value: string;
  displayLabel?: string;
  placeholder?: string;
  options: Array<{ value: string; label: string; sub?: string }>;
  allowCustom?: boolean;
  onChange: (next: string) => void;
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);

  const selectedOpt = options.find((o) => o.value === value);
  const shown = displayLabel || selectedOpt?.label || value || placeholder || "Select…";

  return (
    <View>
      <Pressable
        style={styles.propRow}
        onPress={() => {
          void Haptics.selectionAsync();
          setOpen((v) => !v);
        }}
      >
        <View style={styles.propKey}>
          <Text style={[styles.propIco, { color: theme.textMuted }]}>{icon}</Text>
          <Text style={[styles.propKeyTxt, { color: theme.textMuted }]} numberOfLines={1}>
            {label}
          </Text>
        </View>
        <View style={styles.propValRow}>
          <Text
            style={[
              styles.propValTxt,
              { color: value || selectedOpt ? theme.text : theme.textDim, flex: 1 },
            ]}
            numberOfLines={1}
          >
            {shown}
          </Text>
          <IconChevronDown size={13} color={theme.textMuted} />
        </View>
      </Pressable>

      {open && (
        <View style={[styles.cmdMenu, { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong }]}>
          {options.map((o) => {
            const active = o.value === value;
            return (
              <Pressable
                key={o.value}
                style={[styles.cmdItem, active && { backgroundColor: theme.accentBg }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onChange(o.value);
                  setOpen(false);
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={[
                      styles.cmdItemTitle,
                      { color: active ? theme.accent : theme.text },
                    ]}
                    numberOfLines={1}
                  >
                    {o.label}
                  </Text>
                  {o.sub ? (
                    <Text style={[styles.cmdItemSub, { color: theme.textMuted }]} numberOfLines={1}>
                      {o.sub}
                    </Text>
                  ) : null}
                </View>
                {active && <IconCheck size={13} color={theme.accent} />}
              </Pressable>
            );
          })}
          {allowCustom && (
            <View style={[styles.customInputWrap, { borderTopColor: theme.rowSep }]}>
              <TextInput
                style={[
                  styles.inlineInput,
                  { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border },
                ]}
                value={value}
                onChangeText={onChange}
                placeholder={placeholder || "Or type custom value…"}
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardAppearance={theme.mode}
              />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

/** One quiet Obsidian-style frontmatter Property row. */
function ObsidianPropField({
  field,
  value,
  resources,
  onChange,
}: {
  field: StudioPropField;
  value: unknown;
  resources?: ConnectionResources | null;
  onChange: (next: unknown) => void;
}) {
  const { theme } = useTheme();
  const resOpts = resourceOptionsFor(resources, field.resourceGroup);
  const strVal = value === undefined || value === null ? "" : String(value);
  const boolVal = Boolean(value);

  if (field.kind === "checkbox") {
    return (
      <View style={styles.propRow}>
        <View style={styles.propKey}>
          <Text style={[styles.propIco, { color: theme.textMuted }]}>{field.icon}</Text>
          <Text style={[styles.propKeyTxt, { color: theme.textMuted }]} numberOfLines={1}>
            {field.label}
          </Text>
        </View>
        <View style={styles.propValRow}>
          <Text style={[styles.checkHint, { color: theme.textSoft, flex: 1 }]} numberOfLines={2}>
            {field.hint || "Enabled"}
          </Text>
          <Switch
            value={boolVal}
            onValueChange={(v) => onChange(v)}
            trackColor={{ false: theme.borderStrong, true: theme.accent }}
          />
        </View>
      </View>
    );
  }

  if (field.kind === "select") {
    return (
      <ObsidianInlineSelect
        icon={field.icon}
        label={field.label}
        value={strVal}
        options={field.options ?? []}
        onChange={(v) => {
          const num = Number(v);
          onChange(field.key === "pollInterval" && Number.isFinite(num) ? num : v);
        }}
      />
    );
  }

  if (field.kind === "resource" && resOpts.length > 0) {
    return (
      <ObsidianInlineSelect
        icon={field.icon}
        label={field.label}
        value={strVal}
        placeholder={field.placeholder}
        allowCustom={field.allowCustom}
        options={resOpts.map((r) => ({ value: r.id, label: r.label, sub: r.meta }))}
        onChange={(v) => onChange(v)}
      />
    );
  }

  return (
    <View style={styles.propRow}>
      <View style={styles.propKey}>
        <Text style={[styles.propIco, { color: theme.textMuted }]}>{field.icon}</Text>
        <Text style={[styles.propKeyTxt, { color: theme.textMuted }]} numberOfLines={1}>
          {field.label}
        </Text>
      </View>
      <View style={styles.propValRow}>
        <TextInput
          style={[styles.propInput, { color: theme.text }]}
          value={strVal}
          onChangeText={(v) => onChange(v)}
          placeholder={field.placeholder ?? ""}
          placeholderTextColor={theme.textDim}
          keyboardType={field.kind === "number" ? "numeric" : "default"}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardAppearance={theme.mode}
        />
      </View>
    </View>
  );
}

/* =========================================================================
 * INPUT STUDIO (Obsidian Properties + Live Sample & Emitted Variables)
 * ========================================================================= */

export function MobileInputStudio({
  initial,
  connection,
  connections,
  containerId,
  initialKindId,
  resources,
  actions,
  onBack,
  onSaved,
  onUseInAutomation,
}: {
  initial?: ConnectionInputDef | null;
  connection: ConnectionInfo | null;
  connections: ConnectionInfo[];
  containerId: number;
  initialKindId?: string;
  resources?: ConnectionResources | null;
  actions: MobileStudioActions;
  onBack: () => void;
  onSaved?: (saved: ConnectionInputDef) => void;
  onUseInAutomation?: (draft: AutomationDraftV2) => void;
}) {
  const { theme } = useTheme();
  const startConnName = initial?.connection_name || connection?.name || connections[0]?.name || "";
  const [connName, setConnName] = useState(startConnName);

  const activeConn = useMemo(
    () => connections.find((c) => c.name === connName) ?? connection,
    [connections, connName, connection],
  );
  const availKinds = useMemo(
    () => inputKindsForProvider(activeConn?.provider ?? "custom"),
    [activeConn?.provider],
  );

  const startKind = findInputKind(initial?.event_kind || initialKindId || availKinds[0]?.id || "custom_poll");
  const [kindId, setKindId] = useState(startKind.id);
  const [name, setName] = useState(initial?.name || startKind.defaultName);
  const [config, setConfig] = useState<Record<string, unknown>>({
    ...startKind.defaultConfig,
    ...(initial?.config ?? {}),
  });
  const [extraVars, setExtraVars] = useState<Array<{ name: string; path: string }>>(
    Array.isArray(initial?.config?.variables)
      ? (initial.config.variables as Array<{ name: string; path: string }>)
      : [],
  );
  const [liveRes, setLiveRes] = useState<ConnectionResources | null>(resources ?? null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionInputResult | null>(null);
  const [statusMsg, setStatusMsg] = useState("");

  const kindSpec = useMemo(() => findInputKind(kindId), [kindId]);

  useEffect(() => {
    if (!connName || liveRes?.connection === connName) return;
    let alive = true;
    void actions.loadResources(connName, false).then((r) => {
      if (alive && r) setLiveRes(r);
    });
    return () => {
      alive = false;
    };
  }, [connName]);

  const switchKind = (nextId: string) => {
    const next = findInputKind(nextId);
    setKindId(next.id);
    if (!initial) setName(next.defaultName);
    setConfig({ ...next.defaultConfig });
    setTestResult(null);
  };

  const patchConfig = (key: string, val: unknown) => {
    setConfig((prev) => ({ ...prev, [key]: val }));
  };

  const fullConfig = (): Record<string, unknown> => {
    const vars = extraVars.filter((v) => v.name.trim() && v.path.trim());
    return vars.length > 0 ? { ...config, variables: vars } : { ...config };
  };

  const runTest = async (live: boolean) => {
    setTesting(true);
    setStatusMsg("");
    try {
      const res = await actions.testInput({
        connection_name: connName,
        event_kind: kindId,
        config: fullConfig(),
        live,
      });
      setTestResult(res);
      if (res?.ok) {
        const n = res.samples?.length ?? 0;
        setStatusMsg(
          live
            ? `Fetched ${n} matching sample${n === 1 ? "" : "s"} (read-only).`
            : `Compiled URL: ${res.url}`,
        );
      } else if (res?.error) {
        setStatusMsg(res.error);
      }
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!name.trim()) {
      setStatusMsg("Give this input a name.");
      return;
    }
    setSaving(true);
    setStatusMsg("");
    try {
      const saved = await actions.saveInput(initial?.id ?? null, {
        connection_name: connName,
        container_id: initial?.container_id ?? containerId,
        name: name.trim(),
        event_kind: kindId,
        config: fullConfig(),
      });
      if (saved) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStatusMsg(`Saved “${saved.name}”`);
        onSaved?.(saved);
      }
    } finally {
      setSaving(false);
    }
  };

  const useInAutomation = async () => {
    let savedId = initial?.id ?? 0;
    if (!savedId) {
      setSaving(true);
      try {
        const saved = await actions.saveInput(null, {
          connection_name: connName,
          container_id: containerId,
          name: name.trim() || kindSpec.defaultName,
          event_kind: kindId,
          config: fullConfig(),
        });
        if (!saved) return;
        savedId = saved.id;
      } finally {
        setSaving(false);
      }
    }
    const firstVar = kindSpec.variables[0]?.name ?? "Subject";
    onUseInAutomation?.({
      name: `${name.trim() || kindSpec.defaultName} → Page`,
      description: `Runs whenever ${name.trim() || kindSpec.label} emits a new item.`,
      enabled: true,
      trigger: {
        kind: "connection_event",
        connection: connName,
        inputId: savedId,
        pollInterval: Number(config.pollInterval) || 15,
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
  };

  const firstSampleVars = testResult?.samples?.[0]?.variables ?? null;

  return (
    <View style={styles.studio}>
      {/* Top action bar */}
      <View style={styles.topBar}>
        <Pressable style={styles.ghostBtn} onPress={onBack} hitSlop={8}>
          <Text style={[styles.ghostBtnTxt, { color: theme.textSoft }]}>← Back</Text>
        </Pressable>
        <View style={styles.topActions}>
          <Pressable
            style={[styles.obsBtn, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
            disabled={testing}
            onPress={() => void runTest(true)}
          >
            {testing ? (
              <ActivityIndicator size={12} color={theme.accent} />
            ) : (
              <Text style={[styles.obsBtnTxt, { color: theme.textSoft }]}>▶ Test fetch</Text>
            )}
          </Pressable>
          <Pressable
            style={[styles.obsBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
            disabled={saving}
            onPress={() => void save()}
          >
            <Text style={[styles.obsBtnTxt, { color: theme.accentText, fontWeight: "600" }]}>
              {saving ? "Saving…" : "Save"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Borderless Document Title */}
      <TextInput
        style={[styles.titleInput, { color: theme.text }]}
        value={name}
        onChangeText={setName}
        placeholder="Input event name…"
        placeholderTextColor={theme.textDim}
        keyboardAppearance={theme.mode}
      />

      {onUseInAutomation ? (
        <Pressable
          style={[
            styles.obsBtn,
            {
              alignSelf: "flex-start",
              backgroundColor: theme.accentBg,
              borderColor: theme.accentBorder,
            },
          ]}
          onPress={() => void useInAutomation()}
        >
          <Text style={[styles.obsBtnTxt, { color: theme.accent, fontWeight: "600" }]}>
            Use in automation →
          </Text>
        </Pressable>
      ) : null}

      {/* Frontmatter Properties Block */}
      <View style={[styles.propsBlock, { borderColor: theme.border }]}>
        <View style={styles.propsHead}>
          <Text style={[styles.propsHeadTitle, { color: theme.textMuted }]}>
            Properties · Input Event
          </Text>
          <Text style={[styles.propsHeadSub, { color: theme.textDim }]}>
            {kindSpec.transportLabel} · home server
          </Text>
        </View>

        {connections.length > 0 && (
          <ObsidianInlineSelect
            icon="⇄"
            label="connection"
            value={connName}
            options={[
              { value: "", label: "None (public URL)" },
              ...connections.map((c) => ({ value: c.name, label: `${c.name} (${c.provider})` })),
            ]}
            onChange={setConnName}
          />
        )}

        <ObsidianInlineSelect
          icon="◎"
          label="event_kind"
          value={kindId}
          options={availKinds.map((k) => ({ value: k.id, label: k.label, sub: k.summary }))}
          onChange={switchKind}
        />

        {kindSpec.fields.map((f) => (
          <ObsidianPropField
            key={f.key}
            field={f}
            value={config[f.key]}
            resources={liveRes}
            onChange={(v) => patchConfig(f.key, v)}
          />
        ))}
      </View>

      {statusMsg ? (
        <View
          style={[
            styles.statusNote,
            { borderLeftColor: theme.accent, backgroundColor: theme.bgInput },
          ]}
        >
          <Text style={[styles.statusNoteTxt, { color: theme.textSoft }]}>{statusMsg}</Text>
        </View>
      ) : null}

      {/* Emitted Variables */}
      <View style={styles.secHead}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          <Text style={[styles.secTitle, { color: theme.text }]}>Emitted Variables</Text>
          <Text style={[styles.secSub, { color: theme.textMuted }]}>{"{{input.<Name>}}"}</Text>
        </View>
        <Pressable
          style={styles.ghostBtn}
          onPress={() => setExtraVars((prev) => [...prev, { name: "", path: "" }])}
        >
          <Text style={[styles.ghostBtnTxt, { color: theme.accent }]}>+ Map field</Text>
        </Pressable>
      </View>

      <View style={[styles.listBlock, { borderTopColor: theme.border }]}>
        {kindSpec.variables.map((v) => (
          <View key={v.name} style={[styles.listRow, { borderBottomColor: theme.border }]}>
            <View style={styles.listMain}>
              <View style={[styles.tokPill, { backgroundColor: theme.accentBg }]}>
                <Text style={[styles.tokTxt, { color: theme.accent }]}>{v.name}</Text>
              </View>
              <Text style={[styles.typeTag, { color: theme.textMuted }]}>{v.type}</Text>
            </View>
            <Text style={[styles.listSample, { color: theme.textSoft }]} numberOfLines={1}>
              {firstSampleVars?.[v.name] || v.sample}
            </Text>
          </View>
        ))}

        {extraVars.map((row, idx) => (
          <View key={`extra-${idx}`} style={[styles.listRow, { borderBottomColor: theme.border }]}>
            <View style={styles.mapPair}>
              <TextInput
                style={[styles.mapInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
                placeholder="Variable"
                placeholderTextColor={theme.textDim}
                value={row.name}
                autoCapitalize="none"
                onChangeText={(txt) =>
                  setExtraVars((prev) => prev.map((r, i) => (i === idx ? { ...r, name: txt } : r)))
                }
                keyboardAppearance={theme.mode}
              />
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>←</Text>
              <TextInput
                style={[styles.mapInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
                placeholder="json.path"
                placeholderTextColor={theme.textDim}
                value={row.path}
                autoCapitalize="none"
                onChangeText={(txt) =>
                  setExtraVars((prev) => prev.map((r, i) => (i === idx ? { ...r, path: txt } : r)))
                }
                keyboardAppearance={theme.mode}
              />
            </View>
            <Pressable
              hitSlop={8}
              onPress={() => setExtraVars((prev) => prev.filter((_, i) => i !== idx))}
            >
              <IconTrash size={14} color={theme.err} />
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}

/* =========================================================================
 * OUTPUT STUDIO (Obsidian Properties + Markdown Composer + Tabbed Inspector)
 * ========================================================================= */

export function MobileOutputStudio({
  initial,
  connection,
  connections,
  containerId,
  initialKindId,
  resources,
  actions,
  onBack,
  onSaved,
}: {
  initial?: ConnectionOutputDef | null;
  connection: ConnectionInfo | null;
  connections: ConnectionInfo[];
  containerId: number;
  initialKindId?: string;
  resources?: ConnectionResources | null;
  actions: MobileStudioActions;
  onBack: () => void;
  onSaved?: (saved: ConnectionOutputDef) => void;
}) {
  const { theme } = useTheme();
  const startConnName = initial?.connection_name || connection?.name || connections[0]?.name || "";
  const [connName, setConnName] = useState(startConnName);

  const activeConn = useMemo(
    () => connections.find((c) => c.name === connName) ?? connection,
    [connections, connName, connection],
  );
  const availKinds = useMemo(
    () => outputKindsForProvider(activeConn?.provider ?? "custom"),
    [activeConn?.provider],
  );

  const startKind = findOutputKind(initial?.action_kind || initialKindId || availKinds[0]?.id || "custom_http");
  const [kindId, setKindId] = useState(startKind.id);
  const [name, setName] = useState(initial?.name || startKind.defaultName);
  const [config, setConfig] = useState<Record<string, unknown>>({
    ...startKind.defaultConfig,
    ...(initial?.config ?? {}),
  });
  const [extraReturns, setExtraReturns] = useState<Array<{ name: string; path: string }>>(
    Array.isArray(initial?.config?.returns)
      ? (initial.config.returns as Array<{ name: string; path: string }>)
      : [],
  );
  const [liveRes, setLiveRes] = useState<ConnectionResources | null>(resources ?? null);
  const [inspTab, setInspTab] = useState<"preview" | "vars" | "http">("preview");
  const [dryRun, setDryRun] = useState<TestConnectionOutputResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const kindSpec = useMemo(() => findOutputKind(kindId), [kindId]);
  const paramNames = useMemo(() => extractOutputParamNames(config), [config]);
  const samples = useMemo(() => sampleParamsFor(paramNames), [paramNames]);

  useEffect(() => {
    if (!connName || liveRes?.connection === connName) return;
    let alive = true;
    void actions.loadResources(connName, false).then((r) => {
      if (alive && r) setLiveRes(r);
    });
    return () => {
      alive = false;
    };
  }, [connName]);

  const switchKind = (nextId: string) => {
    const next = findOutputKind(nextId);
    setKindId(next.id);
    if (!initial) setName(next.defaultName);
    setConfig({ ...next.defaultConfig });
    setDryRun(null);
  };

  const patchConfig = (key: string, val: unknown) => {
    setConfig((prev) => ({ ...prev, [key]: val }));
  };

  const insertToken = (token: string) => {
    void Haptics.selectionAsync();
    const cur = typeof config.body === "string" ? config.body : "";
    patchConfig("body", cur ? `${cur} ${token}` : token);
  };

  const fullConfig = (): Record<string, unknown> => {
    const rets = extraReturns.filter((r) => r.name.trim() && r.path.trim());
    return rets.length > 0 ? { ...config, returns: rets } : { ...config };
  };

  const previewText = (raw: unknown) =>
    fillOutputPreview(raw, {
      params: samples,
      account: liveRes?.account || activeConn?.account_label || "you@example.com",
      timezone: liveRes?.timezone || "UTC",
    });

  const runDryTest = async (send: boolean) => {
    setTesting(true);
    setStatusMsg("");
    try {
      const res = await actions.testOutput({
        connection_name: connName,
        action_kind: kindId,
        config: fullConfig(),
        params: samples,
        send,
      });
      setDryRun(res);
      if (res?.ok) {
        setStatusMsg(
          send
            ? `Sent cleanly (HTTP ${res.status ?? 200}).`
            : "Dry-run compiled cleanly — inspect HTTP tab.",
        );
        if (!send) setInspTab("http");
      } else if (res?.error) {
        setStatusMsg(res.error);
      }
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!name.trim()) {
      setStatusMsg("Give this output a name.");
      return;
    }
    setSaving(true);
    setStatusMsg("");
    try {
      const saved = await actions.saveOutput(initial?.id ?? null, {
        connection_name: connName,
        container_id: initial?.container_id ?? containerId,
        name: name.trim(),
        action_kind: kindId,
        config: fullConfig(),
      });
      if (saved) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStatusMsg(`Saved “${saved.name}” — ready to use in Automations.`);
        onSaved?.(saved);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.studio}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable style={styles.ghostBtn} onPress={onBack} hitSlop={8}>
          <Text style={[styles.ghostBtnTxt, { color: theme.textSoft }]}>← Back</Text>
        </Pressable>
        <View style={styles.topActions}>
          <Pressable
            style={[styles.obsBtn, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
            disabled={testing}
            onPress={() => void runDryTest(false)}
          >
            {testing ? (
              <ActivityIndicator size={12} color={theme.accent} />
            ) : (
              <Text style={[styles.obsBtnTxt, { color: theme.textSoft }]}>Dry-run</Text>
            )}
          </Pressable>
          <Pressable
            style={[styles.obsBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
            disabled={saving}
            onPress={() => void save()}
          >
            <Text style={[styles.obsBtnTxt, { color: theme.accentText, fontWeight: "600" }]}>
              {saving ? "Saving…" : "Save"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Document Title */}
      <TextInput
        style={[styles.titleInput, { color: theme.text }]}
        value={name}
        onChangeText={setName}
        placeholder="Output action name…"
        placeholderTextColor={theme.textDim}
        keyboardAppearance={theme.mode}
      />

      {/* Frontmatter Properties */}
      <View style={[styles.propsBlock, { borderColor: theme.border }]}>
        <View style={styles.propsHead}>
          <Text style={[styles.propsHeadTitle, { color: theme.textMuted }]}>
            Properties · {kindSpec.label}
          </Text>
          <Text style={[styles.propsHeadSub, { color: theme.textDim }]} numberOfLines={1}>
            {liveRes?.account || activeConn?.account_label || activeConn?.name || "No connection"}
          </Text>
        </View>

        {connections.length > 0 && (
          <ObsidianInlineSelect
            icon="⇄"
            label="connection"
            value={connName}
            options={[
              { value: "", label: "None" },
              ...connections.map((c) => ({ value: c.name, label: `${c.name} (${c.provider})` })),
            ]}
            onChange={setConnName}
          />
        )}

        <ObsidianInlineSelect
          icon="◎"
          label="output_kind"
          value={kindId}
          options={availKinds.map((k) => ({ value: k.id, label: k.label, sub: k.summary }))}
          onChange={switchKind}
        />

        {kindSpec.fields.map((f) => (
          <ObsidianPropField
            key={f.key}
            field={f}
            value={config[f.key]}
            resources={liveRes}
            onChange={(v) => patchConfig(f.key, v)}
          />
        ))}
      </View>

      {/* Markdown / JSON Composer */}
      {kindSpec.bodyMode !== "none" && (
        <View style={styles.bodyWrap}>
          <View style={styles.bodyHead}>
            <Text style={[styles.propsHeadTitle, { color: theme.textMuted }]}>
              {kindSpec.bodyLabel || "Body"}
            </Text>
            <Text style={[styles.propsHeadSub, { color: theme.textDim }]}>
              {"{{param.*}} asked in step"}
            </Text>
          </View>
          <TextInput
            style={[
              styles.mdBody,
              {
                color: theme.text,
                backgroundColor: theme.bgInput,
                borderColor: theme.border,
                fontFamily: kindSpec.bodyMode === "json" ? MONO_FONT : undefined,
                fontSize: kindSpec.bodyMode === "json" ? 12 : 14,
              },
            ]}
            multiline
            textAlignVertical="top"
            value={typeof config.body === "string" ? config.body : ""}
            onChangeText={(txt) => patchConfig("body", txt)}
            placeholder={kindSpec.bodyPlaceholder || ""}
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
          />
        </View>
      )}

      {statusMsg ? (
        <View
          style={[
            styles.statusNote,
            { borderLeftColor: theme.accent, backgroundColor: theme.bgInput },
          ]}
        >
          <Text style={[styles.statusNoteTxt, { color: theme.textSoft }]}>{statusMsg}</Text>
        </View>
      ) : null}

      {/* Quiet Obsidian Inspector (Stacked for Mobile) */}
      <View style={[styles.inspector, { borderTopColor: theme.border }]}>
        <View style={[styles.inspTabs, { borderBottomColor: theme.border }]}>
          {(
            [
              { id: "preview", label: "Preview" },
              { id: "vars", label: `Variables (${paramNames.length})` },
              { id: "http", label: "HTTP" },
            ] as const
          ).map((t) => {
            const active = inspTab === t.id;
            return (
              <Pressable
                key={t.id}
                style={[styles.inspTab, active && { backgroundColor: theme.pillBg }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setInspTab(t.id);
                  if (t.id === "http") void runDryTest(false);
                }}
              >
                <Text
                  style={[
                    styles.inspTabTxt,
                    { color: active ? theme.text : theme.textMuted, fontWeight: active ? "600" : "400" },
                  ]}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {inspTab === "preview" && (
          <View style={styles.inspBody}>
            <View style={styles.inspSec}>
              <View style={styles.inspTitleRow}>
                <Text style={[styles.inspTitle, { color: theme.textMuted }]}>LIVE PREVIEW</Text>
                <Text style={[styles.propsHeadSub, { color: theme.textDim }]}>{kindSpec.shortLabel}</Text>
              </View>
              <View
                style={[
                  styles.previewSheet,
                  { backgroundColor: theme.bgInput, borderColor: theme.border },
                ]}
              >
                {kindSpec.previewKind === "email" && (
                  <View style={[styles.previewMeta, { borderBottomColor: theme.border }]}>
                    <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                      <Text style={{ color: theme.text, fontWeight: "600" }}>From: </Text>
                      {liveRes?.account || activeConn?.account_label || "Connected account"}
                    </Text>
                    {Boolean(config.to) && (
                      <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                        <Text style={{ color: theme.text, fontWeight: "600" }}>To: </Text>
                        {previewText(config.to)}
                      </Text>
                    )}
                    {Boolean(config.cc) && (
                      <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                        <Text style={{ color: theme.text, fontWeight: "600" }}>CC: </Text>
                        {previewText(config.cc)}
                      </Text>
                    )}
                    {Boolean(config.subject) && (
                      <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                        <Text style={{ color: theme.text, fontWeight: "600" }}>Subject: </Text>
                        {previewText(config.subject)}
                      </Text>
                    )}
                    {Boolean(config.saveAsDraft) && (
                      <Text style={[styles.previewTag, { color: theme.accent }]}>Saved as Draft</Text>
                    )}
                  </View>
                )}

                {kindSpec.previewKind === "event" && (
                  <View style={[styles.previewMeta, { borderBottomColor: theme.border }]}>
                    <Text style={[styles.previewMetaLine, { color: theme.text, fontWeight: "600" }]}>
                      {previewText(config.title) || "Untitled event"}
                    </Text>
                    <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                      {previewText(config.start) || "Start"} → {previewText(config.end) || "End"}
                    </Text>
                    {Boolean(config.location) && (
                      <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                        {previewText(config.location)}
                      </Text>
                    )}
                    {Boolean(config.attendees) && (
                      <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                        {previewText(config.attendees)}
                      </Text>
                    )}
                    {Boolean(config.isOnlineMeeting) && (
                      <Text style={[styles.previewTag, { color: theme.accent }]}>
                        Microsoft Teams link attached
                      </Text>
                    )}
                  </View>
                )}

                {kindSpec.previewKind === "issue" && (
                  <View style={[styles.previewMeta, { borderBottomColor: theme.border }]}>
                    <Text style={[styles.previewMetaLine, { color: theme.text, fontWeight: "600" }]}>
                      {previewText(config.repo) || "owner/repo"}
                    </Text>
                    {Boolean(config.title) && (
                      <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                        {previewText(config.title)}
                      </Text>
                    )}
                    {Boolean(config.labels) && (
                      <Text style={[styles.previewMetaLine, { color: theme.textMuted }]}>
                        Labels: {previewText(config.labels)}
                      </Text>
                    )}
                  </View>
                )}

                {kindSpec.previewKind === "message" && (
                  <View style={[styles.previewMeta, { borderBottomColor: theme.border }]}>
                    <Text style={[styles.previewMetaLine, { color: theme.textSoft }]}>
                      <Text style={{ color: theme.text, fontWeight: "600" }}>Channel: </Text>
                      {previewText(config.channelId) || "#channel"}
                    </Text>
                    {Boolean(config.title) && (
                      <Text style={[styles.previewMetaLine, { color: theme.text, fontWeight: "600" }]}>
                        {previewText(config.title)}
                      </Text>
                    )}
                  </View>
                )}

                <Text style={[styles.previewBodyTxt, { color: theme.textSoft }]}>
                  {previewText(config.body)}
                </Text>
              </View>
            </View>

            {/* Return Variables */}
            <View style={styles.inspSec}>
              <View style={styles.inspTitleRow}>
                <Text style={[styles.inspTitle, { color: theme.textMuted }]}>RETURN VARIABLES</Text>
                <Pressable
                  onPress={() => setExtraReturns((prev) => [...prev, { name: "", path: "" }])}
                >
                  <Text style={[styles.ghostBtnTxt, { color: theme.accent }]}>+ Map</Text>
                </Pressable>
              </View>
              {kindSpec.returns.map((r) => (
                <View key={r.name} style={styles.inspRow}>
                  <View style={[styles.tokPill, { backgroundColor: theme.accentBg }]}>
                    <Text style={[styles.tokTxt, { color: theme.accent }]}>{r.name}</Text>
                  </View>
                  <Text style={[styles.inspSample, { color: theme.textMuted }]} numberOfLines={1}>
                    {r.sample}
                  </Text>
                </View>
              ))}
              {extraReturns.map((row, idx) => (
                <View key={`ret-${idx}`} style={styles.inspMapRow}>
                  <TextInput
                    style={[styles.mapInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
                    placeholder="Name"
                    placeholderTextColor={theme.textDim}
                    value={row.name}
                    autoCapitalize="none"
                    onChangeText={(txt) =>
                      setExtraReturns((p) => p.map((x, i) => (i === idx ? { ...x, name: txt } : x)))
                    }
                    keyboardAppearance={theme.mode}
                  />
                  <TextInput
                    style={[styles.mapInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
                    placeholder="json.path"
                    placeholderTextColor={theme.textDim}
                    value={row.path}
                    autoCapitalize="none"
                    onChangeText={(txt) =>
                      setExtraReturns((p) => p.map((x, i) => (i === idx ? { ...x, path: txt } : x)))
                    }
                    keyboardAppearance={theme.mode}
                  />
                  <Pressable
                    hitSlop={8}
                    onPress={() => setExtraReturns((p) => p.filter((_, i) => i !== idx))}
                  >
                    <IconTrash size={14} color={theme.err} />
                  </Pressable>
                </View>
              ))}
            </View>
          </View>
        )}

        {inspTab === "vars" && (
          <View style={styles.inspBody}>
            <View style={styles.inspSec}>
              <View style={styles.inspTitleRow}>
                <Text style={[styles.inspTitle, { color: theme.textMuted }]}>ACCOUNT VARIABLES</Text>
                <Text style={[styles.propsHeadSub, { color: theme.textDim }]}>tap to insert</Text>
              </View>
              {[
                {
                  label: "account.email",
                  tok: "{{account.email}}",
                  sample: liveRes?.account || activeConn?.account_label || "—",
                },
                {
                  label: "account.timezone",
                  tok: "{{account.timezone}}",
                  sample: liveRes?.timezone || "UTC",
                },
                {
                  label: "today",
                  tok: "{{today}}",
                  sample: new Date().toISOString().slice(0, 10),
                },
              ].map((item) => (
                <Pressable
                  key={item.label}
                  style={styles.inspRow}
                  onPress={() => insertToken(item.tok)}
                >
                  <View style={[styles.tokPill, { backgroundColor: theme.accentBg }]}>
                    <Text style={[styles.tokTxt, { color: theme.accent }]}>{item.label}</Text>
                  </View>
                  <Text style={[styles.inspSample, { color: theme.textMuted }]} numberOfLines={1}>
                    {item.sample}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.inspSec}>
              <View style={styles.inspTitleRow}>
                <Text style={[styles.inspTitle, { color: theme.textMuted }]}>CALLER PARAMETERS</Text>
                <Text style={[styles.propsHeadSub, { color: theme.textDim }]}>
                  {paramNames.length} detected
                </Text>
              </View>
              {paramNames.length === 0 ? (
                <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                  Type {"{{param.title}}"} in any field to expose it as a clean parameter in automations.
                </Text>
              ) : (
                paramNames.map((p) => (
                  <Pressable
                    key={p}
                    style={styles.inspRow}
                    onPress={() => insertToken(`{{param.${p}}}`)}
                  >
                    <View style={[styles.tokPill, { backgroundColor: theme.accentBg }]}>
                      <Text style={[styles.tokTxt, { color: theme.accent }]}>param.{p}</Text>
                    </View>
                    <Text style={[styles.inspSample, { color: theme.textMuted }]}>asked by step</Text>
                  </Pressable>
                ))
              )}
            </View>
          </View>
        )}

        {inspTab === "http" && (
          <View style={styles.inspBody}>
            <View style={styles.inspSec}>
              <View style={styles.inspTitleRow}>
                <Text style={[styles.inspTitle, { color: theme.textMuted }]}>COMPILED REQUEST</Text>
                <Text style={[styles.propsHeadSub, { color: theme.textDim }]}>auto-escaped</Text>
              </View>
              {dryRun?.ok ? (
                <ScrollView
                  horizontal
                  style={[styles.codeMini, { backgroundColor: theme.bgCode, borderColor: theme.border }]}
                >
                  <Text style={[styles.codeMiniTxt, { color: theme.textSoft }]}>
                    {`${dryRun.method ?? "POST"} ${dryRun.url ?? ""}\n\n${dryRun.body ?? ""}`}
                  </Text>
                </ScrollView>
              ) : (
                <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                  {dryRun?.error || "Tap Dry-run to inspect the compiled HTTP request."}
                </Text>
              )}
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

/* =========================================================================
 * CONNECTION DETAIL STUDIO (Opens when tapping Outlook / GitHub / etc.)
 * ========================================================================= */

export function MobileConnectionDetailStudio({
  connection,
  connections,
  inputs,
  outputs,
  containerId,
  canManageOwnerSettings,
  actions,
  onBack,
  onEditAuth,
  onStartOAuth,
  onUseInputInAutomation,
}: {
  connection: ConnectionInfo;
  connections: ConnectionInfo[];
  inputs: ConnectionInputDef[];
  outputs: ConnectionOutputDef[];
  containerId: number;
  canManageOwnerSettings: boolean;
  actions: MobileStudioActions;
  onBack: () => void;
  onEditAuth: (c: ConnectionInfo) => void;
  onStartOAuth: (name: string) => void;
  onUseInputInAutomation?: (draft: AutomationDraftV2) => void;
}) {
  const { theme } = useTheme();
  const [resources, setResources] = useState<ConnectionResources | null>(null);
  const [loadingRes, setLoadingRes] = useState(false);
  const [inMenuOpen, setInMenuOpen] = useState(false);
  const [outMenuOpen, setOutMenuOpen] = useState(false);
  const [editingInput, setEditingInput] = useState<{ def: ConnectionInputDef | null; kindId?: string } | null>(null);
  const [editingOutput, setEditingOutput] = useState<{ def: ConnectionOutputDef | null; kindId?: string } | null>(null);

  const connInputs = useMemo(
    () => inputs.filter((i) => i.connection_name === connection.name),
    [inputs, connection.name],
  );
  const connOutputs = useMemo(
    () => outputs.filter((o) => o.connection_name === connection.name),
    [outputs, connection.name],
  );
  const inputKinds = useMemo(() => inputKindsForProvider(connection.provider), [connection.provider]);
  const outputKinds = useMemo(() => outputKindsForProvider(connection.provider), [connection.provider]);

  const refreshResources = async (force: boolean) => {
    setLoadingRes(true);
    try {
      const r = await actions.loadResources(connection.name, force);
      if (r) setResources(r);
    } finally {
      setLoadingRes(false);
    }
  };

  useEffect(() => {
    void refreshResources(false);
  }, [connection.name]);

  if (editingInput) {
    return (
      <MobileInputStudio
        initial={editingInput.def}
        initialKindId={editingInput.kindId}
        connection={connection}
        connections={connections}
        containerId={containerId}
        resources={resources}
        actions={actions}
        onBack={() => setEditingInput(null)}
        onSaved={() => setEditingInput(null)}
        onUseInAutomation={onUseInputInAutomation}
      />
    );
  }

  if (editingOutput) {
    return (
      <MobileOutputStudio
        initial={editingOutput.def}
        initialKindId={editingOutput.kindId}
        connection={connection}
        connections={connections}
        containerId={containerId}
        resources={resources}
        actions={actions}
        onBack={() => setEditingOutput(null)}
        onSaved={() => setEditingOutput(null)}
      />
    );
  }

  const isConnected = connection.status === "connected" || connection.has_token;

  return (
    <View style={styles.studio}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable style={styles.ghostBtn} onPress={onBack} hitSlop={8}>
          <Text style={[styles.ghostBtnTxt, { color: theme.textSoft }]}>← Connections</Text>
        </Pressable>
        <View style={styles.topActions}>
          <Pressable
            style={[styles.obsBtn, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
            disabled={loadingRes}
            onPress={() => void refreshResources(true)}
          >
            {loadingRes ? (
              <ActivityIndicator size={12} color={theme.accent} />
            ) : (
              <Text style={[styles.obsBtnTxt, { color: theme.textSoft }]}>↻ Variables</Text>
            )}
          </Pressable>
          {canManageOwnerSettings && connection.auth_kind === "oauth2" && !isConnected ? (
            <Pressable
              style={[styles.obsBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
              onPress={() => onStartOAuth(connection.name)}
            >
              <Text style={[styles.obsBtnTxt, { color: theme.accentText, fontWeight: "600" }]}>
                Sign in
              </Text>
            </Pressable>
          ) : null}
          {canManageOwnerSettings && (
            <Pressable
              style={[styles.obsBtn, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
              onPress={() => onEditAuth(connection)}
            >
              <Text style={[styles.obsBtnTxt, { color: theme.textSoft }]}>Auth…</Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Heading + Status Dot */}
      <View style={styles.connHeading}>
        <Text style={[styles.connTitle, { color: theme.text }]} numberOfLines={1}>
          {connection.name}
        </Text>
        <View style={styles.statusDotWrap}>
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor:
                  connection.status === "error"
                    ? theme.err
                    : isConnected
                      ? theme.ok
                      : theme.textMuted,
              },
            ]}
          />
          <Text
            style={[
              styles.statusDotTxt,
              {
                color:
                  connection.status === "error"
                    ? theme.err
                    : isConnected
                      ? theme.ok
                      : theme.textMuted,
              },
            ]}
          >
            {connection.status === "error" ? "Error" : isConnected ? "Connected" : "Needs sign-in"}
          </Text>
        </View>
      </View>

      {/* Auto-Loaded Live Account Variables (Obsidian Properties Style) */}
      <View style={[styles.propsBlock, { borderColor: theme.border }]}>
        <View style={styles.propsHead}>
          <Text style={[styles.propsHeadTitle, { color: theme.textMuted }]}>
            Properties · Live Account Variables
          </Text>
          <Text style={[styles.propsHeadSub, { color: theme.textDim }]}>
            {connection.provider} · home server
          </Text>
        </View>

        <View style={styles.propRow}>
          <View style={styles.propKey}>
            <Text style={[styles.propIco, { color: theme.textMuted }]}>@</Text>
            <Text style={[styles.propKeyTxt, { color: theme.textMuted }]}>account</Text>
          </View>
          <View style={styles.propTagWrap}>
            <Text style={[styles.propValTxt, { color: theme.text }]}>
              {resources?.account || connection.account_label || "Not signed in yet"}
            </Text>
            <View style={[styles.tagPill, { backgroundColor: theme.pillBg }]}>
              <Text style={[styles.tagTxt, { color: theme.textSoft }]}>{connection.provider}</Text>
            </View>
          </View>
        </View>

        {resources?.timezone ? (
          <View style={styles.propRow}>
            <View style={styles.propKey}>
              <Text style={[styles.propIco, { color: theme.textMuted }]}>◷</Text>
              <Text style={[styles.propKeyTxt, { color: theme.textMuted }]}>timezone</Text>
            </View>
            <View style={styles.propTagWrap}>
              <Text style={[styles.propValTxt, { color: theme.text }]}>{resources.timezone}</Text>
            </View>
          </View>
        ) : null}

        {(resources?.groups ?? []).map((g) => (
          <View key={g.key} style={styles.propRow}>
            <View style={styles.propKey}>
              <Text style={[styles.propIco, { color: theme.textMuted }]}>▤</Text>
              <Text style={[styles.propKeyTxt, { color: theme.textMuted }]} numberOfLines={1}>
                {g.key}
              </Text>
            </View>
            <View style={styles.propTagWrap}>
              {g.items.length > 0 ? (
                <>
                  {g.items.slice(0, 10).map((it) => (
                    <View key={it.id} style={[styles.tagPill, { backgroundColor: theme.pillBg }]}>
                      <Text style={[styles.tagTxt, { color: theme.textSoft }]}>{it.label}</Text>
                    </View>
                  ))}
                  {g.items.length > 10 && (
                    <Text style={[styles.propsHeadSub, { color: theme.textMuted }]}>
                      +{g.items.length - 10} more
                    </Text>
                  )}
                </>
              ) : (
                <Text style={[styles.propsHeadSub, { color: theme.textMuted }]}>
                  Connect & tap Variables to load {g.label.toLowerCase()}
                </Text>
              )}
            </View>
          </View>
        ))}
      </View>

      {/* Inputs Section */}
      <View style={styles.secHead}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={[styles.secTitle, { color: theme.text }]}>Inputs</Text>
          <Text style={[styles.secSub, { color: theme.textMuted }]}>{connInputs.length} configured</Text>
        </View>
        <Pressable
          style={[styles.obsBtn, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
          onPress={() => {
            void Haptics.selectionAsync();
            setInMenuOpen((v) => !v);
            setOutMenuOpen(false);
          }}
        >
          <Text style={[styles.obsBtnTxt, { color: theme.text }]}>+ New input</Text>
        </Pressable>
      </View>

      {inMenuOpen && (
        <View style={[styles.cmdMenu, { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong }]}>
          {inputKinds.map((k: ProviderInputKind) => (
            <Pressable
              key={k.id}
              style={styles.cmdItem}
              onPress={() => {
                setInMenuOpen(false);
                setEditingInput({ def: null, kindId: k.id });
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.cmdItemTitle, { color: theme.text }]}>{k.label}</Text>
                <Text style={[styles.cmdItemSub, { color: theme.textMuted }]} numberOfLines={2}>
                  {k.summary}
                </Text>
              </View>
              <IconChevronRight size={14} color={theme.textMuted} />
            </Pressable>
          ))}
        </View>
      )}

      <View style={[styles.listBlock, { borderTopColor: theme.border }]}>
        {connInputs.length === 0 ? (
          <View style={[styles.emptyLine, { borderBottomColor: theme.border }]}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
              No configured inputs yet — tap + New input to pick a {connection.provider} event kind.
            </Text>
          </View>
        ) : (
          connInputs.map((inp) => {
            const spec = findInputKind(inp.event_kind);
            return (
              <Pressable
                key={inp.id}
                style={[styles.listRow, { borderBottomColor: theme.border }]}
                onPress={() => setEditingInput({ def: inp })}
              >
                <View style={styles.listMain}>
                  <Text style={[styles.listRowTitle, { color: theme.text }]} numberOfLines={1}>
                    {inp.name}
                  </Text>
                  <View style={[styles.tagPill, { backgroundColor: theme.pillBg }]}>
                    <Text style={[styles.tagTxtMono, { color: theme.textSoft }]}>{spec.shortLabel}</Text>
                  </View>
                </View>
                <View style={styles.listRight}>
                  <View style={[styles.tokPill, { backgroundColor: theme.accentBg }]}>
                    <Text style={[styles.tokTxt, { color: theme.accent }]}>
                      {spec.variables.length} vars
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      Alert.alert("Delete input", `Remove "${inp.name}"?`, [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Delete",
                          style: "destructive",
                          onPress: () => void actions.deleteInput(inp.id),
                        },
                      ]);
                    }}
                  >
                    <IconTrash size={14} color={theme.err} />
                  </Pressable>
                </View>
              </Pressable>
            );
          })
        )}
      </View>

      {/* Outputs Section */}
      <View style={styles.secHead}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={[styles.secTitle, { color: theme.text }]}>Outputs</Text>
          <Text style={[styles.secSub, { color: theme.textMuted }]}>{connOutputs.length} configured</Text>
        </View>
        <Pressable
          style={[styles.obsBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
          onPress={() => {
            void Haptics.selectionAsync();
            setOutMenuOpen((v) => !v);
            setInMenuOpen(false);
          }}
        >
          <Text style={[styles.obsBtnTxt, { color: theme.accentText, fontWeight: "600" }]}>
            + New output
          </Text>
        </Pressable>
      </View>

      {outMenuOpen && (
        <View style={[styles.cmdMenu, { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong }]}>
          {outputKinds.map((k: ProviderOutputKind) => (
            <Pressable
              key={k.id}
              style={styles.cmdItem}
              onPress={() => {
                setOutMenuOpen(false);
                setEditingOutput({ def: null, kindId: k.id });
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.cmdItemTitle, { color: theme.text }]}>{k.label}</Text>
                <Text style={[styles.cmdItemSub, { color: theme.textMuted }]} numberOfLines={2}>
                  {k.summary}
                </Text>
              </View>
              <IconChevronRight size={14} color={theme.textMuted} />
            </Pressable>
          ))}
        </View>
      )}

      <View style={[styles.listBlock, { borderTopColor: theme.border }]}>
        {connOutputs.length === 0 ? (
          <View style={[styles.emptyLine, { borderBottomColor: theme.border }]}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
              No configured outputs yet — tap + New output to configure Email, Calendar Event, Issue, or API actions.
            </Text>
          </View>
        ) : (
          connOutputs.map((out) => {
            const spec = findOutputKind(out.action_kind);
            return (
              <Pressable
                key={out.id}
                style={[styles.listRow, { borderBottomColor: theme.border }]}
                onPress={() => setEditingOutput({ def: out })}
              >
                <View style={styles.listMain}>
                  <Text style={[styles.listRowTitle, { color: theme.text }]} numberOfLines={1}>
                    {out.name}
                  </Text>
                  <View style={[styles.tagPill, { backgroundColor: theme.pillBg }]}>
                    <Text style={[styles.tagTxtMono, { color: theme.textSoft }]}>{spec.shortLabel}</Text>
                  </View>
                </View>
                <View style={styles.listRight}>
                  <View style={[styles.tagPill, { backgroundColor: theme.pillBg }]}>
                    <Text style={[styles.tagTxt, { color: theme.textSoft }]}>
                      Returns {spec.returns.length}
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      Alert.alert("Delete output", `Remove "${out.name}"?`, [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Delete",
                          style: "destructive",
                          onPress: () => void actions.deleteOutput(out.id),
                        },
                      ]);
                    }}
                  >
                    <IconTrash size={14} color={theme.err} />
                  </Pressable>
                </View>
              </Pressable>
            );
          })
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  studio: {
    gap: 12,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  ghostBtn: {
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  ghostBtnTxt: {
    fontSize: 13,
    fontWeight: "500",
  },
  obsBtn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  obsBtnTxt: {
    fontSize: 12.5,
  },
  titleInput: {
    fontSize: 21,
    fontWeight: "700",
    letterSpacing: -0.3,
    paddingVertical: 2,
  },
  connHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 2,
  },
  connTitle: {
    fontSize: 21,
    fontWeight: "700",
    letterSpacing: -0.3,
    flex: 1,
  },
  statusDotWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 99,
  },
  statusDotTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  propsBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
    gap: 4,
  },
  propsHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingBottom: 6,
  },
  propsHeadTitle: {
    fontSize: 11.5,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  propsHeadSub: {
    fontSize: 11,
  },
  propRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 34,
    paddingVertical: 3,
    gap: 8,
  },
  propKey: {
    width: 110,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  propIco: {
    width: 14,
    textAlign: "center",
    fontSize: 11.5,
    opacity: 0.7,
  },
  propKeyTxt: {
    fontSize: 12.5,
    flex: 1,
  },
  propValRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  propTagWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 5,
  },
  propValTxt: {
    fontSize: 13,
  },
  propInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  checkHint: {
    fontSize: 12,
  },
  cmdMenu: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 4,
    gap: 2,
    marginVertical: 2,
  },
  cmdItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  cmdItemTitle: {
    fontSize: 13,
    fontWeight: "500",
  },
  cmdItemSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  customInputWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
    paddingHorizontal: 6,
    paddingBottom: 4,
    marginTop: 2,
  },
  inlineInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12.5,
  },
  bodyWrap: {
    gap: 6,
  },
  bodyHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  mdBody: {
    minHeight: 150,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 10,
    lineHeight: 20,
  },
  statusNote: {
    borderLeftWidth: 2,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  statusNoteTxt: {
    fontSize: 12.5,
  },
  secHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 4,
  },
  secTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  secSub: {
    fontSize: 11.5,
  },
  listBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  listMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
    flexWrap: "wrap",
  },
  listRowTitle: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  listRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  listSample: {
    fontSize: 12,
    maxWidth: 150,
  },
  emptyLine: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  emptyTxt: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  tokPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tokTxt: {
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  typeTag: {
    fontSize: 11,
  },
  tagPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  tagTxt: {
    fontSize: 11,
  },
  tagTxtMono: {
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  mapPair: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  mapInput: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 5,
    fontFamily: MONO_FONT,
    fontSize: 11.5,
  },
  inspector: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 10,
  },
  inspTabs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 8,
  },
  inspTab: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  inspTabTxt: {
    fontSize: 12,
  },
  inspBody: {
    gap: 14,
  },
  inspSec: {
    gap: 6,
  },
  inspTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  inspTitle: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  inspRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 4,
  },
  inspSample: {
    fontSize: 11.5,
    maxWidth: 165,
  },
  inspMapRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  previewSheet: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 10,
    gap: 6,
  },
  previewMeta: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 6,
    gap: 2,
  },
  previewMetaLine: {
    fontSize: 12,
    lineHeight: 17,
  },
  previewTag: {
    fontSize: 11.5,
    fontWeight: "600",
    marginTop: 2,
  },
  previewBodyTxt: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  codeMini: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    padding: 9,
    maxHeight: 260,
  },
  codeMiniTxt: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    lineHeight: 16,
  },
});
