import { createSignal } from "solid-js";

// Rebindable global keyboard shortcuts registry (persisted in localStorage).

export type HotkeyActionId =
  | "quickOpen"
  | "commandPalette"
  | "dailyNote"
  | "toggleSidebar"
  | "toggleRightSidebar"
  | "splitView"
  | "zenMode"
  | "globalSearch"
  | "vaultReplace"
  | "graph"
  | "newTab"
  | "closeTab"
  | "reopenTab"
  | "newPage"
  | "movePage"
  | "appSettings";

export interface HotkeyActionSpec {
  id: HotkeyActionId;
  label: string;
  defaultCombo: string;
  aliases?: readonly string[];
  keywords: string;
}

export const HOTKEY_ACTIONS: readonly HotkeyActionSpec[] = [
  { id: "quickOpen", label: "Quick Open", defaultCombo: "Mod+O", keywords: "open jump switcher find file page" },
  {
    id: "commandPalette",
    label: "Command Palette",
    defaultCombo: "Mod+P",
    aliases: ["Mod+K"],
    keywords: "commands actions palette",
  },
  { id: "dailyNote", label: "Today's Daily Note", defaultCombo: "Mod+D", keywords: "daily journal today" },
  { id: "toggleSidebar", label: "Toggle Left Sidebar", defaultCombo: "Mod+\\", keywords: "left sidebar explorer tree" },
  { id: "toggleRightSidebar", label: "Toggle Right Sidebar Inspector", defaultCombo: "Mod+Shift+\\", keywords: "right sidebar inspector backlinks outline" },
  { id: "splitView", label: "Toggle Split View", defaultCombo: "Mod+Shift+S", keywords: "split pane side by side half" },
  { id: "zenMode", label: "Toggle Focus / Zen Mode", defaultCombo: "Alt+Z", keywords: "zen focus distraction free" },
  { id: "globalSearch", label: "Global Full-Text Search", defaultCombo: "Mod+Shift+F", keywords: "search find workspace" },
  { id: "vaultReplace", label: "Vault Find & Replace", defaultCombo: "Mod+Shift+H", keywords: "replace refactor vault" },
  { id: "graph", label: "Knowledge Graph", defaultCombo: "Mod+Shift+G", keywords: "graph links map" },
  { id: "newTab", label: "New Tab", defaultCombo: "Mod+T", keywords: "tab blank open" },
  { id: "closeTab", label: "Close Active Split / Tab", defaultCombo: "Mod+W", keywords: "close tab pane" },
  { id: "reopenTab", label: "Reopen Closed Tab", defaultCombo: "Mod+Shift+T", keywords: "reopen undo tab" },
  { id: "newPage", label: "New Page", defaultCombo: "Mod+N", keywords: "new create page child" },
  { id: "movePage", label: "Move Current Page", defaultCombo: "Mod+M", keywords: "move parent reparent" },
  {
    id: "appSettings",
    label: "Trackr Settings",
    defaultCombo: "Mod+,",
    aliases: ["Mod+Shift+,"],
    keywords: "settings preferences config",
  },
];

export type CustomHotkeysMap = Partial<Record<HotkeyActionId, string>>;
export type KeymapPresetId = "default" | "command-k";

const HOTKEYS_STORAGE_KEY = "trackr:custom-hotkeys";
export const HOTKEYS_CHANGE_EVENT = "trackr:hotkeys-change";

/** Detect whether the current hotkeys match the default or Command-K (`Mod+K` everywhere) preset. */
export function detectKeymapPreset(custom: CustomHotkeysMap = currentCustomHotkeys): KeymapPresetId {
  return effectiveCombo("quickOpen", custom) === "Mod+K" ? "command-k" : "default";
}

/** Apply a 1-click keymap preset while preserving unrelated custom shortcuts. */
export function applyKeymapPreset(
  preset: KeymapPresetId,
  current: CustomHotkeysMap = loadCustomHotkeys(),
): CustomHotkeysMap {
  const next: CustomHotkeysMap = { ...current };
  if (preset === "command-k") {
    next.quickOpen = "Mod+K";
  } else {
    delete next.quickOpen;
  }
  saveCustomHotkeys(next);
  return loadCustomHotkeys();
}

const VALID_IDS = new Set<string>(HOTKEY_ACTIONS.map((a) => a.id));

export function loadCustomHotkeys(): CustomHotkeysMap {
  try {
    const raw = localStorage.getItem(HOTKEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: CustomHotkeysMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (VALID_IDS.has(k) && typeof v === "string" && v.trim()) {
        out[k as HotkeyActionId] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCustomHotkeys(next: CustomHotkeysMap): void {
  const cleaned: CustomHotkeysMap = {};
  for (const spec of HOTKEY_ACTIONS) {
    const v = next[spec.id]?.trim();
    if (v && v !== spec.defaultCombo) {
      cleaned[spec.id] = v;
    }
  }
  try {
    if (Object.keys(cleaned).length === 0) {
      localStorage.removeItem(HOTKEYS_STORAGE_KEY);
    } else {
      localStorage.setItem(HOTKEYS_STORAGE_KEY, JSON.stringify(cleaned));
    }
  } catch {
    // ignore storage errors
  }
  syncLiveCustomHotkeys(cleaned);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<CustomHotkeysMap>(HOTKEYS_CHANGE_EVENT, { detail: cleaned }));
  }
}

let currentCustomHotkeys: CustomHotkeysMap = loadCustomHotkeys();
const [hotkeyVersion, setHotkeyVersion] = createSignal(0);

function syncLiveCustomHotkeys(next: CustomHotkeysMap): void {
  currentCustomHotkeys = next;
  setHotkeyVersion((v) => v + 1);
}

if (typeof window !== "undefined") {
  window.addEventListener(HOTKEYS_CHANGE_EVENT, (ev: Event) => {
    const detail = (ev as CustomEvent<CustomHotkeysMap>).detail;
    syncLiveCustomHotkeys(detail && typeof detail === "object" ? detail : loadCustomHotkeys());
  });
  window.addEventListener("storage", (ev: StorageEvent) => {
    if (ev.key === HOTKEYS_STORAGE_KEY) {
      syncLiveCustomHotkeys(loadCustomHotkeys());
    }
  });
}

/** True when running on macOS / iOS where ⌘ and ⇧ are standard key glyphs. */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const platform = uaData?.platform || navigator.platform || "";
  if (platform) return /mac|iphone|ipad|ipod/i.test(platform);
  const ua = navigator.userAgent || "";
  return /macintosh|mac os x|iphone|ipad|ipod/i.test(ua);
}

/** Reactive formatted hotkey label (e.g. `⌘O` on macOS, `Ctrl+O` on Linux/Windows) that updates live whenever a hotkey is rebound. */
export function hotkeyHint(id: HotkeyActionId, mac = isMacPlatform()): string {
  hotkeyVersion();
  return formatHotkeyDisplay(effectiveCombo(id, currentCustomHotkeys), mac);
}

/** Format a single key cap segment for OS-aware display (`⌘`/`Ctrl`, `⇧`/`Shift`, arrows). */
export function formatKeyCap(part: string, mac = isMacPlatform()): string {
  if (part === "Mod" || part === "⌘") return mac ? "⌘" : "Ctrl";
  if (part === "Shift" || part === "⇧") return mac ? "⇧" : "Shift";
  if (part === "ArrowLeft") return "←";
  if (part === "ArrowRight") return "→";
  if (part === "ArrowUp") return "↑";
  if (part === "ArrowDown") return "↓";
  if (part.includes("⌘") || part.includes("⇧") || part.includes("Mod+") || part.includes("Shift+")) {
    return formatShortcutText(part, mac);
  }
  return part;
}

/** Format shortcut hints embedded inside prose descriptions for the current OS. */
export function formatShortcutText(text: string, mac = isMacPlatform()): string {
  if (mac) {
    return text
      .replace(/\bMod\+/g, "⌘")
      .replace(/\bShift\+/g, "⇧");
  }
  return text
    .replace(/\bMod\+Shift\+/g, "Ctrl+Shift+")
    .replace(/\bMod\+Alt\+/g, "Ctrl+Alt+")
    .replace(/\bMod\+/g, "Ctrl+")
    .replace(/⌘⇧/g, "Ctrl+Shift+")
    .replace(/⌘Alt\+/g, "Ctrl+Alt+")
    .replace(/⌘/g, "Ctrl+")
    .replace(/Alt\+⇧/g, "Alt+Shift+")
    .replace(/⇧(?=[A-Za-z0-9↵\\,\[\]])/g, "Shift+");
}

/** Reactive key cap segments (e.g. `["⌘", "⇧", "F"]` on macOS or `["Ctrl", "Shift", "F"]` on Linux/Windows) for ShortcutsModal display. */
export function hotkeyKeyCaps(id: HotkeyActionId, mac = isMacPlatform()): string[] {
  hotkeyVersion();
  const combo = effectiveCombo(id, currentCustomHotkeys);
  if (!combo) return [];
  return combo.split("+").map((part) => formatKeyCap(part, mac));
}

function normalizeEventKey(e: KeyboardEvent): string | null {
  const code = e.code || "";
  if (code.startsWith("Key") && code.length === 4) return code.slice(3).toUpperCase();
  if (code.startsWith("Digit") && code.length === 6) return code.slice(5);
  if (code === "Backslash") return "\\";
  if (code === "Slash") return "/";
  if (code === "Comma") return ",";
  if (code === "Period") return ".";
  if (code === "BracketLeft") return "[";
  if (code === "BracketRight") return "]";
  if (code === "Semicolon") return ";";
  if (code === "Quote") return "'";
  if (code === "Minus") return "-";
  if (code === "Equal") return "=";
  if (code === "Backquote") return "`";

  const key = e.key || "";
  if (["Control", "Meta", "Shift", "Alt", "OS", "Dead", "Process"].includes(key)) return null;
  if (key === "|") return "\\";
  if (key === "<") return ",";
  if (key === ">") return ".";
  if (key === "{") return "[";
  if (key === "}") return "]";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

/** Serialize a keyboard event into a canonical combo string like `Mod+Shift+S` or `Alt+Z`. */
export function serializeHotkeyEvent(e: KeyboardEvent): string | null {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod && !e.altKey) return null;
  const key = normalizeEventKey(e);
  if (!key) return null;
  const parts: string[] = [];
  if (mod) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

/** Format a canonical combo string (`Mod+Shift+\\`) into OS-aware notation (`⌘⇧\\` on macOS, `Ctrl+Shift+\\` on Linux/Windows). */
export function formatHotkeyDisplay(combo: string, mac = isMacPlatform()): string {
  const formatted = mac
    ? combo
        .replace(/\bMod\+/g, "⌘")
        .replace(/\bShift\+/g, "⇧")
        .replace(/\bAlt\+/g, "Alt+")
    : combo
        .replace(/\bMod\+/g, "Ctrl+")
        .replace(/\bShift\+/g, "Shift+")
        .replace(/\bAlt\+/g, "Alt+");
  return formatted
    .replace(/ArrowLeft/g, "←")
    .replace(/ArrowRight/g, "→")
    .replace(/ArrowUp/g, "↑")
    .replace(/ArrowDown/g, "↓");
}

export function effectiveCombo(id: HotkeyActionId, custom: CustomHotkeysMap): string {
  const override = custom[id];
  if (override) return override;
  const spec = HOTKEY_ACTIONS.find((a) => a.id === id);
  return spec?.defaultCombo ?? "";
}

/** Return the active shortcut plus any default aliases (e.g. `Mod+K` for Command Palette, `Mod+Shift+,` for Settings). */
export function effectiveCombos(id: HotkeyActionId, custom: CustomHotkeysMap = currentCustomHotkeys): string[] {
  const override = custom[id];
  if (override) return [override];
  const spec = HOTKEY_ACTIONS.find((a) => a.id === id);
  if (!spec) return [];
  return [spec.defaultCombo, ...(spec.aliases ?? [])];
}

/** Find any conflicting action IDs sharing the same effective combo. */
export function findHotkeyConflicts(custom: CustomHotkeysMap): Map<string, HotkeyActionId[]> {
  const byCombo = new Map<string, HotkeyActionId[]>();
  for (const spec of HOTKEY_ACTIONS) {
    const combo = effectiveCombo(spec.id, custom);
    if (!combo) continue;
    const arr = byCombo.get(combo) ?? [];
    arr.push(spec.id);
    byCombo.set(combo, arr);
  }
  const conflicts = new Map<string, HotkeyActionId[]>();
  for (const [combo, ids] of byCombo) {
    if (ids.length > 1) conflicts.set(combo, ids);
  }
  return conflicts;
}
