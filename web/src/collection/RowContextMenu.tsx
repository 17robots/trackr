import { createSignal, For, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import {
  formatDateRangeValue,
  isTemplateNode,
  isTrashedNode,
  parseDateRange,
  type PropValue,
  type TrackrNode,
} from "../api";
import type { Automation } from "../automations/model";
import { diffIsoDays, quickDeferTargets, shiftIsoDay } from "../dates";
import { isRow, pageIcon } from "../pageView";
import { rowActionNeedsIcon } from "./rowActions";
import { IconPlay, IconZap } from "../Icons";

export interface RowContextMenuProps {
  node: TrackrNode;
  left: number;
  top: number;
  poolNodes: TrackrNode[];
  copiedItemCount?: number;
  onClose: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onCopyNodes?: (nodes: TrackrNode[], mode?: "copy" | "cut") => void;
  onPaste?: () => void;
  onDuplicateNode?: (node: TrackrNode) => void;
  onMoveNode?: (node: TrackrNode, targetPageId: number) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  defaultDateField?: string;
  onDeleteNode?: (node: TrackrNode) => void;
  rowActions?: Automation[];
  /** When multiple rows are selected and include this row, bulk-run actions across matching selected rows. */
  selectedActionTargets?: (automation: Automation) => TrackrNode[];
  onRunRowAction?: (automation: Automation, node: TrackrNode) => void;
  onRunRowActionBulk?: (automation: Automation, nodes: TrackrNode[]) => void;
}

export function RowContextMenu(props: RowContextMenuProps) {
  const [moveOpen, setMoveOpen] = createSignal(false);
  const [deferOpen, setDeferOpen] = createSignal(false);

  const deferDateField = () => {
    const n = props.node;
    const explicit = Object.keys(n.props).find(
      (k) =>
        /^(due|due_date|date|deadline|scheduled|start|start_date)$/i.test(k) &&
        Boolean(parseDateRange(n.props[k])),
    );
    if (explicit) return explicit;
    if (props.defaultDateField && props.defaultDateField !== "updated_at") {
      return props.defaultDateField;
    }
    return null;
  };

  function deferTo(nextIso: string) {
    const field = deferDateField();
    if (!field || !props.onQuickPropChange) return;
    const n = props.node;
    const parsed = parseDateRange(n.props[field]);
    const val = parsed?.end
      ? formatDateRangeValue(
          nextIso,
          shiftIsoDay(parsed.end, diffIsoDays(nextIso, parsed.start)).iso,
          parsed.startTime,
          parsed.endTime,
        )
      : formatDateRangeValue(nextIso, "", parsed?.startTime);
    props.onClose();
    setDeferOpen(false);
    props.onQuickPropChange(n, field, val);
  }

  // Any page in the sidebar tree can take the row.
  const targets = () =>
    props.poolNodes
      .filter((x) => !isRow(x) && !isTemplateNode(x) && !isTrashedNode(x))
      .filter((x) => x.id !== props.node.id && x.id !== props.node.parent_id)
      .sort((a, b) => a.title.localeCompare(b.title));

  return (
    <Portal>
      <div
        class="mobile-sheet-backdrop"
        aria-hidden="true"
        onClick={(e) => {
          e.stopPropagation();
          props.onClose();
        }}
        onPointerDown={(e) => e.stopPropagation()}
      />
      <div
        class="base-popover row-context-popover"
        style={{
          position: "fixed",
          left: `${props.left}px`,
          top: `${props.top}px`,
          "min-width": "205px",
          "z-index": "120",
        }}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
      <button
        type="button"
        class="popover-item"
        onClick={() => {
          const n = props.node;
          props.onClose();
          props.onOpenNode(n);
        }}
      >
        <span>↗</span>
        <span>Open</span>
      </button>
      <Show when={props.onOpenNodeNewTab}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const n = props.node;
            props.onClose();
            props.onOpenNodeNewTab?.(n);
          }}
        >
          <span>⧉</span>
          <span>Open in new tab</span>
        </button>
      </Show>
      <Show when={props.onCopyNodes}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const n = props.node;
            props.onClose();
            props.onCopyNodes?.([n], "copy");
          }}
        >
          <span>◫</span>
          <span style="flex: 1">Copy</span>
          <span class="muted" style="font-size: 11px">⌘C</span>
        </button>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const n = props.node;
            props.onClose();
            props.onCopyNodes?.([n], "cut");
          }}
        >
          <span>⇥</span>
          <span style="flex: 1">Cut</span>
          <span class="muted" style="font-size: 11px">⌘X</span>
        </button>
      </Show>
      <Show when={props.onPaste && (props.copiedItemCount ?? 0) > 0}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            props.onClose();
            props.onPaste?.();
          }}
        >
          <span>↳</span>
          <span style="flex: 1">
            Paste{props.copiedItemCount! > 1 ? ` (${props.copiedItemCount})` : ""}
          </span>
          <span class="muted" style="font-size: 11px">⌘V</span>
        </button>
      </Show>
      <Show when={props.onDuplicateNode}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            const n = props.node;
            props.onClose();
            props.onDuplicateNode?.(n);
          }}
        >
          <span>+</span>
          <span>Duplicate</span>
        </button>
      </Show>
      <Show when={props.onQuickPropChange && deferDateField()}>
        <button
          type="button"
          class="popover-item"
          onClick={() => setDeferOpen(!deferOpen())}
        >
          <span>◷</span>
          <span style="flex: 1">Defer / Snooze</span>
          <span class="muted">{deferOpen() ? "▾" : "▸"}</span>
        </button>
        <Show when={deferOpen()}>
          <div class="row-move-list">
            <For each={quickDeferTargets()}>
              {(opt) => (
                <button
                  type="button"
                  class="popover-item"
                  style="padding-left: 22px"
                  onClick={() => deferTo(opt.iso)}
                >
                  <span>→</span>
                  <span style="flex: 1">{opt.label}</span>
                  <span class="muted" style="font-size: 10.5px">{opt.iso}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={props.onMoveNode && targets().length > 0}>
        <button
          type="button"
          class="popover-item"
          onClick={() => setMoveOpen(!moveOpen())}
        >
          <span>→</span>
          <span style="flex: 1">Move to page</span>
          <span class="muted">{moveOpen() ? "▾" : "▸"}</span>
        </button>
        <Show when={moveOpen()}>
          <div class="row-move-list">
            <For each={targets().slice(0, 12)}>
              {(sp) => (
                <button
                  type="button"
                  class="popover-item"
                  style="padding-left: 22px"
                  onClick={() => {
                    const n = props.node;
                    props.onClose();
                    setMoveOpen(false);
                    props.onMoveNode?.(n, sp.id);
                  }}
                >
                  <span>{pageIcon(sp)}</span>
                  <span class="popover-item-label">{sp.title}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={(props.onRunRowAction || props.onRunRowActionBulk) && (props.rowActions?.length ?? 0) > 0}>
        <div class="popover-divider" />
        <div class="popover-label" style="padding: 4px 10px 2px">Automations</div>
        <For each={props.rowActions ?? []}>
          {(a) => {
            const bulkTargets = () => props.selectedActionTargets?.(a) ?? [];
            const isBulk = () => bulkTargets().length > 1 && Boolean(props.onRunRowActionBulk);
            return (
              <button
                type="button"
                class="popover-item"
                onClick={() => {
                  const n = props.node;
                  const targets = bulkTargets();
                  props.onClose();
                  if (targets.length > 1 && props.onRunRowActionBulk) {
                    props.onRunRowActionBulk(a, targets);
                  } else {
                    props.onRunRowAction?.(a, n);
                  }
                }}
              >
                <span>{rowActionNeedsIcon(a.name) ? <IconPlay size={12} /> : <IconZap size={12} />}</span>
                <span style="flex: 1">{a.name}</span>
                <Show when={isBulk()}>
                  <span class="subtle-tag" style="font-size: 10px; padding: 0 5px">
                    {bulkTargets().length}
                  </span>
                </Show>
              </button>
            );
          }}
        </For>
      </Show>
      <Show when={props.onDeleteNode}>
        <div class="popover-divider" />
        <button
          type="button"
          class="popover-item danger-text"
          onClick={() => {
            const n = props.node;
            props.onClose();
            props.onDeleteNode?.(n);
          }}
        >
          <span>×</span>
          <span>Delete</span>
        </button>
      </Show>
      </div>
    </Portal>
  );
}
