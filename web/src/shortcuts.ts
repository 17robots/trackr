// Shared keyboard focus & modal guard helpers used across Trackr views.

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
 *   blocked           typing, a modal or intake form is open, or focus is in a popover
 *   collection        focus is inside a collection, or a collection is expanded / full page
 *   page              a Page or Peek Card is showing
 *   collection-block  a collection block is selected on the Layout canvas
 *   container         the container Layout canvas: app shortcuts apply
 */
type ShortcutScope = "blocked" | "collection" | "page" | "collection-block" | "container";

export interface ShortcutFacts {
  typing: boolean;
  overlayOpen: boolean;
  inPopover: boolean;
  focusInCollection: boolean;
  collectionExpanded: boolean;
  fullPageDatabase: boolean;
  pageSurface: boolean;
  collectionBlockSelected: boolean;
}

export function resolveShortcutScope(f: ShortcutFacts): ShortcutScope {
  if (f.typing || f.overlayOpen || f.inPopover) return "blocked";
  if (f.focusInCollection || f.collectionExpanded || f.fullPageDatabase) return "collection";
  if (f.pageSurface) return "page";
  if (f.collectionBlockSelected) return "collection-block";
  return "container";
}

// A selected collection block owns only n / a / i (with or without Shift);
// its other keys stay container shortcuts.
const COLLECTION_BLOCK_KEYS = new Set(["n", "a", "i"]);

// True when the focused surface handles this single key itself, so the app must not.
// The app handles a few keys before asking (w, t, ?, Backspace); see App's onKeyDown.
export function componentOwnsKey(scope: ShortcutScope, key: string): boolean {
  if (scope === "blocked") return true;
  if (scope === "container") return false;
  if (scope === "collection-block") return COLLECTION_BLOCK_KEYS.has(key.toLowerCase());
  return true;
}

const KBD_FOCUSED_BLOCK =
  ".notion-block.kbd-focused[data-block-id], .canvas-section-child.kbd-focused[data-block-id]";

/**
 * The keyboard-focused canvas block in the active pane. With a split view both panes can
 * hold a kbd-focused block; only the active pane's one should receive shortcuts.
 */
export function kbdFocusedBlockEl(): HTMLElement | null {
  const pane = document.querySelector(".canvas-primary-pane.pane-active, .canvas-split-pane.pane-active");
  const el = (pane ?? document).querySelector(KBD_FOCUSED_BLOCK);
  return el instanceof HTMLElement ? el : null;
}
