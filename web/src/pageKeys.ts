// The keys every page answers to, whatever its view. A text page, a layout
// page and a canvas page each pass their own way of doing these; the key
// meanings stay the same everywhere. The caller has already ruled out typing,
// modifiers and keys its own body owns (a selected block, a focused row).

export interface PageKeyActions {
  /** i / a / o: type into the page's text (start, end, new line). */
  editText: (how: "i" | "a" | "o") => void;
  /** c: add a checklist line to the page's text. */
  addChecklist: () => void;
  /** m: open the model picker; left out when no model can be attached. */
  openModelPicker?: () => void;
  /** [ / ]: show the previous / next sibling page; false when there is none. */
  stepSibling: (delta: -1 | 1) => boolean;
  /** 1 / 2 / 3: peek as a card, side panel or full page; left out where a page can't peek. */
  changeDisplayMode?: (mode: "center" | "side" | "full") => void;
  /** Shift+A or +: add a property. */
  addProperty: () => void;
  /** s or *: pin or unpin the page. */
  togglePin?: () => void;
  /** Shift+T or Shift+R: rename the page. */
  rename: () => void;
  /** Shift+Delete: delete the page. */
  deletePage: () => void;
  /** n: a new child page. */
  newChildPage?: () => void;
  /** u or Backspace: show the parent page. */
  openParent: () => void;
}

/** The page action a key stands for, or null when the key is not a page key. */
export function pageKeyAction(e: Pick<KeyboardEvent, "key" | "shiftKey">): keyof PageKeyActions | null {
  const low = e.key.toLowerCase();
  if (e.key === "Backspace" && !e.shiftKey) return "openParent";
  if (e.key === "Delete") return e.shiftKey ? "deletePage" : null;
  if (e.key === "[" || e.key === "]") return "stepSibling";
  if (e.key === "1" || e.key === "2" || e.key === "3") return "changeDisplayMode";
  if (e.key === "+" || (e.shiftKey && low === "a")) return "addProperty";
  if (e.key === "*") return "togglePin";
  if (e.shiftKey) return low === "t" || low === "r" ? "rename" : null;
  if (low === "i" || low === "a" || low === "o") return "editText";
  if (low === "c") return "addChecklist";
  if (low === "m") return "openModelPicker";
  if (low === "s") return "togglePin";
  if (low === "n") return "newChildPage";
  if (low === "u") return "openParent";
  return null;
}

/** Runs the page action for a key. True when the key was one the page could act on. */
export function runPageKey(e: KeyboardEvent, a: PageKeyActions): boolean {
  const action = pageKeyAction(e);
  if (action === null) return false;
  const handled = (): true => {
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  switch (action) {
    case "editText":
      a.editText(e.key.toLowerCase() as "i" | "a" | "o");
      return handled();
    case "addChecklist":
      a.addChecklist();
      return handled();
    case "openModelPicker":
      if (!a.openModelPicker) return false;
      a.openModelPicker();
      return handled();
    case "stepSibling":
      return a.stepSibling(e.key === "[" ? -1 : 1) ? handled() : false;
    case "changeDisplayMode":
      if (!a.changeDisplayMode) return false;
      a.changeDisplayMode(e.key === "1" ? "center" : e.key === "2" ? "side" : "full");
      return handled();
    case "addProperty":
      a.addProperty();
      return handled();
    case "togglePin":
      if (!a.togglePin) return false;
      a.togglePin();
      return handled();
    case "rename":
      a.rename();
      return handled();
    case "deletePage":
      a.deletePage();
      return handled();
    case "newChildPage":
      if (!a.newChildPage) return false;
      a.newChildPage();
      return handled();
    case "openParent":
      a.openParent();
      return handled();
  }
}

/** Steps through a page's siblings, wrapping at the ends; null when there is nowhere to go. */
export function siblingStep<T extends { id: number }>(list: readonly T[], currentId: number, delta: -1 | 1): T | null {
  if (list.length <= 1) return null;
  const idx = list.findIndex((n) => n.id === currentId);
  if (idx < 0) return null;
  const next = list[(idx + delta + list.length) % list.length];
  return next && next.id !== currentId ? next : null;
}
