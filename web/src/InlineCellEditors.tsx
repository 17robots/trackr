import { createSignal, For, onSettled, Show } from "solid-js";
import { formatDateRangeValue, parseDateRange, type TrackrNode } from "./api";
import { WikilinkInput } from "./WikilinkText";

export function InlineTextEditor(p: {
  initialValue: string;
  inputType?: string;
  minWidth?: string;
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

/** Controlled date / date-range editor for Page properties and Modal forms. */
export function DateRangeInput(p: {
  value: string;
  compact?: boolean;
  onChange: (nextVal: string) => void;
}) {
  const parsed = () => parseDateRange(p.value);
  const startVal = () => parsed()?.start ?? "";
  const endVal = () => parsed()?.end ?? "";
  const [showEnd, setShowEnd] = createSignal(Boolean(parseDateRange(p.value)?.end));
  let endEl: HTMLInputElement | undefined;

  const hasEndRow = () => showEnd() || Boolean(endVal());
  const inputCls = () =>
    p.compact ? "input compact date-range-field" : "page-prop-input date-range-field";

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
          if (!nextStart) {
            setShowEnd(false);
            p.onChange("");
            return;
          }
          const curEnd = endVal();
          p.onChange(formatDateRangeValue(nextStart, curEnd && curEnd >= nextStart ? curEnd : ""));
        }}
      />
      <Show
        when={hasEndRow()}
        fallback={
          <Show when={Boolean(startVal())}>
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
            p.onChange(formatDateRangeValue(curStart, nextEnd));
          }}
        />
        <button
          type="button"
          class="date-range-clear"
          title="Remove end date"
          onClick={() => {
            setShowEnd(false);
            const curStart = startVal();
            p.onChange(curStart);
          }}
        >
          ×
        </button>
      </Show>
    </div>
  );
}

/** Inline cell/chip date + optional end date editor for Collection views. */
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

  const init = parseDateRange(p.initialValue);
  const [start, setStart] = createSignal(init?.start ?? "");
  const [end, setEnd] = createSignal(init?.end ?? "");
  const [showEnd, setShowEnd] = createSignal(Boolean(init?.end));

  function currentSerialized(): string {
    return formatDateRangeValue(start(), showEnd() ? end() : "");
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
      <Show
        when={showEnd()}
        fallback={
          <Show when={Boolean(start())}>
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
        <button
          type="button"
          class="date-range-clear"
          title="Remove end date"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setShowEnd(false);
            setEnd("");
            queueMicrotask(() => startEl?.focus());
          }}
        >
          ×
        </button>
      </Show>
    </div>
  );
}

