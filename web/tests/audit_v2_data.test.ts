import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { createSignal } from "solid-js";

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

beforeAll(() => {
  if (typeof globalThis.localStorage === "undefined") {
    (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
  }
  if (typeof globalThis.window === "undefined") {
    (globalThis as unknown as { window: typeof globalThis }).window = globalThis;
  }
});

import { HttpError, type ModelForm, type TrackrClient, type TrackrNode, type Workspace } from "../src/api";
import { LocalVaultClient, promoteLocalVaultToAccount } from "../src/app/localVaultClient";
import { createLocalDeviceVault, removeLocalDeviceVault } from "../src/app/localVaults";
import {
  listOfflineAttachmentMeta,
  remapOfflineAttachmentNodeId,
} from "../src/app/offlineAttachments";
import {
  applyOfflineOpsToNodes,
  clearAllOfflineEdits,
  flushOfflineEditsFor,
  loadOfflineEdits,
  queueOfflineBodyEdit,
  queueOfflineCreate,
  queueOfflineDelete,
  queueOfflinePropEdit,
  queueOfflineTitleEdit,
  setOfflineStorageErrorHandler,
  type OfflineEditConflict,
} from "../src/app/offlineEdits";
import { createPageBodyActions } from "../src/app/pageBodies";
import { promoteLocalVaultToServer } from "../src/app/promoteLocalVault";
import {
  deriveVaultKeys,
  sealEnvelopeB64,
  validateDecryptedDeltaPayload,
  validateDecryptedSnapshotPayload,
} from "../src/app/relayCrypto";
import { DirectRelayClient } from "../src/app/relayDirectClient";
import { connectDirectRelayFromBrowser, RelayLocalClient } from "../src/app/relayLocalClient";
import {
  applyDecryptedBatch,
  createEmptyLocalRelayState,
  exportFullStateBatchJson,
  getLocalRelayBlob,
  loadRelayProfiles,
  putLocalRelayBlob,
  putLocalRelayKeys,
  readLocalRelayState,
  recordPendingChange,
  removeRelayProfile,
  syncLocalRelayState,
  writeLocalRelayState,
} from "../src/app/relayLocalStore";
import { setSnapshotUserScope, snapshotKeyFor } from "../src/app/vaultSnapshotCache";
import { makeRichBlockExtension } from "../src/editor/richBlocks";
import { MarkdownTableWidget } from "../src/editor/tableWidget";
import { buildZipArchive, csvCell, MAX_ZIP_ENTRIES } from "../src/exporting";
import { factsMatch } from "../src/filterEval";
import { evaluateRollup, isSafeRegexPattern } from "../src/formulas";
import {
  normalizeObsidianWikilinks,
  planNotionImport,
  planObsidianImport,
  rewriteLocalAssetLinks,
} from "../src/importers";
import { classifyRichMediaUrl, parseStandaloneMediaLine } from "../src/mediaEmbeds";
import { searchWorkspaceMatches } from "../src/searchEngine";
import { takeAuthFeedbackFromHash, takeInviteFromHash } from "../src/servers";
import { isSafeEmbedPdfUrl, isTrackrBlobUrl } from "../src/urlSafety";
import { buildWorkspaceGraph } from "../src/vaultGraph";

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    models: [],
    props: {},
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("BUG-01 & SEC-08: Direct E2EE Relay sync, pagination, mutex, 3-way merge, and replay/substitution guards", () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
  });

  test("pullDeltas returns unfiltered lastSeq & rawCount and paginates past own-device pages without skipping remote deltas", async () => {
    const saltHex = "000102030405060708090a0b0c0d0e0f";
    const keys = await deriveVaultKeys("test-relay-pass", saltHex, 1000);
    const uid = "vault-pagination-test";
    await putLocalRelayKeys(uid, keys);

    // Build 50 own-device deltas (seq 1..50, device_id=1) + 1 remote delta (seq 51, device_id=2)
    const serverDeltas: Array<{ seq: number; device_id: number; envelope_b64: string; created_at: string }> = [];
    for (let seq = 1; seq <= 50; seq++) {
      const env = await sealEnvelopeB64(
        keys,
        uid,
        1,
        JSON.stringify({ kind: "delta", device_id: 1, batch_seq: seq, changes: [], events: [] }),
      );
      serverDeltas.push({ seq, device_id: 1, envelope_b64: env, created_at: "2026-12-20T00:00:00Z" });
    }
    const remotePayload = JSON.stringify({
      kind: "delta",
      device_id: 2,
      batch_seq: 1,
      changes: [
        {
          tbl: "nodes",
          pk: [200],
          row: {
            id: 200,
            workspace_id: 1,
            parent_id: null,
            kind: "page",
            title: "From Remote Device",
            body_md: "Never skipped!",
            view_mode: "text",
            updated_at: "2026-12-20T00:00:00Z",
          },
        },
      ],
      events: [],
    });
    serverDeltas.push({
      seq: 51,
      device_id: 2,
      envelope_b64: await sealEnvelopeB64(keys, uid, 2, remotePayload),
      created_at: "2026-12-20T00:00:00Z",
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/head")) {
        return new Response(JSON.stringify({ head: 51, snapshot_seq: 0 }), { status: 200 });
      }
      if (url.includes("/deltas?after=")) {
        const after = Number(new URL(url).searchParams.get("after") ?? 0);
        const page = serverDeltas.filter((d) => d.seq > after).slice(0, 50);
        return new Response(JSON.stringify({ head: 51, deltas: page }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      // Direct pullDeltas check on page 1 (all 50 belong to device 1)
      const direct = new DirectRelayClient("https://relay.test", "tok");
      const firstPage = await direct.pullDeltas(uid, keys, 0, 1);
      expect(firstPage.deltas).toHaveLength(0);
      expect(firstPage.rawCount).toBe(50);
      expect(firstPage.lastSeq).toBe(50);
      expect(firstPage.head).toBe(51);

      // Full syncLocalRelayState must paginate to page 2 and apply seq 51!
      const state = createEmptyLocalRelayState({
        vaultUid: uid,
        name: "Test",
        relayUrl: "https://relay.test",
        token: "tok",
        deviceId: 1,
        saltHex,
        keyCheckHex: keys.keyCheckHex,
        masterKeyHex: "",
      });
      state.workspaces["1"] = { id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" };

      await syncLocalRelayState(state);
      expect(state.pulledSeq).toBe(51);
      expect(state.nodes["200"]?.title).toBe("From Remote Device");
      expect(state.nodes["200"]?.body_md).toBe("Never skipped!");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("pushDelta landing behind an intervening remote delta triggers immediate pull + 3-way field merge", async () => {
    const saltHex = "0102030405060708090a0b0c0d0e0f10";
    const keys = await deriveVaultKeys("test-relay-pass-2", saltHex, 1000);
    const uid = "vault-intervening-test";
    await putLocalRelayKeys(uid, keys);

    const state = createEmptyLocalRelayState({
      vaultUid: uid,
      name: "Test",
      relayUrl: "https://relay.test",
      token: "tok",
      deviceId: 1,
      saltHex,
      keyCheckHex: keys.keyCheckHex,
      masterKeyHex: "",
    });
    state.pulledSeq = 10;
    state.workspaces["1"] = { id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" };
    const baseRow = {
      id: 50,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Original Title",
      body_md: "Original Body",
      view_mode: "text",
      updated_at: "2026-12-20T00:00:00Z",
    };
    const localRow = { ...baseRow, body_md: "Local Body Edit" };
    state.nodes["50"] = localRow;
    recordPendingChange(state, "nodes", [50], localRow, baseRow, false);

    // Simulate remote delta seq 11 committing between our pull and push!
    const remoteSeq11Payload = JSON.stringify({
      kind: "delta",
      device_id: 2,
      batch_seq: 1,
      changes: [{ tbl: "nodes", pk: [50], row: { ...baseRow, title: "Remote Title Edit" } }],
      events: [],
    });
    const remoteSeq11Env = await sealEnvelopeB64(keys, uid, 2, remoteSeq11Payload);

    let pushed = false;
    let pushedEnv = "";
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/head")) {
        return new Response(JSON.stringify({ head: pushed ? 12 : 10, snapshot_seq: 0 }), { status: 200 });
      }
      if (url.includes("/deltas?after=")) {
        const after = Number(new URL(url).searchParams.get("after") ?? 0);
        const list = [];
        if (pushed && after < 11) {
          list.push({ seq: 11, device_id: 2, envelope_b64: remoteSeq11Env, created_at: "2026-12-20T00:01:00Z" });
        }
        if (pushed && after < 12) {
          list.push({ seq: 12, device_id: 1, envelope_b64: pushedEnv, created_at: "2026-12-20T00:01:01Z" });
        }
        return new Response(JSON.stringify({ head: pushed ? 12 : 10, deltas: list }), { status: 200 });
      }
      if (url.endsWith("/deltas") && init?.method === "POST") {
        pushed = true;
        pushedEnv = (JSON.parse(String(init.body)) as { envelope_b64: string }).envelope_b64;
        // Return seq 12 (> pulledSeq + 1 = 11!)
        return new Response(JSON.stringify({ seq: 12 }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      await syncLocalRelayState(state);
      // Must have pulled seq 11 and merged both title and body!
      expect(state.pulledSeq).toBe(12);
      expect(state.nodes["50"]?.title).toBe("Remote Title Edit");
      expect(state.nodes["50"]?.body_md).toBe("Local Body Edit");
      expect(state.pendingChanges).toHaveLength(0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("per-vault sync mutex serializes concurrent syncLocalRelayState executions (no duplicate pushes)", async () => {
    const saltHex = "02030405060708090a0b0c0d0e0f1011";
    const keys = await deriveVaultKeys("mutex-pass", saltHex, 1000);
    const uid = "vault-mutex-test";
    await putLocalRelayKeys(uid, keys);

    const state = createEmptyLocalRelayState({
      vaultUid: uid,
      name: "Mutex",
      relayUrl: "https://relay.test",
      token: "tok",
      deviceId: 1,
      saltHex,
      keyCheckHex: keys.keyCheckHex,
      masterKeyHex: "",
    });
    state.workspaces["1"] = { id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" };
    recordPendingChange(state, "nodes", [1], { id: 1, workspace_id: 1, parent_id: null, kind: "page", title: "A", body_md: "B", view_mode: "text", updated_at: "2026-12-20T00:00:00Z" }, null, true);

    let activePushes = 0;
    let maxConcurrentPushes = 0;
    let totalPushes = 0;
    let headSeq = 0;

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/head")) {
        return new Response(JSON.stringify({ head: headSeq, snapshot_seq: 0 }), { status: 200 });
      }
      if (url.includes("/deltas?after=")) {
        return new Response(JSON.stringify({ head: headSeq, deltas: [] }), { status: 200 });
      }
      if (url.endsWith("/deltas") && init?.method === "POST") {
        activePushes += 1;
        maxConcurrentPushes = Math.max(maxConcurrentPushes, activePushes);
        totalPushes += 1;
        await new Promise((r) => setTimeout(r, 20));
        headSeq += 1;
        activePushes -= 1;
        return new Response(JSON.stringify({ seq: headSeq }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      await Promise.all([
        syncLocalRelayState(state),
        syncLocalRelayState(state),
        syncLocalRelayState(state),
      ]);
      expect(maxConcurrentPushes).toBe(1);
      expect(totalPushes).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("applyDecryptedBatch performs 3-way field merge and blocks per-device batch_seq replays", () => {
    const state = createEmptyLocalRelayState({
      vaultUid: "v-merge",
      name: "Merge",
      relayUrl: "",
      token: "",
      deviceId: 1,
      saltHex: "",
      keyCheckHex: "",
      masterKeyHex: "",
    });
    const base = {
      id: 10,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Base Title",
      body_md: "Base Body",
      view_mode: "text",
      updated_at: "2026-12-01T00:00:00Z",
    };
    const local = { ...base, body_md: "Local Body" };
    state.nodes["10"] = local;
    recordPendingChange(state, "nodes", [10], local, base, false);

    // Remote device 2 edits title while local edited body_md
    const batch1 = JSON.stringify({
      kind: "delta",
      device_id: 2,
      batch_seq: 5,
      changes: [{ tbl: "nodes", pk: [10], row: { ...base, title: "Remote Title" } }],
    });
    expect(applyDecryptedBatch(state, batch1)).toBe(1);
    expect(state.nodes["10"]?.title).toBe("Remote Title");
    expect(state.nodes["10"]?.body_md).toBe("Local Body");

    // Replaying an older batch_seq from device 2 must be ignored
    const replayed = JSON.stringify({
      kind: "delta",
      device_id: 2,
      batch_seq: 4,
      changes: [{ tbl: "nodes", pk: [99], row: { ...base, id: 99, title: "Replayed" } }],
    });
    expect(applyDecryptedBatch(state, replayed)).toBe(0);
    expect(state.nodes["99"]).toBeUndefined();
  });

  test("RelayLocalClient.trashItems handles cyclic parent_id without infinite recursion", async () => {
    const state = createEmptyLocalRelayState({
      vaultUid: "v-cycle",
      name: "Cycle",
      relayUrl: "",
      token: "",
      deviceId: 1,
      saltHex: "",
      keyCheckHex: "",
      masterKeyHex: "",
    });
    state.workspaces["1"] = { id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" };
    state.nodes["1"] = { id: 1, workspace_id: 1, parent_id: 2, kind: "page", title: "A", body_md: "", view_mode: "text", updated_at: "2026-12-20T00:00:00Z" };
    state.nodes["2"] = { id: 2, workspace_id: 1, parent_id: 1, kind: "page", title: "B", body_md: "", view_mode: "text", updated_at: "2026-12-20T00:00:00Z" };
    await writeLocalRelayState(state);

    const client = new RelayLocalClient("relay://v-cycle");
    const step = await client.trashItems(1, { nodeIds: [1] });
    expect(step.nodes.map((n) => n.id).sort()).toEqual([1, 2]);
  });

  test("SEC-08: blocks delta/snapshot substitution, never writes masterKeyHex to localStorage, and purges vault data on disconnect", async () => {
    expect(validateDecryptedSnapshotPayload(JSON.stringify({ kind: "delta", changes: [] }))).toBe(false);
    expect(validateDecryptedSnapshotPayload(JSON.stringify({ kind: "snapshot", through_seq: 5, changes: [] }), 6)).toBe(false);
    expect(validateDecryptedSnapshotPayload(JSON.stringify({ kind: "snapshot", through_seq: 5, changes: [] }), 5)).toBe(true);
    expect(validateDecryptedDeltaPayload(JSON.stringify({ kind: "snapshot", changes: [] })).valid).toBe(false);
    expect(validateDecryptedDeltaPayload(JSON.stringify({ kind: "delta", changes: [] })).valid).toBe(true);

    // DirectRelayClient.getSnapshot rejects a substituted delta envelope
    const saltHex = "aabbccddeeff00112233445566778899";
    const keys = await deriveVaultKeys("sub-pass", saltHex, 1000);
    const uid = "vault-sub-test";
    const deltaAsSnapEnv = await sealEnvelopeB64(
      keys,
      uid,
      1,
      JSON.stringify({ kind: "delta", device_id: 1, batch_seq: 1, changes: [] }),
    );
    const snapAsDeltaEnv = await sealEnvelopeB64(
      keys,
      uid,
      2,
      JSON.stringify({ kind: "snapshot", through_seq: 1, changes: [] }),
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/snapshot")) {
        return new Response(
          JSON.stringify({ through_seq: 1, device_id: 1, envelope_b64: deltaAsSnapEnv, updated_at: "2026-12-20T00:00:00Z" }),
          { status: 200 },
        );
      }
      if (url.includes("/deltas?after=")) {
        return new Response(
          JSON.stringify({
            head: 2,
            deltas: [{ seq: 2, device_id: 2, envelope_b64: snapAsDeltaEnv, created_at: "2026-12-20T00:00:00Z" }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/accounts/login")) {
        return new Response(JSON.stringify({ token: "relay-tok" }), { status: 200 });
      }
      if (url.endsWith("/relay/v1/vaults")) {
        return new Response(JSON.stringify({ device_id: 1, vault: { uid: "new-uid-1" } }), { status: 200 });
      }
      if (url.endsWith("/head")) {
        return new Response(JSON.stringify({ head: 0, snapshot_seq: 0 }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      const direct = new DirectRelayClient("https://relay.test", "tok");
      await expect(direct.getSnapshot(uid, keys)).rejects.toThrow(/integrity validation/i);
      await expect(direct.pullDeltas(uid, keys, 0)).rejects.toThrow(/integrity validation/i);

      // connectDirectRelayFromBrowser without IndexedDB must keep masterKeyHex empty in localStorage
      await connectDirectRelayFromBrowser({
        relay_url: "https://relay.test",
        email: "a@b.com",
        password: "secret",
        passphrase: "my-e2ee-passphrase",
        mode: "create",
        vault_name: "Personal",
      });
      const profiles = loadRelayProfiles();
      expect(profiles).toHaveLength(1);
      expect(profiles[0].masterKeyHex).toBe("");

      // Put a blob and verify disconnectRelay purges both state and blobs
      await putLocalRelayBlob("new-uid-1", "a".repeat(64), new Uint8Array([1, 2, 3]));
      expect(await getLocalRelayBlob("new-uid-1", "a".repeat(64))).not.toBeNull();
      const client = new RelayLocalClient("relay://new-uid-1");
      await client.disconnectRelay();
      expect(await readLocalRelayState("new-uid-1")).toBeNull();
      expect(await getLocalRelayBlob("new-uid-1", "a".repeat(64))).toBeNull();
      expect(loadRelayProfiles()).toHaveLength(0);
    } finally {
      globalThis.fetch = origFetch;
      removeRelayProfile("new-uid-1");
    }
  });
});

describe("BUG-02: Local-only device vaults boot with workspace, support bootstrap(), and promote cleanly", () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
  });

  test("LocalVaultClient seeds workspace 1, supports bootstrap() without fetch, and cleans up on removeLocalDeviceVault", async () => {
    const entry = createLocalDeviceVault("My Phone Notes");
    const client = new LocalVaultClient(entry.url);

    const origFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Should never call fetch for local://");
    }) as unknown as typeof fetch;

    try {
      const meta = await client.meta();
      expect(meta.workspaces).toHaveLength(1);
      expect(meta.workspaces[0].id).toBe(1);
      expect(meta.workspaces[0].name).toBe("My Phone Notes");

      const boot = await client.bootstrap(undefined, { includeBodies: "1" });
      expect(boot.workspace_id).toBe(1);
      expect(boot.workspaces).toHaveLength(1);
      expect(boot.nodes.length).toBeGreaterThanOrEqual(1);
      expect(fetchCalls).toBe(0);

      // Exporting snapshot JSON also tags kind: "snapshot"
      const state = await readLocalRelayState(`local:${entry.id}`);
      expect(state).not.toBeNull();
      const snapDoc = JSON.parse(exportFullStateBatchJson(state!));
      expect(snapDoc.kind).toBe("snapshot");

      // Removing local vault purges its local state & blobs
      await putLocalRelayBlob(`local:${entry.id}`, "b".repeat(64), new Uint8Array([9, 8, 7]));
      removeLocalDeviceVault(entry.id);
      expect(await readLocalRelayState(`local:${entry.id}`)).toBeNull();
      expect(await getLocalRelayBlob(`local:${entry.id}`, "b".repeat(64))).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("promoteLocalVaultToServer uses createdVault.path and promoteLocalVaultToAccount remaps embeds + blobs in O(N)", async () => {
    const entry = createLocalDeviceVault("Promote Vault");
    const local = new LocalVaultClient(entry.url);
    const meta = await local.meta();
    const wsId = meta.workspaces[0].id;
    const parent = await local.createPage(wsId, { title: "Parent" });
    await local.createPage(wsId, { title: "Child", parent_id: parent.node.id });
    const { block } = await local.addBlock(wsId, parent.node.id, {
      kind: "collection",
      config_dcf: 'view = "table"\n',
    });
    const uploaded = await local.uploadBlob(wsId, new Blob(["hello"], { type: "text/plain" }), "note.txt", parent.node.id);
    const localBlobUrl = `relay-blob://local:${entry.id}/${uploaded.attachment.hash}`;
    await local.updateNode(wsId, parent.node.id, {
      body_md: `Intro\n:::trackr-embed ${block.id}:::\n[file](${localBlobUrl})`,
    });

    let nextRemoteNodeId = 100;
    let nextRemoteBlockId = 500;
    const createdNodes: Array<{ id: number; title: string; parent_id: number | null; body_md: string }> = [];
    const updatedBodies = new Map<number, string>();
    const requestedUrls: string[] = [];

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "https://server.test/api/v1/vaults" && init?.method === "POST") {
        return new Response(
          JSON.stringify({ name: "promote-vault", title: "Promote Vault", path: "/v/promote-vault" }),
          { status: 200 },
        );
      }
      if (url === "https://server.test/v/promote-vault/api/v1/meta") {
        return new Response(
          JSON.stringify({
            name: "trackr",
            version: "0.22.2",
            protocol: "1",
            auth: "session",
            workspaces: [{ id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" }],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://server.test/v/promote-vault/api/v1/bootstrap")) {
        return new Response(
          JSON.stringify({
            name: "trackr",
            version: "0.22.2",
            protocol: "1",
            auth: "session",
            workspace_id: 1,
            event_seq: 1,
            bodies_included: true,
            workspaces: [{ id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" }],
            models: [],
            forms_by_model_id: {},
            nodes: [],
            blocks: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/workspaces/1/nodes") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { title: string; parent_id: number | null; body_md?: string };
        const id = nextRemoteNodeId++;
        const rec = { id, title: body.title, parent_id: body.parent_id ?? null, body_md: body.body_md ?? "" };
        createdNodes.push(rec);
        return new Response(JSON.stringify(makeNode({ ...rec })), { status: 200 });
      }
      if (url.includes("/workspaces/1/nodes/") && init?.method === "PATCH") {
        const id = Number(url.split("/").pop());
        const body = JSON.parse(String(init.body)) as { body_md?: string };
        if (body.body_md !== undefined) updatedBodies.set(id, body.body_md);
        return new Response(JSON.stringify(makeNode({ id, title: "Updated", body_md: body.body_md ?? "" })), { status: 200 });
      }
      if (url.includes("/blocks") && init?.method === "POST") {
        const id = nextRemoteBlockId++;
        return new Response(
          JSON.stringify({
            id,
            workspace_id: 1,
            container_id: 100,
            kind: "collection",
            config_dcf: "",
            page: makeNode({ id: 100, title: "Parent" }),
          }),
          { status: 200 },
        );
      }
      if (url.includes("/blobs") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            attachment: {
              id: 700,
              workspace_id: 1,
              node_id: 100,
              hash: uploaded.attachment.hash,
              filename: "note.txt",
              mime_type: "text/plain",
              size_bytes: 5,
              url: "/api/v1/blobs/migrated_hash",
              created_at: "2026-12-20T00:00:00Z",
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      const serverRes = await promoteLocalVaultToServer({
        localUrl: entry.url,
        serverOrigin: "https://server.test",
        vaultName: "Promote Vault",
      });
      // Must include /v/ from createdVault.path!
      expect(serverRes.vaultUrl).toBe("https://server.test/v/promote-vault");
      expect(requestedUrls.some((u) => u.startsWith("https://server.test/v/promote-vault/api/v1/bootstrap"))).toBe(true);

      createdNodes.length = 0;
      updatedBodies.clear();
      const accRes = await promoteLocalVaultToAccount(entry.url, "https://server.test", "Promote Vault", "tok");
      expect(accRes.vaultUrl).toBe("https://server.test/v/promote-vault");
      const parentCreated = createdNodes.find((n) => n.title === "Parent");
      const childCreated = createdNodes.find((n) => n.title === "Child");
      expect(parentCreated).toBeDefined();
      expect(childCreated?.parent_id).toBe(parentCreated!.id);
      // Verify :::trackr-embed and blob URL were remapped on the migrated parent!
      const remappedBody = updatedBodies.get(parentCreated!.id) ?? "";
      expect(remappedBody).toContain(`:::trackr-embed ${nextRemoteBlockId - 1}:::`);
      expect(remappedBody).toContain("[file](/api/v1/blobs/migrated_hash)");
    } finally {
      globalThis.fetch = origFetch;
      removeLocalDeviceVault(entry.id);
    }
  });
});

describe("SEC-18: ReDoS hardening in formulas.ts + rollup/filter number parsing", () => {
  test("rejects quantified overlapping alternations, optional nested quantifiers, adjacent wildcards, and excessive quantifiers", () => {
    expect(isSafeRegexPattern("(a|a)+")).toBe(false);
    expect(isSafeRegexPattern("(a|ab)+")).toBe(false);
    expect(isSafeRegexPattern("(a|a?)+")).toBe(false);
    expect(isSafeRegexPattern("([a-z]|[a-m])+")).toBe(false);
    expect(isSafeRegexPattern("(a?){30}a{30}")).toBe(false);
    expect(isSafeRegexPattern("((a?)?)+")).toBe(false);
    expect(isSafeRegexPattern(".*.*")).toBe(false);
    expect(isSafeRegexPattern("a*a*a*")).toBe(false);
    expect(isSafeRegexPattern("a+b+c+d+e+f+g+h+i+")).toBe(false);

    // Safe patterns remain accepted
    expect(isSafeRegexPattern("(open|closed)+")).toBe(true);
    expect(isSafeRegexPattern("^INV-\\d{4}-[A-Z]+$")).toBe(true);
    expect(isSafeRegexPattern("[a+]+")).toBe(true);
    expect(isSafeRegexPattern("^https?://.+")).toBe(true);
  });

  test("evaluateRollup parses currency & percent strings via toNumber and filterEval rejects Infinity", () => {
    const project = makeNode({ id: 1, title: "Proj", props: { items: "2, 3" } });
    const itemA = makeNode({ id: 2, title: "A", props: { cost: "$1,200.50", rate: "50%" } });
    const itemB = makeNode({ id: 3, title: "B", props: { cost: "$799.50", rate: "25%" } });
    const sumCost = evaluateRollup(project, { relation: "items", prop: "cost", agg: "sum" }, [project, itemA, itemB]);
    expect(sumCost.numeric).toBe(2000);
    const sumRate = evaluateRollup(project, { relation: "items", prop: "rate", agg: "sum" }, [project, itemA, itemB]);
    expect(sumRate.numeric).toBe(75);

    const clock = { now: Math.floor(Date.parse("2026-12-20T00:00:00Z") / 1000), offset: () => 0 };
    // Before Number.isFinite guard, "-Infinity" parsed as numeric -Infinity (< -5 => true);
    // now it is rejected as non-numeric so string comparison ("-infinity" < "-5") is false.
    const negInfFacts = { id: 1, title: "Inf", props: { val: "-Infinity" }, updated_at: "2026-12-20T00:00:00Z" };
    expect(factsMatch(negInfFacts, [{ field: "val", op: "lt", value: "-5" }], clock)).toBe(false);
  });
});

describe("BUG-03, BUG-15, SEC-26: Offline queues, snapshot cache scoping, attachment remap, urlSafety, importers, exporting, graph, servers", () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
    setOfflineStorageErrorHandler(null);
    clearAllOfflineEdits();
  });

  test("vaultSnapshotCache scopes keys by origin + user cleanly", () => {
    setSnapshotUserScope("");
    setSnapshotUserScope("https://server-a.test", "Alice");
    setSnapshotUserScope("https://server-b.test", "Bob");
    expect(snapshotKeyFor("https://server-a.test/v/work", 1)).toBe("https://server-a.test/v/work::u:alice::1");
    expect(snapshotKeyFor("https://server-b.test/v/work", 1)).toBe("https://server-b.test/v/work::u:bob::1");
    setSnapshotUserScope("https://server-a.test", "");
    setSnapshotUserScope("https://server-b.test", "");
  });

  test("pageBodies persists HTTP 503/429 failed saves before forget(key) on vault switch and supports synchronous persistDirtyDraftsToOffline()", async () => {
    const ws1: Workspace = { id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" };
    const ws2: Workspace = { id: 2, slug: "other", name: "Other", settings_dcf: "", created_at: "2026-12-20T00:00:00Z" };
    const [ws, setWs] = createSignal<Workspace | null>(ws1);
    const [nodes, setNodes] = createSignal<TrackrNode[]>([makeNode({ id: 10, title: "Draft" })]);
    const [errMsg, setErrMsg] = createSignal("");
    const nodesById = () => new Map(nodes().map((n) => [n.id, n]));

    let rejectFirst!: (e: unknown) => void;
    const fakeClient = {
      baseUrl: "https://vault.test",
      updateNode: () =>
        new Promise<TrackrNode>((_res, rej) => {
          rejectFirst = rej;
        }),
    } as unknown as TrackrClient;

    const actions = createPageBodyActions({
      setNodes: (next) => setNodes(next as never),
      nodesById,
      setGlobalError: setErrMsg,
      globalError: errMsg,
      workspace: ws,
      client: () => fakeClient,
      pushHistory: () => {},
    });

    // Start saving and synchronously snapshot dirty drafts (simulating beforeunload)
    const p = actions.saveBody(1, 10, "Unsaved paragraph");
    expect(actions.persistDirtyDraftsToOffline()).toBe(1);
    expect(loadOfflineEdits().find((e) => e.nodeId === 10)?.body_md).toBe("Unsaved paragraph");

    // Clear and simulate switching workspace right before HTTP 503 fails & triggers onDrop
    clearAllOfflineEdits();
    setWs(ws2);
    rejectFirst(new HttpError("Service Unavailable", 503));
    await p;
    expect(loadOfflineEdits().find((e) => e.nodeId === 10)?.body_md).toBe("Unsaved paragraph");
  });

  test("offlineEdits: delete clears positive nodeId edits, title/props conflict detection works, icon routes to props._icon, and QuotaExceededError triggers callback", async () => {
    const url = "https://vault.test";
    // 1. Delete clears pending edit for positive nodeId
    queueOfflineBodyEdit(url, 1, 55, "Draft body");
    expect(loadOfflineEdits()).toHaveLength(1);
    queueOfflineDelete(url, 1, 55);
    expect(loadOfflineEdits()).toHaveLength(0);

    clearAllOfflineEdits();
    // 2. Icon routes through props._icon in applyOfflineOpsToNodes and flushOfflineEditsFor
    queueOfflineTitleEdit(url, 1, 70, { title: "Renamed", icon: "🚀" }, "2026-12-01T00:00:00Z");
    const overlaid = applyOfflineOpsToNodes(url, 1, [makeNode({ id: 70, title: "Old" })]);
    expect(overlaid[0].title).toBe("Renamed");
    expect(overlaid[0].props._icon).toBe("🚀");

    // 3. Conflict detection runs on title/props edits when server updated_at diverged
    const conflicts: OfflineEditConflict[] = [];
    const patches: Array<Record<string, unknown>> = [];
    const conflictClient = {
      getNode: async () => makeNode({ id: 70, title: "Server Title", updated_at: "2026-12-02T00:00:00Z" }),
      updateNode: async (_ws: number, _id: number, patch: Record<string, unknown>) => {
        patches.push(patch);
        return makeNode({ id: 70, title: "Renamed" });
      },
    } as unknown as TrackrClient;

    await flushOfflineEditsFor(url, 1, conflictClient, () => {}, undefined, (c) => conflicts.push(c));
    expect(conflicts).toHaveLength(1);
    expect(patches).toHaveLength(0);

    // When server updated_at matches, updateNode receives props._icon
    const cleanClient = {
      getNode: async () => makeNode({ id: 70, title: "Old", updated_at: "2026-12-01T00:00:00Z" }),
      updateNode: async (_ws: number, _id: number, patch: Record<string, unknown>) => {
        patches.push(patch);
        return makeNode({ id: 70, title: "Renamed", props: { _icon: "🚀" } });
      },
    } as unknown as TrackrClient;
    await flushOfflineEditsFor(url, 1, cleanClient, () => {}, undefined, (c) => conflicts.push(c));
    expect(patches).toHaveLength(1);
    expect((patches[0].props as Record<string, unknown>)?._icon).toBe("🚀");
    expect("icon" in patches[0]).toBe(false);

    // 4. QuotaExceededError surfaces via callback without corrupting cache
    const quotaErrors: unknown[] = [];
    setOfflineStorageErrorHandler((err) => quotaErrors.push(err));
    const quotaStorage = makeMemoryStorage();
    quotaStorage.setItem = () => {
      const err = new Error("Quota exceeded");
      err.name = "QuotaExceededError";
      throw err;
    };
    (globalThis as unknown as { localStorage: Storage }).localStorage = quotaStorage;
    queueOfflinePropEdit(url, 1, 80, "status", "done");
    expect(quotaErrors).toHaveLength(1);
    expect(loadOfflineEdits()).toHaveLength(0);
    setOfflineStorageErrorHandler(null);
  });

  test("remapOfflineAttachmentNodeId persists real nodeId immediately when tempId resolves", async () => {
    const url = "https://vault.test";
    // Seed synthetic persisted attachment metadata for negative tempId -5
    localStorage.setItem(
      "trackr.offlineAttachmentMeta.v1",
      JSON.stringify([
        {
          id: "att_1",
          url,
          wsId: 1,
          nodeId: -5,
          filename: "photo.png",
          mimeType: "image/png",
          size: 123,
          createdAt: Date.now(),
        },
      ]),
    );
    queueOfflineCreate(url, 1, -5, { parent_id: null, title: "Offline Note" });
    const fakeClient = {
      createNode: async () => makeNode({ id: 404, title: "Offline Note" }),
    } as unknown as TrackrClient;

    await flushOfflineEditsFor(url, 1, fakeClient, () => {});
    const metas = listOfflineAttachmentMeta();
    expect(metas).toHaveLength(1);
    expect(metas[0].nodeId).toBe(404);

    // Direct call also works
    expect(remapOfflineAttachmentNodeId(url, 404, 505)).toBe(true);
    expect(listOfflineAttachmentMeta()[0].nodeId).toBe(505);
  });

  test("urlSafety & mediaEmbeds block .. / %2e traversal and stop external alt-text PDF iframe promotion", () => {
    expect(isSafeEmbedPdfUrl("/api/v1/blobs/../../admin")).toBe(false);
    expect(isSafeEmbedPdfUrl("/api/v1/blobs/%2e%2e/secret")).toBe(false);
    expect(isSafeEmbedPdfUrl("/v/personal/api/v1/blobs/../../../etc/passwd")).toBe(false);
    expect(isSafeEmbedPdfUrl("/api/v1/remote/blob?origin=x&path=/api/v1/blobs/../../admin")).toBe(false);
    expect(isSafeEmbedPdfUrl("https://evil.example/phishing.html")).toBe(false);

    expect(isSafeEmbedPdfUrl("/api/v1/blobs/abc123.pdf")).toBe(true);
    expect(isSafeEmbedPdfUrl("https://cdn.trackr.test/report.pdf")).toBe(true);
    expect(isTrackrBlobUrl("/api/v1/blobs/abc123")).toBe(true);
    expect(isTrackrBlobUrl("https://evil.example/page")).toBe(false);

    // Arbitrary external https URL must NOT be promoted to PDF iframe from alt text alone
    expect(classifyRichMediaUrl("https://evil.example/login", "invoice.pdf")).toBeNull();
    expect(parseStandaloneMediaLine("![invoice.pdf](https://evil.example/login)")).toBeNull();
    // Trackr blob URL with .pdf label still classifies as pdf
    expect(classifyRichMediaUrl("/api/v1/blobs/abc", "invoice.pdf")).toBe("pdf");
    expect(classifyRichMediaUrl("https://cdn.trackr.test/report.pdf", "Report")).toBe("pdf");
  });

  test("importers strip __proto__/constructor/_internal keys, preserve #Heading anchors, and handle $ in filenames", async () => {
    expect(normalizeObsidianWikilinks("See [[Folder/Guide#Install Steps]]")).toBe("See [[Guide#Install Steps]]");
    expect(normalizeObsidianWikilinks("See [[Folder/Guide#Install|Setup]]")).toBe("See [[Guide#Install|Setup]]");
    expect(normalizeObsidianWikilinks("Jump [[#Local Section]]")).toBe("Jump [[#Local Section]]");

    const obsPlan = planObsidianImport([
      {
        path: "Vault/Note.md",
        name: "Note.md",
        text: "---\ntitle: Safe\n__proto__: bad\nconstructor: bad\nprototype: bad\n_trashed: true\nstatus: open\n---\nHello",
      },
    ]);
    expect(Object.keys(obsPlan.docs[0].props)).toEqual(["status"]);

    const notionPlan = planNotionImport([
      {
        path: "Export/Page 0123456789abcdef0123456789abcdef.md",
        name: "Page 0123456789abcdef0123456789abcdef.md",
        text: "# Page\n\n__proto__: bad\nconstructor: bad\n_internal: bad\nStatus: Active\n\nBody text",
      },
    ]);
    expect(Object.keys(notionPlan.docs[0].props)).toEqual(["Status"]);

    const assetMap = new Map([
      ["cost_$&.png", { path: "cost_$&.png", name: "cost_$&.png" }],
    ]);
    const rewritten = await rewriteLocalAssetLinks(
      "Before ![[cost_$&.png]] After",
      assetMap,
      async () => ({ url: "/api/v1/blobs/x", filename: "cost_$&_$1.png", mime_type: "image/png" }),
    );
    expect(rewritten).toBe("Before ![cost_$&_$1.png](/api/v1/blobs/x) After");
  });

  test("exporting csvCell neutralizes leading newline/whitespace formula injection and buildZipArchive guards >65535 entries", () => {
    expect(csvCell("\n=1+1")).toBe(`"'\n=1+1"`);
    expect(csvCell("  =SUM(A1:A2)")).toBe("'  =SUM(A1:A2)");
    expect(csvCell("\n+cmd")).toBe(`"'\n+cmd"`);
    expect(csvCell("-42")).toBe("-42");
    expect(csvCell("-12.34")).toBe("-12.34");

    const tooMany = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, () => ({ path: "a.txt", content: "" }));
    expect(() => buildZipArchive(tooMany)).toThrow(/65535/);
  });

  test("vaultGraph ignores arbitrary numeric props and only links schema-typed relation fields", () => {
    const n1 = makeNode({ id: 1, title: "Alpha" });
    const n2 = makeNode({
      id: 2,
      title: "Task",
      models: ["Task"],
      props: { priority: 1, hours: 1, project: 1 },
    });

    // Without relation schema, numeric props must NOT create edges
    const gNoSchema = buildWorkspaceGraph([n1, n2]);
    expect(gNoSchema.edges).toHaveLength(0);

    // With relation schema on `project`, only `project` creates an edge
    const forms: Record<string, ModelForm> = {
      Task: {
        model: "Task",
        version: 1,
        fields: [
          {
            name: "project",
            widget: "relation",
            relation_model: "any",
            dcf_type: "string",
            format: "",
            doc: "",
            required: false,
            default: "",
            min: "",
            max: "",
            choices: [],
          },
        ],
      },
    };
    const gWithSchema = buildWorkspaceGraph([n1, n2], forms);
    expect(gWithSchema.edges).toHaveLength(1);
    expect(gWithSchema.edges[0].source).toBe(2);
    expect(gWithSchema.edges[0].target).toBe(1);
  });

  test("servers hash helpers survive malformed percent-encoding without throwing URIError", () => {
    expect(() => takeInviteFromHash({ hash: "#invite=%E0%A4%A", pathname: "/", search: "" })).not.toThrow();
    expect(takeInviteFromHash({ hash: "#invite=%E0%A4%A", pathname: "/", search: "" })).toBe("");
    expect(() =>
      takeAuthFeedbackFromHash({ hash: "#auth-error=%E0%A4%A&linked=%ZZ", pathname: "/", search: "" }),
    ).not.toThrow();
    expect(
      takeAuthFeedbackFromHash({ hash: "#auth-error=%E0%A4%A&linked=%ZZ", pathname: "/", search: "" }),
    ).toEqual({ error: "", linked: "" });
  });
});

describe("PERF-03, PERF-04, BUG-15: richBlocks incremental mapping, tableWidget destroy cleanup, and searchEngine case-sensitivity + LRU", () => {
  test("richBlocks maps plain-prose edits incrementally without rescanning the document", () => {
    let getAllNodesCalls = 0;
    const ext = makeRichBlockExtension({
      getAllNodes: () => {
        getAllNodesCalls += 1;
        return [makeNode({ id: 1, title: "Target", body_md: "Excerpt" })];
      },
    } as never);

    let state = EditorState.create({
      doc: "Plain paragraph line\n\n![[Target]]\n\nAnother plain line",
      extensions: [ext],
    });
    expect(getAllNodesCalls).toBe(1);

    // Type plain prose on line 1 (away from transclusion): must NOT trigger a full rescan!
    state = state.update({
      changes: { from: 5, to: 5, insert: " hello" },
      selection: { anchor: 11 },
    }).state;
    expect(getAllNodesCalls).toBe(1);

    // Typing a rich-block delimiter (`$$...$$\n`) triggers rescan cleanly
    state = state.update({
      changes: { from: 0, to: 0, insert: "$$x^2$$\n" },
      selection: { anchor: 8 },
    }).state;
    expect(getAllNodesCalls).toBe(2);
  });

  test("MarkdownTableWidget.destroy() removes open document capture mousedown listener", () => {
    const added: Array<{ type: string; fn: EventListenerOrEventListenerObject; capture: boolean }> = [];
    const removed: Array<{ type: string; fn: EventListenerOrEventListenerObject; capture: boolean }> = [];

    const hasRealDom =
      typeof globalThis.document !== "undefined" &&
      typeof globalThis.document.createElement === "function" &&
      typeof globalThis.document.addEventListener === "function";

    if (hasRealDom) {
      const origAdd = document.addEventListener.bind(document);
      const origRemove = document.removeEventListener.bind(document);
      document.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
        const cap = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
        added.push({ type, fn, capture: cap });
        origAdd(type, fn, opts);
      }) as typeof document.addEventListener;
      document.removeEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | EventListenerOptions) => {
        const cap = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
        removed.push({ type, fn, capture: cap });
        origRemove(type, fn, opts);
      }) as typeof document.removeEventListener;

      try {
        const widget = new MarkdownTableWidget(["Col A"], ["left"], [["val"]], 0, 20, {
          getAllNodes: () => [],
        } as never);
        const fakeView = {
          posAtDOM: () => 0,
          state: { doc: { length: 20 }, sliceDoc: () => "" },
          dispatch: () => {},
          focus: () => {},
        };
        const dom = widget.toDOM(fakeView as never);
        const colMenuBtn = dom.querySelector(".obsidian-tbl-col-menu-btn") as HTMLButtonElement | null;
        expect(colMenuBtn).not.toBeNull();
        colMenuBtn!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        expect(added.some((l) => l.type === "mousedown" && l.capture)).toBe(true);

        widget.destroy(dom);
        expect(removed.some((l) => l.type === "mousedown" && l.capture && l.fn === added[0].fn)).toBe(true);
      } finally {
        document.addEventListener = origAdd;
        document.removeEventListener = origRemove;
      }
      return;
    }

    const makeMockEl = (tag: string): Record<string, unknown> => {
      const listeners = new Map<string, Array<(e: unknown) => void>>();
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: "",
        style: {},
        textContent: "",
        title: "",
        type: "",
        disabled: false,
        isConnected: true,
        children: [] as unknown[],
        classList: { add() {}, remove() {} },
        appendChild(child: unknown) {
          (el.children as unknown[]).push(child);
          return child;
        },
        remove() {},
        contains() {
          return false;
        },
        getBoundingClientRect() {
          return { left: 0, top: 0, bottom: 20, right: 20 };
        },
        addEventListener(type: string, fn: (e: unknown) => void) {
          listeners.set(type, [...(listeners.get(type) ?? []), fn]);
        },
        trigger(type: string, ev: unknown) {
          for (const fn of listeners.get(type) ?? []) fn(ev);
        },
      };
      return el;
    };

    const createdButtons: Array<Record<string, unknown>> = [];
    const mockDoc = {
      createElement(tag: string) {
        const el = makeMockEl(tag);
        if (tag === "button") createdButtons.push(el);
        return el;
      },
      createTextNode(t: string) {
        return { textContent: t };
      },
      addEventListener(type: string, fn: EventListenerOrEventListenerObject, capture = false) {
        added.push({ type, fn, capture: Boolean(capture) });
      },
      removeEventListener(type: string, fn: EventListenerOrEventListenerObject, capture = false) {
        removed.push({ type, fn, capture: Boolean(capture) });
      },
    };
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", { value: mockDoc, configurable: true, writable: true });

    try {
      const widget = new MarkdownTableWidget(["Col A"], ["left"], [["val"]], 0, 20, {
        getAllNodes: () => [],
      } as never);
      const fakeView = {
        posAtDOM: () => 0,
        state: { doc: { length: 20 }, sliceDoc: () => "" },
        dispatch: () => {},
        focus: () => {},
      };
      const dom = widget.toDOM(fakeView as never);
      const colMenuBtn = createdButtons.find((b) => b.className === "obsidian-tbl-col-menu-btn");
      expect(colMenuBtn).toBeDefined();
      (colMenuBtn!.trigger as (t: string, e: unknown) => void)("mousedown", {
        preventDefault() {},
        stopPropagation() {},
      });
      expect(added.some((l) => l.type === "mousedown" && l.capture)).toBe(true);

      widget.destroy(dom);
      expect(removed).toHaveLength(added.length);
      expect(removed[0].fn).toBe(added[0].fn);
      expect(removed[0].capture).toBe(true);
    } finally {
      if (origDesc) Object.defineProperty(globalThis, "document", origDesc);
      else delete (globalThis as Record<string, unknown>).document;
    }
  });

  test("searchWorkspaceMatches enforces caseSensitive in Pass 1 even past 150 case-insensitive decoys and handles >300 nodes cleanly", () => {
    const nodes: TrackrNode[] = [];
    // Create 320 nodes: 180 title-matching lowercase "trackr" decoys + 140 filler + 1 exact "TrackR" match in body
    for (let i = 1; i <= 180; i++) {
      nodes.push(makeNode({ id: i, title: `trackr note ${i}`, body_md: `lowercase trackr body ${i}` }));
    }
    for (let i = 181; i <= 320; i++) {
      nodes.push(makeNode({ id: i, title: `Other ${i}`, body_md: `filler content ${i}` }));
    }
    nodes.push(makeNode({ id: 999, title: "Zzz Last Page", body_md: "Contains exact TrackR token here" }));

    const hits = searchWorkspaceMatches(nodes, "TrackR", { caseSensitive: true, maxNodes: 60 });
    expect(hits).toHaveLength(1);
    expect(hits[0].node.id).toBe(999);

    // Case-insensitive search across >300 nodes also works repeatably without error
    const ciHits = searchWorkspaceMatches(nodes, "trackr", { caseSensitive: false, maxNodes: 20 });
    expect(ciHits).toHaveLength(20);
  });
});
