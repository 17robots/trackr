import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type {
  CommunityRegistryEntry,
  CommunityRegistryResponse,
  IntegrationPackInfo,
  IntegrationPackManifest,
} from "../api";
import { inputKindsForProvider, outputKindsForProvider } from "./providerCatalog";

export interface IntegrationsHubActions {
  listPacks: () => Promise<{ packs: IntegrationPackInfo[]; registry_url: string }>;
  toggleOfficial: (id: string, enabled: boolean) => Promise<IntegrationPackInfo | null>;
  savePack: (
    id: string,
    payload: { tier: "community" | "custom"; source_url?: string; enabled?: boolean; manifest: IntegrationPackManifest },
  ) => Promise<IntegrationPackInfo | null>;
  installFromUrl: (
    url: string,
    preview?: boolean,
  ) => Promise<(IntegrationPackInfo & { ok?: boolean; source_url?: string; manifest?: IntegrationPackManifest }) | null>;
  deletePack: (id: string) => Promise<boolean>;
  listCommunity: (registryUrl?: string) => Promise<CommunityRegistryResponse | null>;
}

const STARTER_CUSTOM_MANIFEST = JSON.stringify(
  {
    schema_version: 1,
    id: "my_service",
    name: "My Custom Service",
    tier: "custom",
    version: "1.0.0",
    author: "me",
    description: "Custom declarative integration pack.",
    category: "Custom",
    allowed_hosts: ["api.example.com"],
    allow_local_network: false,
    auth: {
      kinds: ["bearer"],
      default_kind: "bearer",
    },
    resources: [],
    inputs: [
      {
        id: "my_service_items",
        label: "New Items",
        short_label: "items",
        summary: "Poll recent items from My Custom Service.",
        transport_label: "poll",
        default_name: "My Service Items",
        default_config: { pollInterval: 15 },
        fields: [
          {
            key: "pollInterval",
            label: "poll_every",
            icon: "◷",
            kind: "select",
            options: [
              { value: "5", label: "5 minutes" },
              { value: "15", label: "15 minutes" },
              { value: "60", label: "1 hour" },
            ],
          },
        ],
        request: {
          method: "GET",
          url: "https://api.example.com/v1/items",
        },
        items_path: "items",
        id_field: "id",
        variables: [
          { name: "Title", type: "text", sample: "Sample item", path: "title" },
          { name: "URL", type: "url", sample: "https://example.com/1", path: "url" },
        ],
      },
    ],
    outputs: [
      {
        id: "my_service_create",
        label: "Create Item",
        short_label: "create",
        summary: "Create an item in My Custom Service.",
        default_name: "Create Service Item",
        preview_kind: "http",
        body_label: "Notes (Markdown)",
        body_mode: "markdown",
        default_config: { title: "{{param.title}}", body: "{{param.notes}}" },
        fields: [{ key: "title", label: "title", icon: "T", kind: "text", placeholder: "{{param.title}}" }],
        request: {
          method: "POST",
          url: "https://api.example.com/v1/items",
          body_template: '{"title":{{json.config.title}},"notes":{{json.config.body}}}',
        },
        returns: [{ name: "Item ID", type: "id", sample: "itm_1", path: "id" }],
      },
    ],
  },
  null,
  2,
);

function packCounts(p: IntegrationPackInfo): { inputs: number; outputs: number } {
  if (p.manifest?.native_provider) {
    const ins = inputKindsForProvider(p.manifest.native_provider).filter((k) => k.provider !== "any").length;
    const outs = outputKindsForProvider(p.manifest.native_provider).filter((k) => k.provider !== "any").length;
    return { inputs: ins, outputs: outs };
  }
  return {
    inputs: Array.isArray(p.manifest?.inputs) ? p.manifest.inputs.length : 0,
    outputs: Array.isArray(p.manifest?.outputs) ? p.manifest.outputs.length : 0,
  };
}

export function IntegrationsHub(props: {
  packs: IntegrationPackInfo[];
  actions: IntegrationsHubActions;
  onPacksChanged?: () => void;
}) {
  const [tab, setTab] = createSignal<"installed" | "official" | "community" | "custom">("official");
  const [query, setQuery] = createSignal("");
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [statusMsg, setStatusMsg] = createSignal("");

  // Community registry + URL install state
  const [communityLoading, setCommunityLoading] = createSignal(false);
  const [communityData, setCommunityData] = createSignal<CommunityRegistryResponse | null>(null);
  const [registryUrlInput, setRegistryUrlInput] = createSignal("");
  const [installUrl, setInstallUrl] = createSignal("");
  const [previewPack, setPreviewPack] = createSignal<{ source_url: string; manifest: IntegrationPackManifest } | null>(null);

  // Custom pack JSON editor state
  const [customJson, setCustomJson] = createSignal(STARTER_CUSTOM_MANIFEST);
  const [customError, setCustomError] = createSignal("");
  const [savingCustom, setSavingCustom] = createSignal(false);

  const normalizedQuery = createMemo(() => query().trim().toLowerCase());

  const matchesSearch = (p: { id: string; name: string; description?: string; author?: string; category?: string }) => {
    const q = normalizedQuery();
    if (!q) return true;
    return `${p.id} ${p.name} ${p.description ?? ""} ${p.author ?? ""} ${p.category ?? ""}`
      .toLowerCase()
      .includes(q);
  };

  const installedPacks = createMemo(() =>
    props.packs.filter((p) => (p.tier === "official" ? p.enabled : p.installed)).filter(matchesSearch),
  );
  const officialPacks = createMemo(() =>
    props.packs.filter((p) => p.tier === "official").filter(matchesSearch),
  );
  const communityEntries = createMemo<CommunityRegistryEntry[]>(() =>
    (communityData()?.entries ?? []).filter((e) => matchesSearch(e)),
  );

  async function loadCommunity(customUrl?: string) {
    setCommunityLoading(true);
    try {
      const res = await props.actions.listCommunity(customUrl?.trim() || undefined);
      if (res) {
        setCommunityData(res);
        if (!registryUrlInput()) setRegistryUrlInput(res.registry_url);
      }
    } finally {
      setCommunityLoading(false);
    }
  }

  createEffect(
    () => tab(),
    (t) => {
      if (t === "community" && !communityData() && !communityLoading()) {
        void loadCommunity();
      }
    },
  );

  async function handleToggleOfficial(p: IntegrationPackInfo) {
    setBusyId(p.id);
    setStatusMsg("");
    try {
      const res = await props.actions.toggleOfficial(p.id, !p.enabled);
      if (res) {
        setStatusMsg(`${res.name} ${res.enabled ? "enabled" : "disabled"}.`);
        props.onPacksChanged?.();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handlePreviewUrl(urlToFetch?: string) {
    const target = (urlToFetch ?? installUrl()).trim();
    if (!target) {
      setStatusMsg("Paste an https:// manifest JSON URL first.");
      return;
    }
    setBusyId("__url__");
    setStatusMsg("");
    setPreviewPack(null);
    try {
      const res = await props.actions.installFromUrl(target, true);
      if (res?.manifest) {
        setPreviewPack({ source_url: res.source_url || target, manifest: res.manifest });
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmInstallUrl() {
    const pv = previewPack();
    if (!pv) return;
    setBusyId("__install__");
    setStatusMsg("");
    try {
      const saved = await props.actions.installFromUrl(pv.source_url, false);
      if (saved) {
        setPreviewPack(null);
        setInstallUrl("");
        setStatusMsg(`Installed community integration “${saved.name}”.`);
        props.onPacksChanged?.();
        setTab("installed");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleUninstall(p: IntegrationPackInfo) {
    setBusyId(p.id);
    setStatusMsg("");
    try {
      const ok = await props.actions.deletePack(p.id);
      if (ok) {
        setStatusMsg(`Uninstalled “${p.name}”.`);
        props.onPacksChanged?.();
      }
    } finally {
      setBusyId(null);
    }
  }

  function forkToCustom(p: IntegrationPackInfo) {
    const cloned: IntegrationPackManifest = {
      ...p.manifest,
      id: `${p.id}_custom`,
      name: `${p.name} (Custom)`,
      tier: "custom",
    };
    delete cloned.native_provider;
    setCustomJson(JSON.stringify(cloned, null, 2));
    setCustomError("");
    setTab("custom");
  }

  function editCustomPack(p: IntegrationPackInfo) {
    setCustomJson(JSON.stringify(p.manifest, null, 2));
    setCustomError("");
    setTab("custom");
  }

  function exportPackJson(p: IntegrationPackInfo) {
    const blob = new Blob([JSON.stringify(p.manifest, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${p.id}.trackr-integration.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleSaveCustom() {
    setCustomError("");
    setStatusMsg("");
    let parsed: IntegrationPackManifest;
    try {
      parsed = JSON.parse(customJson()) as IntegrationPackManifest;
    } catch (e) {
      setCustomError(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (!parsed?.id || !/^[a-z0-9_-]{1,64}$/.test(parsed.id)) {
      setCustomError("Manifest 'id' must be lowercase letters, digits, _ or -.");
      return;
    }
    if (!parsed.name?.trim()) {
      setCustomError("Manifest 'name' is required.");
      return;
    }
    if (!Array.isArray(parsed.allowed_hosts) || parsed.allowed_hosts.length === 0) {
      setCustomError("Manifest must include a non-empty 'allowed_hosts' array.");
      return;
    }
    setSavingCustom(true);
    try {
      const saved = await props.actions.savePack(parsed.id, {
        tier: "custom",
        enabled: true,
        manifest: parsed,
      });
      if (saved) {
        setStatusMsg(`Saved custom integration “${saved.name}” — now available in Connections.`);
        props.onPacksChanged?.();
        setTab("installed");
      }
    } finally {
      setSavingCustom(false);
    }
  }

  function handleImportFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then((txt) => {
      setCustomJson(txt);
      setCustomError("");
      setStatusMsg(`Loaded “${file.name}” — review allowed_hosts and click Save pack.`);
    });
    input.value = "";
  }

  return (
    <div class="obs-studio">
      <div class="obs-studio-topbar">
        <div class="obs-insp-tabs" style="border-bottom: none; padding-bottom: 0">
          <button
            type="button"
            class={tab() === "official" ? "obs-insp-tab active" : "obs-insp-tab"}
            onClick={() => setTab("official")}
          >
            Official ({props.packs.filter((p) => p.tier === "official").length})
          </button>
          <button
            type="button"
            class={tab() === "installed" ? "obs-insp-tab active" : "obs-insp-tab"}
            onClick={() => setTab("installed")}
          >
            Installed ({props.packs.filter((p) => (p.tier === "official" ? p.enabled : p.installed)).length})
          </button>
          <button
            type="button"
            class={tab() === "community" ? "obs-insp-tab active" : "obs-insp-tab"}
            onClick={() => setTab("community")}
          >
            Community
          </button>
          <button
            type="button"
            class={tab() === "custom" ? "obs-insp-tab active" : "obs-insp-tab"}
            onClick={() => setTab("custom")}
          >
            Custom / Import
          </button>
        </div>

        <Show when={tab() !== "custom"}>
          <input
            class="obs-inline-input"
            style="max-width: 210px; border-color: var(--border); background: var(--subtle-bg)"
            placeholder="Filter integrations…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </Show>
      </div>

      <Show when={statusMsg()}>
        <div class="obs-status-note">{statusMsg()}</div>
      </Show>

      {/* OFFICIAL TAB */}
      <Show when={tab() === "official"}>
        <div class="muted" style="font-size: 12px">
          Curated first-party integrations built into Trackr. Enable the apps you use to unlock their predefined Connections, Inputs, and Outputs.
        </div>
        <div class="obs-list">
          <For each={officialPacks()}>
            {(p) => {
              const counts = packCounts(p);
              return (
                <div class="obs-list-row static" style="align-items: flex-start">
                  <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px">
                    <div class="obs-list-main">
                      <strong>{p.name}</strong>
                      <span class="obs-tag">official</span>
                      <Show when={p.manifest?.category}>
                        <span class="obs-tag">{p.manifest.category}</span>
                      </Show>
                      <Show when={p.manifest?.allow_local_network}>
                        <span class="obs-tok">LAN</span>
                      </Show>
                    </div>
                    <div class="muted" style="font-size: 12px">{p.description}</div>
                    <div style="display: flex; flex-wrap: wrap; gap: 5px; align-items: center; margin-top: 2px">
                      <span class="obs-type-tag">{counts.inputs} inputs · {counts.outputs} outputs</span>
                      <For each={(p.manifest?.allowed_hosts ?? []).slice(0, 3)}>
                        {(h) => <code class="obs-tag mono">{h}</code>}
                      </For>
                    </div>
                  </div>
                  <div class="obs-list-right">
                    <button type="button" class="obs-btn ghost" onClick={() => forkToCustom(p)}>
                      Fork
                    </button>
                    <button
                      type="button"
                      class={p.enabled ? "obs-btn" : "obs-btn accent"}
                      disabled={busyId() === p.id}
                      onClick={() => void handleToggleOfficial(p)}
                    >
                      {busyId() === p.id ? "…" : p.enabled ? "Enabled" : "Enable"}
                    </button>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      {/* INSTALLED TAB */}
      <Show when={tab() === "installed"}>
        <div class="muted" style="font-size: 12px">
          Active integrations in this workspace. All tokens and pack manifests remain strictly on your home server.
        </div>
        <div class="obs-list">
          <Show
            when={installedPacks().length > 0}
            fallback={
              <div class="obs-empty-line">
                No integrations enabled yet. Switch to <b>Official</b> or <b>Community</b> to add apps.
              </div>
            }
          >
            <For each={installedPacks()}>
              {(p) => {
                const counts = packCounts(p);
                return (
                  <div class="obs-list-row static" style="align-items: flex-start">
                    <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px">
                      <div class="obs-list-main">
                        <strong>{p.name}</strong>
                        <span class="obs-tag">{p.tier}</span>
                        <span class="obs-type-tag">v{p.version || "1.0.0"}</span>
                      </div>
                      <div class="muted" style="font-size: 12px">{p.description}</div>
                      <div style="display: flex; flex-wrap: wrap; gap: 5px; align-items: center">
                        <span class="obs-type-tag">{counts.inputs} inputs · {counts.outputs} outputs</span>
                        <For each={(p.manifest?.allowed_hosts ?? []).slice(0, 3)}>
                          {(h) => <code class="obs-tag mono">{h}</code>}
                        </For>
                      </div>
                    </div>
                    <div class="obs-list-right">
                      <button type="button" class="obs-btn ghost" onClick={() => exportPackJson(p)}>
                        Export
                      </button>
                      <Show when={p.tier === "custom"}>
                        <button type="button" class="obs-btn" onClick={() => editCustomPack(p)}>
                          Edit
                        </button>
                      </Show>
                      <Show
                        when={p.tier === "official"}
                        fallback={
                          <button
                            type="button"
                            class="obs-btn ghost"
                            disabled={busyId() === p.id}
                            onClick={() => void handleUninstall(p)}
                          >
                            Uninstall
                          </button>
                        }
                      >
                        <button
                          type="button"
                          class="obs-btn ghost"
                          disabled={busyId() === p.id}
                          onClick={() => void handleToggleOfficial(p)}
                        >
                          Disable
                        </button>
                      </Show>
                    </div>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>
      </Show>

      {/* COMMUNITY TAB */}
      <Show when={tab() === "community"}>
        <div class="obs-props">
          <div class="obs-props-head">
            <span>Install Community Integration by URL</span>
            <span class="muted">declarative JSON · strict allowed_hosts security</span>
          </div>
          <div class="obs-prop-row">
            <div class="obs-prop-key"><span class="obs-prop-ico">↗</span><span>manifest_url</span></div>
            <div class="obs-prop-val" style="flex-wrap: nowrap">
              <input
                class="obs-inline-input mono"
                placeholder="https://raw.githubusercontent.com/…/integration.json"
                value={installUrl()}
                onInput={(e) => setInstallUrl(e.currentTarget.value)}
              />
              <button
                type="button"
                class="obs-btn accent"
                disabled={busyId() !== null}
                onClick={() => void handlePreviewUrl()}
              >
                {busyId() === "__url__" ? "Checking…" : "Review & Install"}
              </button>
            </div>
          </div>
        </div>

        {/* Security Review Banner before installing */}
        <Show when={previewPack()}>
          {(pv) => (
            <div class="obs-preview-sheet" style="display: flex; flex-direction: column; gap: 8px">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px">
                <div>
                  <strong>{pv().manifest.name}</strong>{" "}
                  <span class="obs-tag mono">{pv().manifest.id}</span>{" "}
                  <span class="muted">v{pv().manifest.version || "1.0.0"}</span>
                </div>
                <div class="obs-studio-actions">
                  <button type="button" class="obs-btn ghost" onClick={() => setPreviewPack(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    class="obs-btn accent"
                    disabled={busyId() === "__install__"}
                    onClick={() => void handleConfirmInstallUrl()}
                  >
                    {busyId() === "__install__" ? "Installing…" : "Confirm & Install"}
                  </button>
                </div>
              </div>
              <div class="muted">{pv().manifest.description || "Community integration pack."}</div>
              <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center">
                <span class="obs-type-tag">Allowed domains:</span>
                <For each={pv().manifest.allowed_hosts ?? []}>
                  {(h) => <code class="obs-tok">{h}</code>}
                </For>
                <Show when={pv().manifest.allow_local_network}>
                  <span class="obs-tag">Requests local LAN access</span>
                </Show>
              </div>
              <div class="muted">
                Provides {(pv().manifest.inputs ?? []).length} predefined inputs and{" "}
                {(pv().manifest.outputs ?? []).length} predefined outputs. Tokens are locked to the domains above.
              </div>
            </div>
          )}
        </Show>

        <div class="obs-sec-head">
          <h4>
            Community Directory{" "}
            <span class="muted">
              {communityLoading() ? "loading…" : `${communityEntries().length} packs`}
            </span>
          </h4>
          <button
            type="button"
            class="obs-btn ghost"
            disabled={communityLoading()}
            onClick={() => void loadCommunity(registryUrlInput())}
          >
            ↻ Refresh directory
          </button>
        </div>

        <div class="obs-list">
          <Show
            when={communityEntries().length > 0}
            fallback={
              <div class="obs-empty-line">
                <Show
                  when={!communityLoading()}
                  fallback={<span>Fetching community registry…</span>}
                >
                  Community index is currently offline or empty ({communityData()?.registry_url || "GitHub registry"}). You can still install any community pack directly by pasting its <code>https://…json</code> manifest URL above or importing a file under <b>Custom / Import</b>.
                </Show>
              </div>
            }
          >
            <For each={communityEntries()}>
              {(entry) => {
                const alreadyInstalled = () => props.packs.some((p) => p.id === entry.id && p.installed);
                return (
                  <div class="obs-list-row static" style="align-items: flex-start">
                    <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px">
                      <div class="obs-list-main">
                        <strong>{entry.name}</strong>
                        <span class="obs-tag">community</span>
                        <Show when={entry.author}><span class="muted">by {entry.author}</span></Show>
                      </div>
                      <div class="muted" style="font-size: 12px">{entry.description}</div>
                      <Show when={(entry.allowed_hosts ?? []).length > 0}>
                        <div style="display: flex; flex-wrap: wrap; gap: 4px">
                          <For each={entry.allowed_hosts}>{(h) => <code class="obs-tag mono">{h}</code>}</For>
                        </div>
                      </Show>
                    </div>
                    <div class="obs-list-right">
                      <button
                        type="button"
                        class={alreadyInstalled() ? "obs-btn" : "obs-btn accent"}
                        onClick={() => void handlePreviewUrl(entry.manifest_url)}
                      >
                        {alreadyInstalled() ? "Update" : "Review & Install"}
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>
      </Show>

      {/* CUSTOM / IMPORT TAB */}
      <Show when={tab() === "custom"}>
        <div class="obs-studio-topbar">
          <span class="muted" style="font-size: 12px">
            Author or import a declarative JSON pack. No code execution — tokens stay domain-locked to <code>allowed_hosts</code>.
          </span>
          <div class="obs-studio-actions">
            <label class="obs-btn" style="cursor: pointer">
              Import .json
              <input type="file" accept="application/json,.json" style="display: none" onChange={handleImportFile} />
            </label>
            <button
              type="button"
              class="obs-btn ghost"
              onClick={() => {
                setCustomJson(STARTER_CUSTOM_MANIFEST);
                setCustomError("");
              }}
            >
              Reset starter
            </button>
            <button
              type="button"
              class="obs-btn accent"
              disabled={savingCustom()}
              onClick={() => void handleSaveCustom()}
            >
              {savingCustom() ? "Saving…" : "Save pack"}
            </button>
          </div>
        </div>

        <Show when={customError()}>
          <div class="obs-status-note" style="border-left-color: var(--danger)">{customError()}</div>
        </Show>

        <textarea
          class="obs-md-body mono"
          style="min-height: 290px; border-color: var(--border); background: var(--code-bg); padding: 10px"
          value={customJson()}
          onInput={(e) => setCustomJson(e.currentTarget.value)}
        />
      </Show>
    </div>
  );
}
