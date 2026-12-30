// Preferences: the vault's own settings (pinned pages, the sidebar order and
// the default page template, shared by everyone who opens the vault), and
// this device's (recent visits, kept per vault, and vim mode).

import { createMemo, createSignal, type Accessor, type Setter } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type PageTemplate, type TrackrClient, type Workspace } from "../api";
import { createSetSelector } from "../reactive";
import { loadJsonIds, saveJsonIds } from "./workspaceHelpers";
import { loadSavedVimMode, saveVimMode } from "../workspacePrefs";

export interface SavedSearch {
  id: string;
  label: string;
  query: string;
}

export function parseSavedSearches(raw?: string): SavedSearch[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is SavedSearch =>
        Boolean(s) && typeof s.id === "string" && typeof s.query === "string" && s.query.trim().length > 0,
    );
  } catch {
    return [];
  }
}

/** A change to the vault's settings. */
export interface WorkspaceSettingsPatch {
  pinned?: number[];
  defaultPageTemplate?: string;
  templatesNodeId?: number | null;
  sidebarOrder?: number[];
  mirrorDir?: string;
  mirrorGitAuto?: boolean;
  savedSearches?: SavedSearch[];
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

/** A list of page ids as the vault's settings keep it ("3,1,2"). */
export function idList(raw: string): number[] {
  return raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

const sameIds = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function createWorkspaceSettingsActions(deps: WorkspaceSettingsDeps) {
  const { workspace, setWorkspace, sidebarOrder, setSidebarOrderRaw, client, pageTemplates, showToast } = deps;

  // The vault's setting (pinned), read as it loads.
  const [pinnedIds, setPinnedIdsRaw] = createSignal<number[]>([]);
  // This device's recent visits in the open vault, read as it connects.
  const [recentIds, setRecentIdsRaw] = createSignal<number[]>([]);
  const loadRecent = () => setRecentIdsRaw(loadJsonIds(RECENT_KEY));
  // The vault's own setting (default_page_template), read as it loads.
  const [defaultPageTemplateId, setDefaultPageTemplateIdRaw] = createSignal<string>("");
  // The vault's Templates folder page ID (`templates_node_id`), read as it loads.
  const [templatesNodeId, setTemplatesNodeIdRaw] = createSignal<number | null>(null);
  const [vimMode, setVimMode] = createSignal(loadSavedVimMode() ?? false);
  // The settings keys with a save of ours still on its way to the server, and
  // when each key's last save of ours landed: a copy pulled meanwhile, or
  // asked for before that save landed, keeps our value for them.
  const savingKeys = new Map<string, number>();
  const savedAt = new Map<string, number>();

  // The one way to change the vault's settings: shows the change at once and
  // saves it. When the server doesn't take it (a view-only vault, say), the
  // settings and the pins, order and default template shown go back to what
  // they were, unless a later change has replaced them since.
  function persistWorkspaceSettings(patch: WorkspaceSettingsPatch) {
    const ws = workspace();
    if (!ws) return;
    const before = {
      pinned: pinnedIds(),
      order: sidebarOrder(),
      template: defaultPageTemplateId(),
      templatesNodeId: templatesNodeId(),
    };
    if (patch.pinned !== undefined) setPinnedIdsRaw(patch.pinned);
    if (patch.sidebarOrder !== undefined) setSidebarOrderRaw(patch.sidebarOrder);
    if (patch.defaultPageTemplate !== undefined) setDefaultPageTemplateIdRaw(patch.defaultPageTemplate);
    if (patch.templatesNodeId !== undefined) {
      setTemplatesNodeIdRaw(patch.templatesNodeId && patch.templatesNodeId > 0 ? patch.templatesNodeId : null);
    }
    const curMap = parseFlatDcf(ws.settings_dcf || "");
    if (patch.pinned !== undefined) {
      curMap.pinned = patch.pinned.join(",");
    }
    if (patch.defaultPageTemplate !== undefined) {
      curMap.default_page_template = patch.defaultPageTemplate;
    }
    if (patch.templatesNodeId !== undefined) {
      if (patch.templatesNodeId && patch.templatesNodeId > 0) curMap.templates_node_id = String(patch.templatesNodeId);
      else delete curMap.templates_node_id;
    }
    if (patch.sidebarOrder !== undefined) {
      curMap.sidebar_order = patch.sidebarOrder.join(",");
    }
    if (patch.mirrorDir !== undefined) {
      const cleanDir = patch.mirrorDir.trim();
      if (cleanDir) curMap.mirror_dir = cleanDir;
      else delete curMap.mirror_dir;
    }
    if (patch.mirrorGitAuto !== undefined) {
      if (patch.mirrorGitAuto) curMap.mirror_git_auto = "true";
      else delete curMap.mirror_git_auto;
    }
    if (patch.savedSearches !== undefined) {
      if (patch.savedSearches.length > 0) curMap.saved_searches = JSON.stringify(patch.savedSearches);
      else delete curMap.saved_searches;
    }
    // Vim mode moved to the device (workspacePrefs); the vault forgets it.
    if (patch.dropVimMode) delete curMap.vim_mode;
    const nextDcf = encodeFlatDcf(curMap);
    setWorkspace((cur) => (cur && cur.id === ws.id ? { ...cur, settings_dcf: nextDcf } : cur));
    const keys = [
      ...(patch.pinned !== undefined ? ["pinned"] : []),
      ...(patch.sidebarOrder !== undefined ? ["sidebar_order"] : []),
      ...(patch.defaultPageTemplate !== undefined ? ["default_page_template"] : []),
      ...(patch.templatesNodeId !== undefined ? ["templates_node_id"] : []),
      ...(patch.mirrorDir !== undefined ? ["mirror_dir"] : []),
      ...(patch.mirrorGitAuto !== undefined ? ["mirror_git_auto"] : []),
      ...(patch.savedSearches !== undefined ? ["saved_searches"] : []),
      ...(patch.dropVimMode ? ["vim_mode"] : []),
    ];
    for (const k of keys) savingKeys.set(k, (savingKeys.get(k) ?? 0) + 1);
    const saved = () => {
      for (const k of keys) {
        savedAt.set(k, Date.now());
        const n = (savingKeys.get(k) ?? 1) - 1;
        if (n > 0) savingKeys.set(k, n);
        else savingKeys.delete(k);
      }
    };
    void client()
      .updateWorkspaceSettings(ws.id, nextDcf)
      .then(saved, (e) => {
        saved();
        throw e;
      })
      .catch(() => {
        const now = workspace();
        if (!now || now.id !== ws.id || now.settings_dcf !== nextDcf) return;
        setWorkspace((cur) =>
          cur && cur.id === ws.id && cur.settings_dcf === nextDcf
            ? { ...cur, settings_dcf: ws.settings_dcf }
            : cur,
        );
        if (patch.pinned !== undefined) setPinnedIdsRaw(before.pinned);
        if (patch.sidebarOrder !== undefined) setSidebarOrderRaw(before.order);
        if (patch.defaultPageTemplate !== undefined) setDefaultPageTemplateIdRaw(before.template);
        if (patch.templatesNodeId !== undefined) setTemplatesNodeIdRaw(before.templatesNodeId);
      });
  }

  /**
   * The vault's settings as the server has them now (pulled from another
   * computer, say): pins, sidebar order and default template show at once.
   * A key with a save of ours still on its way, or one that landed after the
   * pull was asked for (`askedAt`), keeps our value.
   */
  function applyPulledSettings(fresh: Workspace, askedAt = Date.now()) {
    const ws = workspace();
    if (!ws || ws.id !== fresh.id) return;
    const mine = parseFlatDcf(ws.settings_dcf || "");
    const theirs = parseFlatDcf(fresh.settings_dcf || "");
    const ours = new Set([...savingKeys.keys(), ...[...savedAt].filter(([, at]) => at >= askedAt).map(([k]) => k)]);
    for (const k of ours) {
      if (mine[k] !== undefined) theirs[k] = mine[k];
      else delete theirs[k];
    }
    const nextDcf = encodeFlatDcf(theirs);
    if (nextDcf !== encodeFlatDcf(mine) || fresh.name !== ws.name) {
      setWorkspace((cur) =>
        cur && cur.id === fresh.id ? { ...cur, ...fresh, settings_dcf: nextDcf } : cur,
      );
    }
    if (theirs.pinned !== undefined && !sameIds(idList(theirs.pinned), pinnedIds())) setPinnedIdsRaw(idList(theirs.pinned));
    if (theirs.sidebar_order !== undefined && !sameIds(idList(theirs.sidebar_order), sidebarOrder())) {
      setSidebarOrderRaw(idList(theirs.sidebar_order));
    }
    const tpl = (theirs.default_page_template ?? "").trim();
    if (theirs.default_page_template !== undefined && tpl !== defaultPageTemplateId()) setDefaultPageTemplateIdRaw(tpl);
    if (theirs.templates_node_id !== undefined) {
      const parsed = Number(theirs.templates_node_id.trim());
      const nextTid = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
      if (nextTid !== templatesNodeId()) setTemplatesNodeIdRaw(nextTid);
    }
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

  function setMirrorDir(rawPath: string) {
    const clean = rawPath.trim();
    persistWorkspaceSettings({ mirrorDir: clean });
    if (clean) {
      showToast(`Live folder mirror set to ${clean}`);
    } else {
      showToast("Disabled live folder mirror");
    }
  }

  function setMirrorGitAuto(enabled: boolean) {
    persistWorkspaceSettings({ mirrorGitAuto: enabled });
    showToast(enabled ? "Enabled Git auto-commit on mirrored folder" : "Disabled Git auto-commit");
  }

  const savedSearches = () => parseSavedSearches(parseFlatDcf(workspace()?.settings_dcf || "").saved_searches);

  function saveSearch(rawQuery: string, rawLabel?: string) {
    const query = rawQuery.trim();
    if (!query) return;
    const cur = savedSearches();
    if (cur.some((s) => s.query.toLowerCase() === query.toLowerCase())) {
      showToast(`Search "${query}" is already saved`);
      return;
    }
    const label = (rawLabel ?? "").trim() || query;
    const entry: SavedSearch = {
      id: `ss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      query,
    };
    persistWorkspaceSettings({ savedSearches: [...cur, entry] });
    showToast(`Saved search "${label}"`);
  }

  function removeSavedSearch(id: string) {
    const cur = savedSearches();
    const hit = cur.find((s) => s.id === id);
    const next = cur.filter((s) => s.id !== id);
    if (next.length !== cur.length) {
      persistWorkspaceSettings({ savedSearches: next });
      if (hit) showToast(`Removed saved search "${hit.label}"`);
    }
  }

  const pinnedIdSet = createMemo(() => new Set(pinnedIds()));
  const isPinned = createSetSelector(pinnedIdSet);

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

  function setTemplatesNodeId(nodeId: number | null) {
    const clean = nodeId && nodeId > 0 ? nodeId : null;
    persistWorkspaceSettings({ templatesNodeId: clean });
  }

  return {
    pinnedIds, setPinnedIdsRaw, recentIds, loadRecent, defaultPageTemplateId, setDefaultPageTemplateIdRaw,
    templatesNodeId, setTemplatesNodeIdRaw, setTemplatesNodeId,
    vimMode, setVimMode, setVimModeEnabled, toggleVimMode, persistWorkspaceSettings, applyPulledSettings,
    setDefaultPageTemplate, setMirrorDir, setMirrorGitAuto, savedSearches, saveSearch, removeSavedSearch,
    isPinned, togglePin, recordRecent, dismissRecent, pruneNodeIdsFromHistory,
  };
}
