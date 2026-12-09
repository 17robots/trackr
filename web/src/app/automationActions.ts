import { createMemo, createSignal, type Accessor, type Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type AutomationRun, type ContainerBlock, type SecretInfo, type TrackrClient, type Workspace } from "../api";
import { downloadFile } from "../exporting";
import {
  encodeAutomationConfig,
  hasLegacyBlocks,
  needsInputs,
  needsToken,
  parseAutomationBlock,
  planLegacyMigration,
  renameSecretRefs,
  RUN_TOKEN_KEY,
  type Automation,
  type AutomationDraft,
} from "../automations/model";
import { reportIdOfButton } from "../reports";

// Automations as the app sees them: the list (from blocks), run history and
// secrets (from the server, which runs everything), and the actions behind
// the Automations page, the palette, canvas buttons and forms.
export interface AutomationActionsDeps {
  client: () => TrackrClient;
  workspace: Accessor<Workspace | null>;
  allBlocks: Accessor<ContainerBlock[]>;
  setAllBlocks: Setter<ContainerBlock[]>;
  showToast: (msg: string) => void;
  setGlobalError: (msg: string) => void;
  markLocalMutation: () => void;
  /** Called after a run from this tab, so its changes show without waiting for the event sync. */
  afterRun: () => void;
  /** The full URL of a file a run stored (run log `file.url`). */
  fileUrl: (url: string) => string;
}

export function createAutomationActions(deps: AutomationActionsDeps) {
  const { client, workspace, allBlocks, setAllBlocks, showToast, setGlobalError, markLocalMutation, afterRun, fileUrl } = deps;

  // Unchanged blocks keep their object identity across reloads, so caching the
  // parse keeps open forms and lists from rebuilding (and losing focus).
  const parsed = new WeakMap<ContainerBlock, Automation | null>();
  const parseCached = (b: ContainerBlock): Automation | null => {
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
  /** Runs this tab started: their result is shown directly, so polling skips them. */
  const ownRunIds = new Set<number>();
  let lastSeenRunId = -1;
  let runsWorkspaceId = -1;

  function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  function upsertLocalBlock(saved: ContainerBlock) {
    setAllBlocks((prev) => (prev.some((b) => b.id === saved.id) ? prev.map((b) => (b.id === saved.id ? saved : b)) : [...prev, saved]));
  }

  async function save(draft: AutomationDraft, existing: Automation | null, containerId: number): Promise<Automation | null> {
    const ws = workspace();
    if (!ws) return null;
    const prev = existing ? allBlocks().find((b) => b.id === existing.id) : undefined;
    try {
      markLocalMutation();
      const saved = await client().upsertBlock(ws.id, existing?.containerId ?? containerId, {
        id: existing?.id,
        kind: "automation",
        config_dcf: encodeAutomationConfig(draft),
        x: prev?.x ?? 0,
        y: prev?.y ?? 0,
        w: prev?.w ?? 1,
        h: prev?.h ?? 1,
      });
      upsertLocalBlock(saved);
      return parseAutomationBlock(saved);
    } catch (e) {
      setGlobalError(`Could not save the automation: ${errorText(e)}`);
      return null;
    }
  }

  async function remove(a: Automation) {
    const ws = workspace();
    if (!ws) return;
    try {
      markLocalMutation();
      await client().deleteBlock(ws.id, a.containerId, a.id);
      setAllBlocks((prev) => prev.filter((b) => b.id !== a.id));
      showToast(`Deleted “${a.name}”`);
    } catch (e) {
      setGlobalError(`Could not delete the automation: ${errorText(e)}`);
    }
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
  async function downloadRunFiles(result: AutomationRun) {
    for (const st of result.steps) {
      if (!st.file) continue;
      try {
        const res = await fetch(fileUrl(st.file.url));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        downloadFile(st.file.filename, new Uint8Array(await res.arrayBuffer()), st.file.mime || "application/octet-stream");
      } catch (e) {
        showToast(`Could not download ${st.file.filename}: ${errorText(e)}`);
      }
    }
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
    const { [RUN_TOKEN_KEY]: typed, ...values } = inputs;
    const token = needsToken(a) ? typed || linkToken() : "";
    try {
      const result = await client().runAutomation(ws.id, a.id, { inputs: values, item_id: itemId, ...(token ? { token } : {}) });
      ownRunIds.add(result.id);
      setRuns((prev) => [result, ...prev.filter((r) => r.id !== result.id)].slice(0, 200));
      showToast(result.status === "ok" ? result.summary || `Ran “${a.name}”` : `“${a.name}” failed: ${result.summary}`);
      void downloadRunFiles(result);
      afterRun();
      return result;
    } catch (e) {
      showToast(`“${a.name}” did not run: ${errorText(e)}`);
      return null;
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
    if (needsInputs(a)) setRunPrompt(a);
    else void run(a, {}, itemId);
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

  let migrating = false;

  /**
   * Stores a migrated secret without ever replacing one: tries `name`, then
   * name_2, name_3… and returns the first name that is free or already holds
   * this value (so a retried upgrade reuses what it stored before).
   */
  async function claimSecret(wsId: number, name: string, value: string): Promise<string> {
    for (let i = 1; i < 50; i++) {
      const candidate = i === 1 ? name : `${name}_${i}`;
      try {
        await client().setSecret(wsId, candidate, value, { onlyIfNew: true });
        return candidate;
      } catch (e) {
        if (!/another value/.test(errorText(e))) throw e;
      }
    }
    throw new Error(`no free secret name for ${name}`);
  }

  /** Runs fn while holding a lock shared by this browser's tabs, so two tabs never upgrade at once. */
  async function withUpgradeLock(wsId: number, fn: () => Promise<void>) {
    const locks = (navigator as Navigator & { locks?: { request: (name: string, cb: () => Promise<void>) => Promise<void> } }).locks;
    if (locks) await locks.request(`trackr-automation-upgrade-${wsId}`, fn);
    else await fn();
  }

  async function repointButtons(wsId: number, oldId: number, newId: number) {
    for (const b of allBlocks()) {
      if (b.kind !== "button") continue;
      const cfg = parseFlatDcf(b.config_dcf);
      const target = Number(cfg.action === "integration" ? cfg.integration_id : reportIdOfButton(cfg));
      if (target !== oldId) continue;
      const next: Record<string, string> = { ...cfg, action: "automation", automation_id: String(newId) };
      delete next.integration_id;
      delete next.output_id;
      upsertLocalBlock(await client().upsertBlock(wsId, b.container_id, { id: b.id, kind: b.kind, config_dcf: encodeFlatDcf(next), x: b.x, y: b.y, w: b.w, h: b.h }));
    }
  }

  async function deleteSource(wsId: number, b: ContainerBlock) {
    await client().deleteBlock(wsId, b.container_id, b.id);
    setAllBlocks((prev) => prev.filter((x) => x.id !== b.id));
  }

  /**
   * One-time upgrade: older automations, container Inputs, webhook Outputs and
   * Integrations become version-2 automations; tokens and webhook URLs move
   * into secrets. Safe to call on every load and from several tabs: it plans
   * from the server's current blocks, each new automation records the block it
   * replaces (migratedFrom) and that block is deleted right after, so an
   * interrupted upgrade resumes instead of duplicating.
   */
  async function migrateLegacyBlocks() {
    const ws = workspace();
    if (!ws || migrating || !hasLegacyBlocks(allBlocks())) return;
    migrating = true;
    let upgraded = 0;
    try {
      await withUpgradeLock(ws.id, async () => {
        // Another tab may have upgraded while this one waited: plan from fresh blocks.
        const fresh = (await client().listAllBlocks(ws.id)).blocks;
        const plan = planLegacyMigration(fresh);
        const byId = new Map(fresh.map((b) => [b.id, b]));
        const claimed = new Map<string, string>();
        for (const a of plan.automations) {
          let draft = a.draft;
          for (const sec of a.secrets) {
            let final = claimed.get(sec.name);
            if (!final) {
              final = await claimSecret(ws.id, sec.name, sec.value);
              claimed.set(sec.name, final);
            }
            draft = renameSecretRefs(draft, sec.name, final);
          }
          const saved = await client().upsertBlock(ws.id, a.containerId, {
            id: a.blockId,
            kind: "automation",
            config_dcf: encodeAutomationConfig(draft),
            x: 0,
            y: 0,
            w: 1,
            h: 1,
          });
          upsertLocalBlock(saved);
          upgraded += 1;
          const source = a.sourceBlockId !== undefined ? byId.get(a.sourceBlockId) : undefined;
          if (!source) continue;
          // Buttons that ran an Integration or a webhook Output now run its automation.
          await repointButtons(ws.id, source.id, saved.id);
          await deleteSource(ws.id, source);
        }
        // Sources an interrupted upgrade already replaced: finish them off.
        const replaced = plan.deleteBlocks.filter((b) => !plan.automations.some((a) => a.sourceBlockId === b.id));
        for (const b of replaced) {
          const auto = fresh.map(parseAutomationBlock).find((x) => x?.migratedFrom === b.id);
          if (auto) await repointButtons(ws.id, b.id, auto.id);
          await deleteSource(ws.id, b);
        }
        setAllBlocks((prev) => prev.filter((b) => !plan.deleteBlocks.some((d) => d.id === b.id)));
      });
      if (upgraded > 0) {
        showToast(`Upgraded ${upgraded} automation${upgraded === 1 ? "" : "s"} to the new format`);
      }
    } catch (e) {
      setGlobalError(`Could not upgrade older automations: ${errorText(e)}`);
    } finally {
      migrating = false;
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
    migrateLegacyBlocks,
  };
}

export type AutomationActions = ReturnType<typeof createAutomationActions>;
