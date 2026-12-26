import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { formatDateRangeValue, parseDateRange, type TrackrNode } from "./api";
import { WikilinkInput } from "./WikilinkText";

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
          commit(e.currentTarget.value);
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
  createEffect(
    () => p.value,
    (val) => {
      const next = parseDateRange(val);
      setShowEnd(Boolean(next?.end));
      setShowTime(Boolean(next?.startTime || next?.endTime));
    },
  );
  let endEl: HTMLInputElement | undefined;
  let startTimeEl: HTMLInputElement | undefined;

  const hasEndRow = () => showEnd() || Boolean(endVal());
  const hasTimeRow = () => showTime() || Boolean(startTimeVal() || endTimeVal());
  const inputCls = () =>
    p.compact ? "input compact date-range-field" : "page-prop-input date-range-field";

  function emit(s: string, e: string, st: string, et: string) {
    if (!s) {
      setShowEnd(false);
      setShowTime(false);
      p.onChange("");
      return;
    }
    p.onChange(formatDateRangeValue(s, e, st, et));
  }

  return (
    <div class="date-range-wrap" onClick={(e) => e.stopPropagation()}>
      <input
        class={inputCls()}
        type="date"
        value={startVal()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.blur();
          }
        }}
        onChange={(e) => {
          const nextStart = e.currentTarget.value.trim();
          const curEnd = endVal();
          emit(
            nextStart,
            curEnd && curEnd >= nextStart ? curEnd : "",
            startTimeVal(),
            endTimeVal(),
          );
        }}
      />
      <Show when={hasTimeRow()}>
        <input
          ref={(el) => {
            startTimeEl = el;
          }}
          class={`${inputCls()} date-time-field`}
          type="time"
          title="Start time"
          value={startTimeVal()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              e.currentTarget.blur();
            }
          }}
          onChange={(e) => {
            const nextSt = e.currentTarget.value.trim();
            emit(startVal(), endVal(), nextSt, endTimeVal());
          }}
        />
      </Show>
      <Show
        when={hasEndRow()}
        fallback={
          <Show when={Boolean(startVal())}>
            <Show when={hasTimeRow()}>
              <span class="date-range-arrow">→</span>
              <input
                class={`${inputCls()} date-time-field`}
                type="time"
                title="End time (same day)"
                value={endTimeVal()}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
                onChange={(e) => {
                  const nextEt = e.currentTarget.value.trim();
                  emit(startVal(), nextEt ? startVal() : "", startTimeVal(), nextEt);
                }}
              />
            </Show>
            <button
              type="button"
              class="date-range-toggle"
              title="Add an end date"
              onClick={() => {
                setShowEnd(true);
                queueMicrotask(() => endEl?.focus());
              }}
            >
              + End
            </button>
          </Show>
        }
      >
        <span class="date-range-arrow">→</span>
        <input
          ref={(el) => {
            endEl = el;
          }}
          class={inputCls()}
          type="date"
          min={startVal() || undefined}
          value={endVal()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              e.currentTarget.blur();
            }
          }}
          onChange={(e) => {
            const nextEnd = e.currentTarget.value.trim();
            const curStart = startVal();
            if (!curStart) {
              p.onChange(nextEnd);
              return;
            }
            emit(curStart, nextEnd, startTimeVal(), endTimeVal());
          }}
        />
        <Show when={hasTimeRow()}>
          <input
            class={`${inputCls()} date-time-field`}
            type="time"
            title="End time"
            value={endTimeVal()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.blur();
              }
            }}
            onChange={(e) => {
              const nextEt = e.currentTarget.value.trim();
              emit(startVal(), endVal() || startVal(), startTimeVal(), nextEt);
            }}
          />
        </Show>
        <button
          type="button"
          class="date-range-clear"
          title="Remove end date"
          onClick={() => {
            setShowEnd(false);
            emit(startVal(), "", startTimeVal(), "");
          }}
        >
          ×
        </button>
      </Show>
      <Show when={Boolean(startVal())}>
        <Show
          when={hasTimeRow()}
          fallback={
            <button
              type="button"
              class="date-range-toggle"
              title="Add start/end time"
              onClick={() => {
                setShowTime(true);
                queueMicrotask(() => startTimeEl?.focus());
              }}
            >
              + Time
            </button>
          }
        >
          <button
            type="button"
            class="date-range-toggle"
            title="Remove times"
            onClick={() => {
              setShowTime(false);
              const curEnd = endVal();
              emit(startVal(), curEnd > startVal() ? curEnd : "", "", "");
            }}
          >
            − Time
          </button>
        </Show>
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
}) {
  let done = false;
  let wrapEl: HTMLDivElement | undefined;
  let startEl: HTMLInputElement | undefined;
  let endEl: HTMLInputElement | undefined;
  let startTimeEl: HTMLInputElement | undefined;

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

  function commit(nav?: "next" | "prev" | "down") {
    if (done) return;
    done = true;
    p.onCommit(currentSerialized());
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
    startEl?.focus();
  });

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      commit();
      if (p.onOpenItem) queueMicrotask(() => p.onOpenItem?.());
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      commit();
    } else if (e.key === "Tab" && p.onNavigate) {
      const inputs = Array.from(wrapEl?.querySelectorAll<HTMLInputElement>("input") ?? []);
      const activeIdx = inputs.indexOf(e.currentTarget as HTMLInputElement);
      const atBoundary =
        inputs.length <= 1 ||
        activeIdx < 0 ||
        (!e.shiftKey && activeIdx === inputs.length - 1) ||
        (e.shiftKey && activeIdx === 0);
      if (atBoundary) {
        e.preventDefault();
        e.stopPropagation();
        commit(e.shiftKey ? "prev" : "next");
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  }

  return (
    <div
      ref={(el) => {
        wrapEl = el;
      }}
      class="inline-date-range"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onFocusOut={(e) => {
        const nextTarget = e.relatedTarget as Node | null;
        if (nextTarget && wrapEl?.contains(nextTarget)) return;
        commit();
      }}
    >
      <input
        ref={(el) => {
          startEl = el;
        }}
        class="inline-cell-input inline-date-input"
        type="date"
        value={start()}
        onInput={(e) => {
          const v = e.currentTarget.value;
          setStart(v);
          if (end() && v && end() < v) setEnd("");
        }}
        onKeyDown={handleKeyDown}
      />
      <Show when={showTime()}>
        <input
          ref={(el) => {
            startTimeEl = el;
          }}
          class="inline-cell-input inline-time-input"
          type="time"
          title="Start time"
          value={startTime()}
          onInput={(e) => setStartTime(e.currentTarget.value)}
          onKeyDown={handleKeyDown}
        />
      </Show>
      <Show
        when={showEnd()}
        fallback={
          <Show when={Boolean(start())}>
            <Show when={showTime()}>
              <span class="date-range-arrow">→</span>
              <input
                class="inline-cell-input inline-time-input"
                type="time"
                title="End time (same day)"
                value={endTime()}
                onInput={(e) => setEndTime(e.currentTarget.value)}
                onKeyDown={handleKeyDown}
              />
            </Show>
            <button
              type="button"
              class="date-range-toggle"
              title="Add end date"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setShowEnd(true);
                queueMicrotask(() => endEl?.focus());
              }}
            >
              + End
            </button>
          </Show>
        }
      >
        <span class="date-range-arrow">→</span>
        <input
          ref={(el) => {
            endEl = el;
          }}
          class="inline-cell-input inline-date-input"
          type="date"
          min={start() || undefined}
          value={end()}
          onInput={(e) => setEnd(e.currentTarget.value)}
          onKeyDown={handleKeyDown}
        />
        <Show when={showTime()}>
          <input
            class="inline-cell-input inline-time-input"
            type="time"
            title="End time"
            value={endTime()}
            onInput={(e) => setEndTime(e.currentTarget.value)}
            onKeyDown={handleKeyDown}
          />
        </Show>
        <button
          type="button"
          class="date-range-clear"
          title="Remove end date"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setShowEnd(false);
            setEnd("");
            setEndTime("");
            queueMicrotask(() => startEl?.focus());
          }}
        >
          ×
        </button>
      </Show>
      <Show when={Boolean(start())}>
        <Show
          when={showTime()}
          fallback={
            <button
              type="button"
              class="date-range-toggle"
              title="Add start/end time"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setShowTime(true);
                queueMicrotask(() => startTimeEl?.focus());
              }}
            >
              + Time
            </button>
          }
        >
          <button
            type="button"
            class="date-range-toggle"
            title="Remove times"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setShowTime(false);
              setStartTime("");
              setEndTime("");
              queueMicrotask(() => startEl?.focus());
            }}
          >
            − Time
          </button>
        </Show>
      </Show>
    </div>
  );
}

