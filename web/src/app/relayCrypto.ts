// Browser & Mobile WebCrypto (crypto.subtle) implementation of Trackr's
// `relay-e2ee-v1` protocol — byte-for-byte compatible with `core/e2ee.dyn`.
//
// Envelope layout: [0x01][12B random nonce][16B AES-GCM tag][ciphertext]
// (Note: WebCrypto encrypt returns [ciphertext || 16B tag], so we reorder
// the 16-byte tag cleanly to match `core/e2ee.dyn`.)

export const E2EE_ENVELOPE_VERSION = 1;
export const E2EE_KDF_ITERATIONS = 100_000;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + NONCE_BYTES + TAG_BYTES;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface WebVaultKeys {
  masterKeyBytes: Uint8Array;
  deltaKey: CryptoKey;
  blobKey: CryptoKey;
  blobHmacKey: CryptoKey;
  saltHex: string;
  keyCheckHex: string;
}

/** Non-extractable WebCrypto subkeys safe to persist in IndexedDB (no raw master key bytes). */
export interface StoredWebVaultKeys {
  deltaKey: CryptoKey;
  blobKey: CryptoKey;
  blobHmacKey: CryptoKey;
  saltHex: string;
  keyCheckHex: string;
}

export function toStoredVaultKeys(keys: WebVaultKeys | StoredWebVaultKeys): StoredWebVaultKeys {
  return {
    deltaKey: keys.deltaKey,
    blobKey: keys.blobKey,
    blobHmacKey: keys.blobHmacKey,
    saltHex: keys.saltHex,
    keyCheckHex: keys.keyCheckHex,
  };
}

export function fromStoredVaultKeys(stored: StoredWebVaultKeys): WebVaultKeys {
  return {
    masterKeyBytes: new Uint8Array(0),
    deltaKey: stored.deltaKey,
    blobKey: stored.blobKey,
    blobHmacKey: stored.blobHmacKey,
    saltHex: stored.saltHex,
    keyCheckHex: stored.keyCheckHex,
  };
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) throw new Error("invalid hex length");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) throw new Error("invalid hex character");
    out[i] = byte;
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function generateSaltHex(): string {
  const raw = new Uint8Array(16);
  crypto.getRandomValues(raw);
  return bytesToHex(raw);
}

export function generateVaultUid(): string {
  const raw = new Uint8Array(16);
  crypto.getRandomValues(raw);
  return bytesToHex(raw);
}

async function hkdfBits(
  masterKey: CryptoKey,
  saltBytes: Uint8Array,
  info: string,
  byteLength: number,
): Promise<Uint8Array> {
  const buf = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: saltBytes as BufferSource,
      info: encoder.encode(info) as BufferSource,
    },
    masterKey,
    byteLength * 8,
  );
  return new Uint8Array(buf);
}

async function expandSubkeys(masterBytes: Uint8Array, saltHex: string): Promise<WebVaultKeys> {
  const cleanSalt = saltHex.trim();
  const saltBytes = hexToBytes(cleanSalt);
  const hkdfKey = await crypto.subtle.importKey("raw", masterBytes as BufferSource, "HKDF", false, [
    "deriveBits",
  ]);
  const deltaRaw = await hkdfBits(hkdfKey, saltBytes, "trackr-e2ee-v1-delta", 32);
  const blobRaw = await hkdfBits(hkdfKey, saltBytes, "trackr-e2ee-v1-blob", 32);
  const checkRaw = await hkdfBits(hkdfKey, saltBytes, "trackr-e2ee-v1-check", 16);

  const deltaKey = await crypto.subtle.importKey(
    "raw",
    deltaRaw as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const blobKey = await crypto.subtle.importKey(
    "raw",
    blobRaw as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const blobHmacKey = await crypto.subtle.importKey(
    "raw",
    blobRaw as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  return {
    masterKeyBytes: masterBytes,
    deltaKey,
    blobKey,
    blobHmacKey,
    saltHex: cleanSalt,
    keyCheckHex: bytesToHex(checkRaw),
  };
}

export async function deriveVaultKeys(
  passphrase: string,
  saltHex: string,
  iterations = E2EE_KDF_ITERATIONS,
): Promise<WebVaultKeys> {
  if (!passphrase.trim()) throw new Error("passphrase is required");
  const saltBytes = hexToBytes(saltHex);
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase) as BufferSource,
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const masterBuf = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBytes as BufferSource,
      iterations,
    },
    baseKey,
    256,
  );
  return expandSubkeys(new Uint8Array(masterBuf), saltHex);
}

export async function vaultKeysFromMasterHex(masterHex: string, saltHex: string): Promise<WebVaultKeys> {
  return expandSubkeys(hexToBytes(masterHex), saltHex);
}

export function verifyKeyCheck(keys: WebVaultKeys, expectedCheckHex: string): boolean {
  const a = keys.keyCheckHex;
  const b = expectedCheckHex.trim().toLowerCase();
  if (!b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function deltaAad(vaultUid: string, deviceId: number): Uint8Array {
  return encoder.encode(`trackr:delta:${vaultUid}:${deviceId}`);
}

export function blobAad(vaultUid: string, plainHash: string): Uint8Array {
  return encoder.encode(`trackr:blob:${vaultUid}:${plainHash}`);
}

export function metaAad(vaultUid: string): Uint8Array {
  return encoder.encode(`trackr:meta:${vaultUid}`);
}

export async function blindBlobId(keys: WebVaultKeys, plainHash: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", keys.blobHmacKey, encoder.encode(plainHash) as BufferSource);
  return bytesToHex(new Uint8Array(sig));
}

export async function sealBytesWithNonce(
  key: CryptoKey,
  aad: Uint8Array,
  nonce: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  if (nonce.length !== NONCE_BYTES) throw new Error("nonce must be 12 bytes");
  const encryptedBuf = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: nonce as BufferSource,
      additionalData: aad as BufferSource,
      tagLength: 128,
    },
    key,
    plaintext as BufferSource,
  );
  const encrypted = new Uint8Array(encryptedBuf);
  const ctLen = encrypted.length - TAG_BYTES;
  const ct = encrypted.subarray(0, ctLen);
  const tag = encrypted.subarray(ctLen);

  const out = new Uint8Array(HEADER_BYTES + ctLen);
  out[0] = E2EE_ENVELOPE_VERSION;
  out.set(nonce, 1);
  out.set(tag, 1 + NONCE_BYTES);
  out.set(ct, HEADER_BYTES);
  return out;
}

export async function sealBytes(
  key: CryptoKey,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const nonce = new Uint8Array(NONCE_BYTES);
  crypto.getRandomValues(nonce);
  return sealBytesWithNonce(key, aad, nonce, plaintext);
}

export async function openBytes(
  key: CryptoKey,
  aad: Uint8Array,
  envelope: Uint8Array,
): Promise<Uint8Array> {
  if (envelope.length < HEADER_BYTES || envelope[0] !== E2EE_ENVELOPE_VERSION) {
    throw new Error("invalid E2EE envelope header");
  }
  const nonce = envelope.subarray(1, 1 + NONCE_BYTES);
  const tag = envelope.subarray(1 + NONCE_BYTES, HEADER_BYTES);
  const ct = envelope.subarray(HEADER_BYTES);
  const combined = new Uint8Array(ct.length + TAG_BYTES);
  combined.set(ct, 0);
  combined.set(tag, ct.length);

  const plainBuf = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: nonce as BufferSource,
      additionalData: aad as BufferSource,
      tagLength: 128,
    },
    key,
    combined as BufferSource,
  );
  return new Uint8Array(plainBuf);
}

export async function sealEnvelopeB64(
  keys: WebVaultKeys,
  vaultUid: string,
  deviceId: number,
  plaintext: string,
): Promise<string> {
  const raw = await sealBytes(keys.deltaKey, deltaAad(vaultUid, deviceId), encoder.encode(plaintext));
  return bytesToBase64(raw);
}

export async function openEnvelopeB64(
  keys: WebVaultKeys,
  vaultUid: string,
  deviceId: number,
  envelopeB64: string,
): Promise<string> {
  const raw = await openBytes(keys.deltaKey, deltaAad(vaultUid, deviceId), base64ToBytes(envelopeB64));
  return decoder.decode(raw);
}

export async function sealMetaB64(
  keys: WebVaultKeys,
  vaultUid: string,
  plaintext: string,
): Promise<string> {
  const raw = await sealBytes(keys.deltaKey, metaAad(vaultUid), encoder.encode(plaintext));
  return bytesToBase64(raw);
}

export async function openMetaB64(
  keys: WebVaultKeys,
  vaultUid: string,
  envelopeB64: string,
): Promise<string> {
  const raw = await openBytes(keys.deltaKey, metaAad(vaultUid), base64ToBytes(envelopeB64));
  return decoder.decode(raw);
}

export async function sealBlob(
  keys: WebVaultKeys,
  vaultUid: string,
  plainHash: string,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  return sealBytes(keys.blobKey, blobAad(vaultUid, plainHash), plaintext);
}

export async function openBlob(
  keys: WebVaultKeys,
  vaultUid: string,
  plainHash: string,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  return openBytes(keys.blobKey, blobAad(vaultUid, plainHash), ciphertext);
}

/**
 * Validates that a decrypted relay delta payload has valid replica structure
 * and was not substituted from a snapshot envelope.
 */
export function validateDecryptedDeltaPayload(
  plaintext: string,
): { valid: boolean; batchSeq?: number; deviceId?: number } {
  try {
    const doc = JSON.parse(plaintext) as Record<string, unknown>;
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { valid: false };
    if (!Array.isArray(doc.changes)) return { valid: false };
    if (doc.kind === "snapshot") return { valid: false };
    const batchSeq = typeof doc.batch_seq === "number" && Number.isFinite(doc.batch_seq) ? doc.batch_seq : undefined;
    const deviceId = typeof doc.device_id === "number" && Number.isFinite(doc.device_id) ? doc.device_id : undefined;
    return { valid: true, batchSeq, deviceId };
  } catch {
    return { valid: false };
  }
}

/**
 * Validates that a decrypted relay snapshot payload has valid replica structure,
 * was not substituted from a delta envelope, and matches `expectedThroughSeq` when tagged.
 */
export function validateDecryptedSnapshotPayload(
  plaintext: string,
  expectedThroughSeq?: number,
): boolean {
  try {
    const doc = JSON.parse(plaintext) as Record<string, unknown>;
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return false;
    if (!Array.isArray(doc.changes)) return false;
    if (doc.kind === "delta") return false;
    if (
      expectedThroughSeq !== undefined &&
      typeof doc.through_seq === "number" &&
      Number.isFinite(doc.through_seq) &&
      doc.through_seq !== expectedThroughSeq
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
