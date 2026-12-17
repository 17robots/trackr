import { createMemo, createSignal, type Accessor, type Setter } from "solid-js";
import { type AutomationRun, type PageBlock, type SecretInfo, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import { canRunAutomation } from "./access";
import {
  encodeAutomationConfig,
  needsInputs,
  needsToken,
  parseAutomationBlock,
  RUN_TOKEN_KEY,
  type Automation,
  type AutomationDraft,
} from "../automations/model";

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
  /** The automation whose inputs are being asked for before a run. */
  const [runPrompt, setRunPrompt] = createSignal<Automation | null>(null);
  let runPromptItemId: number | undefined;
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
    const effectiveItemId = itemId ?? (runPrompt()?.id === a.id ? runPromptItemId : undefined);
    if (runPrompt()?.id === a.id) runPromptItemId = undefined;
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
      setRunPrompt(a);
    } else {
      void run(a, {}, itemId);
    }
  }

  async function refreshRuns() {
    const ws = workspace();
    if (!ws) return;
    try {
      const res = await client().listAutomationRuns(ws.id, { limit: 100 });
      setRuns(res.runs);
      lastSeenRunId = Math.max(lastSeenRunId, res.runs[0]?.id ?? 0);
    } catch {
      // History is optional; the next poll retries.
    }
  }

  const POLL_PAGE = 50;

  /** Picks up runs started elsewhere (events, schedules, webhooks) and announces notifications and failures. */
  async function pollRuns() {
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
      return;
    }
    try {
      // With sinceId the server answers oldest first, a page at a time, so
      // keep paging until a short page: no run is skipped however many ran.
      for (let page = 0; page < 20; page++) {
        const res = await client().listAutomationRuns(ws.id, { sinceId: lastSeenRunId, limit: POLL_PAGE });
        if (workspace()?.id !== ws.id) return;
        if (res.runs.length === 0) return;
        lastSeenRunId = Math.max(lastSeenRunId, ...res.runs.map((r) => r.id));
        const newest = [...res.runs].sort((x, y) => y.id - x.id);
        setRuns((prev) => [...newest, ...prev.filter((r) => !newest.some((n) => n.id === r.id))].slice(0, 200));
        for (const r of res.runs) {
          if (ownRunIds.has(r.id)) continue;
          if (r.status === "error") showToast(`Automation “${r.automation_name}” failed: ${r.summary}`);
          else if (r.steps.some((s) => s.kind === "notify")) showToast(r.summary);
        }
        if (res.runs.length < POLL_PAGE) return;
      }
    } catch {
      // Silent: retried on the next interval.
    }
  }

  function startRunPolling(): () => void {
    lastSeenRunId = -1;
    void pollRuns();
    const timer = window.setInterval(() => void pollRuns(), 5000);
    return () => window.clearInterval(timer);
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
    try {
      await client().deleteSecret(ws.id, name);
      await refreshSecrets();
      showToast(`Deleted secret “${name}”`);
    } catch (e) {
      showToast(`Could not delete “${name}”: ${errorText(e)}`);
    }
  }

  return {
    automations,
    runs,
    refreshRuns,
    startRunPolling,
    secrets,
    refreshSecrets,
    saveSecret,
    removeSecret,
    runPrompt,
    setRunPrompt,
    save,
    remove,
    toggle,
    run,
    runById,
  };
}
