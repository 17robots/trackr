/**
 * Zero-dependency collaboration event constants, types, and active-room state.
 * Kept separate from `./collabCursors` so App boot code never pulls CodeMirror chunks.
 */

import type { CrdtOp, CrdtSnapshot } from "./textCrdt";

export interface RemoteCollabCursor {
  clientId: string;
  name: string;
  pos: number;
  anchor?: number;
  updatedAt: number;
}

export interface CollabCursorsEventDetail {
  nodeId: number;
  cursors: RemoteCollabCursor[];
}

export interface CollabLocalPatchDetail {
  nodeId: number;
  body_md: string;
  base_md: string;
}

export interface CollabCrdtLocalOpsDetail {
  nodeId: number;
  baseHash: string;
  ops: CrdtOp[];
}

export interface CollabCrdtRemoteDetail {
  nodeId: number;
  baseHash?: string;
  ops?: CrdtOp[];
  snapshot?: CrdtSnapshot;
  syncRequestFrom?: string;
}

export interface CollabCrdtStateReplyDetail {
  nodeId: number;
  targetClientId: string;
  snapshot: CrdtSnapshot;
}

export const COLLAB_CURSORS_EVENT = "trackr:collab-cursors";
export const COLLAB_LOCAL_PATCH_EVENT = "trackr:collab-local-patch";
export const COLLAB_CRDT_LOCAL_OPS_EVENT = "trackr:collab-crdt-local-ops";
export const COLLAB_CRDT_REMOTE_EVENT = "trackr:collab-crdt-remote";
export const COLLAB_CRDT_STATE_REPLY_EVENT = "trackr:collab-crdt-state-reply";

let localCollabClientId = `c_${Math.random().toString(36).slice(2, 10)}`;
const activeCollabNodes = new Set<number>();

export function setLocalCollabClientId(clientId: string): void {
  if (clientId) localCollabClientId = clientId;
}

export function getLocalCollabClientId(): string {
  return localCollabClientId;
}

/** Tracks which page nodes currently have at least one remote peer in their collab room. */
export function setCollabActiveForNode(nodeId: number, active: boolean): void {
  if (!nodeId || nodeId <= 0) return;
  if (active) activeCollabNodes.add(nodeId);
  else activeCollabNodes.delete(nodeId);
}

export function isCollabActiveForNode(nodeId: number | null | undefined): boolean {
  return !!nodeId && activeCollabNodes.has(nodeId);
}

const COLLAB_PALETTE = [
  "#e06c75",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
];

export function collabColorForClient(clientId: string): string {
  let h = 2166136261;
  for (let i = 0; i < clientId.length; i++) {
    h ^= clientId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return COLLAB_PALETTE[Math.abs(h) % COLLAB_PALETTE.length];
}
