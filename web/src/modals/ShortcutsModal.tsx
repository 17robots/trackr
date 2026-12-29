import { createSignal, For, onSettled, Show } from "solid-js";
import { VIEW_TYPES } from "../collectionEngine";
import {
  formatKeyCap,
  formatShortcutText,
  hotkeyKeyCaps,
  isMacPlatform,
  type HotkeyActionId,
} from "../hotkeys";
import { SHORTCUT_GROUPS } from "../shortcuts";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { IconX } from "../Icons";

const DEFAULT_KEYS_TO_HOTKEY_ID: Record<string, HotkeyActionId> = {
  "⌘+O": "quickOpen",
  "⌘+P": "commandPalette",
  "⌘+N": "newPage",
  "⌘+D": "dailyNote",
  "⌘+M": "movePage",
  "⌘+\\": "toggleSidebar",
  "⌘+⇧+\\": "toggleRightSidebar",
  "Alt+Z": "zenMode",
  "⌘+T": "newTab",
  "⌘+W": "closeTab",
  "⌘+⇧+S": "splitView",
  "⌘+⇧+,": "appSettings",
  "⌘+⇧+F": "globalSearch",
  "⌘+⇧+H": "vaultReplace",
  "⌘+⇧+G": "graph",
};

const DEPTH_LADDER = [
  {
    step: "1",
    title: "Start with plain Pages",
    desc: "Write Markdown with live preview, checklists, callouts, Mermaid, math, and [[wikilinks]]. Type / anywhere to insert blocks.",
  },
  {
    step: "2",
    title: "Add a Collection when lists grow",
    desc: "Turn any page or inline block into a Collection. Switch the same data between Table, Board, Calendar, Timeline, Chart, and 12 more views.",
  },
  {
    step: "3",
    title: "Graduate to Models when fields repeat",
    desc: "Open Properties → Save fields as a Model to share typed columns, formulas, and relation rollups across multiple collections.",
  },
  {
    step: "4",
    title: "Automate & publish Reports",
    desc: "Attach 1-click row actions, scheduled or event-driven Automations, OAuth sync recipes, and PDF/HTML/CSV Report Studio templates.",
  },
];

export function ShortcutsModal(props: {
  onClose: () => void;
  onOpenPlayground?: () => void;
}) {
  const [tab, setTab] = createSignal<"shortcuts" | "views">("shortcuts");
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const mac = isMacPlatform();

  return (
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <div
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard Shortcuts and Guide"
        style="max-width: 720px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div>
            <h3>Keyboard Shortcuts &amp; Guide</h3>
            <div class="muted" style="margin-top: 2px">
              {tab() === "shortcuts"
                ? mac
                  ? "Press ⌘ with the keys below (Alt+… fallbacks also work if opened in a browser)."
                  : "Shortcuts use Ctrl on Linux & Windows (Alt+… fallbacks also work if opened in a browser)."
                : "Start simple like Markdown — unlock collections, models, automations, and 17 views as you need them."}
            </div>
          </div>
          <button type="button" class="icon-btn" aria-label="Close" onClick={props.onClose}><IconX size={14} /></button>
        </div>

        <div class="segmented" style="align-self: flex-start; margin-bottom: 4px">
          <button
            type="button"
            class={tab() === "shortcuts" ? "active" : ""}
            onClick={() => setTab("shortcuts")}
          >
            Shortcuts
          </button>
          <button
            type="button"
            class={tab() === "views" ? "active" : ""}
            onClick={() => setTab("views")}
          >
            Views &amp; Setup Guide (17)
          </button>
        </div>

        <Show when={props.onOpenPlayground}>
          <div class="shortcuts-guide-banner">
            <div>
              <strong>Try it hands-on</strong>
              <div class="muted" style="font-size: 12px; margin-top: 2px">
                Spawn a deletable interactive Playground demonstrating Pages, Collections, Models, and Templates live.
              </div>
            </div>
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                props.onClose();
                props.onOpenPlayground?.();
              }}
            >
              ✦ Open Playground
            </button>
          </div>
        </Show>

        <Show when={tab() === "shortcuts"}>
          <div class="shortcuts-grid">
            <For each={SHORTCUT_GROUPS}>
              {(group) => (
                <div class="shortcut-group">
                  <div class="popover-label" style="padding: 0 0 6px">
                    {group.title}
                  </div>
                  <div class="shortcut-list">
                    <For each={group.items}>
                      {(item) => {
                        const effectiveKeys = () => {
                          const actionId = DEFAULT_KEYS_TO_HOTKEY_ID[item.keys.join("+")];
                          return actionId
                            ? hotkeyKeyCaps(actionId, mac)
                            : item.keys.map((k) => formatKeyCap(k, mac));
                        };
                        return (
                        <div class="shortcut-row">
                          <span>{formatShortcutText(item.desc, mac)}</span>
                          <span class="shortcut-keys">
                            <For each={effectiveKeys()}>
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
                        );
                      }}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={tab() === "views"}>
          <div class="views-guide-wrap">
            <div class="popover-label" style="padding: 0 0 6px">
              How to grow your workspace
            </div>
            <div class="guide-ladder-grid">
              <For each={DEPTH_LADDER}>
                {(item) => (
                  <div class="guide-ladder-card">
                    <span class="guide-ladder-step">{item.step}</span>
                    <div>
                      <strong>{item.title}</strong>
                      <div class="muted" style="font-size: 12px; margin-top: 2px; line-height: 1.45">
                        {item.desc}
                      </div>
                    </div>
                  </div>
                )}
              </For>
            </div>

            <div class="popover-label" style="padding: 12px 0 6px">
              All 17 Collection Views (A–Z)
            </div>
            <div class="views-guide-grid">
              <For each={VIEW_TYPES}>
                {(vt) => (
                  <div class="views-guide-card">
                    <span class="views-guide-ico">{vt.icon}</span>
                    <div>
                      <div class="views-guide-title">{vt.label}</div>
                      <div class="views-guide-desc">{vt.description}</div>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
