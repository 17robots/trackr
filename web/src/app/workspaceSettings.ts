// Workspace preferences kept locally and in the workspace's settings: pinned
// pages, recent visits, the default page template and vim mode.

import { createSignal, type Accessor, type Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type PageTemplate, type TrackrClient, type Workspace } from "../api";
import { loadJsonIds, saveJsonIds } from "./workspaceHelpers";

export interface WorkspaceSettingsDeps {
  workspace: Accessor<Workspace | null>;
  setWorkspace: Setter<Workspace | null>;
  client: () => TrackrClient;
  pageTemplates: () => PageTemplate[];
  showToast: (msg: string, canUndo?: boolean) => void;
}

export function createWorkspaceSettingsActions(deps: WorkspaceSettingsDeps) {
  const { workspace, setWorkspace, client, pageTemplates, showToast } = deps;

  const [pinnedIds, setPinnedIdsRaw] = createSignal<number[]>(loadJsonIds("trackr.pinned.v1"));
  const [recentIds, setRecentIdsRaw] = createSignal<number[]>(loadJsonIds("trackr.recent.v1"));
  const [defaultPageTemplateId, setDefaultPageTemplateIdRaw] = createSignal<string>(
    (() => {
      try {
        return localStorage.getItem("trackr.defaultPageTemplate.v1") || "";
      } catch {
        return "";
      }
    })(),
  );
  const [vimMode, setVimMode] = createSignal(
    (() => {
      try {
        return localStorage.getItem("trackr_vim_mode") === "1";
      } catch {
        return false;
      }
    })(),
  );

  function persistWorkspaceSettings(patch: {
    pinned?: number[];
    defaultPageTemplate?: string;
    sidebarOrder?: number[];
    vimMode?: boolean;
  }) {
    const ws = workspace();
    if (!ws) return;
    const curMap = parseFlatDcf(ws.settings_dcf || "");
    if (patch.pinned !== undefined) {
      curMap.pinned = patch.pinned.join(",");
    }
    if (patch.defaultPageTemplate !== undefined) {
      curMap.default_page_template = patch.defaultPageTemplate;
    }
    if (patch.sidebarOrder !== undefined) {
      curMap.sidebar_order = patch.sidebarOrder.join(",");
    }
    if (patch.vimMode !== undefined) {
      curMap.vim_mode = patch.vimMode ? "true" : "false";
    }
    const nextDcf = encodeFlatDcf(curMap);
    setWorkspace({ ...ws, settings_dcf: nextDcf });
    void client()
      .updateWorkspaceSettings(ws.id, nextDcf)
      .catch(() => {});
  }

  function setDefaultPageTemplate(tplId: string | null) {
    const clean = tplId?.trim() || "";
    setDefaultPageTemplateIdRaw(clean);
    try {
      if (clean) localStorage.setItem("trackr.defaultPageTemplate.v1", clean);
      else localStorage.removeItem("trackr.defaultPageTemplate.v1");
    } catch {
      // ignore
    }
    persistWorkspaceSettings({ defaultPageTemplate: clean });
    if (clean) {
      const hit = pageTemplates().find((t) => t.id === clean);
      showToast(`Default document template: "${hit?.name ?? clean}"`);
    } else {
      showToast("Cleared default document template");
    }
  }

  function isPinned(id: number): boolean {
    return pinnedIds().includes(id);
  }

  function togglePin(id: number, label?: string) {
    const cur = pinnedIds();
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
    setPinnedIdsRaw(next);
    saveJsonIds("trackr.pinned.v1", next);
    persistWorkspaceSettings({ pinned: next });
    if (label) {
      showToast(cur.includes(id) ? `Unpinned "${label}"` : `Pinned "${label}"`);
    }
  }

  function recordRecent(id: number) {
    const next = [id, ...recentIds().filter((x) => x !== id)].slice(0, 8);
    setRecentIdsRaw(next);
    saveJsonIds("trackr.recent.v1", next);
  }

  function dismissRecent(id: number) {
    const next = recentIds().filter((x) => x !== id);
    setRecentIdsRaw(next);
    saveJsonIds("trackr.recent.v1", next);
  }

  function pruneNodeIdsFromHistory(removedIds: Set<number>) {
    if (removedIds.size === 0) return;
    const nextRecent = recentIds().filter((id) => !removedIds.has(id));
    if (nextRecent.length !== recentIds().length) {
      setRecentIdsRaw(nextRecent);
      saveJsonIds("trackr.recent.v1", nextRecent);
    }
    const nextPinned = pinnedIds().filter((id) => !removedIds.has(id));
    if (nextPinned.length !== pinnedIds().length) {
      setPinnedIdsRaw(nextPinned);
      saveJsonIds("trackr.pinned.v1", nextPinned);
    }
  }

  const setVimModeEnabled = (next: boolean) => {
    const changed = next !== vimMode();
    setVimMode(next);
    try {
      localStorage.setItem("trackr_vim_mode", next ? "1" : "0");
    } catch {
      // ignore
    }
    persistWorkspaceSettings({ vimMode: next });
    if (changed) {
      showToast(next ? "Vim mode enabled globally (:w to save)" : "Vim mode disabled");
    }
  };
  const toggleVimMode = () => setVimModeEnabled(!vimMode());

  return {
    pinnedIds, setPinnedIdsRaw, recentIds, defaultPageTemplateId, setDefaultPageTemplateIdRaw,
    vimMode, setVimMode, setVimModeEnabled, toggleVimMode, persistWorkspaceSettings,
    setDefaultPageTemplate, isPinned, togglePin, recordRecent, dismissRecent,
    pruneNodeIdsFromHistory,
  };
}
