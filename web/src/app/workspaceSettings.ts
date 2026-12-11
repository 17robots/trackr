// Preferences: the vault's own settings (pinned pages, the sidebar order and
// the default page template, shared by everyone who opens the vault), and
// this device's (recent visits, kept per vault, and vim mode).

import { createSignal, type Accessor, type Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type PageTemplate, type TrackrClient, type Workspace } from "../api";
import { loadJsonIds, saveJsonIds } from "./workspaceHelpers";
import { loadSavedVimMode, saveVimMode } from "../workspacePrefs";

/** A change to the vault's settings. */
export interface WorkspaceSettingsPatch {
  pinned?: number[];
  defaultPageTemplate?: string;
  sidebarOrder?: number[];
  dropVimMode?: boolean;
}

export interface WorkspaceSettingsDeps {
  workspace: Accessor<Workspace | null>;
  setWorkspace: Setter<Workspace | null>;
  /** The vault's sidebar order (sidebar_order); persistWorkspaceSettings sets it. */
  sidebarOrder: Accessor<number[]>;
  setSidebarOrderRaw: Setter<number[]>;
  client: () => TrackrClient;
  pageTemplates: () => PageTemplate[];
  showToast: (msg: string, canUndo?: boolean) => void;
}

const RECENT_KEY = "trackr.recent.v1";

export function createWorkspaceSettingsActions(deps: WorkspaceSettingsDeps) {
  const { workspace, setWorkspace, sidebarOrder, setSidebarOrderRaw, client, pageTemplates, showToast } = deps;

  // The vault's setting (pinned), read as it loads.
  const [pinnedIds, setPinnedIdsRaw] = createSignal<number[]>([]);
  // This device's recent visits in the open vault, read as it connects.
  const [recentIds, setRecentIdsRaw] = createSignal<number[]>([]);
  const loadRecent = () => setRecentIdsRaw(loadJsonIds(RECENT_KEY));
  // The vault's own setting (default_page_template), read as it loads.
  const [defaultPageTemplateId, setDefaultPageTemplateIdRaw] = createSignal<string>("");
  const [vimMode, setVimMode] = createSignal(loadSavedVimMode() ?? false);

  // The one way to change the vault's settings: shows the change at once and
  // saves it. When the server doesn't take it (a view-only vault, say), the
  // settings and the pins, order and default template shown go back to what
  // they were, unless a later change has replaced them since.
  function persistWorkspaceSettings(patch: WorkspaceSettingsPatch) {
    const ws = workspace();
    if (!ws) return;
    const before = { pinned: pinnedIds(), order: sidebarOrder(), template: defaultPageTemplateId() };
    if (patch.pinned !== undefined) setPinnedIdsRaw(patch.pinned);
    if (patch.sidebarOrder !== undefined) setSidebarOrderRaw(patch.sidebarOrder);
    if (patch.defaultPageTemplate !== undefined) setDefaultPageTemplateIdRaw(patch.defaultPageTemplate);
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
    // Vim mode moved to the device (workspacePrefs); the vault forgets it.
    if (patch.dropVimMode) delete curMap.vim_mode;
    const nextDcf = encodeFlatDcf(curMap);
    setWorkspace({ ...ws, settings_dcf: nextDcf });
    void client()
      .updateWorkspaceSettings(ws.id, nextDcf)
      .catch(() => {
        const now = workspace();
        if (!now || now.id !== ws.id || now.settings_dcf !== nextDcf) return;
        setWorkspace({ ...now, settings_dcf: ws.settings_dcf });
        if (patch.pinned !== undefined) setPinnedIdsRaw(before.pinned);
        if (patch.sidebarOrder !== undefined) setSidebarOrderRaw(before.order);
        if (patch.defaultPageTemplate !== undefined) setDefaultPageTemplateIdRaw(before.template);
      });
  }

  function setDefaultPageTemplate(tplId: string | null) {
    const clean = tplId?.trim() || "";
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
    persistWorkspaceSettings({ pinned: next });
    if (label) {
      showToast(cur.includes(id) ? `Unpinned "${label}"` : `Pinned "${label}"`);
    }
  }

  function recordRecent(id: number) {
    const next = [id, ...recentIds().filter((x) => x !== id)].slice(0, 8);
    setRecentIdsRaw(next);
    saveJsonIds(RECENT_KEY, next);
  }

  function dismissRecent(id: number) {
    const next = recentIds().filter((x) => x !== id);
    setRecentIdsRaw(next);
    saveJsonIds(RECENT_KEY, next);
  }

  function pruneNodeIdsFromHistory(removedIds: Set<number>) {
    if (removedIds.size === 0) return;
    const nextRecent = recentIds().filter((id) => !removedIds.has(id));
    if (nextRecent.length !== recentIds().length) {
      setRecentIdsRaw(nextRecent);
      saveJsonIds(RECENT_KEY, nextRecent);
    }
    const nextPinned = pinnedIds().filter((id) => !removedIds.has(id));
    if (nextPinned.length !== pinnedIds().length) {
      persistWorkspaceSettings({ pinned: nextPinned });
    }
  }

  const setVimModeEnabled = (next: boolean) => {
    const changed = next !== vimMode();
    setVimMode(next);
    saveVimMode(next);
    if (changed) {
      showToast(next ? "Vim mode enabled on this device (:w to save)" : "Vim mode disabled");
    }
  };
  const toggleVimMode = () => setVimModeEnabled(!vimMode());

  return {
    pinnedIds, setPinnedIdsRaw, recentIds, loadRecent, defaultPageTemplateId, setDefaultPageTemplateIdRaw,
    vimMode, setVimMode, setVimModeEnabled, toggleVimMode, persistWorkspaceSettings,
    setDefaultPageTemplate, isPinned, togglePin, recordRecent, dismissRecent,
    pruneNodeIdsFromHistory,
  };
}
