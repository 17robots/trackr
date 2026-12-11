import { For } from "solid-js";

const SHORTCUT_GROUPS: {
  title: string;
  items: { keys: string[]; desc: string }[];
}[] = [
  {
    title: "Global & Tabs",
    items: [
      { keys: ["⌘", "O"], desc: "Quick Open pages, collections & canvases (Alt+1–5 filter · ⌘↵ tab · ⇧↵ split)" },
      { keys: ["⌘", "P"], desc: "Command Palette (last-used command pinned on top · ↵ repeats)" },
      { keys: ["⌘", "J"], desc: "Quick Capture: a Text, Canvas or Collection page (Alt+L dest · Alt+T template)" },
      { keys: ["Alt", "M"], desc: "Move the open page under another page or into a collection" },
      { keys: ["Alt", "N"], desc: "New child page of the open page (a top-level page with none open)" },
      { keys: ["Alt", "D"], desc: "Open Today's Daily Note" },
      { keys: ["⌘", "\\"], desc: "Toggle Sidebar (use filter box at top to narrow pages)" },
      { keys: ["Alt", "0"], desc: "Focus Sidebar (↑↓ move · ←→ expand · ↵ open · Del delete)" },
      { keys: ["Alt", "1", "–", "9"], desc: "Jump to Tab 1–9 (Alt+[ / Alt+] cycle tabs · Alt+Shift+[ / ] history)" },
      { keys: ["Alt", "\\"], desc: "Jump focus between Left ↔ Right Split Panes (Alt+S split · Alt+Shift+S swap)" },
      { keys: ["T", "/", "Alt+T"], desc: "Open new blank tab (works on Pages)" },
      { keys: ["W", "/", "Alt+W"], desc: "Close active split pane or current tab (opens a blank tab if last)" },
      { keys: ["Alt", "⇧", "T"], desc: "Reopen last closed tab (or right-click any tab for tab actions)" },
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
      { keys: ["/", "F"], desc: "Quick-filter rows inline (↵ open top · ↓ browse · Esc clear)" },
      { keys: ["N"], desc: "Add a page inline (Shift+N opens the full New page form with date/defaults)" },
      { keys: ["P"], desc: "Add property (↑↓ type · ↵ add) · Shift+P columns · Shift+E edit col" },
      { keys: ["/"], desc: "Search Collection (also F or Ctrl+F) · Shift+F Filter (Rules & ƒ Script)" },
      { keys: ["S"], desc: "Multi-level Sort (also Ctrl+S · ↑↓ · ↵ flip/add · Alt+↑↓ order · Del)" },
      { keys: ["T"], desc: "Jump to Today (Calendar & Timeline)" },
      { keys: ["V"], desc: "Cycle saved Views (Shift+V backward)" },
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
