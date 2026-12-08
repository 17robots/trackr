import { createSignal, For } from "solid-js";
import { ALL_NOTION_COLORS, notionColorForValue, type NotionColor } from "../api";

export interface BoardOptionPopoverProps {
  col: string;
  opt: string;
  left: number;
  top: number;
  colors: Record<string, NotionColor> | undefined;
  onClose: () => void;
  onRename: (nextLabel: string) => void;
  onChangeColor: (color: NotionColor) => void;
  onDelete: () => void;
}

export function BoardOptionPopover(props: BoardOptionPopoverProps) {
  const [renameDraft, setRenameDraft] = createSignal(props.opt);
  const curColor = () => notionColorForValue(props.opt, props.colors);

  return (
    <div
      class="base-popover board-opt-popover"
      style={{
        position: "fixed",
        left: `${props.left}px`,
        top: `${props.top}px`,
        width: "240px",
        "z-index": "96",
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div class="popover-label">Edit Group "{props.opt}"</div>
      <form
        class="row"
        style="gap: 4px"
        onSubmit={(e) => {
          e.preventDefault();
          const nextLabel = renameDraft().trim().replace(/,/g, "");
          if (!nextLabel || nextLabel === props.opt) {
            props.onClose();
            return;
          }
          props.onRename(nextLabel);
        }}
      >
        <input
          type="search"
          name="search"
          class="input compact"
          style="flex: 1; min-width: 0"
          value={renameDraft()}
          onInput={(e) => setRenameDraft(e.currentTarget.value)}
          placeholder="Group label..."
        />
        <button type="submit" class="btn compact primary">
          Save
        </button>
      </form>
      <div class="opt-swatch-row">
        <For each={ALL_NOTION_COLORS}>
          {(c) => (
            <button
              type="button"
              class={
                curColor() === c
                  ? `opt-swatch ndot-${c} swatch-selected`
                  : `opt-swatch ndot-${c}`
              }
              title={c}
              onClick={() => props.onChangeColor(c)}
            />
          )}
        </For>
      </div>
      <div class="popover-divider" />
      <button type="button" class="popover-item danger-text" onClick={props.onDelete}>
        <span>×</span>
        <span>Delete group</span>
      </button>
    </div>
  );
}
