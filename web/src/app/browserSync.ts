// Keeping the browser in step with the app: the document title, the #node/<id>
// hash and back/forward, the last-open page for the next load, and the
// shareable intake form route (#form=<automationId>).

import { createEffect, createSignal, onSettled, type Accessor } from "solid-js";
import type { TrackrNode, Workspace } from "../api";
import type { Automation } from "../automations/model";
import { buildNodeHash, parseNodeIdFromHash } from "../paletteHelpers";
import { parseFormHash, saveLastSession, type WorkspaceTab } from "../workspacePrefs";

export interface BrowserSyncDeps {
  workspace: Accessor<Workspace | null>;
  connected: Accessor<boolean>;
  activeUrl: Accessor<string>;
  focusedTab: () => WorkspaceTab | null;
  currentPageId: Accessor<number | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  openNode: (n: TrackrNode) => void;
}

export function createBrowserSync(deps: BrowserSyncDeps) {
  const { workspace, connected, activeUrl, focusedTab, currentPageId, nodesById, openNode } = deps;

  const [intakeFormId, setIntakeFormId] = createSignal<number | null>(parseFormHash());
  function onHashChange() {
    setIntakeFormId(parseFormHash());
  }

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
  createEffect(
    () => {
      const ws = workspace();
      const ft = focusedTab();
      if (!ws || !connected()) return { title: "Trackr", nodeId: null as number | null };
      if (!ft || ft.containerTab === "empty") {
        return { title: `New Tab — ${ws.name}`, nodeId: null as number | null };
      }
      if (ft.containerTab === "graph") {
        return { title: `Knowledge Graph — ${ws.name}`, nodeId: null as number | null };
      }
      if (ft.containerTab === "health") {
        return { title: `Vault Health — ${ws.name}`, nodeId: null as number | null };
      }
      const node = ft.containerId > 0 ? nodesById().get(ft.containerId) : undefined;
      return {
        title: node ? `${node.title} — ${ws.name}` : `${ws.name} — Trackr`,
        nodeId: node ? node.id : null,
      };
    },
    ({ title, nodeId }) => {
      if (typeof document !== "undefined") {
        document.title = title;
      }
      if (typeof window !== "undefined" && nodeId !== null && !suppressHashPush) {
        const desiredHash = buildNodeHash(nodeId);
        if (window.location.hash !== desiredHash) {
          if (!window.location.hash) {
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
      openNode(targetNode);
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
  };
}
