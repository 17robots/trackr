import { For } from "solid-js";
import { SHORTCUT_GROUPS } from "../shortcuts";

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
