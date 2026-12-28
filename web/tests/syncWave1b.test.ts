import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createRoot } from "solid-js";
import { HttpError, resolveBlobUrl, type RelaySyncStatus, type TrackrClient, type TrackrNode } from "../src/api";
import {
  computeLineDiff,
  computeNodeFieldDiffs,
  computeSideBySideDiff,
  merge3,
  mergeConflictBodies,
} from "../src/conflicts";
import {
  clearAllOfflineEdits,
  clearRejectedOfflineOps,
  flushOfflineEditsFor,
  loadOfflineEdits,
  loadOfflineOps,
  loadRejectedOfflineOps,
  queueOfflineBodyEdit,
  queueOfflineCreate,
  setOfflineRejectionHandler,
  setOfflineStorageErrorHandler,
  type OfflineRejectedOp,
} from "../src/app/offlineEdits";
import { peekOfflineAttachmentUrl } from "../src/app/offlineAttachments";
import {
  applyDecryptedBatch,
  createEmptyLocalRelayState,
  deleteLocalRelayVaultData,
  exportFullStateBatchJson,
  parseRelayBlobUrl,
  putLocalRelayBlob,
  putLocalRelayKeys,
  recordPendingChange,
  relayBlobUrl,
  syncLocalRelayState,
  writeLocalRelayState,
  type LocalRelayVaultState,
} from "../src/app/relayLocalStore";
import { deriveVaultKeys, sealEnvelopeB64 } from "../src/app/relayCrypto";
import { RelayLocalClient } from "../src/app/relayLocalClient";
import { LocalVaultClient, restoreLocalVaultFromJson } from "../src/app/localVaultClient";
import {
  combinedSyncPillState,
  createSyncStatus,
  isHttpSyncUrl,
  relayPillState,
  type SyncStatus,
} from "../src/syncStatus";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

function makeNode(overrides: Partial<TrackrNode> & { id: number }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: `Page ${overrides.id}`,
    body_md: "",
    view_mode: "text",
    models: [],
    props: {},
    updated_at: "2026-12-20T00:00:00Z",
    ...overrides,
  };
}

const origLocalStorage = globalThis.localStorage;
const origFetch = globalThis.fetch;

beforeEach(() => {
  (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
  clearAllOfflineEdits();
  clearRejectedOfflineOps();
  setOfflineStorageErrorHandler(null);
  setOfflineRejectionHandler(null);
});

afterEach(() => {
  setOfflineStorageErrorHandler(null);
  setOfflineRejectionHandler(null);
  globalThis.fetch = origFetch;
  (globalThis as unknown as { localStorage: Storage }).localStorage = origLocalStorage;
});

describe("Wave 1B: conflicts.ts 3-way merge, side-by-side & field diffs", () => {
  test("merge3 cleanly merges non-overlapping edits and flags overlapping conflicts", () => {
    const base = "Line 1\nLine 2\nLine 3\nLine 4";
    const ours = "Line 1 (edited locally)\nLine 2\nLine 3\nLine 4";
    const theirs = "Line 1\nLine 2\nLine 3\nLine 4 (edited remotely)\nLine 5";

    const clean = merge3(base, ours, theirs);
    expect(clean.conflict).toBe(false);
    expect(clean.merged).toBe(
      "Line 1 (edited locally)\nLine 2\nLine 3\nLine 4 (edited remotely)\nLine 5",
    );

    const oursConflict = "Line 1\nLine 2 local\nLine 3\nLine 4";
    const theirsConflict = "Line 1\nLine 2 remote\nLine 3\nLine 4";
    const conflicted = merge3(base, oursConflict, theirsConflict);
    expect(conflicted.conflict).toBe(true);
    expect(conflicted.merged).toContain("<<<<<<< Local");
    expect(conflicted.merged).toContain("Line 2 local");
    expect(conflicted.merged).toContain("Line 2 remote");
    expect(conflicted.merged).toContain(">>>>>>> Remote");
  });

  test("mergeConflictBodies uses line-level merge instead of duplicating shared lines", () => {
    const orig = "# Header\nKeep me\nFooter";
    const copy = "# Header\nKeep me\nAdded offline\nFooter";
    const merged = mergeConflictBodies(orig, copy, "this device (offline)");
    expect(merged).toBe("# Header\nKeep me\nAdded offline\nFooter");
  });

  test("computeNodeFieldDiffs detects title, icon, and prop differences even when body_md is identical", () => {
    const serverNode = makeNode({
      id: 10,
      title: "Project Alpha",
      body_md: "Same body",
      props: { _icon: "📄", status: "todo", priority: 1 },
    });
    const offlineCopy = makeNode({
      id: 10,
      title: "Project Alpha v2",
      body_md: "Same body",
      props: { _icon: "🚀", status: "done", priority: 1 },
    });

    const diffs = computeNodeFieldDiffs(serverNode, offlineCopy);
    expect(diffs.map((d) => d.key)).toEqual(["title", "_icon", "status"]);
    expect(diffs[0]).toMatchObject({ label: "Title", left: "Project Alpha", right: "Project Alpha v2" });
    expect(diffs[1]).toMatchObject({ label: "Icon", left: "📄", right: "🚀" });
    expect(diffs[2]).toMatchObject({ label: "status", left: "todo", right: "done" });

    // Conflicted copy title suffix should not produce a false title diff
    const syncCopy = makeNode({
      id: 11,
      title: "Project Alpha (conflicted copy from laptop)",
      body_md: "Different body",
      props: { _icon: "📄", status: "todo", priority: 1 },
    });
    expect(computeNodeFieldDiffs(serverNode, syncCopy)).toHaveLength(0);
  });

  test("computeSideBySideDiff aligns deletions and additions into paired rows", () => {
    const diff = computeLineDiff("A\nOld\nC", "A\nNew1\nNew2\nC");
    const rows = computeSideBySideDiff(diff);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ leftKind: "same", rightKind: "same", leftText: "A", rightText: "A" });
    expect(rows[1]).toMatchObject({ leftKind: "del", rightKind: "add", leftText: "Old", rightText: "New1" });
    expect(rows[2]).toMatchObject({ leftKind: "empty", rightKind: "add", rightText: "New2" });
    expect(rows[3]).toMatchObject({ leftKind: "same", rightKind: "same", leftText: "C", rightText: "C" });
  });
});

describe("Wave 1B: Direct-Relay polling, compaction, 3-way merge, blobs & multi-tab safety", () => {
  test("RelayLocalClient.eventsDelta triggers scheduleSync so relay:// tabs poll remote changes", async () => {
    const uid = "poll-delta-vault";
    const state = createEmptyLocalRelayState({
      vaultUid: uid,
      name: "Poll Vault",
      relayUrl: "http://relay.test",
      token: "tok",
      deviceId: 1,
      saltHex: "000102030405060708090a0b0c0d0e0f",
      keyCheckHex: "",
      masterKeyHex: "",
    });
    state.workspaces["1"] = {
      id: 1,
      slug: "default",
      name: "Default",
      settings_dcf: "",
      created_at: "2026-12-20T00:00:00Z",
    };
    await writeLocalRelayState(state);

    let scheduledCount = 0;
    class TestRelayClient extends RelayLocalClient {
      protected override scheduleSync(_s: LocalRelayVaultState): void {
        scheduledCount += 1;
      }
    }

    const client = new TestRelayClient(`relay://${uid}`);
    try {
      const res = await client.eventsDelta(1, state.eventSeq);
      expect(res.mode).toBe("noop");
      expect(scheduledCount).toBe(1);
    } finally {
      client.dispose();
      await deleteLocalRelayVaultData(uid);
    }
  });

  test("relayLocalStore handles Relay compaction when pulledSeq > 0 and records missing E2EE key error", async () => {
    const uid = "compact-vault";
    const saltHex = "000102030405060708090a0b0c0d0e0f";
    const keys = await deriveVaultKeys("secret-passphrase", saltHex);

    // 1. Missing keys must NOT throw unhandled; must populate state.lastError
    const noKeyState = createEmptyLocalRelayState({
      vaultUid: "missing-keys-vault",
      name: "No Keys",
      relayUrl: "http://relay.test",
      token: "tok",
      deviceId: 1,
      saltHex,
      keyCheckHex: keys.keyCheckHex,
      masterKeyHex: "",
    });
    await syncLocalRelayState(noKeyState);
    expect(noKeyState.lastError).toContain("E2EE keys");

    // 2. Compaction recovery when pulledSeq = 50 and snapshot_seq = 200
    await putLocalRelayKeys(uid, keys);
    const localState = createEmptyLocalRelayState({
      vaultUid: uid,
      name: "Compacted",
      relayUrl: "http://relay.test",
      token: "tok",
      deviceId: 1,
      saltHex,
      keyCheckHex: keys.keyCheckHex,
      masterKeyHex: "",
    });
    localState.pulledSeq = 50;
    localState.workspaces["1"] = {
      id: 1,
      slug: "main",
      name: "Main",
      settings_dcf: "",
      created_at: "2026-12-01T00:00:00Z",
    };
    localState.nodes["10"] = {
      id: 10,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Deleted Remotely",
      body_md: "Should be pruned",
      view_mode: "text",
      updated_at: "2026-12-01T00:00:00Z",
    };
    localState.nodes["20"] = {
      id: 20,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Old Title",
      body_md: "Old Body",
      view_mode: "text",
      updated_at: "2026-12-01T00:00:00Z",
    };
    // Unpushed local page created while offline must survive snapshot hydration
    localState.nodes["99"] = {
      id: 99,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Local Draft",
      body_md: "Keep me",
      view_mode: "text",
      updated_at: "2026-12-02T00:00:00Z",
    };
    recordPendingChange(
      localState,
      "nodes",
      [99],
      localState.nodes["99"] as unknown as Record<string, unknown>,
      null,
      true,
    );

    // Build compacted snapshot at through_seq = 200 (node 10 deleted, node 20 updated, node 30 added)
    const remoteSnapState = createEmptyLocalRelayState(localState.profile);
    remoteSnapState.pulledSeq = 200;
    remoteSnapState.workspaces["1"] = localState.workspaces["1"];
    remoteSnapState.nodes["20"] = {
      ...localState.nodes["20"],
      title: "Updated In Snapshot",
      body_md: "Fresh Body",
    };
    remoteSnapState.nodes["30"] = {
      id: 30,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Added Before Compaction",
      body_md: "From seq 120",
      view_mode: "text",
      updated_at: "2026-12-02T00:00:00Z",
    };
    const snapJson = exportFullStateBatchJson(remoteSnapState);
    const snapEnvelope = await sealEnvelopeB64(keys, uid, 2, snapJson);

    const delta201Json = JSON.stringify({
      kind: "delta",
      device_id: 2,
      batch_seq: 10,
      changes: [
        {
          tbl: "nodes",
          pk: [31],
          row: {
            id: 31,
            workspace_id: 1,
            parent_id: null,
            kind: "page",
            title: "Delta 201 Page",
            body_md: "After compaction",
            view_mode: "text",
            updated_at: "2026-12-03T00:00:00Z",
          },
        },
      ],
      events: [],
    });
    const delta201Envelope = await sealEnvelopeB64(keys, uid, 2, delta201Json);

    let snapshotFetched = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/head")) {
        return new Response(JSON.stringify({ head: 201, snapshot_seq: 200 }), { status: 200 });
      }
      if (url.endsWith("/snapshot")) {
        snapshotFetched = true;
        return new Response(
          JSON.stringify({
            through_seq: 200,
            device_id: 2,
            envelope_b64: snapEnvelope,
            updated_at: "2026-12-02T00:00:00Z",
          }),
          { status: 200 },
        );
      }
      if (url.includes("/deltas?after=")) {
        const after = Number(new URL(url).searchParams.get("after") ?? "0");
        const deltas =
          after < 201
            ? [{ seq: 201, device_id: 2, envelope_b64: delta201Envelope, created_at: "2026-12-03T00:00:00Z" }]
            : [];
        return new Response(JSON.stringify({ head: 201, deltas }), { status: 200 });
      }
      if (url.endsWith("/deltas") && init?.method === "POST") {
        return new Response(JSON.stringify({ seq: 202 }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    try {
      await syncLocalRelayState(localState);
      expect(snapshotFetched).toBe(true);
      expect(localState.lastError).toBe("");
      expect(localState.pulledSeq).toBe(202);
      expect(localState.nodes["10"]).toBeUndefined(); // pruned!
      expect(localState.nodes["20"]?.title).toBe("Updated In Snapshot");
      expect(localState.nodes["30"]?.title).toBe("Added Before Compaction");
      expect(localState.nodes["31"]?.title).toBe("Delta 201 Page");
      expect(localState.nodes["99"]?.title).toBe("Local Draft"); // pending preserved!
    } finally {
      await deleteLocalRelayVaultData(uid);
      await deleteLocalRelayVaultData("missing-keys-vault");
    }
  });

  test("relayLocalStore skips pushing attachments whose blob upload failed", async () => {
    const uid = "blob-gate-vault";
    const saltHex = "000102030405060708090a0b0c0d0e0f";
    const keys = await deriveVaultKeys("blob-pass", saltHex);
    await putLocalRelayKeys(uid, keys);

    const state = createEmptyLocalRelayState({
      vaultUid: uid,
      name: "Blob Gate",
      relayUrl: "http://relay.test",
      token: "tok",
      deviceId: 1,
      saltHex,
      keyCheckHex: keys.keyCheckHex,
      masterKeyHex: "",
    });
    state.workspaces["1"] = {
      id: 1,
      slug: "main",
      name: "Main",
      settings_dcf: "",
      created_at: "2026-12-01T00:00:00Z",
    };
    const badHash = "a".repeat(64);
    await putLocalRelayBlob(uid, badHash, new Uint8Array([1, 2, 3]));
    state.pendingBlobHashes.push(badHash);
    state.attachments["5"] = {
      id: 5,
      workspace_id: 1,
      node_id: 10,
      hash: badHash,
      filename: "fail.png",
      mime_type: "image/png",
      size_bytes: 3,
      created_at: "2026-12-01T00:00:00Z",
    };
    recordPendingChange(state, "attachments", [5], state.attachments["5"] as unknown as Record<string, unknown>, null, true);

    let pushedDeltas = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/head")) return new Response(JSON.stringify({ head: 0, snapshot_seq: 0 }), { status: 200 });
      if (url.includes("/deltas?after=")) return new Response(JSON.stringify({ head: 0, deltas: [] }), { status: 200 });
      if (url.includes("/blobs/") && init?.method === "PUT") return new Response("too large", { status: 413 });
      if (url.endsWith("/deltas") && init?.method === "POST") {
        pushedDeltas++;
        return new Response(JSON.stringify({ seq: 1 }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    try {
      await syncLocalRelayState(state);
      expect(pushedDeltas).toBe(0);
      expect(state.pendingBlobHashes).toEqual([badHash]);
      expect(state.pendingChanges).toHaveLength(1);
      expect(state.lastError).toContain("Attachment upload pending");
    } finally {
      await deleteLocalRelayVaultData(uid);
    }
  });

  test("applyDecryptedBatch performs line-level 3-way body_md merge and creates conflicted copy on overlap", () => {
    const state = createEmptyLocalRelayState({
      vaultUid: "v-merge3",
      name: "Merge3",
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
      title: "Spec",
      body_md: "Intro\nMiddle\nOutro",
      view_mode: "text",
      updated_at: "2026-12-01T00:00:00Z",
    };

    // Case 1: Non-overlapping edits -> clean 3-way merge, NO conflicted copy
    const localClean = { ...base, body_md: "Intro (local)\nMiddle\nOutro" };
    state.nodes["10"] = localClean;
    recordPendingChange(state, "nodes", [10], localClean, base, false);

    const remoteClean = JSON.stringify({
      kind: "delta",
      device_id: 2,
      batch_seq: 1,
      changes: [{ tbl: "nodes", pk: [10], row: { ...base, body_md: "Intro\nMiddle\nOutro (remote)" } }],
    });
    expect(applyDecryptedBatch(state, remoteClean)).toBe(1);
    expect(state.nodes["10"]?.body_md).toBe("Intro (local)\nMiddle\nOutro (remote)");
    expect(Object.keys(state.nodes)).toHaveLength(1);

    // Case 2: Overlapping edit -> creates conflicted copy preserving remote version
    const base2 = { ...base, id: 20, title: "Plan", body_md: "A\nShared\nC" };
    const localConflict = { ...base2, body_md: "A\nLocal edit\nC" };
    state.nodes["20"] = localConflict;
    recordPendingChange(state, "nodes", [20], localConflict, base2, false);

    const remoteConflict = JSON.stringify({
      kind: "delta",
      device_id: 2,
      batch_seq: 2,
      changes: [{ tbl: "nodes", pk: [20], row: { ...base2, body_md: "A\nRemote edit\nC" } }],
    });
    expect(applyDecryptedBatch(state, remoteConflict)).toBeGreaterThan(0);
    expect(state.nodes["20"]?.body_md).toBe("A\nLocal edit\nC");
    const copyNodes = Object.values(state.nodes).filter((n) => n.title.includes("(conflicted copy from device 2)"));
    expect(copyNodes).toHaveLength(1);
    expect(copyNodes[0].body_md).toBe("A\nRemote edit\nC");
  });

  test("RelayLocalClient.uploadBlob emits stable relay-blob:// URL resolvable by resolveBlobUrl", async () => {
    const uid = "stable-blob-vault";
    const state = createEmptyLocalRelayState({
      vaultUid: uid,
      name: "Blobs",
      relayUrl: "http://127.0.0.1:19999",
      token: "tok",
      deviceId: 2,
      saltHex: "000102030405060708090a0b0c0d0e0f",
      keyCheckHex: "",
      masterKeyHex: "",
    });
    state.workspaces["1"] = {
      id: 1,
      slug: "main",
      name: "Main",
      settings_dcf: "",
      created_at: "2026-12-01T00:00:00Z",
    };
    await writeLocalRelayState(state);

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => "blob:resolved-img-1";
    URL.revokeObjectURL = () => {};

    const client = new RelayLocalClient(`relay://${uid}`);
    try {
      const { attachment } = await client.uploadBlob(1, new Blob(["png-bytes"], { type: "image/png" }), "pic.png", 10);
      expect(attachment.url).toBe(relayBlobUrl(uid, attachment.hash));
      expect(attachment.url.startsWith("relay-blob://")).toBe(true);
      expect(parseRelayBlobUrl(attachment.url)).toEqual({ vaultUid: uid, hash: attachment.hash });
      expect(peekOfflineAttachmentUrl(attachment.url)).toBe("blob:resolved-img-1");
      expect(resolveBlobUrl(`relay://${uid}`, attachment.url)).toBe("blob:resolved-img-1");
    } finally {
      client.dispose();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      await deleteLocalRelayVaultData(uid);
    }
  });

  test("Multi-tab LocalVaultClient reloads fresh state before writing so Tab B never overwrites Tab A", async () => {
    const localUrl = "local://multitab_test";
    const tabA = new LocalVaultClient(localUrl);
    const tabB = new LocalVaultClient(localUrl);
    try {
      // Both tabs open the vault
      await tabA.listNodes(1);
      await tabB.listNodes(1);

      // Tab A creates a page
      const fromA = await tabA.createPage(1, { title: "From Tab A", body_md: "Tab A content" });

      // Tab B creates another page without manual reload; rev check reloads fresh state first
      const fromB = await tabB.createPage(1, { title: "From Tab B", body_md: "Tab B content" });

      const finalNodes = (await tabA.listNodes(1)).nodes;
      expect(finalNodes.some((n) => n.id === fromA.node.id && n.title === "From Tab A")).toBe(true);
      expect(finalNodes.some((n) => n.id === fromB.node.id && n.title === "From Tab B")).toBe(true);
    } finally {
      tabA.dispose();
      tabB.dispose();
      await deleteLocalRelayVaultData("local:multitab_test");
    }
  });

  test("restoreLocalVaultFromJson restores exported trackr-local-vault-v1 backup cleanly", async () => {
    const backup = JSON.stringify({
      format: "trackr-local-vault-v1",
      exported_at: "2026-12-26T00:00:00Z",
      workspace: { id: 1, slug: "personal", name: "My Backup", settings_dcf: "", created_at: "2026-12-01T00:00:00Z" },
      models: [{ id: 1, workspace_id: 1, name: "Task", schema_dcf: "status: string", version: 1, updated_at: "2026-12-01T00:00:00Z" }],
      nodes: [
        makeNode({ id: 10, parent_id: null, title: "Root Folder", body_md: "Hello" }),
        makeNode({ id: 11, parent_id: 10, title: "Child Task", body_md: "Do work", models: ["Task"], props: { status: "open" } }),
      ],
      blocks: [
        { id: 5, workspace_id: 1, container_id: 10, kind: "collection", config_dcf: "source_id: 10\n" },
      ],
    });

    const restored = await restoreLocalVaultFromJson(backup);
    expect(restored.nodeCount).toBe(2);
    expect(restored.modelCount).toBe(1);
    expect(restored.blockCount).toBe(1);

    const client = new LocalVaultClient(restored.url);
    try {
      const { nodes } = await client.listNodes(1);
      const root = nodes.find((n) => n.title === "Root Folder");
      const child = nodes.find((n) => n.title === "Child Task");
      expect(root).toBeDefined();
      expect(child).toBeDefined();
      expect(child?.parent_id).toBe(root?.id);
      expect(child?.props?.status).toBe("open");
      expect(child?.models).toEqual(["Task"]);
    } finally {
      client.dispose();
      await deleteLocalRelayVaultData(`local:${restored.id}`);
    }
  });
});

describe("Wave 1B: offlineEdits quota safety, parent-child preservation & rejection surfacing", () => {
  test("QuotaExceededError does NOT evict unsynced edits from other vaults", () => {
    const vaultA = "https://vault-a.test";
    const vaultB = "https://vault-b.test";
    queueOfflineBodyEdit(vaultA, 1, 100, "Important Vault A unsynced edit");
    expect(loadOfflineEdits()).toHaveLength(1);

    const errors: unknown[] = [];
    setOfflineStorageErrorHandler((err) => errors.push(err));

    // Simulate quota exceeded on the next write
    const realStorage = globalThis.localStorage;
    const quotaStorage = makeMemoryStorage();
    quotaStorage.setItem("trackr.offlineEdits.v1", realStorage.getItem("trackr.offlineEdits.v1")!);
    const origSet = quotaStorage.setItem.bind(quotaStorage);
    quotaStorage.setItem = (k: string, v: string) => {
      if (k === "trackr.offlineEdits.v1" && v.includes("vault-b.test")) {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      origSet(k, v);
    };
    (globalThis as unknown as { localStorage: Storage }).localStorage = quotaStorage;

    queueOfflineBodyEdit(vaultB, 1, 200, "Vault B edit that hits quota");
    expect(errors).toHaveLength(1);
    // Vault A's unsynced edit MUST still be intact!
    const remaining = loadOfflineEdits();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].url).toBe(vaultA);
    expect(remaining[0].body_md).toBe("Important Vault A unsynced edit");
  });

  test("failed parent create NEVER reparents child create to root and surfaces rejections", async () => {
    const url = "https://vault.test";
    queueOfflineCreate(url, 1, -10, { parent_id: null, title: "Parent Folder" });
    queueOfflineCreate(url, 1, -11, { parent_id: -10, title: "Child Note" });

    const createdCalls: Array<{ title: string; parent_id: number | null }> = [];
    const rejected: OfflineRejectedOp[] = [];
    setOfflineRejectionHandler((r) => rejected.push(r));

    const rejectingClient = {
      createNode: async (_ws: number, input: { title: string; parent_id: number | null }) => {
        createdCalls.push({ title: input.title, parent_id: input.parent_id });
        if (input.title === "Parent Folder") {
          throw new HttpError("Unprocessable Entity", 422);
        }
        return makeNode({ id: 999, title: input.title, parent_id: input.parent_id });
      },
    } as unknown as TrackrClient;

    await flushOfflineEditsFor(url, 1, rejectingClient, () => {});

    // Child MUST NOT have been created with parent_id: null!
    expect(createdCalls).toEqual([{ title: "Parent Folder", parent_id: null }]);
    expect(rejected).toHaveLength(2);
    expect(rejected[0]).toMatchObject({ kind: "create", title: "Parent Folder", status: 422 });
    expect(rejected[1]).toMatchObject({ kind: "create", title: "Child Note", parentId: -10 });
    expect(loadRejectedOfflineOps(url)).toHaveLength(2);

    // Transient parent failure also preserves child without reparenting
    clearAllOfflineEdits();
    clearRejectedOfflineOps();
    queueOfflineCreate(url, 1, -20, { parent_id: null, title: "Parent 2" });
    queueOfflineCreate(url, 1, -21, { parent_id: -20, title: "Child 2" });
    const flakyCalls: Array<{ title: string; parent_id: number | null }> = [];
    const flakyClient = {
      createNode: async (_ws: number, input: { title: string; parent_id: number | null }) => {
        flakyCalls.push({ title: input.title, parent_id: input.parent_id });
        throw new HttpError("Service Unavailable", 503);
      },
    } as unknown as TrackrClient;
    await flushOfflineEditsFor(url, 1, flakyClient, () => {});
    expect(flakyCalls).toEqual([{ title: "Parent 2", parent_id: null }]);
    expect(loadOfflineOps()).toHaveLength(2);
    expect(loadOfflineOps().find((o) => o.kind === "create" && o.tempId === -21)).toMatchObject({
      parent_id: -20,
    });
  });
});

describe("Wave 1B: syncStatus skips local:// & relay:// and formats E2EE Relay state", () => {
  test("isHttpSyncUrl and createSyncStatus skip local:// and relay:// URLs without calling fetch", async () => {
    expect(isHttpSyncUrl("local://lv_abc")).toBe(false);
    expect(isHttpSyncUrl("relay://vault_123")).toBe(false);
    expect(isHttpSyncUrl("")).toBe(false);
    expect(isHttpSyncUrl("https://trackr.example/v/work")).toBe(true);

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const disposeLocal = createRoot((dispose) => {
      createSyncStatus(() => "local://lv_123", 100);
      return dispose;
    });
    const disposeRelay = createRoot((dispose) => {
      createSyncStatus(() => "relay://uid_456", 100);
      return dispose;
    });
    await new Promise((r) => setTimeout(r, 20));
    disposeLocal();
    disposeRelay();
    expect(fetchCalls).toBe(0);
  });

  test("relayPillState & combinedSyncPillState surface E2EE pending, error, and synced states", () => {
    const now = 1_700_000_000_000;
    const baseRelay: RelaySyncStatus = {
      enabled: true,
      relay_url: "https://relay.trackr.app",
      vault_uid: "v1",
      device_id: 2,
      pulled_seq: 42,
      pending: 0,
      last_ok: Math.floor(now / 1000) - 5,
      last_error: "",
    };

    expect(relayPillState(null, now)).toBeNull();
    expect(relayPillState({ ...baseRelay, enabled: false }, now)).toBeNull();
    expect(relayPillState(baseRelay, now)).toMatchObject({ label: "⇅ E2EE Synced", tone: "quiet" });
    expect(relayPillState({ ...baseRelay, pending: 4 }, now)).toMatchObject({ label: "⇅ E2EE · 4", tone: "busy" });
    expect(relayPillState({ ...baseRelay, pending: 2, last_error: "device revoked" }, now)).toMatchObject({
      label: "⇅ E2EE error · 2",
      tone: "error",
    });

    const replicaOk: SyncStatus = {
      role: "device",
      device: 1,
      name: "Laptop",
      remote: "http://home.local:7331/v/work",
      pending: 0,
      last_ok: Math.floor(now / 1000) - 10,
      last_try: Math.floor(now / 1000) - 10,
      last_error: "",
      conflicts: 0,
      login_required: false,
    };
    const combined = combinedSyncPillState(replicaOk, { ...baseRelay, last_error: "key mismatch" }, now);
    expect(combined?.tone).toBe("error");
    expect(combined?.label).toBe("⇅ E2EE error");
  });
});
