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
});
