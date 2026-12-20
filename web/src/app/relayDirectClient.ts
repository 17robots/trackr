// Direct Browser / Mobile E2EE Relay Client.
//
// Allows standalone mobile PWAs and Capacitor apps to authenticate and sync
// encrypted deltas & blobs directly against `trackr relay` using WebCrypto
// (relayCrypto.ts) — with zero desktop server required.

import {
  blindBlobId,
  deriveVaultKeys,
  generateSaltHex,
  generateVaultUid,
  openBlob,
  openEnvelopeB64,
  openMetaB64,
  sealBlob,
  sealEnvelopeB64,
  sealMetaB64,
  validateDecryptedDeltaPayload,
  validateDecryptedSnapshotPayload,
  verifyKeyCheck,
  type WebVaultKeys,
} from "./relayCrypto";

export interface DirectRelayVaultSummary {
  uid: string;
  name: string;
  name_enc: string;
  salt_hex: string;
  key_check_hex: string;
  next_device_id: number;
  bytes_used: number;
  created_at: string;
  unlocked: boolean;
}

export interface DirectRelayDelta {
  seq: number;
  device_id: number;
  plaintext: string;
  created_at: string;
}

export interface DirectRelaySnapshot {
  through_seq: number;
  device_id: number;
  plaintext: string;
  updated_at: string;
}

export class DirectRelayClient {
  readonly baseUrl: string;
  token: string;

  constructor(baseUrl: string, token = "") {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, "");
    this.token = token;
  }

  private async jsonReq<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      // non-json error body
    }
    if (!res.ok) {
      throw new Error(typeof parsed.error === "string" ? parsed.error : `Relay HTTP ${res.status}`);
    }
    return parsed as T;
  }

  async register(email: string, password: string): Promise<{ token: string }> {
    const res = await this.jsonReq<{ token: string }>("/relay/v1/accounts/register", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    this.token = res.token;
    return res;
  }

  async login(email: string, password: string): Promise<{ token: string }> {
    const res = await this.jsonReq<{ token: string }>("/relay/v1/accounts/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    this.token = res.token;
    return res;
  }

  async listVaults(passphrase?: string): Promise<DirectRelayVaultSummary[]> {
    const res = await this.jsonReq<{ vaults: Omit<DirectRelayVaultSummary, "name" | "unlocked">[] }>(
      "/relay/v1/vaults",
    );
    const out: DirectRelayVaultSummary[] = [];
    for (const v of res.vaults ?? []) {
      let name = "";
      let unlocked = false;
      if (passphrase && v.salt_hex) {
        try {
          const keys = await deriveVaultKeys(passphrase, v.salt_hex);
          if (verifyKeyCheck(keys, v.key_check_hex)) {
            unlocked = true;
            if (v.name_enc) name = await openMetaB64(keys, v.uid, v.name_enc);
          }
        } catch {
          // wrong passphrase for this vault
        }
      }
      out.push({ ...v, name, unlocked });
    }
    return out;
  }

  async createEncryptedVault(
    name: string,
    passphrase: string,
    deviceName = "Mobile",
  ): Promise<{ uid: string; deviceId: number; keys: WebVaultKeys }> {
    const uid = generateVaultUid();
    const saltHex = generateSaltHex();
    const keys = await deriveVaultKeys(passphrase, saltHex);
    const nameEnc = await sealMetaB64(keys, uid, name);
    const res = await this.jsonReq<{ device_id: number; vault: { uid: string } }>("/relay/v1/vaults", {
      method: "POST",
      body: JSON.stringify({
        uid,
        salt_hex: saltHex,
        key_check_hex: keys.keyCheckHex,
        name_enc: nameEnc,
        device_name: deviceName,
      }),
    });
    return { uid: res.vault.uid, deviceId: res.device_id, keys };
  }

  async joinEncryptedVault(
    uid: string,
    passphrase: string,
    deviceName = "Mobile",
  ): Promise<{ uid: string; deviceId: number; name: string; keys: WebVaultKeys }> {
    const res = await this.jsonReq<{
      vault_uid: string;
      device_id: number;
      name_enc: string;
      salt_hex: string;
      key_check_hex: string;
    }>(`/relay/v1/vaults/${encodeURIComponent(uid)}/devices`, {
      method: "POST",
      body: JSON.stringify({ device_name: deviceName }),
    });
    const keys = await deriveVaultKeys(passphrase, res.salt_hex);
    if (!verifyKeyCheck(keys, res.key_check_hex)) {
      throw new Error("Wrong sync passphrase for this encrypted vault");
    }
    const name = res.name_enc ? await openMetaB64(keys, res.vault_uid, res.name_enc) : "";
    return { uid: res.vault_uid, deviceId: res.device_id, name, keys };
  }

  async head(uid: string): Promise<{ head: number; snapshot_seq: number }> {
    return this.jsonReq<{ head: number; snapshot_seq: number }>(
      `/relay/v1/vaults/${encodeURIComponent(uid)}/head`,
    );
  }

  async getSnapshot(uid: string, keys: WebVaultKeys): Promise<DirectRelaySnapshot | null> {
    let res: {
      through_seq: number;
      device_id: number;
      envelope_b64: string;
      updated_at: string;
    };
    try {
      res = await this.jsonReq<{
        through_seq: number;
        device_id: number;
        envelope_b64: string;
        updated_at: string;
      }>(`/relay/v1/vaults/${encodeURIComponent(uid)}/snapshot`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/404|not found/i.test(msg)) return null;
      return null;
    }
    const plaintext = await openEnvelopeB64(keys, uid, res.device_id, res.envelope_b64);
    if (!validateDecryptedSnapshotPayload(plaintext, res.through_seq)) {
      throw new Error("Relay snapshot payload failed integrity validation");
    }
    return {
      through_seq: res.through_seq,
      device_id: res.device_id,
      plaintext,
      updated_at: res.updated_at,
    };
  }

  async pullDeltas(
    uid: string,
    keys: WebVaultKeys,
    afterSeq: number,
    skipDeviceId?: number,
  ): Promise<{ head: number; deltas: DirectRelayDelta[]; lastSeq: number; rawCount: number }> {
    const res = await this.jsonReq<{
      head: number;
      deltas: { seq: number; device_id: number; envelope_b64: string; created_at: string }[];
    }>(`/relay/v1/vaults/${encodeURIComponent(uid)}/deltas?after=${afterSeq}&limit=50`);
    const rawDeltas = Array.isArray(res.deltas) ? res.deltas : [];
    const out: DirectRelayDelta[] = [];
    let lastSeq = afterSeq;
    for (const d of rawDeltas) {
      if (typeof d.seq !== "number" || !Number.isFinite(d.seq) || d.seq <= lastSeq) {
        throw new Error(`Relay returned non-monotonic delta sequence (${d.seq} <= ${lastSeq})`);
      }
      lastSeq = d.seq;
      if (skipDeviceId !== undefined && d.device_id === skipDeviceId) continue;
      const plaintext = await openEnvelopeB64(keys, uid, d.device_id, d.envelope_b64);
      const check = validateDecryptedDeltaPayload(plaintext);
      if (!check.valid) {
        throw new Error(`Relay delta seq ${d.seq} failed integrity validation`);
      }
      if (check.deviceId !== undefined && check.deviceId !== d.device_id) {
        throw new Error(`Relay delta seq ${d.seq} device_id mismatch`);
      }
      out.push({ seq: d.seq, device_id: d.device_id, plaintext, created_at: d.created_at });
    }
    return { head: res.head, deltas: out, lastSeq, rawCount: rawDeltas.length };
  }

  async pushDelta(uid: string, keys: WebVaultKeys, deviceId: number, plaintext: string): Promise<number> {
    const envelope_b64 = await sealEnvelopeB64(keys, uid, deviceId, plaintext);
    const res = await this.jsonReq<{ seq: number }>(
      `/relay/v1/vaults/${encodeURIComponent(uid)}/deltas`,
      {
        method: "POST",
        body: JSON.stringify({ device_id: deviceId, envelope_b64 }),
      },
    );
    return res.seq;
  }

  async putEncryptedBlob(
    uid: string,
    keys: WebVaultKeys,
    plainHash: string,
    plainBytes: Uint8Array,
  ): Promise<void> {
    const bid = await blindBlobId(keys, plainHash);
    const enc = await sealBlob(keys, uid, plainHash, plainBytes);
    const res = await fetch(
      `${this.baseUrl}/relay/v1/vaults/${encodeURIComponent(uid)}/blobs/${encodeURIComponent(bid)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/octet-stream",
        },
        body: enc as BodyInit,
      },
    );
    if (!res.ok) throw new Error(`Relay blob upload failed (HTTP ${res.status})`);
  }

  async getEncryptedBlob(uid: string, keys: WebVaultKeys, plainHash: string): Promise<Uint8Array> {
    const bid = await blindBlobId(keys, plainHash);
    const res = await fetch(
      `${this.baseUrl}/relay/v1/vaults/${encodeURIComponent(uid)}/blobs/${encodeURIComponent(bid)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${this.token}` },
      },
    );
    if (!res.ok) throw new Error(`Relay blob download failed (HTTP ${res.status})`);
    const enc = new Uint8Array(await res.arrayBuffer());
    return openBlob(keys, uid, plainHash, enc);
  }
}
