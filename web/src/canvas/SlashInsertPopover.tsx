import { createSignal, For, Show } from "solid-js";

export interface SlashInsertItem {
  id: string;
  icon: string;
  label: string;
  desc: string;
  run: () => void;
}

export interface SlashInsertPopoverProps {
  floating?: boolean;
  targetSectionTitle?: string | null;
  items: SlashInsertItem[];
  onClose: () => void;
}

export function SlashInsertPopover(props: SlashInsertPopoverProps) {
  const [slashFilter, setSlashFilter] = createSignal("");
  const [slashIdx, setSlashIdx] = createSignal(0);

  const filteredItems = () => {
    const q = slashFilter().trim().toLowerCase();
    if (!q) return props.items;
    return props.items.filter(
      (it) => it.label.toLowerCase().includes(q) || it.desc.toLowerCase().includes(q),
    );
  };

  return (
    <div
      class={
        props.floating
          ? "base-popover slash-insert-popover slash-insert-floating"
          : "base-popover slash-insert-popover"
      }
      style={
        props.floating
          ? "position: fixed; left: 50%; top: 18vh; transform: translateX(-50%); width: min(340px, 92vw); z-index: 96"
          : "left: 0; bottom: calc(100% + 6px); top: auto; min-width: 270px"
      }
      onClick={(e) => e.stopPropagation()}
    >
      <Show when={props.targetSectionTitle}>
        {(secTitle) => (
          <div class="popover-label" style="padding: 2px 4px 6px">
            ▾ Insert into {secTitle()}
          </div>
        )}
      </Show>
      <input
        class="input compact"
        ref={(el) => {
          queueMicrotask(() => {
            el.focus();
            requestAnimationFrame(() => el.focus());
          });
        }}
        autofocus
        value={slashFilter()}
        onInput={(e) => {
          setSlashFilter(e.currentTarget.value);
          setSlashIdx(0);
        }}
        onKeyDown={(e) => {
          const list = filteredItems();
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (list.length > 0) setSlashIdx((slashIdx() + 1) % list.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (list.length > 0) setSlashIdx((slashIdx() - 1 + list.length) % list.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            const chosen = list[slashIdx()] ?? list[0];
            if (chosen) {
              props.onClose();
              chosen.run();
            }
          } else if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
        placeholder="Insert block (↑↓ Enter)..."
      />
      <div class="popover-list" style="margin-top: 6px">
        <For each={filteredItems()}>
          {(item, i) => (
            <button
              type="button"
              class={
                slashIdx() === i()
                  ? "popover-item slash-insert-item active"
                  : "popover-item slash-insert-item"
              }
              onMouseEnter={() => setSlashIdx(i())}
              onClick={() => {
                props.onClose();
                item.run();
              }}
            >
              <span class="slash-insert-glyph">{item.icon}</span>
              <span class="slash-insert-meta">
                <span class="slash-insert-label">{item.label}</span>
                <span class="slash-insert-desc">{item.desc}</span>
              </span>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
