// IndexedDB-backed local-first Trackr Vault Store for Direct-to-Relay E2EE Sync.
//
// Runs directly inside any browser PWA or Capacitor mobile app with ZERO desktop
// server required. Stores the exact same 7 synced relational tables as SQLite
// (`workspaces`, `nodes`, `models`, `node_models`, `node_props`, `container_blocks`,
// `attachments`), tracks outgoing `pendingChanges` in `replica.dyn`'s wire format,
// assigns disjoint IDs in `deviceId * 2^40` spans, and syncs bidirectionally
// with `DirectRelayClient` using WebCrypto AES-256-GCM (`relayCrypto.ts`).

import type { Attachment, Model, PageBlock, PropValue, TrackrNode, Workspace } from "../api";
import { bytesToHex, vaultKeysFromMasterHex, type WebVaultKeys } from "./relayCrypto";
import { DirectRelayClient } from "./relayDirectClient";

export const DEVICE_SPAN = 1099511627776; // 2^40 — matches core/replica.dyn DeviceSpan

const IDB_NAME = "trackr-relay-local-v1";
const IDB_STORE = "vaults";
const PROFILES_KEY = "trackr.relayProfiles.v1";

export interface RawWorkspaceRow {
  id: number;
  slug: string;
  name: string;
  settings_dcf: string;
  created_at: string;
}

export interface RawNodeRow {
  id: number;
  workspace_id: number;
  parent_id: number | null;
  kind: string;
  title: string;
  body_md: string;
  view_mode: string;
  updated_at: string;
}

export interface RawModelRow {
  id: number;
  workspace_id: number;
  scope_node_id: number | null;
  name: string;
  schema_dcf: string;
  version: number;
  updated_at: string;
}

export interface RawNodeModelRow {
  node_id: number;
  model_id: number;
}

export interface RawNodePropRow {
  node_id: number;
  workspace_id: number;
  key: string;
  val_type: string;
  val_text: string;
  val_num: number | null;
  val_bool: number | null;
  val_dcf: string;
}

export interface RawBlockRow {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
  x: number;
  y: number;
  w: number;
  h: number;
  trashed: string;
  trash_before: string;
  trash_after: string;
}

export interface RawAttachmentRow {
  id: number;
  workspace_id: number;
  node_id: number | null;
  hash: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface PendingChange {
  tbl: string;
  pk: (number | string)[];
  seq: number;
  at: number;
  row: Record<string, unknown> | null;
  base: Record<string, unknown> | null;
  new: boolean;
}

export interface RelayProfile {
  vaultUid: string;
  name: string;
  relayUrl: string;
  token: string;
  deviceId: number;
  saltHex: string;
  keyCheckHex: string;
  masterKeyHex: string;
}

export interface LocalRelayVaultState {
  profile: RelayProfile;
  pulledSeq: number;
  lastOk: number;
  lastError: string;
  eventSeq: number;
  nextSeq: number;
  nextIdCounter: number;
  workspaces: Record<string, RawWorkspaceRow>;
  nodes: Record<string, RawNodeRow>;
  models: Record<string, RawModelRow>;
  node_models: Record<string, RawNodeModelRow>;
  node_props: Record<string, RawNodePropRow>;
  container_blocks: Record<string, RawBlockRow>;
  attachments: Record<string, RawAttachmentRow>;
  pendingChanges: PendingChange[];
  pendingBlobHashes: string[];
  blobs: Record<string, Uint8Array>;
}

const memFallback = new Map<string, LocalRelayVaultState>();

export function relayUrlFor(vaultUid: string): string {
  return `relay://${vaultUid}`;
}

export function isRelayVaultUrl(url: string): boolean {
  return url.trim().toLowerCase().startsWith("relay://");
}

export function vaultUidFromRelayUrl(url: string): string {
  return url.trim().replace(/^relay:\/\//i, "").replace(/\/+$/, "");
}

export function loadRelayProfiles(): RelayProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RelayProfile[]) : [];
  } catch {
    return [];
  }
}

export function saveRelayProfile(profile: RelayProfile): void {
  const list = loadRelayProfiles().filter((p) => p.vaultUid !== profile.vaultUid);
  list.unshift(profile);
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function removeRelayProfile(vaultUid: string): void {
  const list = loadRelayProfiles().filter((p) => p.vaultUid !== vaultUid);
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

function openRelayIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readLocalRelayState(vaultUid: string): Promise<LocalRelayVaultState | null> {
  const db = await openRelayIdb();
  if (!db) return memFallback.get(vaultUid) ?? null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(vaultUid);
      req.onsuccess = () => resolve((req.result as LocalRelayVaultState | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeLocalRelayState(state: LocalRelayVaultState): Promise<void> {
  memFallback.set(state.profile.vaultUid, state);
  const db = await openRelayIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(state, state.profile.vaultUid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function createEmptyLocalRelayState(profile: RelayProfile): LocalRelayVaultState {
  return {
    profile,
    pulledSeq: 0,
    lastOk: 0,
    lastError: "",
    eventSeq: 1,
    nextSeq: 1,
    nextIdCounter: 1,
    workspaces: {},
    nodes: {},
    models: {},
    node_models: {},
    node_props: {},
    container_blocks: {},
    attachments: {},
    pendingChanges: [],
    pendingBlobHashes: [],
    blobs: {},
  };
}

export function pkKey(pk: (number | string)[]): string {
  return JSON.stringify(pk);
}

export function allocDeviceId(state: LocalRelayVaultState): number {
  const id = state.profile.deviceId * DEVICE_SPAN + state.nextIdCounter;
  state.nextIdCounter += 1;
  return id;
}

export function recordPendingChange(
  state: LocalRelayVaultState,
  tbl: string,
  pk: (number | string)[],
  row: Record<string, unknown> | null,
  base: Record<string, unknown> | null,
  isNew: boolean,
): void {
  const key = pkKey(pk);
  const existingIdx = state.pendingChanges.findIndex((c) => c.tbl === tbl && pkKey(c.pk) === key);
  const seq = state.nextSeq++;
  const at = Date.now();
  if (existingIdx >= 0) {
    const prev = state.pendingChanges[existingIdx]!;
    state.pendingChanges[existingIdx] = {
      tbl,
      pk,
      seq,
      at,
      row,
      base: prev.base,
      new: prev.new,
    };
  } else {
    state.pendingChanges.push({ tbl, pk, seq, at, row, base, new: isNew });
  }
  state.eventSeq += 1;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : Number(v ?? fallback) || fallback;
}

function asNullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v === null || v === undefined ? fallback : String(v);
}

/**
 * Applies a decrypted `replica.dyn` delta batch (`{"changes":[...],"events":[...]}`)
 * or compacted checkpoint snapshot directly into the local IndexedDB state.
 */
export function applyDecryptedBatch(state: LocalRelayVaultState, plaintextJson: string): number {
  let doc: { changes?: Array<{ tbl: string; pk: (number | string)[]; row: Record<string, unknown> | null }> };
  try {
    doc = JSON.parse(plaintextJson);
  } catch {
    return 0;
  }
  const changes = Array.isArray(doc.changes) ? doc.changes : [];
  let applied = 0;

  for (const ch of changes) {
    const tbl = ch.tbl;
    const pk = Array.isArray(ch.pk) ? ch.pk : [];
    const row = ch.row;
    if (!tbl || pk.length === 0) continue;

    // Never clobber an unpushed local edit on the same row; local push will merge it next.
    const key = pkKey(pk);
    if (state.pendingChanges.some((p) => p.tbl === tbl && pkKey(p.pk) === key)) {
      continue;
    }

    switch (tbl) {
      case "workspaces": {
        const id = String(pk[0]);
        if (!row) delete state.workspaces[id];
        else {
          state.workspaces[id] = {
            id: asNum(row.id, Number(pk[0])),
            slug: asStr(row.slug, "default"),
            name: asStr(row.name, "Vault"),
            settings_dcf: asStr(row.settings_dcf, ""),
            created_at: asStr(row.created_at, new Date().toISOString()),
          };
        }
        applied++;
        break;
      }
      case "nodes": {
        const id = String(pk[0]);
        if (!row) delete state.nodes[id];
        else {
          state.nodes[id] = {
            id: asNum(row.id, Number(pk[0])),
            workspace_id: asNum(row.workspace_id, 1),
            parent_id: asNullableNum(row.parent_id),
            kind: asStr(row.kind, "page"),
            title: asStr(row.title, "Untitled"),
            body_md: asStr(row.body_md, ""),
            view_mode: asStr(row.view_mode, "text"),
            updated_at: asStr(row.updated_at, new Date().toISOString()),
          };
        }
        applied++;
        break;
      }
      case "models": {
        const id = String(pk[0]);
        if (!row) delete state.models[id];
        else {
          state.models[id] = {
            id: asNum(row.id, Number(pk[0])),
            workspace_id: asNum(row.workspace_id, 1),
            scope_node_id: asNullableNum(row.scope_node_id),
            name: asStr(row.name, "model"),
            schema_dcf: asStr(row.schema_dcf, ""),
            version: asNum(row.version, 1),
            updated_at: asStr(row.updated_at, new Date().toISOString()),
          };
        }
        applied++;
        break;
      }
      case "node_models": {
        const k = `${pk[0]}:${pk[1]}`;
        if (!row) delete state.node_models[k];
        else {
          state.node_models[k] = {
            node_id: asNum(row.node_id, Number(pk[0])),
            model_id: asNum(row.model_id, Number(pk[1])),
          };
        }
        applied++;
        break;
      }
      case "node_props": {
        const k = `${pk[0]}:${pk[1]}`;
        if (!row) delete state.node_props[k];
        else {
          state.node_props[k] = {
            node_id: asNum(row.node_id, Number(pk[0])),
            workspace_id: asNum(row.workspace_id, 1),
            key: asStr(row.key, String(pk[1])),
            val_type: asStr(row.val_type, "string"),
            val_text: asStr(row.val_text, ""),
            val_num: asNullableNum(row.val_num),
            val_bool: asNullableNum(row.val_bool),
            val_dcf: asStr(row.val_dcf, ""),
          };
        }
        applied++;
        break;
      }
      case "container_blocks": {
        const id = String(pk[0]);
        if (!row) delete state.container_blocks[id];
        else {
          state.container_blocks[id] = {
            id: asNum(row.id, Number(pk[0])),
            workspace_id: asNum(row.workspace_id, 1),
            container_id: asNum(row.container_id, 0),
            kind: asStr(row.kind, "collection"),
            config_dcf: asStr(row.config_dcf, ""),
            x: asNum(row.x, 0),
            y: asNum(row.y, 0),
            w: asNum(row.w, 6),
            h: asNum(row.h, 4),
            trashed: asStr(row.trashed, ""),
            trash_before: asStr(row.trash_before, ""),
            trash_after: asStr(row.trash_after, ""),
          };
        }
        applied++;
        break;
      }
      case "attachments": {
        const id = String(pk[0]);
        if (!row) delete state.attachments[id];
        else {
          state.attachments[id] = {
            id: asNum(row.id, Number(pk[0])),
            workspace_id: asNum(row.workspace_id, 1),
            node_id: asNullableNum(row.node_id),
            hash: asStr(row.hash, ""),
            filename: asStr(row.filename, "file"),
            mime_type: asStr(row.mime_type, "application/octet-stream"),
            size_bytes: asNum(row.size_bytes, 0),
            created_at: asStr(row.created_at, new Date().toISOString()),
          };
        }
        applied++;
        break;
      }
    }
  }

  if (applied > 0) state.eventSeq += 1;
  return applied;
}

export function exportFullStateBatchJson(state: LocalRelayVaultState): string {
  const changes: PendingChange[] = [];
  let seq = 1;
  const pushRow = (tbl: string, pk: (number | string)[], row: object) => {
    changes.push({
      tbl,
      pk,
      seq: seq++,
      at: 1,
      row: row as Record<string, unknown>,
      base: null,
      new: true,
    });
  };
  for (const w of Object.values(state.workspaces)) pushRow("workspaces", [w.id], w);
  for (const n of Object.values(state.nodes)) pushRow("nodes", [n.id], n);
  for (const m of Object.values(state.models)) pushRow("models", [m.id], m);
  for (const nm of Object.values(state.node_models)) pushRow("node_models", [nm.node_id, nm.model_id], nm);
  for (const p of Object.values(state.node_props)) pushRow("node_props", [p.node_id, p.key], p);
  for (const b of Object.values(state.container_blocks)) pushRow("container_blocks", [b.id], b);
  for (const a of Object.values(state.attachments)) pushRow("attachments", [a.id], a);
  return JSON.stringify({ changes, events: [] });
}

export function propRowToApiValue(p: RawNodePropRow): PropValue {
  const t = p.val_type.toLowerCase();
  if (t === "bool" || t === "boolean") {
    return p.val_bool === 1 || p.val_text === "true";
  }
  if (t === "number" || t === "int" || t === "float") {
    return p.val_num !== null ? p.val_num : Number(p.val_text) || 0;
  }
  return p.val_text;
}

export function apiValueToPropRow(
  wsId: number,
  nodeId: number,
  key: string,
  val: PropValue,
): RawNodePropRow {
  if (typeof val === "boolean") {
    return {
      node_id: nodeId,
      workspace_id: wsId,
      key,
      val_type: "bool",
      val_text: val ? "true" : "false",
      val_num: null,
      val_bool: val ? 1 : 0,
      val_dcf: val ? "true" : "false",
    };
  }
  if (typeof val === "number") {
    return {
      node_id: nodeId,
      workspace_id: wsId,
      key,
      val_type: "number",
      val_text: String(val),
      val_num: val,
      val_bool: null,
      val_dcf: String(val),
    };
  }
  const s = String(val);
  return {
    node_id: nodeId,
    workspace_id: wsId,
    key,
    val_type: "string",
    val_text: s,
    val_num: null,
    val_bool: null,
    val_dcf: s,
  };
}

export function hydrateNode(state: LocalRelayVaultState, raw: RawNodeRow): TrackrNode {
  const models: string[] = [];
  for (const nm of Object.values(state.node_models)) {
    if (nm.node_id !== raw.id) continue;
    const m = state.models[String(nm.model_id)];
    if (m && !models.includes(m.name)) models.push(m.name);
  }
  const props: Record<string, PropValue> = {};
  for (const p of Object.values(state.node_props)) {
    if (p.node_id !== raw.id) continue;
    props[p.key] = propRowToApiValue(p);
  }
  return {
    id: raw.id,
    workspace_id: raw.workspace_id,
    parent_id: raw.parent_id,
    kind: "page",
    title: raw.title,
    body_md: raw.body_md,
    view_mode: raw.view_mode || "text",
    updated_at: raw.updated_at,
    models,
    props,
  };
}

export function listWorkspacesFromState(state: LocalRelayVaultState): Workspace[] {
  return Object.values(state.workspaces).sort((a, b) => a.id - b.id);
}

export function listModelsFromState(state: LocalRelayVaultState, wsId: number): Model[] {
  return Object.values(state.models)
    .filter((m) => m.workspace_id === wsId)
    .sort((a, b) => a.id - b.id);
}

export function listBlocksFromState(state: LocalRelayVaultState, wsId: number): PageBlock[] {
  return Object.values(state.container_blocks)
    .filter((b) => b.workspace_id === wsId && !b.trashed)
    .map((b) => ({
      id: b.id,
      workspace_id: b.workspace_id,
      container_id: b.container_id,
      kind: b.kind,
      config_dcf: b.config_dcf,
    }))
    .sort((a, b) => a.id - b.id);
}

export function listAttachmentsFromState(
  state: LocalRelayVaultState,
  wsId: number,
  nodeId?: number | null,
): Attachment[] {
  return Object.values(state.attachments)
    .filter((a) => a.workspace_id === wsId && (nodeId == null || a.node_id === nodeId))
    .map((a) => ({
      ...a,
      url: `relay-blob://${state.profile.vaultUid}/${a.hash}`,
    }));
}

/**
 * Runs one bidirectional E2EE sync round directly from browser/mobile to Relay:
 * 1) Fast /head check
 * 2) Snapshot hydration if pulledSeq === 0
 * 3) Pull & decrypt deltas -> apply locally
 * 4) Download & decrypt missing blobs
 * 5) Upload pending encrypted blobs & push encrypted local pendingChanges
 */
export async function syncLocalRelayState(state: LocalRelayVaultState): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const { profile } = state;
  const relay = new DirectRelayClient(profile.relayUrl, profile.token);
  const keys: WebVaultKeys = await vaultKeysFromMasterHex(profile.masterKeyHex, profile.saltHex);

  const missingHashes = Object.values(state.attachments)
    .map((a) => a.hash)
    .filter((h) => h.length === 64 && !state.blobs[h]);

  try {
    const headInfo = await relay.head(profile.vaultUid);
    if (
      headInfo.head <= state.pulledSeq &&
      state.pendingChanges.length === 0 &&
      state.pendingBlobHashes.length === 0 &&
      missingHashes.length === 0
    ) {
      state.lastOk = Math.floor(Date.now() / 1000);
      state.lastError = "";
      return;
    }

    // 1. Fresh device: try compacted encrypted checkpoint snapshot first.
    if (state.pulledSeq === 0 && headInfo.snapshot_seq > 0) {
      const snap = await relay.getSnapshot(profile.vaultUid, keys);
      if (snap) {
        applyDecryptedBatch(state, snap.plaintext);
        if (snap.through_seq > state.pulledSeq) state.pulledSeq = snap.through_seq;
      }
    }

    // 2. Pull any deltas newer than pulledSeq.
    for (let page = 0; page < 20; page++) {
      const pulled = await relay.pullDeltas(profile.vaultUid, keys, state.pulledSeq, profile.deviceId);
      for (const d of pulled.deltas) {
        applyDecryptedBatch(state, d.plaintext);
        if (d.seq > state.pulledSeq) state.pulledSeq = d.seq;
      }
      if (pulled.head > state.pulledSeq && pulled.deltas.length === 0) {
        state.pulledSeq = pulled.head;
        break;
      }
      if (pulled.deltas.length < 50) break;
    }

    // 3. Download any missing attachments referenced by pulled rows.
    for (const h of Object.values(state.attachments).map((a) => a.hash)) {
      if (h.length !== 64 || state.blobs[h]) continue;
      try {
        state.blobs[h] = await relay.getEncryptedBlob(profile.vaultUid, keys, h);
      } catch {
        // retry on next sync round
      }
    }

    // 4. Upload any newly attached encrypted blobs.
    if (state.pendingBlobHashes.length > 0) {
      const remaining: string[] = [];
      for (const h of state.pendingBlobHashes) {
        const bytes = state.blobs[h];
        if (!bytes) continue;
        try {
          await relay.putEncryptedBlob(profile.vaultUid, keys, h, bytes);
        } catch {
          remaining.push(h);
        }
      }
      state.pendingBlobHashes = remaining;
    }

    // 5. Push pending local edits as one encrypted delta envelope.
    if (state.pendingChanges.length > 0) {
      const batch = state.pendingChanges.slice();
      const maxSeq = batch[batch.length - 1]!.seq;
      const plaintext = JSON.stringify({ changes: batch, events: [] });
      const seq = await relay.pushDelta(profile.vaultUid, keys, profile.deviceId, plaintext);
      if (seq > state.pulledSeq) state.pulledSeq = seq;
      state.pendingChanges = state.pendingChanges.filter((c) => c.seq > maxSeq);
    }

    // Ensure at least one default workspace exists on a brand-new empty vault.
    if (Object.keys(state.workspaces).length === 0) {
      const wsId = allocDeviceId(state);
      const ws: RawWorkspaceRow = {
        id: wsId,
        slug: "default",
        name: profile.name || "Personal",
        settings_dcf: "",
        created_at: new Date().toISOString(),
      };
      state.workspaces[String(wsId)] = ws;
      recordPendingChange(state, "workspaces", [wsId], ws as unknown as Record<string, unknown>, null, true);
    }

    state.lastOk = Math.floor(Date.now() / 1000);
    state.lastError = "";
    await writeLocalRelayState(state);
  } catch (e) {
    state.lastError = e instanceof Error ? e.message : String(e);
    await writeLocalRelayState(state);
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return bytesToHex(new Uint8Array(buf));
}
