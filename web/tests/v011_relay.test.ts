import { describe, expect, test } from "bun:test";
import {
  blindBlobId,
  bytesToBase64,
  deltaAad,
  deriveVaultKeys,
  generateSaltHex,
  hexToBytes,
  openBlob,
  openEnvelopeB64,
  openMetaB64,
  sealBlob,
  sealBytesWithNonce,
  sealEnvelopeB64,
  sealMetaB64,
  verifyKeyCheck,
} from "../src/app/relayCrypto";

import {
  applyDecryptedBatch,
  createEmptyLocalRelayState,
  DEVICE_SPAN,
  exportFullStateBatchJson,
  hydrateNode,
  isRelayVaultUrl,
  vaultUidFromRelayUrl,
  writeLocalRelayState,
} from "../src/app/relayLocalStore";
import { RelayLocalClient } from "../src/app/relayLocalClient";
import { normalizeVaultUrl } from "../src/workspacePrefs";

describe("v0.11.0 E2EE Relay WebCrypto (byte-for-byte interop with core/e2ee.dyn)", () => {
  test("matches deterministic Dyn core/e2ee.dyn test vector byte-for-byte", async () => {
    const keys = await deriveVaultKeys("trackr-vector-pass", "000102030405060708090a0b0c0d0e0f", 1000);
    expect(keys.keyCheckHex).toBe("2e07e0c9b5840cd7b01b5ac8529e33b3");
    expect(verifyKeyCheck(keys, "2e07e0c9b5840cd7b01b5ac8529e33b3")).toBe(true);
    expect(verifyKeyCheck(keys, "00000000000000000000000000000000")).toBe(false);

    const bid = await blindBlobId(keys, "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789");
    expect(bid).toBe("d7abb5d66aaf897177b94bfc02926e40ec65cfba3afd879440a74fd842dcb158");

    const nonce = hexToBytes("101112131415161718191a1b");
    const envRaw = await sealBytesWithNonce(
      keys.deltaKey,
      deltaAad("v1", 1),
      nonce,
      new TextEncoder().encode("hello from dyn"),
    );
    const b64 = bytesToBase64(envRaw);
    expect(b64).toBe("ARAREhMUFRYXGBkaG0kuf/UK02TDGC+edEljGkQEzp5W/eynuuZy60h5nw==");

    // Opening that exact envelope returns original plaintext; tampered AAD throws.
    expect(await openEnvelopeB64(keys, "v1", 1, b64)).toBe("hello from dyn");
    await expect(openEnvelopeB64(keys, "v1", 2, b64)).rejects.toThrow();
    await expect(openEnvelopeB64(keys, "v2", 1, b64)).rejects.toThrow();
  });

  test("round-trips delta envelopes, encrypted vault names, and binary blobs", async () => {
    const salt = generateSaltHex();
    expect(salt.length).toBe(32);
    const keys = await deriveVaultKeys("my-phone-passphrase", salt, 1000);

    const encName = await sealMetaB64(keys, "vault-99", "Personal Vault");
    expect(encName.includes("Personal")).toBe(false);
    expect(await openMetaB64(keys, "vault-99", encName)).toBe("Personal Vault");

    const encDelta = await sealEnvelopeB64(keys, "vault-99", 2, '{"changes":[]}');
    expect(await openEnvelopeB64(keys, "vault-99", 2, encDelta)).toBe('{"changes":[]}');

    const plainBytes = new Uint8Array([1, 2, 3, 4, 250, 251, 252]);
    const encBlob = await sealBlob(keys, "vault-99", "deadbeef", plainBytes);
    const decBlob = await openBlob(keys, "vault-99", "deadbeef", encBlob);
    expect(Array.from(decBlob)).toEqual([1, 2, 3, 4, 250, 251, 252]);
  });

  test("RelayLocalClient + RelayLocalStore work offline-first with disjoint device IDs and replica.dyn batch interop", async () => {
    expect(normalizeVaultUrl("relay://abc123")).toBe("relay://abc123");
    expect(isRelayVaultUrl("relay://abc123")).toBe(true);
    expect(vaultUidFromRelayUrl("relay://abc123")).toBe("abc123");

    const state = createEmptyLocalRelayState({
      vaultUid: "local-test-vault",
      name: "Phone Vault",
      relayUrl: "http://127.0.0.1:19999",
      token: "tok",
      deviceId: 4,
      saltHex: "000102030405060708090a0b0c0d0e0f",
      keyCheckHex: "2e07e0c9b5840cd7b01b5ac8529e33b3",
      masterKeyHex: "00".repeat(32),
    });
    // Hydrate from a Dyn-style replica batch (workspace + node + prop).
    const applied = applyDecryptedBatch(
      state,
      JSON.stringify({
        changes: [
          {
            tbl: "workspaces",
            pk: [1],
            row: { id: 1, slug: "personal", name: "Personal", settings_dcf: "", created_at: "2026-12-14T00:00:00Z" },
          },
          {
            tbl: "nodes",
            pk: [10],
            row: {
              id: 10,
              workspace_id: 1,
              parent_id: null,
              kind: "container",
              title: "From Desktop",
              body_md: "Hello mobile",
              view_mode: "text",
              updated_at: "2026-12-14T00:00:00Z",
            },
          },
          {
            tbl: "node_props",
            pk: [10, "Priority"],
            row: {
              node_id: 10,
              workspace_id: 1,
              key: "Priority",
              val_type: "string",
              val_text: "High",
              val_num: null,
              val_bool: null,
              val_dcf: "High",
            },
          },
        ],
        events: [],
      }),
    );
    expect(applied).toBe(3);
    expect(hydrateNode(state, state.nodes["10"]!).props.Priority).toBe("High");
    await writeLocalRelayState(state);

    // Offline writes via RelayLocalClient allocate IDs in device 4's 2^40 span and record pendingChanges!
    const client = new RelayLocalClient("relay://local-test-vault");
    const made = await client.createPage(1, {
      title: "Offline Phone Note",
      body_md: "Created in airplane mode",
      props: { Status: "Todo" },
    });
    expect(made.node.id).toBeGreaterThan(4 * DEVICE_SPAN);
    expect(made.node.props.Status).toBe("Todo");

    const updated = await client.updateNode(1, made.node.id, {
      body_md: "Updated offline",
      props: { Done: true },
    });
    expect(updated.body_md).toBe("Updated offline");
    expect(updated.props.Done).toBe(true);

    const { nodes } = await client.listNodes(1);
    expect(nodes.map((n) => n.title)).toContain("From Desktop");
    expect(nodes.map((n) => n.title)).toContain("Offline Phone Note");

    // Round-trip full state export produces valid replica.dyn JSON.
    const snap = JSON.parse(exportFullStateBatchJson(state));
    expect(Array.isArray(snap.changes)).toBe(true);
    expect(snap.changes.length).toBeGreaterThanOrEqual(5);

    // Trash & restore work cleanly offline too!
    const step = await client.trashItems(1, { nodeIds: [made.node.id] });
    expect(step.nodes[0]?.props._trashed).toBe("true");
    const restored = await client.restoreTrash(1, { stamp: step.stamp });
    expect(restored.nodes[0]?.props._trashed).toBeUndefined();
  });
});
