import type { VaultConnection } from "./api";

export const VAULTS_STORAGE_KEY = "trackr.vaults.v1";
const LAST_SESSION_KEY = "trackr.lastSession.v1";
const THEME_STORAGE_KEY = "trackr.theme.v2";
const SCALE_STORAGE_KEY = "trackr.scale.v1";
export const SIDEBAR_STORAGE_KEY = "trackr.sidebar.v1";
export const VIM_STORAGE_KEY = "trackr_vim_mode";
export const DAILY_NOTES_STORAGE_KEY = "trackr.dailyNotes.v1";
export const DAILY_NOTES_CHANGE_EVENT = "trackr:daily-notes-change";
const TABS_STORAGE_KEY = "trackr.tabs.v1";

export type ContainerTab = "page" | "automations" | "graph" | "health" | "empty";

/**
 * A tab shows one page, kept in containerId. openNodeId is always null in a
 * live tab: tabs saved before one-page tabs kept a page there over its hub in
 * containerId, and normalizeTab moves it across. The field names stay so
 * those saved tabs (trackr.tabs.v1) still load.
 */
export interface WorkspaceTab {
  id: string;
  containerId: number;
  containerTab: ContainerTab;
  expandedBlockId: number | null;
  openNodeId: number | null;
  graphFocusNodeId?: number | null;
  pinned?: boolean;
}

/** The page a tab shows, in either the one-page or the old two-level shape. */
export function tabPageId(t: Pick<WorkspaceTab, "containerId" | "openNodeId">): number {
  return t.openNodeId ?? t.containerId;
}

/** The tab in the one-page shape: the page in containerId and no openNodeId. */
export function normalizeTab<T extends Pick<WorkspaceTab, "containerId" | "openNodeId">>(t: T): T {
  if (t.openNodeId === null || t.openNodeId === undefined) return t;
  return { ...t, containerId: t.openNodeId, openNodeId: null };
}

/**
 * The nearest page at or above id that is still live, walking parent links
 * (which may pass through deleted pages), or null when none is.
 */
export function nearestLivePage(
  id: number,
  isLive: (id: number) => boolean,
  parentOf: (id: number) => number | null | undefined,
): number | null {
  let cur: number | null | undefined = id;
  for (let guard = 0; cur != null && guard < 64; guard++) {
    if (isLive(cur)) return cur;
    cur = parentOf(cur);
  }
  return null;
}

export function makeTabId(): string {
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/*
 * Browser storage is shared by every vault this browser opens. Whatever is
 * about one vault (its tabs, recent pages, page history and recent commands)
 * is kept under a key naming the vault, its server address and workspace, so
 * it never shows in another. Device settings (theme, scale, vim mode, the
 * vault list) stay under plain keys.
 */
let openVault = "";

function vaultId(url: string, workspaceId: number): string {
  return `${normalizeVaultUrl(url)}#${workspaceId}`;
}

/** The vault whose keys vaultKey names from now on; set as a vault connects. */
export function setStorageVault(url: string, workspaceId: number) {
  openVault = vaultId(url, workspaceId);
}

/** base's key for one vault: the open one unless named. */
export function vaultKey(base: string, vault = openVault): string {
  return `${base}@${vault}`;
}

/**
 * The open vault's value for base, or null. A value kept under base itself,
 * from when every vault shared it, is taken once by the first vault to ask.
 */
export function loadVaultItem(base: string): string | null {
  if (!openVault) return null;
  try {
    const own = localStorage.getItem(vaultKey(base));
    if (own !== null) return own;
    const shared = localStorage.getItem(base);
    if (shared === null) return null;
    localStorage.removeItem(base);
    localStorage.setItem(vaultKey(base), shared);
    return shared;
  } catch {
    return null;
  }
}

export function saveVaultItem(base: string, value: string) {
  if (!openVault) return;
  try {
    localStorage.setItem(vaultKey(base), value);
  } catch {
    // ignore storage errors
  }
}

export function loadSavedSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}
/**
 * Vim mode is how this person types on this device, like the theme and the
 * scale, so it lives here and not in the vault, which every member and synced
 * device shares. null when this device has not chosen yet.
 */
export function loadSavedVimMode(): boolean | null {
  try {
    const raw = localStorage.getItem(VIM_STORAGE_KEY);
    return raw === null ? null : raw === "1";
  } catch {
    return null;
  }
}

export function saveVimMode(on: boolean) {
  try {
    localStorage.setItem(VIM_STORAGE_KEY, on ? "1" : "0");
  } catch {
    // ignore
  }
}

export function loadDailyNotesEnabled(): boolean {
  try {
    return localStorage.getItem(DAILY_NOTES_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveDailyNotesEnabled(enabled: boolean) {
  try {
    localStorage.setItem(DAILY_NOTES_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(DAILY_NOTES_CHANGE_EVENT, { detail: enabled }));
  }
}

/**
 * Pinned pages and the sidebar order were once also kept in browser storage
 * shared by every vault: the ids stored under key, removed as they are read,
 * so a vault takes them at most once.
 */
export function takeLegacyIds(key: "trackr.pinned.v1" | "trackr.sidebarOrder.v1"): number[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    localStorage.removeItem(key);
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is number => typeof x === "number") : [];
  } catch {
    return null;
  }
}

export type ThemeId =
  | "notion"
  | "notion-light"
  | "graphite"
  | "nordic"
  | "tokyo-night"
  | "catppuccin"
  | "rosepine"
  | "paper";
export type ScaleId = "compact" | "comfortable" | "spacious";

export const THEMES: { id: ThemeId; label: string; bg: string; accent: string }[] = [
  { id: "notion", label: "Notion Dark", bg: "#191919", accent: "#2383e2" },
  { id: "notion-light", label: "Notion Light", bg: "#ffffff", accent: "#2383e2" },
  { id: "graphite", label: "Graphite", bg: "#1b1a18", accent: "#e09f5a" },
  { id: "nordic", label: "Nordic", bg: "#161c20", accent: "#5ec99a" },
  { id: "tokyo-night", label: "Tokyo Night", bg: "#1a1b26", accent: "#7aa2f7" },
  { id: "catppuccin", label: "Catppuccin", bg: "#181825", accent: "#cba6f7" },
  { id: "rosepine", label: "Rose Pine", bg: "#1f1c2c", accent: "#e09aa8" },
  { id: "paper", label: "Warm Paper", bg: "#f6f4ef", accent: "#c8683a" },
];

export function loadSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (
      raw === "notion" ||
      raw === "notion-light" ||
      raw === "graphite" ||
      raw === "nordic" ||
      raw === "tokyo-night" ||
      raw === "catppuccin" ||
      raw === "rosepine" ||
      raw === "paper"
    ) {
      return raw;
    }
  } catch {
    // ignore
  }
  return "notion";
}

import { syncNativeStatusBar } from "./app/nativeBridge";

const THEME_META_COLOR: Record<ThemeId, string> = {
  notion: "#191919",
  "notion-light": "#ffffff",
  graphite: "#181a1f",
  nordic: "#1c222d",
  "tokyo-night": "#13141c",
  catppuccin: "#11111b",
  rosepine: "#191724",
  paper: "#faf6ee",
};

export function applyTheme(t: ThemeId) {
  document.documentElement.dataset.theme = t;
  const color = THEME_META_COLOR[t] ?? "#191919";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", color);
  syncNativeStatusBar(color, t !== "notion-light" && t !== "paper");
  try {
    localStorage.setItem(THEME_STORAGE_KEY, t);
  } catch {
    // ignore
  }
}

export function loadSavedScale(): ScaleId {
  try {
    const raw = localStorage.getItem(SCALE_STORAGE_KEY);
    if (raw === "compact" || raw === "comfortable" || raw === "spacious") return raw;
  } catch {
    // ignore
  }
  return "comfortable";
}

export function applyScale(s: ScaleId) {
  document.documentElement.dataset.scale = s;
  try {
    localStorage.setItem(SCALE_STORAGE_KEY, s);
  } catch {
    // ignore
  }
}

export function normalizeVaultUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^(https?|relay):\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

interface LastSession {
  url: string;
  workspaceId?: number;
  containerId?: number;
}

export function loadLastSession(): LastSession | null {
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastSession>;
    if (typeof parsed.url === "string" && parsed.url.trim()) {
      return {
        url: normalizeVaultUrl(parsed.url),
        workspaceId: typeof parsed.workspaceId === "number" ? parsed.workspaceId : undefined,
        containerId: typeof parsed.containerId === "number" ? parsed.containerId : undefined,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveLastSession(patch: Partial<LastSession>) {
  try {
    const prev = loadLastSession() ?? { url: "" };
    const next: LastSession = { ...prev, ...patch };
    if (next.url) {
      localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
}

export function loadSavedVaults(): VaultConnection[] {
  try {
    const raw = localStorage.getItem(VAULTS_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as VaultConnection[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [{ label: "Local Vault", url: defaultVaultUrl() }];
}

/**
 * The server a browser with no saved vaults talks to: the one that served the
 * page (so another computer opening this server's address gets this server),
 * or the usual local server under the Vite dev server, which serves no API.
 */
export function defaultVaultUrl(): string {
  const fallback = "http://127.0.0.1:7331";
  if (import.meta.env.DEV) return fallback;
  try {
    const { protocol, origin } = window.location;
    if (protocol === "http:" || protocol === "https:") return origin + pageVaultPrefix();
  } catch {
    // no window (tests)
  }
  return fallback;
}

/**
 * "/v/NAME" when this page was served for one vault of a server that hosts
 * several (trackr serve --vaults), otherwise "". The vault's API lives under
 * the same prefix.
 */
export function pageVaultPrefix(pathname = currentPathname()): string {
  const m = pathname.match(/^\/v\/([a-z0-9_-]+)(?:\/|$)/);
  return m ? `/v/${m[1]}` : "";
}

function currentPathname(): string {
  try {
    return window.location.pathname;
  } catch {
    return "";
  }
}

export function parseFormHash(): number | null {
  const m = window.location.hash.match(/^#form=(\d+)$/);
  return m ? Number(m[1]) : null;
}

interface SavedTabsState {
  url: string;
  workspaceId: number;
  tabs: WorkspaceTab[];
  activeTabId: string;
  splitTabId: string | null;
  splitRatio: number;
}

const VALID_CONTAINER_TABS = new Set<ContainerTab>([
  "page",
  "automations",
  "graph",
  "health",
  "empty",
]);

/**
 * The vault's saved tabs. Tabs saved before each vault had its own key sit
 * under the plain key, holding one vault's tabs; that vault takes them once.
 */
export function loadSavedTabsState(url: string, workspaceId: number): SavedTabsState | null {
  try {
    const own = localStorage.getItem(vaultKey(TABS_STORAGE_KEY, vaultId(url, workspaceId)));
    const raw = own ?? localStorage.getItem(TABS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedTabsState>;
    if (
      !parsed ||
      typeof parsed.url !== "string" ||
      normalizeVaultUrl(parsed.url) !== normalizeVaultUrl(url) ||
      parsed.workspaceId !== workspaceId ||
      !Array.isArray(parsed.tabs) ||
      parsed.tabs.length === 0
    ) {
      return null;
    }
    const cleanTabs: WorkspaceTab[] = [];
    const seenIds = new Set<string>();
    for (const t of parsed.tabs) {
      if (!t || typeof t.id !== "string" || !t.id || seenIds.has(t.id)) continue;
      if (typeof t.containerId !== "number") continue;
      seenIds.add(t.id);
      // Anything else, such as an old saved "settings" tab (settings open in place now),
      // reopens the page.
      const tabKind: ContainerTab = VALID_CONTAINER_TABS.has(t.containerTab) ? t.containerTab : "page";
      cleanTabs.push({
        id: t.id,
        containerId: t.containerId,
        containerTab: tabKind,
        expandedBlockId: typeof t.expandedBlockId === "number" ? t.expandedBlockId : null,
        openNodeId: typeof t.openNodeId === "number" ? t.openNodeId : null,
        graphFocusNodeId: typeof t.graphFocusNodeId === "number" ? t.graphFocusNodeId : null,
        pinned: Boolean(t.pinned),
      });
    }
    if (cleanTabs.length === 0) return null;
    if (own === null) localStorage.removeItem(TABS_STORAGE_KEY);
    const activeTabId =
      typeof parsed.activeTabId === "string" && seenIds.has(parsed.activeTabId)
        ? parsed.activeTabId
        : cleanTabs[0].id;
    const splitTabId =
      typeof parsed.splitTabId === "string" &&
      seenIds.has(parsed.splitTabId) &&
      parsed.splitTabId !== activeTabId
        ? parsed.splitTabId
        : null;
    const splitRatio =
      typeof parsed.splitRatio === "number" && parsed.splitRatio >= 25 && parsed.splitRatio <= 75
        ? parsed.splitRatio
        : 50;
    return {
      url: normalizeVaultUrl(url),
      workspaceId,
      tabs: cleanTabs,
      activeTabId,
      splitTabId,
      splitRatio,
    };
  } catch {
    return null;
  }
}

export function saveTabsState(state: SavedTabsState): void {
  try {
    if (!state.url || state.tabs.length === 0) return;
    localStorage.setItem(
      vaultKey(TABS_STORAGE_KEY, vaultId(state.url, state.workspaceId)),
      JSON.stringify({
        ...state,
        url: normalizeVaultUrl(state.url),
      }),
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Tabs showing a page that is going away move up to its nearest ancestor that
 * stays; with none left, the tab turns blank.
 */
export function moveTabsOffPages(
  tabs: WorkspaceTab[],
  gone: Set<number>,
  parentOf: (id: number) => number | null | undefined,
): WorkspaceTab[] {
  return tabs.map((t) => {
    if (!gone.has(t.containerId)) return t;
    const up = nearestLivePage(t.containerId, (id) => !gone.has(id), parentOf);
    return up !== null
      ? { ...t, containerId: up, expandedBlockId: null }
      : { ...t, containerTab: "empty", expandedBlockId: null };
  });
}

/**
 * Fits saved tabs to the vault as loaded: every tab becomes one page, a page
 * that is gone gives way to its nearest live ancestor (an old two-level tab
 * falls back to its hub), and an expanded block stays only on the page that
 * holds it. parentOf knows trashed pages too, so their ancestors are found.
 */
export function reconcileSavedTabs(
  saved: SavedTabsState,
  livePageIds: Set<number>,
  parentOf: Map<number, number | null>,
  blockHostOf: Map<number, number>,
  fallbackPageId: number,
): { tabs: WorkspaceTab[]; activeTabId: string; splitTabId: string | null; splitRatio: number } | null {
  const isLive = (id: number) => livePageIds.has(id);
  const parent = (id: number) => parentOf.get(id);
  const repaired: WorkspaceTab[] = [];
  for (const t of saved.tabs) {
    const pageId =
      nearestLivePage(tabPageId(t), isLive, parent) ??
      nearestLivePage(t.containerId, isLive, parent) ??
      fallbackPageId;
    const expandedBlockId =
      t.expandedBlockId !== null && blockHostOf.get(t.expandedBlockId) === pageId ? t.expandedBlockId : null;
    const graphFocusNodeId =
      t.graphFocusNodeId != null && isLive(t.graphFocusNodeId) ? t.graphFocusNodeId : null;
    repaired.push({
      ...t,
      containerId: pageId,
      openNodeId: null,
      expandedBlockId,
      graphFocusNodeId,
    });
  }
  if (repaired.length === 0) return null;
  const ids = new Set(repaired.map((t) => t.id));
  const splitTabId =
    saved.splitTabId && ids.has(saved.splitTabId) && repaired.length > 1 ? saved.splitTabId : null;
  const prim = splitTabId ? repaired.filter((t) => t.id !== splitTabId) : repaired;
  if (prim.length === 0) return null;
  const activeTabId =
    ids.has(saved.activeTabId) && saved.activeTabId !== splitTabId ? saved.activeTabId : prim[0].id;
  return {
    tabs: repaired,
    activeTabId,
    splitTabId,
    splitRatio: saved.splitRatio,
  };
}


export function parseNodeIdFromHash(hash: string): number | null {
  const m = hash.trim().match(/^#?\/?node\/(\d+)$/);
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function buildNodeHash(nodeId: number): string {
  return `#node/${nodeId}`;
}

const DEFAULT_EDITOR_MODE_KEY = "trackr:default-editor-mode";

export function loadDefaultEditorMode(): "live" | "source" | "preview" {
  try {
    const raw = localStorage.getItem(DEFAULT_EDITOR_MODE_KEY);
    if (raw === "live" || raw === "source" || raw === "preview") return raw;
  } catch {
    // ignore storage errors
  }
  return "live";
}

export function saveDefaultEditorMode(mode: "live" | "source" | "preview"): void {
  try {
    localStorage.setItem(DEFAULT_EDITOR_MODE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

const SPELLCHECK_STORAGE_KEY = "trackr:editor-spellcheck";
export const SPELLCHECK_CHANGE_EVENT = "trackr:spellcheck-change";

/** Browser spellcheck in the Markdown editor (enabled by default). */
export function loadSpellcheckEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SPELLCHECK_STORAGE_KEY);
    if (raw === "0" || raw === "false") return false;
    if (raw === "1" || raw === "true") return true;
  } catch {
    // ignore storage errors
  }
  return true;
}

export function saveSpellcheckEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SPELLCHECK_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<boolean>(SPELLCHECK_CHANGE_EVENT, { detail: enabled }));
  }
}

const TYPEWRITER_STORAGE_KEY = "trackr:editor-typewriter";
export const TYPEWRITER_CHANGE_EVENT = "trackr:typewriter-change";

/** Keeps the active writing line vertically centered while typing/navigating. */
export function loadTypewriterScrollEnabled(): boolean {
  try {
    const raw = localStorage.getItem(TYPEWRITER_STORAGE_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

export function saveTypewriterScrollEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(TYPEWRITER_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<boolean>(TYPEWRITER_CHANGE_EVENT, { detail: enabled }));
  }
}

const FOCUS_MODE_STORAGE_KEY = "trackr:editor-focus-mode";
export const FOCUS_MODE_CHANGE_EVENT = "trackr:focus-mode-change";

const READABLE_LINE_LENGTH_STORAGE_KEY = "trackr:readable-line-length";
export const READABLE_LINE_LENGTH_CHANGE_EVENT = "trackr:readable-line-length-change";

/** Global readable line length (~740px centered measure when ON, full width when OFF). */
export function loadReadableLineLength(): boolean {
  try {
    const raw = localStorage.getItem(READABLE_LINE_LENGTH_STORAGE_KEY);
    if (raw === "0" || raw === "false") return false;
    if (raw === "1" || raw === "true") return true;
  } catch {
    // ignore storage errors
  }
  return true;
}

export function applyReadableLineLength(enabled: boolean): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.readableWidth = enabled ? "on" : "off";
}

export function saveReadableLineLength(enabled: boolean): void {
  try {
    localStorage.setItem(READABLE_LINE_LENGTH_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  applyReadableLineLength(enabled);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<boolean>(READABLE_LINE_LENGTH_CHANGE_EVENT, { detail: enabled }),
    );
  }
}

/** Active paragraph spotlight: gently dims surrounding paragraphs while writing. */
export function loadFocusModeEnabled(): boolean {
  try {
    const raw = localStorage.getItem(FOCUS_MODE_STORAGE_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

export function saveFocusModeEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(FOCUS_MODE_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<boolean>(FOCUS_MODE_CHANGE_EVENT, { detail: enabled }));
  }
}

const PAGE_FOOTER_LINKS_STORAGE_KEY = "trackr:page-footer-links";
export const PAGE_FOOTER_LINKS_CHANGE_EVENT = "trackr:page-footer-links-change";

/**
 * Show Backlinks, Outgoing Links, Unlinked Mentions, Linked Relations, and Comments
 * inline at the bottom of pages (off by default — use the Right Sidebar Inspector instead).
 */
export function loadShowPageFooterLinks(): boolean {
  try {
    const raw = localStorage.getItem(PAGE_FOOTER_LINKS_STORAGE_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

export function saveShowPageFooterLinks(enabled: boolean): void {
  try {
    localStorage.setItem(PAGE_FOOTER_LINKS_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<boolean>(PAGE_FOOTER_LINKS_CHANGE_EVENT, { detail: enabled }));
  }
}

export type HoverPreviewMode = "always" | "mod" | "off";
const HOVER_PREVIEW_STORAGE_KEY = "trackr:hover-preview-mode";
export const HOVER_PREVIEW_CHANGE_EVENT = "trackr:hover-preview-change";

/**
 * Controls app-wide page hover previews across wikilinks, sidebar items,
 * relation pills, right sidebar links, tabs, breadcrumbs, and collection items.
 * Defaults to "always" (plain hover); "mod" requires holding Ctrl/⌘; "off" disables.
 */
export function loadHoverPreviewMode(): HoverPreviewMode {
  try {
    const raw = localStorage.getItem(HOVER_PREVIEW_STORAGE_KEY);
    if (raw === "mod" || raw === "off" || raw === "always") return raw;
    return "always";
  } catch {
    return "always";
  }
}

export function saveHoverPreviewMode(mode: HoverPreviewMode): void {
  try {
    localStorage.setItem(HOVER_PREVIEW_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<HoverPreviewMode>(HOVER_PREVIEW_CHANGE_EVENT, { detail: mode }));
  }
}

export type EditorFontId = "sans" | "serif" | "mono";
export type EditorLineHeightId = "compact" | "normal" | "airy";

export interface AppearancePrefs {
  editorFont: EditorFontId;
  lineHeight: EditorLineHeightId;
  customCssEnabled: boolean;
  customCss: string;
}

const APPEARANCE_STORAGE_KEY = "trackr:appearance-prefs";

export function loadAppearancePrefs(): AppearancePrefs {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) {
      return { editorFont: "sans", lineHeight: "normal", customCssEnabled: false, customCss: "" };
    }
    const p = JSON.parse(raw) as Partial<AppearancePrefs>;
    return {
      editorFont: p.editorFont === "serif" || p.editorFont === "mono" ? p.editorFont : "sans",
      lineHeight: p.lineHeight === "compact" || p.lineHeight === "airy" ? p.lineHeight : "normal",
      customCssEnabled: Boolean(p.customCssEnabled),
      customCss: typeof p.customCss === "string" ? p.customCss : "",
    };
  } catch {
    return { editorFont: "sans", lineHeight: "normal", customCssEnabled: false, customCss: "" };
  }
}

export function applyAppearancePrefs(prefs: AppearancePrefs): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.editorFont = prefs.editorFont;
  root.dataset.lineHeight = prefs.lineHeight;
  let styleEl = document.getElementById("trackr-custom-css") as HTMLStyleElement | null;
  if (prefs.customCssEnabled && prefs.customCss.trim()) {
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "trackr-custom-css";
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = prefs.customCss;
  } else if (styleEl) {
    styleEl.remove();
  }
}

export function saveAppearancePrefs(prefs: AppearancePrefs): void {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
  applyAppearancePrefs(prefs);
}

/* ============================================================================
 * Obsidian Bookmark Folders, Typed Bookmarks & Saved Workspace Layouts
 * ============================================================================ */

export type BookmarkItemKind = "node" | "page" | "heading" | "block" | "search";

export interface BookmarkFolderItem {
  id: string;
  kind: BookmarkItemKind;
  nodeId?: number;
  /** Optional heading (`#Heading`) or block (`#^block-id`) subpath within `nodeId`. */
  subpath?: string;
  query?: string;
  label?: string;
}

export interface BookmarkFolder {
  id: string;
  name: string;
  collapsed?: boolean;
  items: BookmarkFolderItem[];
}

const BOOKMARK_FOLDERS_KEY = "trackr.bookmarkFolders.v1";
const BOOKMARK_ITEMS_KEY = "trackr.bookmarkItems.v1";
export const BOOKMARKS_CHANGE_EVENT = "trackr:bookmarks-change";

const VALID_BOOKMARK_KINDS = new Set<string>(["node", "page", "heading", "block", "search"]);

function normalizeBookmarkItem(raw: unknown): BookmarkFolderItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id || typeof r.kind !== "string" || !VALID_BOOKMARK_KINDS.has(r.kind)) {
    return null;
  }
  return {
    id: r.id,
    kind: r.kind as BookmarkItemKind,
    nodeId: typeof r.nodeId === "number" ? r.nodeId : undefined,
    subpath: typeof r.subpath === "string" && r.subpath.trim() ? r.subpath.trim() : undefined,
    query: typeof r.query === "string" && r.query.trim() ? r.query.trim() : undefined,
    label: typeof r.label === "string" && r.label.trim() ? r.label.trim() : undefined,
  };
}

function dispatchBookmarksChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BOOKMARKS_CHANGE_EVENT));
  }
}

export function loadBookmarkFolders(): BookmarkFolder[] {
  try {
    const raw = loadVaultItem(BOOKMARK_FOLDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: BookmarkFolder[] = [];
    for (const f of parsed) {
      if (!f || typeof f !== "object" || typeof f.id !== "string" || typeof f.name !== "string" || !Array.isArray(f.items)) {
        continue;
      }
      const items = f.items.map(normalizeBookmarkItem).filter((x: BookmarkFolderItem | null): x is BookmarkFolderItem => x !== null);
      out.push({
        id: f.id,
        name: f.name,
        collapsed: Boolean(f.collapsed),
        items,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveBookmarkFolders(folders: BookmarkFolder[]): void {
  saveVaultItem(BOOKMARK_FOLDERS_KEY, JSON.stringify(folders));
  dispatchBookmarksChanged();
}

export function loadRootBookmarks(): BookmarkFolderItem[] {
  try {
    const raw = loadVaultItem(BOOKMARK_ITEMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeBookmarkItem).filter((x): x is BookmarkFolderItem => x !== null);
  } catch {
    return [];
  }
}

export function saveRootBookmarks(items: BookmarkFolderItem[]): void {
  saveVaultItem(BOOKMARK_ITEMS_KEY, JSON.stringify(items));
  dispatchBookmarksChanged();
}

export function bookmarkMatchesKey(
  item: BookmarkFolderItem,
  cand: Omit<BookmarkFolderItem, "id">,
): boolean {
  const normKind = (k: BookmarkItemKind) => (k === "page" ? "node" : k);
  if (normKind(item.kind) !== normKind(cand.kind)) return false;
  if (cand.kind === "search") {
    return (item.query ?? "").toLowerCase() === (cand.query ?? "").toLowerCase();
  }
  return (
    item.nodeId === cand.nodeId &&
    (item.subpath ?? "").toLowerCase() === (cand.subpath ?? "").toLowerCase()
  );
}

export function addRootBookmark(cand: Omit<BookmarkFolderItem, "id">): BookmarkFolderItem[] {
  const cur = loadRootBookmarks();
  if (cur.some((it) => bookmarkMatchesKey(it, cand))) return cur;
  const next: BookmarkFolderItem[] = [
    ...cur,
    {
      ...cand,
      id: `bm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    },
  ];
  saveRootBookmarks(next);
  return next;
}

export function toggleRootBookmark(cand: Omit<BookmarkFolderItem, "id">): { added: boolean; items: BookmarkFolderItem[] } {
  const cur = loadRootBookmarks();
  const existing = cur.find((it) => bookmarkMatchesKey(it, cand));
  if (existing) {
    const next = cur.filter((it) => it.id !== existing.id);
    saveRootBookmarks(next);
    return { added: false, items: next };
  }
  const next = addRootBookmark(cand);
  return { added: true, items: next };
}

export interface SavedWorkspaceLayout {
  id: string;
  name: string;
  tabs: WorkspaceTab[];
  activeTabId: string;
  splitTabId: string | null;
  splitRatio: number;
  splitOrientation?: "vertical" | "horizontal";
  stackedTabs?: boolean;
  rightSidebarOpen?: boolean;
  savedAt: string;
}

const SAVED_WORKSPACES_KEY = "trackr.savedWorkspaces.v1";

export function loadSavedWorkspaces(): SavedWorkspaceLayout[] {
  try {
    const raw = loadVaultItem(SAVED_WORKSPACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (w): w is SavedWorkspaceLayout =>
        Boolean(w && typeof w === "object" && typeof w.id === "string" && typeof w.name === "string" && Array.isArray(w.tabs)),
    );
  } catch {
    return [];
  }
}

export function saveSavedWorkspaces(layouts: SavedWorkspaceLayout[]): void {
  saveVaultItem(SAVED_WORKSPACES_KEY, JSON.stringify(layouts));
}
