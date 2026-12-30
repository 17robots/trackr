// Keeping the browser in step with the app: the document title, the #node/<id>
// hash and back/forward, the last-open page for the next load, and the
// shareable intake form route (#form=<automationId>).

import { createEffect, createSignal, flush, onSettled, type Accessor } from "solid-js";
import type { TrackrNode, Workspace } from "../api";
import type { Automation } from "../automations/model";
import { buildNodeHash, parseNodeIdFromHash } from "../workspacePrefs";
import { parseFormHash, saveLastSession, type WorkspaceTab } from "../workspacePrefs";

export interface CapturePrefill {
  title: string;
  body: string;
}

/** Parse `#capture?title=...&url=...&body=...` from a browser Web Clipper link. */
export function parseCaptureHash(hash: string): CapturePrefill | null {
  if (!hash.startsWith("#capture")) return null;
  const qIdx = hash.indexOf("?");
  const params = new URLSearchParams(qIdx >= 0 ? hash.slice(qIdx + 1) : "");
  const title = (params.get("title") ?? "").trim();
  const url = (params.get("url") ?? "").trim();
  const rawBody = (params.get("body") ?? params.get("text") ?? "").trim();
  const body = url
    ? (rawBody ? `Source: ${url}\n\n${rawBody}` : `Source: ${url}`)
    : rawBody;
  return { title, body };
}

/** Parse Web Share Target query params (`?share_title=...&share_text=...&share_url=...`). */
export function parseShareSearch(search: string): CapturePrefill | null {
  if (!search || search === "?") return null;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const title = (params.get("share_title") ?? "").trim();
  const text = (params.get("share_text") ?? "").trim();
  const url = (params.get("share_url") ?? "").trim();
  if (!title && !text && !url) return null;
  // Many mobile share sheets place the URL inside `text`; avoid duplicating it.
  const effectiveUrl = url || (text.match(/https?:\/\/\S+/)?.[0] ?? "");
  const cleanText = effectiveUrl && text === effectiveUrl ? "" : text;
  const body = effectiveUrl
    ? (cleanText ? `Source: ${effectiveUrl}\n\n${cleanText}` : `Source: ${effectiveUrl}`)
    : cleanText;
  return { title: title || effectiveUrl, body };
}

/** Parse PWA app shortcut hashes (`#daily`, `#search`, `#admin`). */
export function parseShortcutHash(hash: string): "daily" | "search" | "admin" | null {
  const low = hash.trim().toLowerCase();
  if (low === "#daily") return "daily";
  if (low === "#search") return "search";
  if (low === "#admin") return "admin";
  return null;
}

export interface BrowserSyncDeps {
  workspace: Accessor<Workspace | null>;
  connected: Accessor<boolean>;
  activeUrl: Accessor<string>;
  focusedTab: () => WorkspaceTab | null;
  currentPageId: Accessor<number | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  openNode: (n: TrackrNode, opts?: { skipNavRecord?: boolean }) => void;
  focusTabForNode?: (nodeId: number) => boolean;
  onCaptureHash?: (prefill: CapturePrefill) => void;
  onDailyHash?: () => void;
  onSearchHash?: () => void;
  onAdminHash?: () => void;
}

export function createBrowserSync(deps: BrowserSyncDeps) {
  const {
    workspace,
    connected,
    activeUrl,
    focusedTab,
    currentPageId,
    nodesById,
    openNode,
    focusTabForNode,
    onCaptureHash,
    onDailyHash,
    onSearchHash,
    onAdminHash,
  } = deps;

  const [intakeFormId, setIntakeFormId] = createSignal<number | null>(parseFormHash());
  const [pendingCapture, setPendingCapture] = createSignal<CapturePrefill | null>(
    typeof window !== "undefined"
      ? (parseCaptureHash(window.location.hash) ?? parseShareSearch(window.location.search))
      : null,
  );
  const [pendingShortcut, setPendingShortcut] = createSignal<"daily" | "search" | "admin" | null>(
    typeof window !== "undefined" ? parseShortcutHash(window.location.hash) : null,
  );
  function consumeCaptureHash() {
    if (typeof window === "undefined") return;
    const sc = parseShortcutHash(window.location.hash);
    if (sc) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setPendingShortcut(sc);
      return;
    }
    const parsed = parseCaptureHash(window.location.hash);
    if (!parsed) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setPendingCapture(parsed);
  }
  function onHashChange() {
    setIntakeFormId(parseFormHash());
    consumeCaptureHash();
  }

  createEffect(
    () => [connected(), pendingCapture()] as const,
    ([isConn, cap]) => {
      if (!isConn || !cap) return;
      setPendingCapture(null);
      if (typeof window !== "undefined") {
        if (window.location.hash.startsWith("#capture")) {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        } else if (parseShareSearch(window.location.search)) {
          window.history.replaceState(null, "", window.location.pathname + window.location.hash);
        }
      }
      onCaptureHash?.(cap);
    },
  );

  createEffect(
    () => [connected(), pendingShortcut()] as const,
    ([isConn, sc]) => {
      if (!isConn || !sc) return;
      setPendingShortcut(null);
      if (typeof window !== "undefined" && parseShortcutHash(window.location.hash)) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      if (sc === "daily") onDailyHash?.();
      else if (sc === "search") onSearchHash?.();
      else if (sc === "admin") onAdminHash?.();
    },
  );

  function openIntakeForm(a: Automation) {
    window.location.hash = `#form=${a.id}`;
    setIntakeFormId(a.id);
  }

  function closeIntakeForm() {
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    setIntakeFormId(null);
  }

  // Sync browser/PWA document title and URL hash (#node/<id>) with the active page
  let suppressHashPush = false;
  let replaceNextHash = false;
  let lastSyncedTabId: string | null = null;
  createEffect(
    () => {
      const ws = workspace();
      const ft = focusedTab();
      const tabId = ft?.id ?? null;
      if (!ws || !connected()) return { title: "Trackr", nodeId: null as number | null, tabId };
      if (!ft || ft.containerTab === "empty") {
        return { title: `New Tab — ${ws.name} — Trackr`, nodeId: null as number | null, tabId };
      }
      if (ft.containerTab === "graph") {
        return { title: `Knowledge Graph — ${ws.name} — Trackr`, nodeId: null as number | null, tabId };
      }
      if (ft.containerTab === "health") {
        return { title: `Vault Health — ${ws.name} — Trackr`, nodeId: null as number | null, tabId };
      }
      const node = ft.containerId > 0 ? nodesById().get(ft.containerId) : undefined;
      return {
        title: node ? `${node.title} — ${ws.name} — Trackr` : `${ws.name} — Trackr`,
        nodeId: node ? node.id : null,
        tabId,
      };
    },
    ({ title, nodeId, tabId }) => {
      if (typeof document !== "undefined") {
        document.title = title;
      }
      const switchedTab = lastSyncedTabId !== null && tabId !== lastSyncedTabId;
      lastSyncedTabId = tabId;
      const shouldReplace = replaceNextHash || switchedTab;
      replaceNextHash = false;
      if (
        typeof window !== "undefined" &&
        nodeId !== null &&
        !suppressHashPush &&
        !window.location.hash.startsWith("#capture") &&
        !parseShortcutHash(window.location.hash)
      ) {
        const desiredHash = buildNodeHash(nodeId);
        if (window.location.hash !== desiredHash) {
          if (!window.location.hash || shouldReplace) {
            window.history.replaceState({ nodeId }, "", desiredHash);
          } else {
            window.history.pushState({ nodeId }, "", desiredHash);
          }
        }
      }
    },
  );

  // The next load opens the page the active tab shows now.
  createEffect(
    () => [connected(), workspace()?.id ?? 0, activeUrl(), currentPageId()] as const,
    ([isConn, wsId, url, pageId]) => {
      if (isConn && wsId && url && pageId) saveLastSession({ url, workspaceId: wsId, containerId: pageId });
    },
  );

  const onPopState = () => {
    const targetId = parseNodeIdFromHash(window.location.hash);
    if (targetId === null) return;
    const targetNode = nodesById().get(targetId);
    if (!targetNode) return;
    suppressHashPush = true;
    try {
      if (!focusTabForNode?.(targetId)) {
        openNode(targetNode, { skipNavRecord: true });
      }
      flush();
    } finally {
      suppressHashPush = false;
    }
  };

  onSettled(() => {
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("popstate", onPopState);
    };
  });

  return {
    intakeFormId, openIntakeForm, closeIntakeForm,
    setSuppressHashPush: (on: boolean) => {
      suppressHashPush = on;
    },
    replaceNextHashUpdate: () => {
      replaceNextHash = true;
    },
  };
}
