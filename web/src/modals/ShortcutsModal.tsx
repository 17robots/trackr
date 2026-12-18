import { For, Show } from "solid-js";
import { SHORTCUT_GROUPS } from "../shortcuts";

export function ShortcutsModal(props: {
  onClose: () => void;
  onOpenPlayground?: () => void;
}) {
  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div class="modal" style="max-width: 680px" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <div>
            <h3>Keyboard Shortcuts &amp; Guide</h3>
            <div class="muted" style="margin-top: 2px">
              Single-key shortcuts activate whenever you aren't typing in a field (Ctrl works in place of ⌘).
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose}>
            ×
          </button>
        </div>

        <Show when={props.onOpenPlayground}>
          <div class="shortcuts-guide-banner">
            <div>
              <strong>How Trackr works</strong>
              <div class="muted" style="font-size: 12px; margin-top: 2px">
                Spawn a deletable interactive page demonstrating Pages, Collections, Models, and Templates live.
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
