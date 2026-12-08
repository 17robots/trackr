import { createMemo, createSignal, type Accessor, type Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type AutomationRun, type ContainerBlock, type SecretInfo, type TrackrClient, type Workspace } from "../api";
import {
  encodeAutomationConfig,
  needsInputs,
  parseAutomationBlock,
  planLegacyMigration,
  type Automation,
  type AutomationDraft,
} from "../automations/model";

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
}

export function createAutomationActions(deps: AutomationActionsDeps) {
  const { client, workspace, allBlocks, setAllBlocks, showToast, setGlobalError, markLocalMutation, afterRun } = deps;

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

  /** Runs now on the server and reports the result. */
  async function run(a: Automation, inputs: Record<string, string> = {}, itemId?: number): Promise<AutomationRun | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      const result = await client().runAutomation(ws.id, a.id, { inputs, item_id: itemId });
      ownRunIds.add(result.id);
      setRuns((prev) => [result, ...prev.filter((r) => r.id !== result.id)].slice(0, 200));
      showToast(result.status === "ok" ? result.summary || `Ran “${a.name}”` : `“${a.name}” failed: ${result.summary}`);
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
      lastSeenRunId = res.runs[0]?.id ?? 0;
    } catch {
      // History is optional; the next poll retries.
    }
  }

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
      const res = await client().listAutomationRuns(ws.id, { sinceId: lastSeenRunId, limit: 50 });
      if (res.runs.length === 0) return;
      lastSeenRunId = res.runs[0].id;
      setRuns((prev) => [...res.runs, ...prev.filter((r) => !res.runs.some((n) => n.id === r.id))].slice(0, 200));
      for (const r of [...res.runs].reverse()) {
        if (ownRunIds.has(r.id)) continue;
        if (r.status === "error") showToast(`Automation “${r.automation_name}” failed: ${r.summary}`);
        else if (r.steps.some((s) => s.kind === "notify")) showToast(r.summary);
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
   * One-time upgrade: older automations, container Inputs, webhook Outputs and
   * Integrations become version-2 automations; tokens and webhook URLs move
   * into secrets. Safe to call on every load: it does nothing when there is
   * nothing to upgrade.
   */
  async function migrateLegacyBlocks() {
    const ws = workspace();
    if (!ws || migrating) return;
    const blocks = allBlocks();
    const legacy = blocks.some(
      (b) =>
        b.kind === "input" ||
        b.kind === "integration" ||
        (b.kind === "automation" && parseAutomationBlock(b) === null) ||
        (b.kind === "output" && /"kind"\s*:\s*\\?"(webhook|slack|discord)/.test(b.config_dcf)),
    );
    if (!legacy) return;
    migrating = true;
    try {
      const existing = (await client().listSecrets(ws.id)).secrets.map((s) => s.name);
      const plan = planLegacyMigration(blocks, existing);
      for (const s of plan.secrets) await client().setSecret(ws.id, s.name, s.value);
      const replacedBy = new Map<number, number>();
      for (const a of plan.automations) {
        const saved = await client().upsertBlock(ws.id, a.containerId, {
          id: a.blockId,
          kind: "automation",
          config_dcf: encodeAutomationConfig(a.draft),
          x: 0,
          y: 0,
          w: 1,
          h: 1,
        });
        upsertLocalBlock(saved);
        if (a.sourceBlockId !== undefined) replacedBy.set(a.sourceBlockId, saved.id);
      }
      // Buttons that ran an Integration or a webhook Output now run its automation.
      for (const b of allBlocks()) {
        if (b.kind !== "button") continue;
        const cfg = parseFlatDcf(b.config_dcf);
        const oldId = Number(cfg.action === "integration" ? cfg.integration_id : cfg.action === "output" ? cfg.output_id : 0);
        const newId = replacedBy.get(oldId);
        if (!newId) continue;
        const next: Record<string, string> = { ...cfg, action: "automation", automation_id: String(newId) };
        delete next.integration_id;
        delete next.output_id;
        upsertLocalBlock(
          await client().upsertBlock(ws.id, b.container_id, { id: b.id, kind: b.kind, config_dcf: encodeFlatDcf(next), x: b.x, y: b.y, w: b.w, h: b.h }),
        );
      }
      for (const b of plan.deleteBlocks) {
        await client().deleteBlock(ws.id, b.container_id, b.id);
        setAllBlocks((prev) => prev.filter((x) => x.id !== b.id));
      }
      if (plan.automations.length > 0) {
        showToast(`Upgraded ${plan.automations.length} automation${plan.automations.length === 1 ? "" : "s"} to the new format`);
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
