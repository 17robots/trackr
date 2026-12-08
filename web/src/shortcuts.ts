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
