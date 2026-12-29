/**
 * Lightweight WebSocket page co-editing client connecting to
 * `GET /api/v1/workspaces/:ws/nodes/:id/collab`.
 *
 * Relays live cursor/selection positions and incremental text/CRDT patches
 * across simultaneous editors while automatically reconnecting on drops.
 */

export interface CollabCursorEvent {
  type: "cursor";
  clientId: string;
  name: string;
  pos: number;
  anchor?: number;
}

export interface CollabPatchEvent {
  type: "patch";
  clientId: string;
  body_md: string;
  base_md?: string;
  updated_at?: string;
}

export interface CollabLeaveEvent {
  type: "leave";
  clientId: string;
}

export type CollabMessage =
  | CollabCursorEvent
  | CollabPatchEvent
  | CollabLeaveEvent
  | { type: "joined"; ws_id: number; node_id: number; peers: number }
  | { type: "peer_left"; clientId?: string };

export interface CollabSessionOptions {
  baseUrl: string;
  wsId: number;
  nodeId: number;
  clientId: string;
  displayName: string;
  onCursor?: (ev: CollabCursorEvent) => void;
  onPatch?: (ev: CollabPatchEvent) => void;
  onPeersChange?: (peers: number) => void;
  onPeerLeft?: (clientId?: string) => void;
}

export function buildCollabWsUrl(baseUrl: string, wsId: number, nodeId: number): string | null {
  const clean = (baseUrl || "").replace(/\/+$/, "");
  if (!clean || clean.startsWith("relay://") || clean.startsWith("local://")) return null;
  let resolved = clean;
  if (resolved.startsWith("/") && typeof window !== "undefined") {
    resolved = `${window.location.origin}${resolved}`;
  }
  if (!/^https?:\/\//i.test(resolved)) return null;
  const wsProto = resolved.replace(/^http/i, "ws");
  return `${wsProto}/api/v1/workspaces/${wsId}/nodes/${nodeId}/collab`;
}

export function createPageCollabSession(opts: CollabSessionOptions) {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: number | undefined;
  let retryAttempt = 0;

  function connect() {
    if (closed || typeof WebSocket === "undefined") return;
    const url = buildCollabWsUrl(opts.baseUrl, opts.wsId, opts.nodeId);
    if (!url) return;
    try {
      const sock = new WebSocket(url);
      ws = sock;
      sock.onopen = () => {
        if (ws !== sock) return;
        retryAttempt = 0;
        // Announce presence immediately on join so peers update without waiting for polling.
        sendJson({
          type: "cursor",
          clientId: opts.clientId,
          name: opts.displayName,
          pos: 0,
        });
      };
      sock.onmessage = (ev) => {
        if (ws !== sock || typeof ev.data !== "string") return;
        try {
          const msg = JSON.parse(ev.data) as CollabMessage;
          if (msg.type === "joined") {
            opts.onPeersChange?.(msg.peers);
          } else if (msg.type === "cursor" && msg.clientId !== opts.clientId) {
            opts.onCursor?.(msg);
          } else if (msg.type === "patch" && msg.clientId !== opts.clientId) {
            opts.onPatch?.(msg);
          } else if (msg.type === "leave" && msg.clientId !== opts.clientId) {
            opts.onPeerLeft?.(msg.clientId);
          } else if (msg.type === "peer_left") {
            opts.onPeerLeft?.(msg.clientId);
          }
        } catch {
          // ignore malformed collab frames
        }
      };
      sock.onclose = () => {
        if (ws !== sock) return;
        ws = null;
        if (!closed) {
          const delay = Math.min(15_000, 1500 * Math.pow(1.6, retryAttempt++));
          retryTimer = window.setTimeout(connect, delay);
        }
      };
    } catch {
      // ignore unsupported WebSocket environments
    }
  }

  connect();

  function sendJson(msg: CollabCursorEvent | CollabPatchEvent | CollabLeaveEvent) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore transient send errors
    }
  }

  return {
    sendCursor(pos: number, anchor?: number) {
      sendJson({
        type: "cursor",
        clientId: opts.clientId,
        name: opts.displayName,
        pos,
        anchor,
      });
    },
    sendPatch(body_md: string, updated_at?: string, base_md?: string) {
      sendJson({
        type: "patch",
        clientId: opts.clientId,
        body_md,
        base_md,
        updated_at,
      });
    },
    close() {
      sendJson({ type: "leave", clientId: opts.clientId });
      closed = true;
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
    },
  };
}
