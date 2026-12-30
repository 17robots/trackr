// Lazily loaded secrets, connections, integration packs, and connection studio CRUD handlers
// for `automationActions.ts`, keeping heavy management logic out of the initial boot chunk.

import type { Accessor, Setter } from "solid-js";
import type {
  CommunityRegistryResponse,
  ConnectionInfo,
  ConnectionInputDef,
  ConnectionOutputDef,
  ConnectionResources,
  IntegrationPackInfo,
  IntegrationPackManifest,
  SaveConnectionInputPayload,
  SaveConnectionOutputPayload,
  SecretInfo,
  TestConnectionInputResult,
  TestConnectionOutputResult,
  TrackrClient,
  UpsertConnectionInput,
  Workspace,
} from "../api";

export interface AutomationIntegrationCtx {
  client: () => TrackrClient;
  workspace: Accessor<Workspace | null>;
  showToast: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  setGlobalError: (msg: string) => void;
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  setSecrets: Setter<SecretInfo[]>;
  setConnections: Setter<ConnectionInfo[]>;
  setConnectionInputs: Setter<ConnectionInputDef[]>;
  setConnectionOutputs: Setter<ConnectionOutputDef[]>;
  integrationPacks: Accessor<IntegrationPackInfo[]>;
  setIntegrationPacks: Setter<IntegrationPackInfo[]>;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function createAutomationIntegrationHandlers(ctx: AutomationIntegrationCtx) {
  const {
    client,
    workspace,
    showToast,
    setGlobalError,
    askConfirm,
    setSecrets,
    setConnections,
    setConnectionInputs,
    setConnectionOutputs,
    integrationPacks,
    setIntegrationPacks,
  } = ctx;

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
    if (askConfirm) {
      const ok = await askConfirm({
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

  async function refreshIntegrations(): Promise<{
    packs: IntegrationPackInfo[];
    registry_url: string;
  }> {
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

  async function toggleOfficialPack(
    id: string,
    enabled: boolean,
  ): Promise<IntegrationPackInfo | null> {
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
    payload: {
      tier: "community" | "custom";
      source_url?: string;
      enabled?: boolean;
      manifest: IntegrationPackManifest;
    },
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

  async function listCommunityPacks(
    registryUrl?: string,
  ): Promise<CommunityRegistryResponse | null> {
    const ws = workspace();
    if (!ws) return null;
    try {
      return await client().listCommunityIntegrations(ws.id, registryUrl);
    } catch {
      return null;
    }
  }

  async function loadConnectionResources(
    connectionName: string,
    refresh = false,
  ): Promise<ConnectionResources | null> {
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

  return {
    refreshSecrets,
    saveSecret,
    removeSecret,
    refreshIntegrations,
    refreshConnections,
    toggleOfficialPack,
    saveCustomOrCommunityPack,
    installPackFromUrl,
    removeIntegrationPack,
    listCommunityPacks,
    loadConnectionResources,
    saveConnectionInputDef,
    deleteConnectionInputDef,
    testConnectionInputDef,
    saveConnectionOutputDef,
    deleteConnectionOutputDef,
    testConnectionOutputDef,
    saveConnection,
    removeConnection,
    refreshConnectionToken,
  };
}
