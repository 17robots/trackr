import { createMemo, createSignal, type Accessor, type Setter } from "solid-js";
import {
  type AutomationRun,
  type CommunityRegistryResponse,
  type ConnectionInfo,
  type ConnectionInputDef,
  type ConnectionOutputDef,
  type ConnectionResources,
  type IntegrationPackInfo,
  type IntegrationPackManifest,
  type PageBlock,
  type SaveConnectionInputPayload,
  type SaveConnectionOutputPayload,
  type SecretInfo,
  type TestConnectionInputResult,
  type TestConnectionOutputResult,
  type TrackrClient,
  type TrackrNode,
  type UpsertConnectionInput,
  type Workspace,
} from "../api";
import { canRunAutomation } from "./access";
import {
  needsInputs,
  needsToken,
  parseAutomationBlock,
  RUN_TOKEN_KEY,
  type Automation,
  type AutomationDraft,
} from "../automations/runtime";

// Automations as the app sees them: the list (from blocks), run history and
// secrets (from the server, which runs everything), and the actions behind
// the Automations page, the palette, canvas buttons and forms.
export interface AutomationActionsDeps {
  client: () => TrackrClient;
  workspace: Accessor<Workspace | null>;
  allNodes?: Accessor<TrackrNode[]>;
  allBlocks: Accessor<PageBlock[]>;
  setAllBlocks: Setter<PageBlock[]>;
  showToast: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  setGlobalError: (msg: string) => void;
  markLocalMutation: () => void;
  /** Called after a run from this tab, so its changes show without waiting for the event sync. */
  afterRun: () => void;
  /** The full URL of a file a run stored (run log `file.url`). */
  fileUrl: (url: string) => string;
  /** Blocks to Trash as one undo step (app/deletion.ts). */
  deleteBlocks: (blockIds: number[], label: string, toast: string) => Promise<boolean>;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
}

export function createAutomationActions(deps: AutomationActionsDeps) {
  const { client, workspace, allBlocks, setAllBlocks, showToast, setGlobalError, markLocalMutation, afterRun, fileUrl } = deps;

  // Unchanged blocks keep their object identity across reloads, so caching the
  // parse keeps open forms and lists from rebuilding (and losing focus).
  const parsed = new WeakMap<PageBlock, Automation | null>();
  const parseCached = (b: PageBlock): Automation | null => {
    if (b.kind !== "automation") return null;
    if (!parsed.has(b)) parsed.set(b, parseAutomationBlock(b));
    return parsed.get(b) ?? null;
  };
  const automations = createMemo((): Automation[] =>
    allBlocks()
      .map(parseCached)
      .filter((a): a is Automation => a !== null)
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  const [runs, setRuns] = createSignal<AutomationRun[]>([]);
  const [secrets, setSecrets] = createSignal<SecretInfo[]>([]);
  const [connections, setConnections] = createSignal<ConnectionInfo[]>([]);
  const [connectionInputs, setConnectionInputs] = createSignal<ConnectionInputDef[]>([]);
  const [connectionOutputs, setConnectionOutputs] = createSignal<ConnectionOutputDef[]>([]);
  const [integrationPacks, setIntegrationPacks] = createSignal<IntegrationPackInfo[]>([]);
  /** The automation whose inputs are being asked for before a run. */
  const [runPrompt, setRunPrompt] = createSignal<Automation | null>(null);
  const [runPromptItemCount, setRunPromptItemCount] = createSignal(0);
  let runPromptItemId: number | undefined;
  let runPromptItemIds: number[] | undefined;
  /** Automations currently executing on the server, to block accidental double-clicks. */
  const runningIds = new Set<number>();
  /** Runs this tab started: their result is shown directly, so polling skips them. */
  const ownRunIds = new Set<number>();
  let lastSeenRunId = -1;
  let runsWorkspaceId = -1;

  function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  function upsertLocalBlock(saved: PageBlock) {
    setAllBlocks((prev) => (prev.some((b) => b.id === saved.id) ? prev.map((b) => (b.id === saved.id ? saved : b)) : [...prev, saved]));
  }

  async function save(draft: AutomationDraft, existing: Automation | null, containerId: number): Promise<Automation | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      markLocalMutation();
      const { encodeAutomationConfig } = await import("../automations/model");
      const block = { kind: "automation", config_dcf: encodeAutomationConfig(draft) };
      // A new automation is made by core add_block (no row: nothing is placed).
      const saved = existing
        ? await client().saveBlock(ws.id, existing.containerId, { id: existing.id, ...block })
        : (await client().addBlock(ws.id, containerId, block)).block;
      upsertLocalBlock(saved);
      return parseAutomationBlock(saved);
    } catch (e) {
      setGlobalError(`Could not save the automation: ${errorText(e)}`);
      return null;
    }
  }

  // To Trash as one undo step, as any block.
  async function remove(a: Automation) {
    markLocalMutation();
    await deps.deleteBlocks([a.id], `Delete automation “${a.name}”`, `Deleted “${a.name}”`);
  }

  async function toggle(a: Automation) {
    const { id: _id, containerId: _c, ...draft } = a;
    const saved = await save({ ...draft, enabled: !a.enabled }, a, a.containerId);
    if (saved) showToast(saved.enabled ? `Turned on “${a.name}”` : `Paused “${a.name}”`);
  }

  /** The ?token= of the page's own link (a shared form link carries it). */
  function linkToken(): string {
    try {
      return new URLSearchParams(window.location.search).get("token") ?? "";
    } catch {
      return "";
    }
  }

  /** Downloads the files a run made (generate_report steps); fetched first so it works across origins. */
  async function downloadRunFiles(result: AutomationRun): Promise<string[]> {
    const downloaded: string[] = [];
    for (const st of result.steps) {
      if (!st.file) continue;
      try {
        const res = await fetch(fileUrl(st.file.url));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const [{ downloadFile }, bytes] = await Promise.all([import("../exporting"), res.arrayBuffer()]);
        downloadFile(st.file.filename, new Uint8Array(bytes), st.file.mime || "application/octet-stream");
        downloaded.push(st.file.filename);
      } catch (e) {
        showToast(`Could not download ${st.file.filename}: ${errorText(e)}`);
      }
    }
    return downloaded;
  }

  /**
   * Runs now on the server and reports the result. Files it made are
   * downloaded right away, since someone here asked for the run. Form and webhook
   * automations that require a token get it from inputs[RUN_TOKEN_KEY] (the
   * run prompt and the form ask for it) or from the page link's ?token=.
   */
  async function run(a: Automation, inputs: Record<string, string> = {}, itemId?: number): Promise<AutomationRun | null> {
    const ws = workspace();
    if (!ws) return null;
    if (runningIds.has(a.id)) {
      showToast(`“${a.name}” is already running…`);
      return null;
    }
    const batchIds = !itemId && runPrompt()?.id === a.id ? runPromptItemIds : undefined;
    const effectiveItemId = itemId ?? (runPrompt()?.id === a.id ? runPromptItemId : undefined);
    if (runPrompt()?.id === a.id) {
      runPromptItemId = undefined;
      runPromptItemIds = undefined;
      setRunPromptItemCount(0);
    }
    if (batchIds && batchIds.length > 0) {
      return await runMany(a, batchIds, inputs);
    }
    const { [RUN_TOKEN_KEY]: typed, ...values } = inputs;
    const token = needsToken(a) ? typed || linkToken() : "";
    const hasReportStep = a.steps.some((st) => st.kind === "generate_report");
    runningIds.add(a.id);
    if (hasReportStep) {
      showToast(`Generating report for “${a.name}”…`, false, 30_000);
    }
    try {
      const result = await client().runAutomation(ws.id, a.id, { inputs: values, item_id: effectiveItemId, ...(token ? { token } : {}) });
      ownRunIds.add(result.id);
      setRuns((prev) => [result, ...prev.filter((r) => r.id !== result.id)].slice(0, 200));
      const hasFiles = result.status === "ok" && result.steps.some((st) => Boolean(st.file));
      if (hasFiles) {
        const downloaded = await downloadRunFiles(result);
        if (downloaded.length > 0) {
          const noteMatch = result.summary?.match(/made the print-ready HTML page instead of a PDF:[^)]+/i);
          showToast(
            noteMatch
              ? `Downloaded ${downloaded.join(", ")} (${noteMatch[0]})`
              : `Downloaded ${downloaded.join(", ")} · also in Automations → History`,
            false,
            4500,
          );
        }
      } else {
        showToast(result.status === "ok" ? result.summary || `Ran “${a.name}”` : `“${a.name}” failed: ${result.summary}`);
      }
      afterRun();
      return result;
    } catch (e) {
      showToast(`“${a.name}” did not run: ${errorText(e)}`);
      return null;
    } finally {
      runningIds.delete(a.id);
    }
  }

  /** Runs an automation across multiple selected items using one shared input payload. */
  async function runMany(
    a: Automation,
    itemIds: number[],
    inputs: Record<string, string> = {},
  ): Promise<AutomationRun | null> {
    const ws = workspace();
    if (!ws || itemIds.length === 0) return null;
    if (itemIds.length === 1) return run(a, inputs, itemIds[0]);
    if (runningIds.has(a.id)) {
      showToast(`“${a.name}” is already running…`);
      return null;
    }
    const { [RUN_TOKEN_KEY]: typed, ...values } = inputs;
    const token = needsToken(a) ? typed || linkToken() : "";
    runningIds.add(a.id);
    showToast(`Running “${a.name}” on ${itemIds.length} items…`, false, 15_000);
    let okCount = 0;
    let failCount = 0;
    let lastRun: AutomationRun | null = null;
    const batchRuns: AutomationRun[] = [];
    try {
      for (const id of itemIds) {
        try {
          const result = await client().runAutomation(ws.id, a.id, {
            inputs: values,
            item_id: id,
            ...(token ? { token } : {}),
          });
          ownRunIds.add(result.id);
          batchRuns.push(result);
          lastRun = result;
          if (result.status === "ok") okCount += 1;
          else failCount += 1;
        } catch {
          failCount += 1;
        }
      }
      if (batchRuns.length > 0) {
        const newestFirst = [...batchRuns].reverse();
        const ids = new Set(newestFirst.map((r) => r.id));
        setRuns((prev) => [...newestFirst, ...prev.filter((r) => !ids.has(r.id))].slice(0, 200));
      }
      if (failCount === 0) {
        showToast(`“${a.name}” ran on ${okCount} ${okCount === 1 ? "item" : "items"}`);
      } else if (okCount > 0) {
        showToast(`“${a.name}”: ${okCount} succeeded, ${failCount} failed`);
      } else {
        showToast(`“${a.name}” failed on ${failCount} ${failCount === 1 ? "item" : "items"}`);
      }
      afterRun();
      return lastRun;
    } finally {
      runningIds.delete(a.id);
    }
  }

  /** Entry point for buttons and the palette: asks for inputs first when the automation has any. */
  function runById(id: number, itemId?: number) {
    const a = automations().find((x) => x.id === id);
    if (!a) {
      showToast("That automation no longer exists");
      return;
    }
    if (!a.enabled) {
      showToast(`“${a.name}” is paused`);
      return;
    }
    if (!canRunAutomation(a, undefined, deps.allNodes?.())) {
      showToast(`You don't have permission to run “${a.name}”`);
      return;
    }
    if (runningIds.has(a.id)) {
      showToast(`“${a.name}” is already running…`);
      return;
    }
    if (needsInputs(a)) {
      runPromptItemId = itemId;
      runPromptItemIds = undefined;
      setRunPromptItemCount(itemId ? 1 : 0);
      setRunPrompt(a);
    } else {
      void run(a, {}, itemId);
    }
  }

  /** Entry point for bulk selection: asks for inputs once, then runs across all selected items. */
  function runByIdOnItems(id: number, itemIds: number[]) {
    const uniqueIds = Array.from(new Set(itemIds));
    if (uniqueIds.length === 0) return;
    if (uniqueIds.length === 1) {
      runById(id, uniqueIds[0]);
      return;
    }
    const a = automations().find((x) => x.id === id);
    if (!a) {
      showToast("That automation no longer exists");
      return;
    }
    if (!a.enabled) {
      showToast(`“${a.name}” is paused`);
      return;
    }
    if (!canRunAutomation(a, undefined, deps.allNodes?.())) {
      showToast(`You don't have permission to run “${a.name}”`);
      return;
    }
    if (runningIds.has(a.id)) {
      showToast(`“${a.name}” is already running…`);
      return;
    }
    if (needsInputs(a)) {
      runPromptItemId = undefined;
      runPromptItemIds = uniqueIds;
      setRunPromptItemCount(uniqueIds.length);
      setRunPrompt(a);
    } else {
      void runMany(a, uniqueIds, {});
    }
  }

  function closeRunPrompt() {
    runPromptItemId = undefined;
    runPromptItemIds = undefined;
    setRunPromptItemCount(0);
    setRunPrompt(null);
  }

  async function refreshRuns() {
    const ws = workspace();
    if (!ws) return;
    try {
      const res = await client().listAutomationRuns(ws.id, { limit: 100 });
      setRuns(res.runs);
      lastSeenRunId = Math.max(lastSeenRunId, res.runs[0]?.id ?? 0);
      syncRunPollTimer();
    } catch {
      // History is optional; the next poll retries.
    }
  }

  const POLL_PAGE = 50;

  let pollRunsInFlight = false;
  let pollRunsPending = false;

  /** Picks up runs started elsewhere (events, schedules, webhooks) and announces notifications and failures. */
  async function pollRuns() {
    if (pollRunsInFlight) {
      pollRunsPending = true;
      return;
    }
    pollRunsInFlight = true;
    try {
      do {
        pollRunsPending = false;
        const ws = workspace();
        if (!ws || document.visibilityState !== "visible") return;
        if (ws.id !== runsWorkspaceId) {
          runsWorkspaceId = ws.id;
          lastSeenRunId = -1;
          ownRunIds.clear();
          setRuns([]);
          setSecrets([]);
        }
        if (automations().length === 0) return;
        if (lastSeenRunId < 0) {
          await refreshRuns();
          continue;
        }
        try {
          // With sinceId the server answers oldest first, a page at a time, so
          // keep paging until a short page: no run is skipped however many ran.
          for (let page = 0; page < 20; page++) {
            const res = await client().listAutomationRuns(ws.id, { sinceId: lastSeenRunId, limit: POLL_PAGE });
            if (workspace()?.id !== ws.id) return;
            if (res.runs.length === 0) break;
            lastSeenRunId = Math.max(lastSeenRunId, ...res.runs.map((r) => r.id));
            const newest = [...res.runs].sort((x, y) => y.id - x.id);
            setRuns((prev) => [...newest, ...prev.filter((r) => !newest.some((n) => n.id === r.id))].slice(0, 200));
            syncRunPollTimer();
            for (const r of res.runs) {
              if (ownRunIds.has(r.id)) continue;
              if (r.status === "error") showToast(`Automation “${r.automation_name}” failed: ${r.summary}`);
              else if (r.steps.some((s) => s.kind === "notify")) showToast(r.summary);
            }
            if (res.runs.length < POLL_PAGE) break;
          }
        } catch {
          // Silent: retried on the next interval.
        }
      } while (pollRunsPending);
    } finally {
      pollRunsInFlight = false;
    }
  }

  let runPollTimer: number | undefined;
  let trailingPollTimer: number | undefined;
  let runSseDebounceTimer: number | undefined;

  function syncRunPollTimer() {
    const hasRunning = runs().some((r) => (r.status as string) === "running");
    if (hasRunning && runPollTimer === undefined) {
      runPollTimer = window.setInterval(() => void pollRuns(), 5000);
    } else if (!hasRunning && runPollTimer !== undefined) {
      window.clearInterval(runPollTimer);
      runPollTimer = undefined;
    }
  }

  function notifyRemoteEvents(sseConnected = false) {
    if (automations().length === 0) return;
    // When SSE is connected, the server already pushes dedicated `event: run` frames
    // whenever an automation starts/finishes; skip redundant double polling.
    if (sseConnected) return;
    if (trailingPollTimer !== undefined) window.clearTimeout(trailingPollTimer);
    trailingPollTimer = window.setTimeout(() => {
      trailingPollTimer = undefined;
      void pollRuns();
    }, 300);
  }

  function startRunPolling(): () => void {
    lastSeenRunId = -1;
    void pollRuns().then(() => syncRunPollTimer());
    const onRunEvent = () => {
      if (runSseDebounceTimer !== undefined) return;
      runSseDebounceTimer = window.setTimeout(() => {
        runSseDebounceTimer = undefined;
        void pollRuns();
      }, 60);
    };
    window.addEventListener("trackr:automation-run", onRunEvent);
    return () => {
      window.removeEventListener("trackr:automation-run", onRunEvent);
      if (runSseDebounceTimer !== undefined) {
        window.clearTimeout(runSseDebounceTimer);
        runSseDebounceTimer = undefined;
      }
      if (runPollTimer !== undefined) {
        window.clearInterval(runPollTimer);
        runPollTimer = undefined;
      }
      if (trailingPollTimer !== undefined) {
        window.clearTimeout(trailingPollTimer);
        trailingPollTimer = undefined;
      }
    };
  }

  async function refreshSecrets() {
    const ws = workspace();
    if (!ws) return;
    try {
      setSecrets((await client().listSecrets(ws.id)).secrets);
    } catch (e) {
      setGlobalError(`Could not load secrets: ${errorText(e)}`);
    }
  }

  async function saveSecret(name: string, value: string): Promise<boolean> {
    const ws = workspace();
    if (!ws) return false;
    try {
      await client().setSecret(ws.id, name, value);
      await refreshSecrets();
      showToast(`Saved secret “${name}”`);
      return true;
    } catch (e) {
      showToast(`Could not save “${name}”: ${errorText(e)}`);
      return false;
    }
  }

  async function removeSecret(name: string) {
    const ws = workspace();
    if (!ws) return;
    if (deps.askConfirm) {
      const ok = await deps.askConfirm({
        title: "Delete secret?",
        message: `Delete secret "${name}"? Automations referencing {{secret.${name}}} will stop working.`,
        confirmLabel: "Delete secret",
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await client().deleteSecret(ws.id, name);
      await refreshSecrets();
      showToast(`Deleted secret “${name}”`);
    } catch (e) {
      showToast(`Could not delete “${name}”: ${errorText(e)}`);
    }
  }

  async function refreshIntegrations(): Promise<{ packs: IntegrationPackInfo[]; registry_url: string }> {
    const ws = workspace();
    if (!ws) return { packs: [], registry_url: "" };
    try {
      const res = await client().listIntegrations(ws.id);
      const packs = res.packs ?? [];
      setIntegrationPacks(packs);
      if (packs.length > 0) {
        const { syncIntegrationPacksToCatalog } = await import("../automations/providerCatalog");
        syncIntegrationPacksToCatalog(packs);
      }
      return { packs, registry_url: res.registry_url ?? "" };
    } catch {
      return { packs: integrationPacks(), registry_url: "" };
    }
  }

  async function refreshConnections() {
    const ws = workspace();
    if (!ws) return;
    void refreshIntegrations();
    try {
      setConnections((await client().listConnections(ws.id)).connections);
    } catch {
      // older server without /connections
    }
    try {
      const [ins, outs] = await Promise.all([
        client().listConnectionInputs(ws.id),
        client().listConnectionOutputs(ws.id),
      ]);
      setConnectionInputs(ins.inputs);
      setConnectionOutputs(outs.outputs);
    } catch {
      // older server without /connection-inputs or /connection-outputs
    }
  }

  async function toggleOfficialPack(id: string, enabled: boolean): Promise<IntegrationPackInfo | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const res = await client().toggleOfficialIntegration(ws.id, id, enabled);
      await refreshIntegrations();
      showToast(`${res.name} ${res.enabled ? "enabled" : "disabled"}`);
      return res;
    } catch (e) {
      showToast(`Could not update integration: ${errorText(e)}`);
      return null;
    }
  }

  async function saveCustomOrCommunityPack(
    id: string,
    payload: { tier: "community" | "custom"; source_url?: string; enabled?: boolean; manifest: IntegrationPackManifest },
  ): Promise<IntegrationPackInfo | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const res = await client().saveIntegrationPack(ws.id, id, payload);
      await refreshIntegrations();
      showToast(`Saved integration “${res.name}”`);
      return res;
    } catch (e) {
      showToast(`Could not save integration: ${errorText(e)}`);
      return null;
    }
  }

  async function installPackFromUrl(url: string, preview = false) {
    const ws = workspace();
    if (!ws) return null;
    try {
      const res = await client().installIntegrationFromUrl(ws.id, url, preview);
      if (!preview) {
        await refreshIntegrations();
        showToast(`Installed “${res.name}”`);
      }
      return res;
    } catch (e) {
      showToast(`Install failed: ${errorText(e)}`);
      return null;
    }
  }

  async function removeIntegrationPack(id: string): Promise<boolean> {
    const ws = workspace();
    if (!ws) return false;
    try {
      await client().deleteIntegrationPack(ws.id, id);
      await refreshIntegrations();
      showToast(`Uninstalled integration “${id}”`);
      return true;
    } catch (e) {
      showToast(`Could not uninstall: ${errorText(e)}`);
      return false;
    }
  }

  async function listCommunityPacks(registryUrl?: string): Promise<CommunityRegistryResponse | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      return await client().listCommunityIntegrations(ws.id, registryUrl);
    } catch {
      return null;
    }
  }

  async function loadConnectionResources(connectionName: string, refresh = false): Promise<ConnectionResources | null> {
    const ws = workspace();
    if (!ws || !connectionName) return null;
    try {
      return await client().getConnectionResources(ws.id, connectionName, refresh);
    } catch {
      return null;
    }
  }

  async function saveConnectionInputDef(
    id: number | null,
    payload: SaveConnectionInputPayload,
  ): Promise<ConnectionInputDef | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const saved = id
        ? await client().updateConnectionInput(ws.id, id, payload)
        : await client().createConnectionInput(ws.id, payload);
      await refreshConnections();
      showToast(`Saved input “${saved.name}”`);
      return saved;
    } catch (e) {
      showToast(`Could not save input: ${errorText(e)}`);
      return null;
    }
  }

  async function deleteConnectionInputDef(id: number): Promise<void> {
    const ws = workspace();
    if (!ws) return;
    try {
      await client().deleteConnectionInput(ws.id, id);
      await refreshConnections();
      showToast("Deleted input");
    } catch (e) {
      showToast(`Could not delete input: ${errorText(e)}`);
    }
  }

  async function testConnectionInputDef(payload: {
    connection_name: string;
    event_kind: string;
    config: Record<string, unknown>;
    live?: boolean;
  }): Promise<TestConnectionInputResult | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      return await client().testConnectionInput(ws.id, payload);
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  }

  async function saveConnectionOutputDef(
    id: number | null,
    payload: SaveConnectionOutputPayload,
  ): Promise<ConnectionOutputDef | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const saved = id
        ? await client().updateConnectionOutput(ws.id, id, payload)
        : await client().createConnectionOutput(ws.id, payload);
      await refreshConnections();
      showToast(`Saved output “${saved.name}”`);
      return saved;
    } catch (e) {
      showToast(`Could not save output: ${errorText(e)}`);
      return null;
    }
  }

  async function deleteConnectionOutputDef(id: number): Promise<void> {
    const ws = workspace();
    if (!ws) return;
    try {
      await client().deleteConnectionOutput(ws.id, id);
      await refreshConnections();
      showToast("Deleted output");
    } catch (e) {
      showToast(`Could not delete output: ${errorText(e)}`);
    }
  }

  async function testConnectionOutputDef(payload: {
    connection_name: string;
    action_kind: string;
    config: Record<string, unknown>;
    params?: Record<string, string>;
    send?: boolean;
  }): Promise<TestConnectionOutputResult | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      return await client().testConnectionOutput(ws.id, payload);
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  }

  async function saveConnection(name: string, input: UpsertConnectionInput): Promise<boolean> {
    const ws = workspace();
    if (!ws) return false;
    try {
      await client().upsertConnection(ws.id, name, input);
      await refreshConnections();
      showToast(`Saved connection “${name}”`);
      return true;
    } catch (e) {
      showToast(`Could not save connection “${name}”: ${errorText(e)}`);
      return false;
    }
  }

  async function removeConnection(name: string) {
    const ws = workspace();
    if (!ws) return;
    try {
      await client().deleteConnection(ws.id, name);
      await refreshConnections();
      showToast(`Deleted connection “${name}”`);
    } catch (e) {
      showToast(`Could not delete “${name}”: ${errorText(e)}`);
    }
  }

  async function refreshConnectionToken(name: string) {
    const ws = workspace();
    if (!ws) return;
    try {
      await client().refreshConnection(ws.id, name);
      await refreshConnections();
      showToast(`Refreshed “${name}”`);
    } catch (e) {
      await refreshConnections();
      showToast(`Refresh failed for “${name}”: ${errorText(e)}`);
    }
  }

  function connectionOAuthUrl(name: string): string {
    const ws = workspace();
    if (!ws) return "";
    return client().connectionOAuthStartUrl(ws.id, name, window.location.pathname || "/");
  }

  return {
    automations,
    runs,
    refreshRuns,
    pollRuns,
    notifyRemoteEvents,
    startRunPolling,
    secrets,
    refreshSecrets,
    saveSecret,
    removeSecret,
    connections,
    connectionInputs,
    connectionOutputs,
    integrationPacks,
    refreshIntegrations,
    integrationsHubActions: {
      listPacks: refreshIntegrations,
      toggleOfficial: toggleOfficialPack,
      savePack: saveCustomOrCommunityPack,
      installFromUrl: installPackFromUrl,
      deletePack: removeIntegrationPack,
      listCommunity: listCommunityPacks,
    },
    refreshConnections,
    saveConnection,
    removeConnection,
    refreshConnectionToken,
    connectionOAuthUrl,
    studioActions: {
      loadResources: loadConnectionResources,
      saveInput: saveConnectionInputDef,
      deleteInput: deleteConnectionInputDef,
      testInput: testConnectionInputDef,
      saveOutput: saveConnectionOutputDef,
      deleteOutput: deleteConnectionOutputDef,
      testOutput: testConnectionOutputDef,
    },
    runPrompt,
    runPromptItemCount,
    setRunPrompt,
    closeRunPrompt,
    save,
    remove,
    toggle,
    run,
    runById,
    runByIdOnItems,
  };
}
