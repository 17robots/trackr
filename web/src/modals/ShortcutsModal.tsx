import { For } from "solid-js";

const SHORTCUT_GROUPS: {
  title: string;
  items: { keys: string[]; desc: string }[];
}[] = [
  {
    title: "Global & Tabs",
    items: [
      { keys: ["⌘", "O"], desc: "Quick Open pages, hubs, collections & canvases (Alt+1–5 filter · ⌘↵ tab · ⇧↵ split)" },
      { keys: ["⌘", "P"], desc: "Command Palette (last-used command pinned on top · ↵ repeats)" },
      { keys: ["⌘", "J"], desc: "Quick Capture / Create Page, Hub, Canvas or Template (Alt+L dest · Alt+T template)" },
      { keys: ["Alt", "M"], desc: "Move / Assign open note or item to any Collection (Base) or Hub" },
      { keys: ["Alt", "L"], desc: "Toggle active node between Layout Hub view and Page view" },
      { keys: ["Alt", "N"], desc: "Instant New Page (then Alt+M to file into a Collection)" },
      { keys: ["Alt", "D"], desc: "Open Today's Daily Note" },
      { keys: ["⌘", "\\"], desc: "Toggle Sidebar (use filter box at top to narrow pages)" },
      { keys: ["Alt", "0"], desc: "Focus Sidebar (↑↓ move · ←→ expand · ↵ open · Del delete)" },
      { keys: ["Alt", "1", "–", "9"], desc: "Jump to Tab 1–9 (Alt+[ / Alt+] cycle tabs · Alt+Shift+[ / ] history)" },
      { keys: ["Alt", "\\"], desc: "Jump focus between Left ↔ Right Split Panes (Alt+S split · Alt+Shift+S swap)" },
      { keys: ["T", "/", "Alt+T"], desc: "Open new blank tab (works on Pages & Hubs)" },
      { keys: ["W", "/", "Alt+W"], desc: "Close active split pane or current tab (opens a blank tab if last)" },
      { keys: ["Alt", "⇧", "T"], desc: "Reopen last closed tab (or right-click any tab for tab actions)" },
      { keys: ["⌘", "Z"], desc: "Undo / ⌘⇧Z Redo" },
      { keys: ["⌘", ","], desc: "Settings for selected item / collection / container" },
      { keys: ["⌘", "⇧", ","], desc: "Trackr Settings (theme, size, servers)" },
      { keys: ["⌘", "."], desc: "Toggle Dark / Light theme" },
      { keys: ["Esc"], desc: "Step out one level: collection → its block or card → text → close page or peek" },
      { keys: [":", "W"], desc: "Save (Vim mode) · also works with a collection or nothing focused" },
    ],
  },
  {
    title: "Container Canvas",
    items: [
      { keys: ["↑", "↓"], desc: "Move through title, properties, page text & blocks (or j / k · with nothing focused, starts at the top)" },
      { keys: ["⇧", "R"], desc: "Rename the page or hub title (or k up to the title, then ↵)" },
      { keys: ["P"], desc: "Show / hide properties (or → from “+ Add property” to the Hide button, then ↵)" },
      { keys: ["⇧", "G"], desc: "Jump to the bottom (last block, else page text end) · gg back to the top" },
      { keys: ["⇧", "T"], desc: "Jump directly to the Container's Markdown text part" },
      { keys: ["←", "→"], desc: "Move across columns (← at the start of a row collapses a block · ↵ or Z expands it)" },
      { keys: ["↵"], desc: "Enter Collection / Open Doc / Toggle Section" },
      { keys: ["⇧", "↵"], desc: "Open focused Collection full-page" },
      { keys: ["⌘", "⇧", "↵"], desc: "Open focused Collection / block in new tab" },
      { keys: ["Alt", "↑", "↓"], desc: "Move block into adjacent row (or Alt+k/j)" },
      { keys: ["Alt", "←", "→"], desc: "Move across columns / add split column (or Alt+h/l)" },
      { keys: ["Alt", "⇧", "L"], desc: "Switch between Page view and Container / Layout view" },
      { keys: ["/"], desc: "Quick Insert (inserts into focused Section if one is selected)" },
      { keys: ["⇧", "O"], desc: "Add Container block (⇧C Collection · ⇧D Doc · ⇧B Button · ⇧H Hoist)" },
      { keys: ["Del"], desc: "Remove focused block (undoable)" },
      { keys: ["⌫"], desc: "Move up to parent Container / exit view" },
    ],
  },
  {
    title: "Collections (Table · Cards · Board · List · Cal · Timeline · Tracker · Chart)",
    items: [
      { keys: ["↑", "↓"], desc: "Move rows / Card rows / Calendar weeks / Timeline items (past the first or last row, moves on to the block or text around it)" },
      { keys: ["←", "→"], desc: "Move Table properties / List chips / Cards / Board cols / Cal & Tracker days" },
      { keys: ["Tab"], desc: "Cycle properties inside focused Card / Board / Table / List" },
      { keys: ["↵"], desc: "Edit focused cell / property inline (or toggle Checkbox / Tracker)" },
      { keys: ["⌘", "↵"], desc: "Open focused item (Ctrl+Enter — works from any cell or view)" },
      { keys: ["⇧", "↵"], desc: "Open whole Collection full-page" },
      { keys: ["⌘", "⇧", "↵"], desc: "Open whole Collection in a new tab" },
      { keys: ["Alt", "←", "→"], desc: "Reorder Table column (Alt+h/l), move Board card, nudge Timeline/Calendar" },
      { keys: ["⇧", "W"], desc: "Toggle Collection default Page width (Standard / Full)" },
      { keys: ["[", "]"], desc: "Calendar previous / next month (PageUp/PageDown · { / } for year)" },
      { keys: ["⌘", "C", "/", "X", "/", "V"], desc: "Copy, Cut, or Paste focused/selected items (day/column-aware)" },
      { keys: ["/", "F"], desc: "Quick-filter items inline (↵ open top · ↓ browse · Esc clear)" },
      { keys: ["N"], desc: "Add item inline (Shift+N opens full New Entry modal with date/defaults)" },
      { keys: ["P"], desc: "Add property (↑↓ type · ↵ add) · Shift+P columns · Shift+E edit col" },
      { keys: ["/"], desc: "Search Collection (also F or Ctrl+F) · Shift+F Filter (Rules & ƒ Script)" },
      { keys: ["S"], desc: "Multi-level Sort (also Ctrl+S · ↑↓ · ↵ flip/add · Alt+↑↓ order · Del)" },
      { keys: ["T"], desc: "Jump to Today (Calendar & Timeline)" },
      { keys: ["V"], desc: "Cycle saved Views (Shift+V backward)" },
      { keys: ["Alt", "V"], desc: "New View (type a name · ↑↓ type · ↵ add · Esc cancel)" },
      { keys: ["X"], desc: "Select / check focused row" },
      { keys: ["Del"], desc: "Delete focused item" },
      { keys: ["Esc"], desc: "Leave the Collection, back to its block or card (a selected Calendar event steps back to its day first)" },
    ],
  },
  {
    title: "Items, Documents, Peek Cards & Settings",
    items: [
      { keys: ["↑", "↓"], desc: "Move through Title, Properties & Notes (in Reading view, j / k scroll the text)" },
      { keys: ["←", "→"], desc: "Cycle focused Select / Checkbox property" },
      { keys: ["[", "]"], desc: "Previous / next item in Collection (or Alt+←/→)" },
      { keys: ["↵"], desc: "Edit focused Title / Property or focus Notes" },
      { keys: ["I", "A", "O"], desc: "Jump straight into Insert mode (start, end, or new bottom line) · C add checklist" },
      { keys: ["⌘", "F"], desc: "Find in Page (⌘H Find & Replace · ↵ / ⇧↵ step matches)" },
      { keys: ["Alt", "↑", "↓"], desc: "Move line / bullet / task up or down (⌘⇧D duplicates line)" },
      { keys: ["⇧", "T"], desc: "Rename title, also ⇧R (auto-updates [[wikilinks]] across vault)" },
      { keys: ["S"], desc: "Toggle Favorite · P show/hide properties (or → from “+ Add property”, then ↵)" },
      { keys: ["⌘", "↵"], desc: "Expand Peek / Card temporarily to full page" },
      { keys: ["⇧", "W"], desc: "Toggle Standard / Full width on open page or card" },
      { keys: ["1", "2", "3"], desc: "Switch Card / Side / Full Page view (temporary)" },
      { keys: ["⌘", "⇧", "↵"], desc: "Open item in a new tab" },
      { keys: ["⌫"], desc: "Back to Collection / Container (Esc too, once nothing is highlighted)" },
      { keys: ["Del"], desc: "Clear/delete focused Property, Notes, or Item (Shift+Del deletes item)" },
      { keys: ["?"], desc: "Show Keyboard Shortcuts" },
    ],
  },
];

export function ShortcutsModal(props: { onClose: () => void }) {
  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div class="modal" style="max-width: 680px" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <div>
            <h3>Keyboard Shortcuts</h3>
            <div class="muted" style="margin-top: 2px">
              Single-key shortcuts activate whenever you aren't typing in a field (Ctrl works in place of ⌘).
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose}>
            ×
          </button>
        </div>

        <div class="shortcuts-grid">
          <For each={SHORTCUT_GROUPS}>
            {(group) => (
              <div class="shortcut-group">
                <div class="popover-label" style="padding: 0 0 6px">
                  {group.title}
                </div>
                <div class="shortcut-list">
                  <For each={group.items}>
                    {(item) => (
                      <div class="shortcut-row">
                        <span>{item.desc}</span>
                        <span class="shortcut-keys">
                          <For each={item.keys}>
                            {(k) =>
                              k === "–" ? (
                                <span class="muted">–</span>
                              ) : (
                                <kbd class="kbd">{k}</kbd>
                              )
                            }
                          </For>
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}
