import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import { formatDateRangeValue, parseDateRange, type TrackrNode } from "./api";
import { computeAnchoredPopoverStyle } from "./anchoredPopover";
import {
  formatDatePreviewMeta,
  getQuickDatePresets,
  parseNaturalDateInput,
  type QuickDatePreset,
} from "./collection/naturalDate";
import { WikilinkInput } from "./WikilinkText";

export { getQuickDatePresets, parseNaturalDateInput, type QuickDatePreset };

export function InlineTextEditor(p: {
  initialValue: string;
  inputType?: string;
  minWidth?: string;
  propName?: string;
  allNodes?: TrackrNode[];
  onCommit: (val: string) => void;
  onCancel: () => void;
  onOpenItem?: () => void;
  onNavigate?: (dir: "next" | "prev" | "down") => void;
  enterNavigatesDown?: boolean;
}) {
  let done = false;
  let el: HTMLInputElement | undefined;
  const [draft, setDraft] = createSignal(p.initialValue);
  const type = p.inputType || "text";

  function commit(val: string, nav?: "next" | "prev" | "down") {
    if (done) return;
    done = true;
    p.onCommit(val);
    if (nav && p.onNavigate) {
      queueMicrotask(() => p.onNavigate?.(nav));
    }
  }

  function cancel() {
    if (done) return;
    done = true;
    p.onCancel();
  }

  if (type === "text" && p.allNodes) {
    return (
      <WikilinkInput
        value={p.initialValue}
        allNodes={p.allNodes}
        propName={p.propName}
        class="inline-cell-input"
        style={p.minWidth ? { "min-width": p.minWidth } : undefined}
        autoFocus={true}
        selectOnFocus={true}
        stopMouseEvents={true}
        onCommit={(val) => commit(val)}
        onCancel={cancel}
        onOpenItem={p.onOpenItem}
        onNavigate={p.onNavigate}
        enterNavigatesDown={p.enterNavigatesDown}
      />
    );
  }

  onSettled(() => {
    if (!el) return;
    el.focus();
    if (type === "text" || type === "url" || type === "email") {
      el.select();
    }
  });

  return (
    <input
      ref={(node) => {
        el = node;
      }}
      class="inline-cell-input"
      style={p.minWidth ? { "min-width": p.minWidth } : undefined}
      type={type}
      value={draft()}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onInput={(e) => setDraft(e.currentTarget.value)}
      onBlur={(e) => commit(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          commit(e.currentTarget.value);
          if (p.onOpenItem) queueMicrotask(() => p.onOpenItem?.());
        } else if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          commit(e.currentTarget.value, p.enterNavigatesDown && p.onNavigate ? "down" : undefined);
        } else if (e.key === "Tab" && p.onNavigate) {
          e.preventDefault();
          e.stopPropagation();
          commit(e.currentTarget.value, e.shiftKey ? "prev" : "next");
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }}
    />
  );
}

export function InlineSelectEditor(p: {
  value: string;
  options: { value: string; label: string }[];
  placeholder?: string;
  onCommit: (val: string) => void;
  onCancel: () => void;
  onOpenItem?: () => void;
  onNavigate?: (dir: "next" | "prev" | "down") => void;
}) {
  let done = false;
  let el: HTMLSelectElement | undefined;

  onSettled(() => {
    el?.focus();
  });

  return (
    <select
      ref={(node) => {
        el = node;
      }}
      class="inline-cell-input"
      value={p.value}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        if (done) return;
        done = true;
        p.onCommit(e.currentTarget.value);
      }}
      onBlur={() => {
        if (done) return;
        done = true;
        p.onCancel();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (!done) {
            done = true;
            p.onCommit(e.currentTarget.value);
          }
          if (p.onOpenItem) queueMicrotask(() => p.onOpenItem?.());
        } else if (e.key === "Tab" && p.onNavigate) {
          e.preventDefault();
          e.stopPropagation();
          if (!done) {
            done = true;
            p.onCommit(e.currentTarget.value);
          }
          const dir = e.shiftKey ? "prev" : "next";
          queueMicrotask(() => p.onNavigate?.(dir));
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (done) return;
          done = true;
          p.onCancel();
        }
      }}
    >
      <Show when={p.placeholder}>
        <option value="">{p.placeholder}</option>
      </Show>
      <For each={p.options}>{(opt) => <option value={opt.value}>{opt.label}</option>}</For>
    </select>
  );
}

interface DateQuickPopoverProps {
  anchorEl: HTMLElement | undefined;
  start: string;
  end: string;
  startTime: string;
  endTime: string;
  showEnd: boolean;
  showTime: boolean;
  onUpdate: (next: {
    start: string;
    end: string;
    startTime: string;
    endTime: string;
    showEnd: boolean;
    showTime: boolean;
  }) => void;
  onApplyAndClose: (nextVal?: string) => void;
  onCancel: () => void;
  onNavigate?: (dir: "next" | "prev" | "down") => void;
  onOpenItem?: () => void;
  enterNavigatesDown?: boolean;
  popoverRef?: (el: HTMLDivElement) => void;
}

function DateQuickPopover(p: DateQuickPopoverProps) {
  const [nlText, setNlText] = createSignal("");
  let nlInputEl: HTMLInputElement | undefined;
  let endEl: HTMLInputElement | undefined;
  let startTimeEl: HTMLInputElement | undefined;

  const presets = createMemo(() => getQuickDatePresets());
  const parsedNl = createMemo(() => parseNaturalDateInput(nlText()));

  onSettled(() => {
    nlInputEl?.focus();
  });

  function applyStartPreset(iso: string) {
    const curEnd = p.end;
    const nextEnd = curEnd && curEnd >= iso ? curEnd : "";
    const nextSerialized = formatDateRangeValue(
      iso,
      p.showEnd ? nextEnd : p.showTime && p.endTime ? iso : "",
      p.showTime ? p.startTime : "",
      p.showTime ? p.endTime : "",
    );
    p.onUpdate({
      start: iso,
      end: nextEnd,
      startTime: p.startTime,
      endTime: p.endTime,
      showEnd: p.showEnd && Boolean(nextEnd),
      showTime: p.showTime,
    });
    p.onApplyAndClose(nextSerialized);
  }

  function clearDate() {
    p.onUpdate({
      start: "",
      end: "",
      startTime: "",
      endTime: "",
      showEnd: false,
      showTime: false,
    });
    p.onApplyAndClose("");
  }

  function handleNlKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const parsed = parsedNl();
      if (parsed) {
        applyStartPreset(parsed);
      } else {
        p.onApplyAndClose();
      }
      if (p.onOpenItem) queueMicrotask(() => p.onOpenItem?.());
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const parsed = parsedNl();
      if (parsed) {
        applyStartPreset(parsed);
      } else if (nlText().trim().toLowerCase() === "clear" || nlText().trim().toLowerCase() === "none") {
        clearDate();
      } else {
        p.onApplyAndClose();
      }
      if (p.enterNavigatesDown && p.onNavigate) {
        queueMicrotask(() => p.onNavigate?.("down"));
      }
      return;
    }
    if (e.key === "Tab" && p.onNavigate && !nlText().trim()) {
      e.preventDefault();
      e.stopPropagation();
      p.onApplyAndClose();
      const dir = e.shiftKey ? "prev" : "next";
      queueMicrotask(() => p.onNavigate?.(dir));
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      p.onCancel();
    }
  }

  function handleNativeKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      p.onCancel();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      p.onApplyAndClose();
      if (p.enterNavigatesDown && p.onNavigate) {
        queueMicrotask(() => p.onNavigate?.("down"));
      }
    }
  }

  return (
    <Portal>
      <div
        ref={(el) => p.popoverRef?.(el)}
        class="base-popover date-quick-popover"
        style={computeAnchoredPopoverStyle(p.anchorEl, { minWidth: 274, maxHeight: 360 })}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div class="date-quick-nl-row">
          <input
            ref={(el) => {
              nlInputEl = el;
            }}
            type="text"
            class="input compact date-quick-nl-input"
            value={nlText()}
            placeholder="today, +3d, next mon, eow, YYYY-MM-DD…"
            aria-label="Natural-language date"
            onInput={(e) => setNlText(e.currentTarget.value)}
            onKeyDown={handleNlKeyDown}
          />
          <Show when={nlText().trim().length > 0}>
            <Show
              when={parsedNl()}
              fallback={
                <span class="date-quick-nl-hint invalid">No match</span>
              }
            >
              {(iso) => (
                <button
                  type="button"
                  class="date-quick-nl-hint valid"
                  title="Press Enter or click to apply"
                  onClick={() => applyStartPreset(iso())}
                >
                  ↵ {formatDatePreviewMeta(iso())}
                </button>
              )}
            </Show>
          </Show>
        </div>

        <div class="date-quick-presets" role="group" aria-label="Quick date presets">
          <For each={presets()}>
            {(preset) => (
              <button
                type="button"
                class={p.start === preset.iso ? "date-preset-pill active" : "date-preset-pill"}
                title={formatDatePreviewMeta(preset.iso)}
                onClick={() => applyStartPreset(preset.iso)}
              >
                {preset.label}
              </button>
            )}
          </For>
          <button
            type="button"
            class="date-preset-pill is-clear"
            title="Clear date"
            onClick={() => clearDate()}
          >
            Clear
          </button>
        </div>

        <div class="date-quick-calendar-section">
          <div class="date-quick-field-row">
            <span class="date-quick-field-label">Start</span>
            <input
              type="date"
              class="input compact date-quick-native-input"
              value={p.start}
              onKeyDown={handleNativeKeyDown}
              onChange={(e) => {
                const nextStart = e.currentTarget.value.trim();
                const curEnd = p.end;
                p.onUpdate({
                  start: nextStart,
                  end: curEnd && nextStart && curEnd >= nextStart ? curEnd : "",
                  startTime: nextStart ? p.startTime : "",
                  endTime: nextStart ? p.endTime : "",
                  showEnd: Boolean(nextStart) && p.showEnd,
                  showTime: Boolean(nextStart) && p.showTime,
                });
              }}
            />
            <Show when={p.showTime}>
              <input
                ref={(el) => {
                  startTimeEl = el;
                }}
                type="time"
                class="input compact date-quick-time-input"
                title="Start time"
                value={p.startTime}
                onKeyDown={handleNativeKeyDown}
                onChange={(e) => {
                  p.onUpdate({
                    start: p.start,
                    end: p.end,
                    startTime: e.currentTarget.value.trim(),
                    endTime: p.endTime,
                    showEnd: p.showEnd,
                    showTime: p.showTime,
                  });
                }}
              />
            </Show>
          </div>

          <Show when={p.showEnd}>
            <div class="date-quick-field-row">
              <span class="date-quick-field-label">End</span>
              <input
                ref={(el) => {
                  endEl = el;
                }}
                type="date"
                class="input compact date-quick-native-input"
                min={p.start || undefined}
                value={p.end}
                onKeyDown={handleNativeKeyDown}
                onChange={(e) => {
                  const nextEnd = e.currentTarget.value.trim();
                  p.onUpdate({
                    start: p.start || nextEnd,
                    end: p.start ? nextEnd : "",
                    startTime: p.startTime,
                    endTime: p.endTime,
                    showEnd: Boolean(p.start),
                    showTime: p.showTime,
                  });
                }}
              />
              <Show when={p.showTime}>
                <input
                  type="time"
                  class="input compact date-quick-time-input"
                  title="End time"
                  value={p.endTime}
                  onKeyDown={handleNativeKeyDown}
                  onChange={(e) => {
                    p.onUpdate({
                      start: p.start,
                      end: p.end || p.start,
                      startTime: p.startTime,
                      endTime: e.currentTarget.value.trim(),
                      showEnd: p.showEnd,
                      showTime: p.showTime,
                    });
                  }}
                />
              </Show>
              <button
                type="button"
                class="date-range-clear"
                title="Remove end date"
                onClick={() => {
                  p.onUpdate({
                    start: p.start,
                    end: "",
                    startTime: p.startTime,
                    endTime: "",
                    showEnd: false,
                    showTime: p.showTime,
                  });
                }}
              >
                ×
              </button>
            </div>
          </Show>

          <Show when={!p.showEnd && p.showTime && Boolean(p.start)}>
            <div class="date-quick-field-row">
              <span class="date-quick-field-label">Until</span>
              <input
                type="time"
                class="input compact date-quick-time-input"
                title="End time (same day)"
                value={p.endTime}
                onKeyDown={handleNativeKeyDown}
                onChange={(e) => {
                  const nextEt = e.currentTarget.value.trim();
                  p.onUpdate({
                    start: p.start,
                    end: nextEt ? p.start : "",
                    startTime: p.startTime,
                    endTime: nextEt,
                    showEnd: false,
                    showTime: p.showTime,
                  });
                }}
              />
            </div>
          </Show>

          <div class="date-quick-footer-row">
            <div class="row" style="gap: 4px">
              <Show when={Boolean(p.start) && !p.showEnd}>
                <button
                  type="button"
                  class="date-range-toggle"
                  onClick={() => {
                    p.onUpdate({
                      start: p.start,
                      end: p.end,
                      startTime: p.startTime,
                      endTime: p.endTime,
                      showEnd: true,
                      showTime: p.showTime,
                    });
                    queueMicrotask(() => endEl?.focus());
                  }}
                >
                  + End date
                </button>
              </Show>
              <Show when={Boolean(p.start)}>
                <button
                  type="button"
                  class="date-range-toggle"
                  onClick={() => {
                    const nextShowTime = !p.showTime;
                    p.onUpdate({
                      start: p.start,
                      end: !nextShowTime && p.end <= p.start ? "" : p.end,
                      startTime: nextShowTime ? p.startTime : "",
                      endTime: nextShowTime ? p.endTime : "",
                      showEnd: p.showEnd,
                      showTime: nextShowTime,
                    });
                    if (nextShowTime) queueMicrotask(() => startTimeEl?.focus());
                  }}
                >
                  {p.showTime ? "− Time" : "+ Time"}
                </button>
              </Show>
            </div>
            <button
              type="button"
              class="btn compact primary"
              onClick={() => {
                const parsed = parsedNl();
                if (parsed) applyStartPreset(parsed);
                else p.onApplyAndClose();
              }}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}

/** Controlled date / date-range / optional time editor for Page properties and Modal forms. */
export function DateRangeInput(p: {
  value: string;
  compact?: boolean;
  onChange: (nextVal: string) => void;
}) {
  const parsed = () => parseDateRange(p.value);
  const startVal = () => parsed()?.start ?? "";
  const endVal = () => parsed()?.end ?? "";
  const startTimeVal = () => parsed()?.startTime ?? "";
  const endTimeVal = () => parsed()?.endTime ?? "";
  const [showEnd, setShowEnd] = createSignal(Boolean(parseDateRange(p.value)?.end));
  const [showTime, setShowTime] = createSignal(
    Boolean(parseDateRange(p.value)?.startTime || parseDateRange(p.value)?.endTime),
  );
  const [popoverOpen, setPopoverOpen] = createSignal(false);
  let triggerEl: HTMLButtonElement | undefined;
  let popoverEl: HTMLDivElement | undefined;

  createEffect(
    () => p.value,
    (val) => {
      const next = parseDateRange(val);
      setShowEnd(Boolean(next?.end && next.end > next.start));
      setShowTime(Boolean(next?.startTime || next?.endTime));
    },
  );

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!popoverOpen()) return;
      const t = e.target as Node | null;
      if (t && (popoverEl?.contains(t) || triggerEl?.contains(t))) return;
      setPopoverOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  });

  const hasEndRow = () => showEnd() || Boolean(endVal() && endVal() > startVal());
  const hasTimeRow = () => showTime() || Boolean(startTimeVal() || endTimeVal());
  const inputCls = () =>
    p.compact
      ? "input compact date-range-field date-range-trigger"
      : "page-prop-input date-range-field date-range-trigger";

  function emit(s: string, e: string, st: string, et: string) {
    if (!s) {
      setShowEnd(false);
      setShowTime(false);
      p.onChange("");
      return;
    }
    p.onChange(formatDateRangeValue(s, e, st, et));
  }

  const displayLabel = () => {
    const s = startVal();
    if (!s) return "";
    const st = startTimeVal();
    const e = endVal();
    const et = endTimeVal();
    const startPart = st ? `${s} ${st}` : s;
    if (e && e !== s) return `${startPart} → ${et ? `${e} ${et}` : e}`;
    if (et) return `${startPart} → ${et}`;
    return startPart;
  };

  return (
    <div class="date-range-wrap" onClick={(e) => e.stopPropagation()}>
      <button
        ref={(el) => {
          triggerEl = el;
        }}
        type="button"
        class={displayLabel() ? inputCls() : `${inputCls()} is-empty`}
        aria-haspopup="dialog"
        aria-expanded={popoverOpen() ? "true" : "false"}
        title="Click to pick date, preset, or type natural language (today, +3d, next mon)"
        onClick={() => setPopoverOpen(!popoverOpen())}
        onKeyDown={(e) => {
          if (e.key === "Escape" && popoverOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setPopoverOpen(false);
          }
        }}
      >
        <span class="date-range-trigger-text">{displayLabel() || "Pick date…"}</span>
      </button>
      <Show when={Boolean(startVal())}>
        <button
          type="button"
          class="date-range-clear"
          title="Clear date"
          onClick={() => {
            setPopoverOpen(false);
            emit("", "", "", "");
          }}
        >
          ×
        </button>
      </Show>
      <Show when={popoverOpen()}>
        <DateQuickPopover
          anchorEl={triggerEl}
          popoverRef={(el) => {
            popoverEl = el;
          }}
          start={startVal()}
          end={endVal()}
          startTime={startTimeVal()}
          endTime={endTimeVal()}
          showEnd={hasEndRow()}
          showTime={hasTimeRow()}
          onUpdate={(next) => {
            setShowEnd(next.showEnd);
            setShowTime(next.showTime);
            emit(
              next.start,
              next.showEnd ? next.end : next.showTime && next.endTime ? next.start : "",
              next.showTime ? next.startTime : "",
              next.showTime ? next.endTime : "",
            );
          }}
          onApplyAndClose={(explicitVal) => {
            if (explicitVal !== undefined) p.onChange(explicitVal);
            setPopoverOpen(false);
            triggerEl?.focus();
          }}
          onCancel={() => {
            setPopoverOpen(false);
            triggerEl?.focus();
          }}
        />
      </Show>
    </div>
  );
}

/** Inline cell/chip date + optional end date & time editor for Collection views. */
export function InlineDateRangeEditor(p: {
  initialValue: string;
  onCommit: (val: string) => void;
  onCancel: () => void;
  onOpenItem?: () => void;
  onNavigate?: (dir: "next" | "prev" | "down") => void;
  enterNavigatesDown?: boolean;
}) {
  let done = false;
  let wrapEl: HTMLDivElement | undefined;
  let popoverEl: HTMLDivElement | undefined;

  const init = parseDateRange(p.initialValue);
  const [start, setStart] = createSignal(init?.start ?? "");
  const [end, setEnd] = createSignal(init?.end ?? "");
  const [startTime, setStartTime] = createSignal(init?.startTime ?? "");
  const [endTime, setEndTime] = createSignal(init?.endTime ?? "");
  const [showEnd, setShowEnd] = createSignal(Boolean(init?.end && init.end > init.start));
  const [showTime, setShowTime] = createSignal(Boolean(init?.startTime || init?.endTime));

  function currentSerialized(): string {
    const s = start();
    const st = showTime() ? startTime() : "";
    const et = showTime() ? endTime() : "";
    const e = showEnd() ? end() : et ? s : "";
    return formatDateRangeValue(s, e, st, et);
  }

  function commit(overrideVal?: string, nav?: "next" | "prev" | "down") {
    if (done) return;
    done = true;
    p.onCommit(overrideVal !== undefined ? overrideVal : currentSerialized());
    if (nav && p.onNavigate) {
      queueMicrotask(() => p.onNavigate?.(nav));
    }
  }

  function cancel() {
    if (done) return;
    done = true;
    p.onCancel();
  }

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (done) return;
      const t = e.target as Node | null;
      if (t && (wrapEl?.contains(t) || popoverEl?.contains(t))) return;
      commit();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  });

  const displayLabel = () => currentSerialized() || "Pick date…";

  return (
    <div
      ref={(el) => {
        wrapEl = el;
      }}
      class="inline-date-range"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span class="inline-cell-input inline-date-trigger-preview">{displayLabel()}</span>
      <DateQuickPopover
        anchorEl={wrapEl}
        popoverRef={(el) => {
          popoverEl = el;
        }}
        start={start()}
        end={end()}
        startTime={startTime()}
        endTime={endTime()}
        showEnd={showEnd()}
        showTime={showTime()}
        onUpdate={(next) => {
          setStart(next.start);
          setEnd(next.end);
          setStartTime(next.startTime);
          setEndTime(next.endTime);
          setShowEnd(next.showEnd);
          setShowTime(next.showTime);
        }}
        onApplyAndClose={(explicitVal) => commit(explicitVal)}
        onCancel={cancel}
        onNavigate={p.onNavigate}
        onOpenItem={p.onOpenItem}
        enterNavigatesDown={p.enterNavigatesDown}
      />
    </div>
  );
}

