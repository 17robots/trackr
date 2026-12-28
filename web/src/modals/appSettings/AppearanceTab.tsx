import { For, Show, createSignal, onSettled } from "solid-js";
import { IconClock, IconKeyboard } from "../../Icons";
import { loadRemindersEnabled, saveRemindersEnabled } from "../../app/reminders";
import {
  applyKeymapPreset,
  detectKeymapPreset,
  effectiveCombo,
  findHotkeyConflicts,
  formatHotkeyDisplay,
  HOTKEY_ACTIONS,
  hotkeyHint,
  loadCustomHotkeys,
  saveCustomHotkeys,
  serializeHotkeyEvent,
  type CustomHotkeysMap,
  type HotkeyActionId,
  type KeymapPresetId,
} from "../../hotkeys";
import {
  loadAppearancePrefs,
  loadDailyNotesEnabled,
  loadHoverPreviewMode,
  loadReadableLineLength,
  loadShowPageFooterLinks,
  loadSpellcheckEnabled,
  loadTypewriterScrollEnabled,
  READABLE_LINE_LENGTH_CHANGE_EVENT,
  saveAppearancePrefs,
  saveDailyNotesEnabled,
  saveHoverPreviewMode,
  saveReadableLineLength,
  saveShowPageFooterLinks,
  saveSpellcheckEnabled,
  saveTypewriterScrollEnabled,
  THEMES,
  type AppearancePrefs,
  type EditorFontId,
  type EditorLineHeightId,
  type HoverPreviewMode,
  type ScaleId,
  type ThemeId,
} from "../../workspacePrefs";
import type { ShowItemFn } from "./types";

export interface AppearanceTabProps {
  theme: ThemeId;
  scale: ScaleId;
  vimMode: boolean;
  onSelectTheme: (id: ThemeId) => void;
  onSelectScale: (scale: ScaleId) => void;
  onSetVimMode: (enabled: boolean) => void;
  showItem: ShowItemFn;
}

export function AppearanceTab(props: AppearanceTabProps) {
  return (
    <>
      <Show when={props.showItem("general", "theme appearance dark light color palette")}>
        <div class="field">
          <label><span>Theme</span></label>
          <div class="theme-grid">
            <For each={THEMES}>
              {(t) => (
                <button
                  type="button"
                  class={props.theme === t.id ? "theme-swatch active" : "theme-swatch"}
                  onClick={() => props.onSelectTheme(t.id)}
                >
                  <span
                    class="theme-dot"
                    style={{
                      background: `linear-gradient(135deg, ${t.bg} 50%, ${t.accent} 50%)`,
                    }}
                  />
                  <span>{t.label}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show when={props.showItem("general", "interface size scale compact normal large font zoom")}>
        <div class="field">
          <label><span>Interface Size</span></label>
          <div class="segmented" style="width: 100%; justify-content: space-between">
            <button
              type="button"
              style="flex: 1"
              class={props.scale === "compact" ? "active" : ""}
              onClick={() => props.onSelectScale("compact")}
            >
              Compact
            </button>
            <button
              type="button"
              style="flex: 1"
              class={props.scale === "comfortable" ? "active" : ""}
              onClick={() => props.onSelectScale("comfortable")}
            >
              Normal
            </button>
            <button
              type="button"
              style="flex: 1"
              class={props.scale === "spacious" ? "active" : ""}
              onClick={() => props.onSelectScale("spacious")}
            >
              Large
            </button>
          </div>
        </div>
      </Show>

      <Show when={props.showItem("general", "typography font serif mono line height custom css snippet appearance")}>
        {(() => {
          const [ap, setAp] = createSignal<AppearancePrefs>(loadAppearancePrefs());
          const patchAp = (patch: Partial<AppearancePrefs>) => {
            const next = { ...ap(), ...patch };
            setAp(next);
            saveAppearancePrefs(next);
          };
          return (
            <>
              <div class="field">
                <label>
                  <span>Editor Font</span>
                  <span class="muted">{ap().editorFont}</span>
                </label>
                <div class="segmented" style="width: 100%; justify-content: space-between">
                  {(
                    [
                      { id: "sans", label: "Sans" },
                      { id: "serif", label: "Serif" },
                      { id: "mono", label: "Mono" },
                    ] as Array<{ id: EditorFontId; label: string }>
                  ).map((opt) => (
                    <button
                      type="button"
                      style="flex: 1"
                      class={ap().editorFont === opt.id ? "active" : ""}
                      onClick={() => patchAp({ editorFont: opt.id })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div class="field">
                <label>
                  <span>Editor Line Spacing</span>
                  <span class="muted">{ap().lineHeight}</span>
                </label>
                <div class="segmented" style="width: 100%; justify-content: space-between">
                  {(
                    [
                      { id: "compact", label: "Compact" },
                      { id: "normal", label: "Normal" },
                      { id: "airy", label: "Airy" },
                    ] as Array<{ id: EditorLineHeightId; label: string }>
                  ).map((opt) => (
                    <button
                      type="button"
                      style="flex: 1"
                      class={ap().lineHeight === opt.id ? "active" : ""}
                      onClick={() => patchAp({ lineHeight: opt.id })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div class="field">
                <label>
                  <span>Custom CSS Snippet</span>
                  <button
                    type="button"
                    class={ap().customCssEnabled ? "btn compact primary" : "btn compact"}
                    onClick={() => patchAp({ customCssEnabled: !ap().customCssEnabled })}
                  >
                    {ap().customCssEnabled ? "Enabled" : "Disabled"}
                  </button>
                </label>
                <textarea
                  class="input settings-css-textarea"
                  rows={4}
                  placeholder="/* Example: .page-title-input { letter-spacing: -0.02em; } */"
                  value={ap().customCss}
                  onInput={(e) => patchAp({ customCss: e.currentTarget.value })}
                />
                <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                  Applied live to this workspace when enabled. Stored locally in your browser/desktop profile.
                </div>
              </div>
            </>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "hotkeys shortcuts keybindings rebind custom keyboard keymap preset default command-k")}>
        {(() => {
          const [customMap, setCustomMap] = createSignal<CustomHotkeysMap>(loadCustomHotkeys());
          const [recordingId, setRecordingId] = createSignal<HotkeyActionId | null>(null);
          const [hkFilter, setHkFilter] = createSignal("");
          const activePreset = (): KeymapPresetId => detectKeymapPreset(customMap());
          const selectPreset = (preset: KeymapPresetId) => {
            setCustomMap(applyKeymapPreset(preset, customMap()));
            setRecordingId(null);
          };
          const conflicts = () => findHotkeyConflicts(customMap());
          const visibleActions = () => {
            const q = hkFilter().trim().toLowerCase();
            if (!q) return HOTKEY_ACTIONS;
            return HOTKEY_ACTIONS.filter(
              (a) => a.label.toLowerCase().includes(q) || a.keywords.includes(q),
            );
          };
          const updateHotkey = (id: HotkeyActionId, combo: string | null) => {
            const next = { ...customMap() };
            if (!combo) delete next[id];
            else next[id] = combo;
            saveCustomHotkeys(next);
            setCustomMap(loadCustomHotkeys());
          };
          return (
            <>
              <div class="field" data-testid="keymap-preset-field">
                <label>
                  <span>Keymap Preset</span>
                  <span class="muted">
                    {activePreset() === "command-k" ? "Command-K" : "Default"}
                  </span>
                </label>
                <div class="segmented" style="width: 100%; justify-content: space-between">
                  <button
                    type="button"
                    style="flex: 1"
                    class={activePreset() === "default" ? "active" : ""}
                    onClick={() => selectPreset("default")}
                  >
                    Default ({formatHotkeyDisplay("Mod+O")} / {formatHotkeyDisplay("Mod+P")},{" "}
                    {formatHotkeyDisplay("Mod+K")} link)
                  </button>
                  <button
                    type="button"
                    style="flex: 1"
                    class={activePreset() === "command-k" ? "active" : ""}
                    onClick={() => selectPreset("command-k")}
                  >
                    Command-K ({formatHotkeyDisplay("Mod+K")} everywhere,{" "}
                    {formatHotkeyDisplay("Mod+Shift+K")} link)
                  </button>
                </div>
                <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                  {activePreset() === "command-k"
                    ? `${formatHotkeyDisplay("Mod+K")} opens Quick Open everywhere (including inside the editor); use ${formatHotkeyDisplay("Mod+Shift+K")} to insert a Markdown link.`
                    : `${formatHotkeyDisplay("Mod+K")} inserts a Markdown link inside the editor and opens Quick Open everywhere else.`}
                </div>
              </div>

              <div class="field">
                <label>
                  <span>Custom Hotkeys</span>
                  <Show when={Object.keys(customMap()).length > 0}>
                    <button
                      type="button"
                      class="btn compact"
                      onClick={() => {
                        saveCustomHotkeys({});
                        setCustomMap({});
                        setRecordingId(null);
                      }}
                    >
                      Reset all
                    </button>
                  </Show>
                </label>
                <input
                  type="search"
                  class="input compact"
                  placeholder="Filter actions (e.g. split, sidebar, capture)…"
                  value={hkFilter()}
                  onInput={(e) => setHkFilter(e.currentTarget.value)}
                  style="margin-bottom: 6px"
                />
                <div class="settings-hotkeys-list">
                  <For each={visibleActions()}>
                    {(spec) => {
                      const combo = () => effectiveCombo(spec.id, customMap());
                      const isCustom = () => Boolean(customMap()[spec.id]);
                      const isRec = () => recordingId() === spec.id;
                      const hasConflict = () => (conflicts().get(combo())?.length ?? 0) > 1;
                      return (
                        <div class={hasConflict() ? "settings-hotkey-row is-conflict" : "settings-hotkey-row"}>
                          <span class="settings-hotkey-label">
                            {spec.label}
                            <Show when={hasConflict()}>
                              <span class="settings-hotkey-warn" title="Conflicts with another shortcut">
                                ⚠ conflict
                              </span>
                            </Show>
                          </span>
                          <div class="settings-hotkey-controls">
                            <button
                              type="button"
                              data-hotkey-recorder="true"
                              class={isRec() ? "settings-hotkey-btn recording" : isCustom() ? "settings-hotkey-btn custom" : "settings-hotkey-btn"}
                              title={isRec() ? "Press a modifier + key combo (Esc to cancel)" : "Click to rebind"}
                              onClick={() => setRecordingId(isRec() ? null : spec.id)}
                              onKeyDown={(e) => {
                                if (!isRec()) return;
                                e.preventDefault();
                                e.stopPropagation();
                                if (e.key === "Escape") {
                                  setRecordingId(null);
                                  return;
                                }
                                const serialized = serializeHotkeyEvent(e);
                                if (serialized) {
                                  updateHotkey(spec.id, serialized);
                                  setRecordingId(null);
                                }
                              }}
                            >
                              {isRec() ? "Press keys…" : formatHotkeyDisplay(combo())}
                            </button>
                            <Show when={isCustom()}>
                              <button
                                type="button"
                                class="icon-btn"
                                title={`Reset to ${formatHotkeyDisplay(spec.defaultCombo)}`}
                                onClick={() => updateHotkey(spec.id, null)}
                              >
                                ↺
                              </button>
                            </Show>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </div>
                <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                  Click any shortcut, then press a modifier + key combination (e.g. Ctrl/⌘+Shift+S).
                </div>
              </div>
            </>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "editor keybindings vim mode keyboard standard")}>
        <div class="field">
          <label>
            <span>Editor Keybindings</span>
            <span class="muted">{props.vimMode ? "Vim active globally" : "Standard"}</span>
          </label>
          <div class="segmented" style="width: 100%; justify-content: space-between">
            <button
              type="button"
              style="flex: 1"
              class={!props.vimMode ? "active" : ""}
              onClick={() => props.onSetVimMode(false)}
            >
              Standard
            </button>
            <button
              type="button"
              style="flex: 1"
              class={props.vimMode ? "active" : ""}
              onClick={() => props.onSetVimMode(true)}
            >
              <IconKeyboard size={13} /> Vim Mode
            </button>
          </div>
          <div class="muted" style="font-size: 11.5px; margin-top: 4px">
            Applies universally across all pages and inline editors (<code>:w</code> saves).
          </div>
        </div>
      </Show>

      <Show when={props.showItem("general", "spellcheck spelling grammar autocorrect editor")}>
        {(() => {
          const [spellOn, setSpellOn] = createSignal(loadSpellcheckEnabled());
          const setSpell = (next: boolean) => {
            saveSpellcheckEnabled(next);
            setSpellOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Editor Spellcheck</span>
                <span class="muted">{spellOn() ? "Enabled" : "Off"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={spellOn() ? "active" : ""}
                  onClick={() => setSpell(true)}
                >
                  On
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!spellOn() ? "active" : ""}
                  onClick={() => setSpell(false)}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Uses your browser&apos;s native spellcheck and right-click suggestions inside the Markdown editor.
              </div>
            </div>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "readable line length width measure narrow wide editor layout")}>
        {(() => {
          const [readableOn, setReadableOn] = createSignal(loadReadableLineLength());
          onSettled(() => {
            const onChange = (ev: Event) => {
              const next = (ev as CustomEvent<boolean>).detail;
              setReadableOn(typeof next === "boolean" ? next : loadReadableLineLength());
            };
            window.addEventListener(READABLE_LINE_LENGTH_CHANGE_EVENT, onChange);
            return () => window.removeEventListener(READABLE_LINE_LENGTH_CHANGE_EVENT, onChange);
          });
          const setReadable = (next: boolean) => {
            saveReadableLineLength(next);
            setReadableOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Readable Line Length</span>
                <span class="muted">{readableOn() ? "Readable (~740px)" : "Full width"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={readableOn() ? "active" : ""}
                  onClick={() => setReadable(true)}
                >
                  Readable
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!readableOn() ? "active" : ""}
                  onClick={() => setReadable(false)}
                >
                  Full Width
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Constrains notes and reading views to a comfortable ~740px centered measure. Turn off to use the full width of the pane.
              </div>
            </div>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "typewriter scroll center writing focus editor")}>
        {(() => {
          const [twOn, setTwOn] = createSignal(loadTypewriterScrollEnabled());
          const setTw = (next: boolean) => {
            saveTypewriterScrollEnabled(next);
            setTwOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Typewriter Scroll</span>
                <span class="muted">{twOn() ? "Centered" : "Off"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={twOn() ? "active" : ""}
                  onClick={() => setTw(true)}
                >
                  On
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!twOn() ? "active" : ""}
                  onClick={() => setTw(false)}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Keeps the active line comfortably centered vertically while writing long notes.
              </div>
            </div>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "hover preview popover peek tooltip wikilink sidebar card")}>
        {(() => {
          const [hoverMode, setHoverMode] = createSignal<HoverPreviewMode>(loadHoverPreviewMode());
          const pickHover = (next: HoverPreviewMode) => {
            saveHoverPreviewMode(next);
            setHoverMode(next);
          };
          return (
            <div class="field">
              <label>
                <span>Hover Previews</span>
                <span class="muted">
                  {hoverMode() === "always" ? "On hover" : hoverMode() === "mod" ? "Hold Ctrl/⌘" : "Off"}
                </span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={hoverMode() === "always" ? "active" : ""}
                  onClick={() => pickHover("always")}
                >
                  Always
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={hoverMode() === "mod" ? "active" : ""}
                  onClick={() => pickHover("mod")}
                >
                  Hold ⌘/Ctrl
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={hoverMode() === "off" ? "active" : ""}
                  onClick={() => pickHover("off")}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Preview pages when hovering over [[wikilinks]], sidebar items, relation pills, tabs, and collection rows.
              </div>
            </div>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "backlinks footer links relations outgoing comments inspector sidebar")}>
        {(() => {
          const [footerOn, setFooterOn] = createSignal(loadShowPageFooterLinks());
          const setFooter = (next: boolean) => {
            saveShowPageFooterLinks(next);
            setFooterOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Page Footer Links &amp; Relations</span>
                <span class="muted">{footerOn() ? "Shown in page" : "Right Sidebar only"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={!footerOn() ? "active" : ""}
                  onClick={() => setFooter(false)}
                >
                  Sidebar only
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={footerOn() ? "active" : ""}
                  onClick={() => setFooter(true)}
                >
                  Show in page
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Keeps Backlinks, Outgoing Links, Unlinked Mentions, Linked Relations, and Comments in the Right Sidebar Inspector for cleaner, faster scrolling.
              </div>
            </div>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "daily notes journal periodic today shortcut disable")}>
        {(() => {
          const [dailyOn, setDailyOn] = createSignal(loadDailyNotesEnabled());
          const setDaily = (next: boolean) => {
            saveDailyNotesEnabled(next);
            setDailyOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Daily &amp; Periodic Notes</span>
                <span class="muted">{dailyOn() ? "Enabled" : "Disabled"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={dailyOn() ? "active" : ""}
                  onClick={() => setDaily(true)}
                >
                  On
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={!dailyOn() ? "active" : ""}
                  onClick={() => setDaily(false)}
                >
                  Off
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Turn off to disable Daily Note shortcuts ({hotkeyHint("dailyNote")}), command palette actions, and new-tab quick actions so you never create daily notes by accident.
              </div>
            </div>
          );
        })()}
      </Show>

      <Show when={props.showItem("general", "event reminders notify notifications calendar alert time")}>
        {(() => {
          const [remOn, setRemOn] = createSignal(loadRemindersEnabled());
          const toggleReminders = async (next: boolean) => {
            if (next && typeof Notification !== "undefined" && Notification.permission === "default") {
              try {
                await Notification.requestPermission();
              } catch {
                // ignore
              }
            }
            saveRemindersEnabled(next);
            setRemOn(next);
          };
          return (
            <div class="field">
              <label>
                <span>Event Reminders</span>
                <span class="muted">{remOn() ? "15 min before start" : "Off"}</span>
              </label>
              <div class="segmented" style="width: 100%; justify-content: space-between">
                <button
                  type="button"
                  style="flex: 1"
                  class={!remOn() ? "active" : ""}
                  onClick={() => void toggleReminders(false)}
                >
                  Off
                </button>
                <button
                  type="button"
                  style="flex: 1"
                  class={remOn() ? "active" : ""}
                  onClick={() => void toggleReminders(true)}
                >
                  <IconClock size={13} /> Notify before events
                </button>
              </div>
              <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                Alerts you 15 minutes before today's scheduled items with a Time property.
              </div>
            </div>
          );
        })()}
      </Show>
    </>
  );
}
