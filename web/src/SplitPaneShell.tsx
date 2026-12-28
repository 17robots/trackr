import { Show, type Element as SolidElement } from "solid-js";
import { TabPickerPopover, type TabPickerCandidate } from "./modals/TabPickerPopover";
import { IconChevronsUpDown } from "./Icons";

export interface SplitPaneShellProps<C extends TabPickerCandidate> {
  icon: string;
  title: string;
  active: boolean;
  resizing: boolean;
  pickerOpen: boolean;
  getCandidates: (query: string) => C[];
  onStartResize: (e: PointerEvent) => void;
  onResetRatio: () => void;
  onActivatePane: () => void;
  onTogglePicker: () => void;
  onClosePicker: () => void;
  onSelectCandidate: (cand: C) => void;
  onSwapPanes: () => void;
  onPromoteToMain: () => void;
  onCloseSplit: () => void;
  splitOrientation?: "vertical" | "horizontal";
  onToggleOrientation?: () => void;
  scrollLinked?: boolean;
  onToggleScrollLinked?: () => void;
  children: SolidElement;
}

export function SplitPaneShell<C extends TabPickerCandidate>(props: SplitPaneShellProps<C>) {
  return (
    <>
      <div
        class={props.resizing ? "split-resize-handle active" : "split-resize-handle"}
        title="Drag to resize · Double-click to reset 50/50"
        onPointerDown={(e) => props.onStartResize(e)}
        onDblClick={() => props.onResetRatio()}
      />
      <div
        class={props.active ? "canvas-split-pane pane-active" : "canvas-split-pane"}
        tabindex={-1}
        style="outline: none"
        onPointerDown={() => props.onActivatePane()}
        onFocusIn={() => props.onActivatePane()}
      >
        <div class="split-pane-bar">
          <div class="popover-anchor split-picker-anchor" style="min-width: 0; flex: 1">
            <button
              type="button"
              class={props.pickerOpen ? "split-pane-trigger active" : "split-pane-trigger"}
              title="Switch split pane (open tabs, pages & collections)"
              onClick={() => props.onTogglePicker()}
            >
              <span class="muted" style="font-size: 12px; flex-shrink: 0">◫</span>
              <span class="ws-tab-icon" style="flex-shrink: 0">{props.icon}</span>
              <span class="split-pane-title">{props.title}</span>
              <span class="base-caret" aria-hidden="true">
                <IconChevronsUpDown size={12} />
              </span>
            </button>

            <Show when={props.pickerOpen}>
              <TabPickerPopover
                mode="split"
                getCandidates={props.getCandidates}
                onSelect={(cand) => props.onSelectCandidate(cand)}
                onClose={() => props.onClosePicker()}
              />
            </Show>
          </div>

          <div class="row" style="gap: 2px; flex-shrink: 0">
            <Show when={props.onToggleScrollLinked}>
              <button
                type="button"
                class={props.scrollLinked ? "icon-btn active" : "icon-btn"}
                title={
                  props.scrollLinked
                    ? "Unlink split pane scrolling"
                    : "Link scroll position between split panes"
                }
                onClick={() => props.onToggleScrollLinked?.()}
              >
                ⛓
              </button>
            </Show>
            <Show when={props.onToggleOrientation}>
              <button
                type="button"
                class="icon-btn"
                title={
                  props.splitOrientation === "horizontal"
                    ? "Switch to side-by-side split"
                    : "Switch to top/bottom horizontal split"
                }
                onClick={() => props.onToggleOrientation?.()}
              >
                {props.splitOrientation === "horizontal" ? "◫" : "⬓"}
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              title="Swap left & right panes (Alt+Shift+S)"
              onClick={() => props.onSwapPanes()}
            >
              ⇄
            </button>
            <button
              type="button"
              class="icon-btn"
              title={`Open "${props.title}" as full tab & close split`}
              onClick={() => props.onPromoteToMain()}
            >
              ↗
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Close split pane (⌘W)"
              onClick={() => props.onCloseSplit()}
            >
              ×
            </button>
          </div>
        </div>

        <div class="split-pane-body">{props.children}</div>
      </div>
    </>
  );
}
