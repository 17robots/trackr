// Shared keyboard focus & modal guard helpers used across Trackr views.
import { formatHotkeyDisplay, hotkeyHint } from "./hotkeys";

export function isTextInput(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
    return true;
  }
  if (el.isContentEditable) return true;
  if (el.closest("input, textarea, select")) return true;
  // Embedded collections/containers inside CodeMirror set contenteditable="false"
  // and are interactive views, not text-typing surfaces (native inputs inside them
  // are already caught above).
  if (el.closest(".cm-embed-slot")) return false;
  return Boolean(el.closest("[contenteditable='true'], .cm-editor"));
}

export function hasOpenOverlayBackdrop(): boolean {
  return Boolean(document.querySelector(".modal-backdrop, .peek-backdrop"));
}

export function isInsidePopover(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && Boolean(el.closest(".base-popover"));
}

export function hasActiveTextSelection(): boolean {
  try {
    return Boolean(window.getSelection()?.toString().trim());
  } catch {
    return false;
  }
}

export function isModKey(e: KeyboardEvent | MouseEvent): boolean {
  return e.metaKey || e.ctrlKey;
}

/*
 * Single-key shortcut routing.
 *
 * The app-wide keydown listener runs in the capture phase, before any component
 * sees the key. For single keys (no Ctrl/⌘/Alt) it first resolves which surface
 * owns the key, most specific first, and steps aside when a component owns it:
 *
 *   blocked     typing, a modal or intake form is open, or focus is in a popover
 *   collection  focus is inside a collection, or a collection is expanded / full page
 *   page        a page or a peek is showing: the page owns every key but the
 *               block keys the app runs (Shift+C/D/B/O/H add a block)
 *   none        no page is showing
 *
 * Every page answers to the same page keys (pageKeys.ts) and adds blocks with the
 * same keys, which a text page puts in its text.
 */
type ShortcutScope = "blocked" | "collection" | "page" | "none";

export interface ShortcutFacts {
  typing: boolean;
  overlayOpen: boolean;
  inPopover: boolean;
  focusInCollection: boolean;
  collectionExpanded: boolean;
  fullPageDatabase: boolean;
  pageSurface: boolean;
}

export function resolveShortcutScope(f: ShortcutFacts): ShortcutScope {
  if (f.typing || f.overlayOpen || f.inPopover) return "blocked";
  if (f.focusInCollection || f.collectionExpanded || f.fullPageDatabase) return "collection";
  if (f.pageSurface) return "page";
  return "none";
}

/** The keys every page leaves to the app: Shift+C/D/B/O/H add a block. */
export const BLOCK_ADD_KEYS = new Set(["C", "D", "B", "O", "H"]);

// True when the focused surface handles this single key itself, so the app must not.
// The app handles a few keys before asking (w, t, ?, Backspace); see App's onKeyDown.
export function componentOwnsKey(scope: ShortcutScope, key: string): boolean {
  if (scope === "none") return false;
  if (scope === "page") return !BLOCK_ADD_KEYS.has(key);
  return true;
}

const KBD_FOCUSED_BLOCK =
  ".notion-block.kbd-focused[data-block-id]";

/**
 * The keyboard-focused canvas block in the active pane. With a split view both panes can
 * hold a kbd-focused block; only the active pane's one should receive shortcuts.
 */
export function kbdFocusedBlockEl(): HTMLElement | null {
  const pane = document.querySelector(".canvas-primary-pane.pane-active, .canvas-split-pane.pane-active");
  const el = (pane ?? document).querySelector(KBD_FOCUSED_BLOCK);
  return el instanceof HTMLElement ? el : null;
}

/* --- Single shortcut metadata registry (shared by CommandPalette & ShortcutsModal) --- */

export const COMMAND_SHORTCUTS = {
  get capture() { return hotkeyHint("quickCapture"); },
  get move() { return hotkeyHint("movePage"); },
  get renamePage() { return formatHotkeyDisplay("Shift+R"); },
  togglePin: "*",
  get deletePage() { return formatHotkeyDisplay("Shift+Del"); },
  get daily() { return hotkeyHint("dailyNote"); },
  get toggleReadingMode() { return formatHotkeyDisplay("Mod+E"); },
  get split() { return hotkeyHint("splitView"); },
  splitFocus: "Alt+\\",
  get swapSplit() { return formatHotkeyDisplay("Alt+Shift+S"); },
  get newTab() { return hotkeyHint("newTab"); },
  get closeTab() { return hotkeyHint("closeTab"); },
  get reopenTab() { return hotkeyHint("reopenTab"); },
  get newChildPage() { return hotkeyHint("newPage"); },
  get addCollection() { return formatHotkeyDisplay("Shift+C"); },
  get addPage() { return formatHotkeyDisplay("Shift+D"); },
  get addButton() { return formatHotkeyDisplay("Shift+B"); },
  get addSubtreeCollection() { return formatHotkeyDisplay("Shift+H"); },
  get toggleSidebar() { return hotkeyHint("toggleSidebar"); },
  get toggleRightSidebar() { return hotkeyHint("toggleRightSidebar"); },
  get toggleZenMode() { return hotkeyHint("zenMode"); },
  get appSettings() { return hotkeyHint("appSettings"); },
  get globalSearch() { return hotkeyHint("globalSearch"); },
  get graph() { return hotkeyHint("graph"); },
  get historyBack() { return formatHotkeyDisplay("Mod+Alt+ArrowLeft"); },
  get historyForward() { return formatHotkeyDisplay("Mod+Alt+ArrowRight"); },
  shortcuts: "?",
};

export interface ShortcutGroup {
  title: string;
  items: { keys: string[]; desc: string }[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Global & Tabs",
    items: [
      { keys: ["⌘", "O"], desc: "Quick Open pages, collections & canvases (Alt+1–4 filter · ⌘↵ tab · ⇧↵ split · ⌘N create)" },
      { keys: ["⌘", "P"], desc: "Command Palette (last-used command pinned on top · ↵ repeats)" },
      { keys: ["⌘", "J"], desc: "Quick Capture: a Text, Canvas or Collection page (Alt+L dest · Alt+T template)" },
      { keys: ["⌘", "N"], desc: "New document in a new tab (works anywhere, never overwrites the current tab)" },
      { keys: ["⌘", "⇧", "O"], desc: "Jump to any heading or embedded section on the current page (also gs)" },
      { keys: ["⌘", "D"], desc: "Open Today's Daily Note" },
      { keys: ["⌘", "M"], desc: "Move the open page under another page or into a collection" },
      { keys: ["⌘", "\\"], desc: "Toggle Left Sidebar (Alt+0 or ⌘⇧0 to focus sidebar · ↑↓ move · ←→ expand · ↵ open)" },
      { keys: ["⌘", "⇧", "\\"], desc: "Toggle Right Sidebar Inspector (Outline, Backlinks, Relations, Local Graph, Comments)" },
      { keys: ["Alt", "Z"], desc: "Toggle Focus / Zen Mode (hides sidebar & tab bar for distraction-free writing)" },
      { keys: ["⌘", "T"], desc: "Open new blank tab (⌘⇧T reopen closed tab · T on pages)" },
      { keys: ["⌘", "W"], desc: "Close active split pane or current tab (W on pages)" },
      { keys: ["⌘", "1", "–", "9"], desc: "Jump to Tab 1–9 (Ctrl+Tab / ⌘⇧[ ] cycle tabs · ⌘Alt+←/→ history)" },
      { keys: ["⌘", "⇧", "S"], desc: "Toggle Split View (Alt+S alias · Alt+\\ switch pane · Alt+⇧S swap panes)" },
      { keys: ["⌘", "Z"], desc: "Undo / ⌘⇧Z Redo" },
      { keys: ["⌘", ","], desc: "Settings for the selected collection or page" },
      { keys: ["⌘", "⇧", ","], desc: "Trackr Settings (theme, size, servers)" },
      { keys: ["⌘", "."], desc: "Toggle Dark / Light theme" },
      { keys: ["Esc"], desc: "Step out one level: collection → its block or card → text; closes a peek, never leaves the page" },
      { keys: [":", "W"], desc: "Save (Vim mode) · also works with a collection or nothing focused" },
    ],
  },
  {
    title: "Every page",
    items: [
      { keys: ["I", "A", "O"], desc: "Edit the text: start, end or a new last line" },
      { keys: ["C"], desc: "Add a checklist line" },
      { keys: ["N"], desc: "New child page, then open it (a text or canvas page links to it with a [[link]]); on a collection page, a new row named in place" },
      { keys: ["M"], desc: "Pick the page's models" },
      { keys: ["[", "]"], desc: "Previous / next sibling page (in its collection, else in the sidebar)" },
      { keys: ["1", "2", "3"], desc: "Peek over the parent: Card / Side / Full page" },
      { keys: ["⇧", "A"], desc: "Add a property (also +)" },
      { keys: ["S"], desc: "Pin to Favorites (also *)" },
      { keys: ["⇧", "R"], desc: "Rename the page (also ⇧T · updates [[wikilinks]] across the vault)" },
      { keys: ["⇧", "Del"], desc: "Delete the page (asks first when it has child pages or blocks)" },
      { keys: ["⌘", "⇧", "↵"], desc: "Open the page in a new tab" },
      { keys: ["U"], desc: "Go to the parent page (also ⌫ · a peek closes)" },
      { keys: ["J", "K"], desc: "On a collection page, step into the rows (the keys above act on the page until a row is focused or selected)" },
      { keys: ["↑", "↓"], desc: "Move through title, properties, text & blocks (or j / k); on a canvas page, ↓ past the text gives the diagram its keys and Esc hands them back" },
      { keys: ["P"], desc: "Show / hide properties" },
      { keys: ["⇧", "W"], desc: "Toggle Standard / Full width" },
      { keys: ["⌘", "F"], desc: "Find in Page (⌘H Find & Replace · ↵ / ⇧↵ step matches)" },
      { keys: ["Alt", "↑", "↓"], desc: "Move line / bullet / task up or down, past a whole row (⌘⇧D duplicates line)" },
      { keys: ["Alt", "H", "L"], desc: "Move the paragraph at the cursor into the nearest row as a text column, while the row has room (the cursor goes with it; on a blank line, a new empty text column to type in; not in Vim Insert)" },
      { keys: ["⇧", "C"], desc: "Add a block: ⇧C Collection · ⇧D or ⇧O Page · ⇧B Button · ⇧H Collection of the pages under this one (at the cursor, else at the end of the text)" },
      { keys: ["?"], desc: "Show Keyboard Shortcuts" },
    ],
  },
  {
    title: "Blocks in a page's rows",
    items: [
      { keys: ["⇧", "G"], desc: "Jump to the bottom (last block, else the end of the text) · gg back to the top" },
      { keys: ["J", "K"], desc: "Move through a column's stack, then on past the row (or ↑ ↓)" },
      { keys: ["H", "L"], desc: "Move across a row's columns (or ← →)" },
      { keys: ["Alt", "J", "K"], desc: "Move the selected block down / up: through its stack, onto a row of its own, then past one paragraph or row at a time (or Alt+↓ ↑)" },
      { keys: ["Alt", "H", "L"], desc: "Move the selected block left / right across the columns; a block alone on its row joins the nearest row (or Alt+← →)" },
      { keys: ["Del"], desc: "Delete the selected block or text cell, as its menu's Remove from page / Delete text (asks first when pages or blocks would go with it · ⌘Z, or u in Vim, brings it back with its place); the next one in its column, else the row beside it, is selected" },
      { keys: ["Z", "A"], desc: "Fold or unfold the focused block (also Space)" },
      { keys: ["↵"], desc: "Step into the focused block (Esc steps back out)" },
      { keys: ["¶"], desc: "A text cell moves like a block; alone it leaves the row as plain text · Add text beside from a block's menu (ready to type, Vim in Insert) · an emptied cell stays until deleted" },
    ],
  },
  {
    title: "Collections (Table · Cards · Board · List · Cal · Timeline · Tracker · Chart)",
    items: [
      { keys: ["↑", "↓"], desc: "Move rows / Card rows / Calendar weeks / Timeline rows (past the first or last row, moves on to the block or text around it)" },
      { keys: ["J", "K"], desc: "On a collection page, step into the rows; until a row is focused or selected, N A I O C M S U [ ] 1–3 act on the page" },
      { keys: ["←", "→"], desc: "Move Table properties / List chips / Cards / Board cols / Cal & Tracker days" },
      { keys: ["Tab"], desc: "Cycle properties inside focused Card / Board / Table / List" },
      { keys: ["↵"], desc: "Edit focused cell / property inline (or toggle Checkbox / Tracker)" },
      { keys: ["⌘", "↵"], desc: "Open the focused page (Ctrl+Enter — works from any cell or view)" },
      { keys: ["⇧", "↵"], desc: "Open whole Collection full-page" },
      { keys: ["⌘", "⇧", "↵"], desc: "Open whole Collection in a new tab" },
      { keys: ["Alt", "←", "→"], desc: "Reorder Table column (Alt+h/l), move Board card, nudge Timeline/Calendar" },
      { keys: ["⇧", "W"], desc: "Toggle Collection default Page width (Standard / Full)" },
      { keys: ["[", "]"], desc: "Calendar previous / next month (PageUp/PageDown · { / } for year)" },
      { keys: ["⌘", "C", "/", "X", "/", "V"], desc: "Copy, Cut, or Paste focused/selected pages (day/column-aware)" },
      { keys: ["/", "F"], desc: "Quick-filter rows inline (↵ browse filtered rows · ⌘↵ open top · Esc clear)" },
      { keys: ["N"], desc: "Add a page inline (Shift+N opens the full New page form with date/defaults)" },
      { keys: ["P"], desc: "Properties popup (show/hide, reorder, edit · Shift+E edit focused col)" },
      { keys: ["Alt", "P"], desc: "New Property (type a name · ↑↓ type · ↵ add · Esc cancel)" },
      { keys: ["/"], desc: "Search Collection (also F or Ctrl+F) · Shift+F Filter (Rules & ƒ Script)" },
      { keys: ["S"], desc: "Multi-level Sort (also Ctrl+S · ↑↓ · ↵ flip/add · Alt+↑↓ order · Del)" },
      { keys: ["T"], desc: "Jump to Today (Calendar & Timeline)" },
      { keys: ["V"], desc: "Views popup (↑↓ select · → configure · Alt+↑↓ reorder · Shift+V cycle)" },
      { keys: [",", "Alt+⇧V"], desc: "Configure active view settings directly" },
      { keys: ["Alt", "V"], desc: "New View (type a name · ↑↓ type · ↵ add · Esc cancel)" },
      { keys: ["X"], desc: "Select / check focused row" },
      { keys: ["Del"], desc: "Delete focused page" },
      { keys: ["Esc"], desc: "Leave the Collection, back to its block or card (a selected Calendar event steps back to its day first); on a collection page, back to the page" },
    ],
  },
  {
    title: "Text pages & peeks",
    items: [
      { keys: ["←", "→"], desc: "Cycle focused Select / Checkbox property" },
      { keys: ["↵"], desc: "Edit focused Title / Property or focus the text" },
      { keys: ["⌘", "↵"], desc: "Open a peek as the full page (↵ too, off a property)" },
      { keys: ["i", "a", "o"], desc: "In a peek of a text page: open it and start typing" },
      { keys: ["Alt", "←", "→"], desc: "Previous / next page in its collection" },
      { keys: ["Del"], desc: "Clear the focused property or text (on the title, deletes the page)" },
    ],
  },
];
